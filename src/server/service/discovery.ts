import "server-only";
import type {
  ChatResponse,
  Citation,
  NextStep,
  AnswerSection,
  DiscoveryState,
  DiscoveryChoice,
  DiscoveryProfile,
  DiscoveryStep,
} from "@/shared/types";
import { getRetrieval } from "@/server/retrieval";
import type { MatchResult, ProfileMatch, WorkerProfile } from "@/server/retrieval/contract";

// UC-3 app-led discovery (board E1). A deterministic guided intake over worker characteristics,
// run as a state-machine whose state travels on the wire (DiscoveryState). It asks about the
// PERSON (interests, work style, abilities), reflects the picture back to confirm, then maps it
// to a cited 3-5 shortlist via the B4 matching engine. Choices are always tappable; the model is
// never used. Semantics are AND: the shortlist is only occupations that fit EVERYTHING picked
// (B4's top-score tier); when nothing fits everything, one filter is relaxed and that is said.

interface Option {
  value: string; // canonical O*NET element name
  label: string; // friendly wording
}

// Only traits that actually occur in the committed projection are offered, so every choice can
// produce a real match (verified against the data — e.g. "Leadership"/"Independence" never appear
// as distinctive work styles, so they are deliberately not offered).
const INTEREST_OPTIONS: Option[] = [
  { value: "Social", label: "Helping and teaching people" },
  { value: "Realistic", label: "Hands-on building or fixing" },
  { value: "Investigative", label: "Investigating and analyzing" },
  { value: "Artistic", label: "Creating and designing" },
  { value: "Enterprising", label: "Leading and persuading" },
  { value: "Conventional", label: "Organizing and working with data" },
];

// Holland hexagon opposites — the grounded "these pull in different directions" pairs (UC-3 contradiction).
const INTEREST_OPPOSITES: Record<string, string> = {
  Realistic: "Social",
  Social: "Realistic",
  Investigative: "Enterprising",
  Enterprising: "Investigative",
  Artistic: "Conventional",
  Conventional: "Artistic",
};

const WORK_STYLE_OPTIONS: Option[] = [
  { value: "Attention to Detail", label: "Careful attention to detail" },
  { value: "Cooperation", label: "Working closely with others" },
  { value: "Innovation", label: "Coming up with new ideas" },
  { value: "Stress Tolerance", label: "Staying calm under pressure" },
];

const ABILITY_OPTIONS: Option[] = [
  { value: "Oral Expression", label: "Explaining things out loud" },
  { value: "Written Comprehension", label: "Understanding what you read" },
  { value: "Problem Sensitivity", label: "Spotting problems early" },
  { value: "Deductive Reasoning", label: "Reasoning through problems" },
  { value: "Manual Dexterity", label: "Working skillfully with your hands" },
  { value: "Mathematical Reasoning", label: "Working through numbers" },
];

const SKILL_OPTIONS: Option[] = [
  { value: "Active Listening", label: "Listening carefully" },
  { value: "Critical Thinking", label: "Weighing options" },
  { value: "Speaking", label: "Speaking to groups" },
  { value: "Reading Comprehension", label: "Reading closely" },
  { value: "Complex Problem Solving", label: "Solving knotty problems" },
  { value: "Mathematics", label: "Using mathematics" },
];

// "Not sure" either/or at the interests step (UC-3: give a simpler either-or).
const IDK_PAIR: Option[] = [
  { value: "Social", label: "Help a person directly" },
  { value: "Investigative", label: "Dig into a problem" },
];

const MAX_INTERESTS = 2;
const STEPS: DiscoveryStep[] = [
  "interests",
  "resolveInterest",
  "workStyles",
  "abilities",
  "reflect",
  "narrowSkills",
];

// ---- helpers ----

function emptyProfile(): DiscoveryProfile {
  return { interests: [], workStyles: [], abilities: [], skills: [] };
}

function labelFor(options: Option[], value: string): string {
  return options.find((o) => o.value === value)?.label ?? value;
}

function toChoices(options: Option[]): DiscoveryChoice[] {
  return options.map((o) => ({ value: o.value, label: o.label }));
}

