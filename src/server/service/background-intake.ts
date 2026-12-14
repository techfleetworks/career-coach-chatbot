import "server-only";
import type {
  Citation,
  AnswerSection,
  DiscoveryChoice,
  TransferState,
  TransferStep,
  TransferPath,
  TransferCandidate,
} from "@/shared/types";
import { getRetrieval } from "@/server/retrieval";
import type { Background } from "@/server/retrieval/contract";

// Shared background-intake (ADR-0011). The three-path capture that both the UC-4 transfer journey
// and the UC-9 plan journey use: a prior industry (SPF-seeded, confirm/edit), a past job title
// (resolved → fromSocCode), or plain-language skill cards. A deterministic, stateless state-machine
// whose state (TransferState) travels on the wire and is re-validated server-side every turn.
//
// This module is a LEAF: it imports only shared types + retrieval, and knows nothing about
// transfers or plans. It never wraps a wire field — it returns a neutral `CaptureTurn` that each
// caller wraps into its own field (`transfer`, or `plan.capture`), and a discriminated
// `CaptureOutcome` so the caller decides the ending. The model is never used; everything the user
// sees is O*NET/SPF data.

// `CaptureState` is exactly the UC-4 `TransferState` shape, so UC-4's wire contract is unchanged.
export type CaptureState = TransferState;

interface Option {
  value: string;
  label: string;
}

const PATH_CHOICES: DiscoveryChoice[] = [
  { value: "industry", label: "Pick an industry I've worked in" },
  { value: "role", label: "Name a job I've done" },
  { value: "skills", label: "Pick skills I have" },
];

// Plain-language skill cards (skills path). Each value is a key in the committed crosswalk
// (ADR-0010), so no card can be offered that does not map to real O*NET elements.
const SKILL_CARDS: Option[] = [
  { value: "explaining things to people", label: "Explaining things to people" },
  { value: "writing clearly", label: "Writing clearly" },
  { value: "working with numbers", label: "Working with numbers" },
  { value: "solving tricky problems", label: "Solving tricky problems" },
  { value: "building or fixing things", label: "Building or fixing things" },
  { value: "designing and creating", label: "Designing and creating" },
  { value: "helping and caring for people", label: "Helping and caring for people" },
  { value: "organizing information", label: "Organizing information" },
  { value: "teaching or coaching", label: "Teaching or coaching" },
  { value: "working with computers", label: "Working with computers" },
];

const STEPS: TransferStep[] = ["path", "industry", "editSkills", "role", "resolveRole", "skillCards"];
const PATHS: TransferPath[] = ["industry", "role", "skills"];

// ---- the neutral turn + outcome types ----

/** One capture question, field-agnostic. The caller wraps `state` into its own wire field. */
export interface CaptureTurn {
  bluf: string;
  state: CaptureState;
  choices: DiscoveryChoice[];
  sections: AnswerSection[];
  citations: Citation[];
  /** True on the role step (the user types a past job title). */
  acceptsText: boolean;
}

/** A finished background, ready for `findTransferable` (UC-4) or `buildPlan` (UC-9). */
export interface Captured {
  /** The O*NET background — explicit elements, or `{ fromSocCode }` on the role path. */
  background: Background;
  /** The resolved past-occupation title (role path), for display/citation. */
  sourceTitle?: string;
  /** Human description of the background, for the caller's BLUFs. */
  description: string;
}

/** The result of advancing the capture one turn. The caller decides the ending. */
export type CaptureOutcome =
  | { kind: "turn"; turn: CaptureTurn }
  | { kind: "captured"; captured: Captured }
  | { kind: "pivot-discovery" };

// ---- untrusted-state coercion (validate at the edge) ----

export function safeArray(x: unknown): string[] {
  return Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : [];
}

export function safeCandidates(x: unknown): TransferCandidate[] | undefined {
  if (!Array.isArray(x)) return undefined;
  const out = x.filter(
    (c): c is TransferCandidate =>
      !!c && typeof (c as TransferCandidate).socCode === "string" && typeof (c as TransferCandidate).title === "string",
  );
  return out.length ? out : undefined;
}

/** Coerce a client-echoed capture state to a safe shape — the wire is untrusted. */
export function normalizeCapture(s: CaptureState | undefined): CaptureState {
  const step = s && STEPS.includes(s.step) ? s.step : "path";
  const path = s && PATHS.includes(s.path as TransferPath) ? (s.path as TransferPath) : undefined;
  return {
    step,
    path,
    industrySlug: typeof s?.industrySlug === "string" ? s.industrySlug : undefined,
    keptSkills: safeArray(s?.keptSkills),
    pickedSkills: safeArray(s?.pickedSkills),
    candidates: safeCandidates(s?.candidates),
  };
}

// ---- turn builders (neutral; the caller wraps them) ----

function emptyState(step: TransferStep, patch: Partial<CaptureState> = {}): CaptureState {
  return { step, keptSkills: [], pickedSkills: [], ...patch };
}