function safeArray(x: unknown): string[] {
  return Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : [];
}

function isInterest(v: unknown): v is string {
  return typeof v === "string" && INTEREST_OPTIONS.some((o) => o.value === v);
}

/** Coerce a client-echoed state to a safe shape — the wire is untrusted (validate at the edge). */
function normalizeState(s: DiscoveryState | undefined): DiscoveryState {
  const step = s && STEPS.includes(s.step) ? s.step : "interests";
  const p = (s?.profile ?? {}) as Partial<DiscoveryProfile>;
  // Value-validate conflict, not just its shape: both entries must be known interest tokens,
  // or we drop it (stepResolveInterest would otherwise push an arbitrary string into the profile).
  const conflict =
    Array.isArray(s?.conflict) && s!.conflict!.length === 2 && isInterest(s!.conflict![0]) && isInterest(s!.conflict![1])
      ? ([s!.conflict![0], s!.conflict![1]] as [string, string])
      : undefined;
  return {
    step,
    profile: {
      interests: safeArray(p.interests),
      workStyles: safeArray(p.workStyles),
      abilities: safeArray(p.abilities),
      skills: safeArray(p.skills),
    },
    narrowed: !!s?.narrowed,
    conflict,
  };
}

function discoveryResponse(
  bluf: string,
  state: DiscoveryState,
  choices: DiscoveryChoice[],
  sections: AnswerSection[] = [],
): ChatResponse {
  return { refused: false, bluf, sections, citations: [], nextSteps: [], discovery: state, choices };
}

// ---- turn builders (each renders one guided question) ----

function interestsTurn(profile: DiscoveryProfile, first: boolean): ChatResponse {
  const remaining = INTEREST_OPTIONS.filter((o) => !profile.interests.includes(o.value));
  const choices = toChoices(remaining);
  if (profile.interests.length === 0) choices.push({ value: "__idk__", label: "I'm not sure" });
  if (profile.interests.length >= 1) choices.push({ value: "__continue__", label: "That's me — continue" });
  const picked = profile.interests.map((v) => labelFor(INTEREST_OPTIONS, v));
  const bluf = first
    ? "Let's find careers that fit you — the person, not a job title. What kind of work pulls you in?"
    : `Got it: ${picked.join(" and ")}. Add another, or continue.`;
  return discoveryResponse(bluf, { step: "interests", profile }, choices);
}

function workStylesTurn(profile: DiscoveryProfile): ChatResponse {
  return discoveryResponse(
    "How do you like to work?",
    { step: "workStyles", profile },
    toChoices(WORK_STYLE_OPTIONS),
  );
}

function abilitiesTurn(profile: DiscoveryProfile): ChatResponse {
  return discoveryResponse(
    "What are you good at?",
    { step: "abilities", profile },
    toChoices(ABILITY_OPTIONS),
  );
}

function reflectTurn(profile: DiscoveryProfile): ChatResponse {
  const lines: string[] = [];
  if (profile.interests.length)
    lines.push(`• You're drawn to: ${profile.interests.map((v) => labelFor(INTEREST_OPTIONS, v)).join(", ")}`);
  if (profile.workStyles.length)
    lines.push(`• You like to work with: ${profile.workStyles.map((v) => labelFor(WORK_STYLE_OPTIONS, v)).join(", ")}`);
  if (profile.abilities.length)
    lines.push(`• You're good at: ${profile.abilities.map((v) => labelFor(ABILITY_OPTIONS, v)).join(", ")}`);
  return discoveryResponse(
    "Here's what I heard — does this sound like you?",
    { step: "reflect", profile },
    [
      { value: "__yes__", label: "Yes, show me careers" },
      { value: "__restart__", label: "Start over" },
    ],
    [{ heading: "Your picture", body: lines.join("\n") }],
  );
}

function narrowTurn(profile: DiscoveryProfile): ChatResponse {
  return discoveryResponse(
    "A lot of careers fit what you told me. What are you good at? I'll focus the list.",
    { step: "narrowSkills", profile, narrowed: true },
    toChoices(SKILL_OPTIONS),
  );
}

// ---- entry + dispatcher ----

/** Start the guided intake (UC-3: the app initiates, with choices, never a blank prompt). */
export function startDiscovery(): ChatResponse {
  return interestsTurn(emptyProfile(), true);
}

/** Advance the intake one turn with the user's chosen answer. Deterministic; no model. */
export async function advanceDiscovery(
  rawState: DiscoveryState,
  rawAnswer: string,
): Promise<ChatResponse> {
  const state = normalizeState(rawState);
  const answer = rawAnswer.trim();
  const profile = state.profile; // normalizeState already built fresh arrays

  switch (state.step) {
    case "interests":
      return stepInterests(profile, answer);
    case "resolveInterest":
      return stepResolveInterest(state, profile, answer);
    case "workStyles":
      return stepPick(profile, answer, WORK_STYLE_OPTIONS, "workStyles", abilitiesTurn);
    case "abilities":
      return stepPick(profile, answer, ABILITY_OPTIONS, "abilities", reflectTurn);
    case "reflect":
      if (answer === "__yes__") return results(profile, !!state.narrowed);
      if (answer === "__restart__") return startDiscovery();
      return reflectTurn(profile);
    case "narrowSkills":
      return stepNarrow(profile, answer);
    default:
      return startDiscovery();
  }
}

// ---- step handlers ----

function stepInterests(profile: DiscoveryProfile, answer: string): ChatResponse {
  if (answer === "__continue__") {
    return profile.interests.length ? workStylesTurn(profile) : interestsTurn(profile, true);
  }
  if (answer === "__idk__") {
    return discoveryResponse("No problem — which sounds more like you?", { step: "interests", profile }, toChoices(IDK_PAIR));
  }
  const opt = INTEREST_OPTIONS.find((o) => o.value === answer) ?? IDK_PAIR.find((o) => o.value === answer);
  if (!opt) return interestsTurn(profile, profile.interests.length === 0); // unknown answer -> re-ask
  if (!profile.interests.includes(opt.value)) {
    const opposite = INTEREST_OPPOSITES[opt.value];
    if (opposite && profile.interests.includes(opposite)) {
      // UC-3 contradiction: reflect that the two pull apart and ask which matters.
      return discoveryResponse(
        `"${labelFor(INTEREST_OPTIONS, opposite)}" and "${opt.label.toLowerCase()}" pull in different directions. Which is more you?`,
        { step: "resolveInterest", profile, conflict: [opposite, opt.value] },
        [
          { value: opposite, label: labelFor(INTEREST_OPTIONS, opposite) },
          { value: opt.value, label: opt.label },
        ],
      );
    }
    profile.interests.push(opt.value);
  }
  return profile.interests.length >= MAX_INTERESTS ? workStylesTurn(profile) : interestsTurn(profile, false);
}

function stepResolveInterest(state: DiscoveryState, profile: DiscoveryProfile, answer: string): ChatResponse {
  const [a, b] = state.conflict ?? ["", ""];
  const keep = answer === a || answer === b ? answer : a;
  profile.interests = profile.interests.filter((i) => i !== a && i !== b);
  if (keep) profile.interests.push(keep);
  return workStylesTurn(profile);
}

function stepPick(
  profile: DiscoveryProfile,
  answer: string,
  options: Option[],
  field: "workStyles" | "abilities",
  next: (p: DiscoveryProfile) => ChatResponse,
): ChatResponse {
  const opt = options.find((o) => o.value === answer);
  if (!opt) {
    // invalid answer -> re-ask the same question (validate at the edge)
    return field === "workStyles" ? workStylesTurn(profile) : abilitiesTurn(profile);
  }
  profile[field] = [opt.value];
  return next(profile);
}

async function stepNarrow(profile: DiscoveryProfile, answer: string): Promise<ChatResponse> {
  const opt = SKILL_OPTIONS.find((o) => o.value === answer);
  if (!opt) return narrowTurn(profile);
  profile.skills = [opt.value];
  return results(profile, true);
}

// ---- results: map the profile to a cited shortlist via B4 (AND-semantics + relax) ----