function turn(
  bluf: string,
  state: CaptureState,
  choices: DiscoveryChoice[],
  opts: { sections?: AnswerSection[]; citations?: Citation[]; acceptsText?: boolean } = {},
): CaptureTurn {
  return {
    bluf,
    state,
    choices,
    sections: opts.sections ?? [],
    citations: opts.citations ?? [],
    acceptsText: opts.acceptsText ?? false,
  };
}

function pathTurn(): CaptureTurn {
  return turn(
    "Let's work from the background you already have — no résumé needed. How would you like to tell me about it?",
    emptyState("path"),
    PATH_CHOICES,
  );
}

function industryTurn(): CaptureTurn | { recover: string } {
  const industries = getRetrieval().listIndustries();
  if (industries.length === 0) {
    // SPF data unavailable — degrade honestly to the skills path (UC-6), never a dead end.
    return { recover: "I don't have industry data loaded right now, but I can still work from the skills you have." };
  }
  const choices = industries.map((i) => ({ value: i.slug, label: i.name }));
  return turn(
    "Which field have you worked in? I'll start from the skills that usually carry over from it.",
    emptyState("industry", { path: "industry" }),
    choices,
  );
}

function editSkillsTurn(slug: string, keptSkills: string[]): CaptureTurn {
  const seed = getRetrieval().getIndustrySeed(slug);
  const name = seed?.industry.name ?? "that field";
  const citations: Citation[] = seed ? [seed.citation] : [];
  const choices: DiscoveryChoice[] = keptSkills.map((s) => ({ value: s, label: `Remove "${s}"` }));
  choices.push({ value: "__continue__", label: "These are right — continue" });
  const picture =
    keptSkills.length > 0
      ? keptSkills.map((s) => `• ${s}`).join("\n")
      : "(none kept — remove is undone by starting over)";
  return turn(
    `People moving on from ${name} usually bring these skills. Keep the ones that are really you, then continue.`,
    emptyState("editSkills", { path: "industry", industrySlug: slug, keptSkills }),
    choices,
    { sections: [{ heading: "Skills that may transfer", body: picture }], citations },
  );
}

function roleTurn(): CaptureTurn {
  // acceptsText: the user types a past job title in the box; the caller echoes the journey state.
  return turn(
    "What's a job you've done before? Type it in the box below — I'll work from where its skills carry over.",
    emptyState("role", { path: "role" }),
    [],
    { acceptsText: true },
  );
}

function roleCandidatesTurn(lead: string, candidates: TransferCandidate[]): CaptureTurn {
  const choices = candidates.map((c) => ({ value: c.socCode, label: c.title }));
  return turn(lead, emptyState("resolveRole", { path: "role", candidates }), choices);
}

function skillCardsTurn(pickedSkills: string[]): CaptureTurn {
  const remaining = SKILL_CARDS.filter((c) => !pickedSkills.includes(c.value));
  const choices: DiscoveryChoice[] = remaining.map((c) => ({ value: c.value, label: c.label }));
  if (pickedSkills.length > 0) choices.push({ value: "__continue__", label: "That's me — continue" });
  const picked = SKILL_CARDS.filter((c) => pickedSkills.includes(c.value)).map((c) => c.label);
  const bluf =
    pickedSkills.length === 0
      ? "Pick a few things you're good at — plain words, no job titles. Tap all that fit."
      : `Got it: ${picked.join(", ")}. Add another, or continue.`;
  const sections: AnswerSection[] = picked.length
    ? [{ heading: "What you can do", body: picked.map((p) => `• ${p}`).join("\n") }]
    : [];
  return turn(bluf, emptyState("skillCards", { path: "skills", pickedSkills }), choices, { sections });
}

// ---- entry + dispatcher ----

/** The opening capture turn (the three background paths). */
export function startCapture(): CaptureTurn {
  return pathTurn();
}

/** The skill-cards turn, reset — exposed so a caller can recover into the skills path. */
export function skillCardsRecover(): CaptureTurn {
  return skillCardsTurn([]);
}

/** Advance the shared capture one turn. Deterministic; no model. */
export async function advanceCapture(rawState: CaptureState, rawAnswer: string): Promise<CaptureOutcome> {
  const state = normalizeCapture(rawState);
  const answer = rawAnswer.trim();

  // Global controls, honored from any step.
  if (answer === "__restart__") return { kind: "turn", turn: pathTurn() };
  if (answer === "__discovery__") return { kind: "pivot-discovery" };
  if (answer === "__skillcards__") return { kind: "turn", turn: skillCardsTurn([]) };

  switch (state.step) {
    case "path":
      return stepPath(answer);
    case "industry":
      return stepIndustry(answer);
    case "editSkills":
      return stepEditSkills(state, answer);
    case "role":
      return stepRole(answer);
    case "resolveRole":
      return stepResolveRole(state, answer);
    case "skillCards":
      return stepSkillCards(state, answer);
    default:
      return { kind: "turn", turn: pathTurn() };
  }
}

// ---- step handlers ----

function turnOrRecover(t: CaptureTurn | { recover: string }): CaptureOutcome {
  return "recover" in t ? recovery(t.recover) : { kind: "turn", turn: t };
}