function toWorkerProfile(p: DiscoveryProfile): WorkerProfile {
  return {
    interests: p.interests.length ? [...p.interests] : undefined,
    workStyles: p.workStyles.length ? [...p.workStyles] : undefined,
    abilities: p.abilities.length ? [...p.abilities] : undefined,
    skills: p.skills.length ? [...p.skills] : undefined,
  };
}

function countTraits(wp: WorkerProfile): number {
  return (
    (wp.interests?.length ?? 0) +
    (wp.workStyles?.length ?? 0) +
    (wp.abilities?.length ?? 0) +
    (wp.skills?.length ?? 0)
  );
}

/** Drop one filter, least-defining first, keeping interests until last. Returns what was relaxed. */
function relaxOne(wp: WorkerProfile): string | null {
  if (wp.skills?.length) {
    wp.skills = undefined;
    return "a skill";
  }
  if (wp.abilities?.length) {
    wp.abilities = undefined;
    return "what you're good at";
  }
  if (wp.workStyles?.length) {
    wp.workStyles = undefined;
    return "your work style";
  }
  return null;
}

function bestScore(result: MatchResult<ProfileMatch>): number {
  return result.kind === "zero" ? 0 : result.matches[0]?.score ?? 0;
}

async function results(profile: DiscoveryProfile, narrowed: boolean): Promise<ChatResponse> {
  const retrieval = getRetrieval();
  const wp = toWorkerProfile(profile);
  const relaxed: string[] = [];

  let result = await retrieval.matchByProfile(wp);
  // AND-semantics: keep relaxing until the best match fits EVERYTHING still asked, or only
  // interests remain. A best score below the trait count means nothing fits it all (UC-3 zero/relax).
  while (countTraits(wp) > 1 && bestScore(result) < countTraits(wp)) {
    const dropped = relaxOne(wp);
    if (!dropped) break;
    relaxed.push(dropped);
    result = await retrieval.matchByProfile(wp);
  }

  // Too many full matches and we haven't narrowed yet -> ask one more question (UC-3 too-many).
  if (result.kind === "too_many" && bestScore(result) === countTraits(wp) && !narrowed) {
    return narrowTurn(profile);
  }

  return renderShortlist(result, countTraits(wp), relaxed);
}

/** Render a B4 result as the discovery shortlist. Pure — exported for unit tests. */
export function renderShortlist(
  result: MatchResult<ProfileMatch>,
  traitCount: number,
  relaxed: string[],
): ChatResponse {
  const full = result.kind === "zero" ? [] : result.matches.filter((m) => m.score === traitCount);

  if (full.length === 0) {
    // Honest no-match (UC-6): never invent a fit.
    return {
      refused: false,
      bluf: "I couldn't find a career that fits what you told me, even after loosening things.",
      sections: [
        {
          heading: "What we can try",
          body: "Start over and pick a different mix — sometimes one choice is doing all the filtering.",
        },
      ],
      citations: [],
      nextSteps: [{ action: "__restart__", label: "Start over" }],
    };
  }

  const shortlist = full.slice(0, 5);
  const sections: AnswerSection[] = [];
  if (relaxed.length) {
    sections.push({
      heading: "A quick note",
      body: `Nothing fit everything at once, so I set aside ${relaxed.join(" and ")} to find these.`,
    });
  }
  for (const m of shortlist) {
    sections.push({ heading: m.occupation.title, body: `Why it fits you: ${m.matched.join(", ")}.` });
  }

  const citations: Citation[] = shortlist.map((m) => m.citation);
  const nextSteps: NextStep[] = shortlist.slice(0, 3).map((m) => ({ action: "select", label: m.occupation.title }));
  nextSteps.push({ action: "__restart__", label: "Start over" });

  const many = result.kind === "too_many";
  const bluf = many
    ? `A lot of careers fit — here are the ${shortlist.length} closest. Tap one to dig in.`
    : `Here ${shortlist.length === 1 ? "is a career" : `are ${shortlist.length} careers`} that fit you — tap one to dig in:`;

  return { refused: false, bluf, sections, citations, nextSteps };
}