function stepPath(answer: string): CaptureOutcome {
  if (answer === "industry") return turnOrRecover(industryTurn());
  if (answer === "role") return { kind: "turn", turn: roleTurn() };
  if (answer === "skills") return { kind: "turn", turn: skillCardsTurn([]) };
  return { kind: "turn", turn: pathTurn() }; // unknown answer -> re-ask
}

function stepIndustry(answer: string): CaptureOutcome {
  const seed = getRetrieval().getIndustrySeed(answer);
  if (!seed) return turnOrRecover(industryTurn()); // unknown slug -> re-ask
  return { kind: "turn", turn: editSkillsTurn(seed.industry.slug, seed.skills) };
}

function stepEditSkills(state: CaptureState, answer: string): CaptureOutcome {
  if (answer === "__continue__") {
    if (state.keptSkills.length === 0) {
      return recovery("You set every skill aside, so there's nothing to work from yet.");
    }
    return capturedFromPhrases(state.keptSkills, industryName(state.industrySlug));
  }
  if (state.industrySlug && state.keptSkills.includes(answer)) {
    return {
      kind: "turn",
      turn: editSkillsTurn(state.industrySlug, state.keptSkills.filter((s) => s !== answer)),
    };
  }
  return {
    kind: "turn",
    turn: state.industrySlug ? editSkillsTurn(state.industrySlug, state.keptSkills) : fallbackIndustry(),
  };
}

async function stepRole(answer: string): Promise<CaptureOutcome> {
  if (!answer) return { kind: "turn", turn: roleTurn() };
  const resolved = await getRetrieval().resolveOccupation(answer);
  if (resolved.kind === "one") {
    return capturedFromSoc(resolved.occupation.onetSocCode, resolved.occupation.title);
  }
  if (resolved.kind === "many" || resolved.kind === "did_you_mean") {
    const lead =
      resolved.kind === "did_you_mean"
        ? "Did you mean one of these? Pick the closest."
        : "A few jobs match — which one did you do?";
    return {
      kind: "turn",
      turn: roleCandidatesTurn(lead, resolved.candidates.map((c) => ({ socCode: c.onetSocCode, title: c.title }))),
    };
  }
  // none -> unrecognized background: recover, never just an error.
  return recovery("I couldn't match that to an occupation in O*NET — let's work from your skills instead.");
}

function stepResolveRole(state: CaptureState, answer: string): CaptureOutcome {
  const candidate = (state.candidates ?? []).find((c) => c.socCode === answer);
  if (!candidate) {
    return state.candidates
      ? { kind: "turn", turn: roleCandidatesTurn("Which one did you do?", state.candidates) }
      : recovery("Let's try another way in.");
  }
  return capturedFromSoc(candidate.socCode, candidate.title);
}

function stepSkillCards(state: CaptureState, answer: string): CaptureOutcome {
  if (answer === "__continue__") {
    if (state.pickedSkills.length === 0) return { kind: "turn", turn: skillCardsTurn([]) };
    return capturedFromPhrases(state.pickedSkills, "the skills you picked");
  }
  const card = SKILL_CARDS.find((c) => c.value === answer);
  if (!card) return { kind: "turn", turn: skillCardsTurn(state.pickedSkills) }; // unknown -> re-ask
  const picked = state.pickedSkills.includes(card.value)
    ? state.pickedSkills
    : [...state.pickedSkills, card.value];
  return { kind: "turn", turn: skillCardsTurn(picked) };
}

// ---- producing a captured background ----

function industryName(slug: string | undefined): string {
  if (!slug) return "that field";
  const seed = getRetrieval().getIndustrySeed(slug);
  return seed?.industry.name ? `your background in ${seed.industry.name}` : "that field";
}

function fallbackIndustry(): CaptureTurn {
  const t = industryTurn();
  return "recover" in t ? skillCardsTurn([]) : t;
}

/** Map plain/SPF phrases to an O*NET background via the crosswalk (ADR-0010) and finish capture. */
function capturedFromPhrases(phrases: string[], description: string): CaptureOutcome {
  const background = getRetrieval().mapToBackground(phrases);
  return { kind: "captured", captured: { background, description } };
}

/** Finish capture from a resolved past occupation (role path): seed by fromSocCode. */
function capturedFromSoc(onetSocCode: string, title: string): CaptureOutcome {
  return {
    kind: "captured",
    captured: { background: { fromSocCode: onetSocCode }, sourceTitle: title, description: `your background as ${title}` },
  };
}

/**
 * Warm no-match / unrecognized-background recovery — always an obvious next tap (UC-6). Returned as a
 * `turn` whose controls (`__skillcards__`, `__discovery__`, `__restart__`) are handled by the global
 * controls above, so a caller never dead-ends.
 */
function recovery(bluf: string): CaptureOutcome {
  return {
    kind: "turn",
    turn: turn(
      bluf,
      emptyState("path"),
      [
        { value: "__skillcards__", label: "Pick skills instead" },
        { value: "__discovery__", label: "Find careers that fit me" },
        { value: "__restart__", label: "Start over" },
      ],
      {
        sections: [
          {
            heading: "Let's find another way in",
            body: "Pick a few skills you have, switch to a guided interview about you, or start over.",
          },
        ],
      },
    ),
  };
}
