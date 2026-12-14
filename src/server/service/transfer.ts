import "server-only";
import type {
  ChatResponse,
  Citation,
  NextStep,
  AnswerSection,
  DiscoveryChoice,
  TransferState,
  TransferStep,
  TransferPath,
  TransferCandidate,
} from "@/shared/types";
import { getRetrieval } from "@/server/retrieval";
import type { MatchResult, TransferMatch, OccupationRef } from "@/server/retrieval/contract";
import { startDiscovery } from "@/server/service/discovery";

// UC-4 app-led transfer journey (board E2). A deterministic, stateless state-machine — state on
// the wire (TransferState), re-validated server-side every turn (ADR-0010) — that captures a
// background three ways and maps it to a cited cross-field shortlist via the B4 engine:
//   • industry  → SPF transferable-skill seed (confirm/edit, SPF-cited) → crosswalk → findTransferable
//   • past role → resolveOccupation → findTransferable({ fromSocCode }) (cross-field flagged)
//   • skills    → plain-language cards → crosswalk → findTransferable
// No match / unrecognized background recovers warmly with next taps (UC-6) — never a dead end.
// The model is never used; everything the user sees (occupations, shared skills) is O*NET data.

interface Option {
  value: string;
  label: string;
}

const PATH_CHOICES: DiscoveryChoice[] = [
  { value: "industry", label: "Pick an industry I've worked in" },
  { value: "role", label: "Name a job I've done" },
  { value: "skills", label: "Pick skills I have" },
];

// Plain-language skill cards (UC-4 skills path). Each value is a key in the committed crosswalk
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

const SHORTLIST = 5;
const STEPS: TransferStep[] = ["path", "industry", "editSkills", "role", "resolveRole", "skillCards"];
const PATHS: TransferPath[] = ["industry", "role", "skills"];

// ---- helpers ----

function safeArray(x: unknown): string[] {
  return Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : [];
}

function safeCandidates(x: unknown): TransferCandidate[] | undefined {
  if (!Array.isArray(x)) return undefined;
  const out = x.filter(
    (c): c is TransferCandidate =>
      !!c && typeof (c as TransferCandidate).socCode === "string" && typeof (c as TransferCandidate).title === "string",
  );
  return out.length ? out : undefined;
}

/** Coerce a client-echoed state to a safe shape — the wire is untrusted (validate at the edge). */
function normalizeState(s: TransferState | undefined): TransferState {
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

function transferResponse(
  bluf: string,
  state: TransferState,
  choices: DiscoveryChoice[],
  sections: AnswerSection[] = [],
  citations: Citation[] = [],
): ChatResponse {
  return { refused: false, bluf, sections, citations, nextSteps: [], transfer: state, choices };
}

function emptyState(step: TransferStep, patch: Partial<TransferState> = {}): TransferState {
  return { step, keptSkills: [], pickedSkills: [], ...patch };
}

// ---- turn builders ----

function pathTurn(): ChatResponse {
  return transferResponse(
    "Let's find careers your background transfers to — no job title or résumé needed. How would you like to tell me about your background?",
    emptyState("path"),
    PATH_CHOICES,
  );
}

function industryTurn(): ChatResponse {
  const industries = getRetrieval().listIndustries();
  if (industries.length === 0) {
    // SPF data unavailable — degrade honestly to the skills path (UC-6), never a dead end.
    return recoveryTurn(
      "I don't have industry data loaded right now, but I can still work from the skills you have.",
    );
  }
  const choices = industries.map((i) => ({ value: i.slug, label: i.name }));
  return transferResponse(
    "Which field have you worked in? I'll start from the skills that usually carry over from it.",
    emptyState("industry", { path: "industry" }),
    choices,
  );
}

function editSkillsTurn(slug: string, keptSkills: string[]): ChatResponse {
  const seed = getRetrieval().getIndustrySeed(slug);
  const name = seed?.industry.name ?? "that field";
  const citations: Citation[] = seed ? [seed.citation] : [];
  const choices: DiscoveryChoice[] = keptSkills.map((s) => ({ value: s, label: `Remove "${s}"` }));
  choices.push({ value: "__continue__", label: "These are right — show me careers" });
  const picture =
    keptSkills.length > 0
      ? keptSkills.map((s) => `• ${s}`).join("\n")
      : "(none kept — remove is undone by starting over)";
  return transferResponse(
    `People moving on from ${name} usually bring these skills. Keep the ones that are really you, then continue.`,
    emptyState("editSkills", { path: "industry", industrySlug: slug, keptSkills }),
    choices,
    [{ heading: "Skills that may transfer", body: picture }],
    citations,
  );
}

function roleTurn(): ChatResponse {
  // No choices on purpose: the user types a past job title in the box, and the client echoes the
  // transfer state back with it (page.tsx) because this turn offers no choices to tap.
  return transferResponse(
    "What's a job you've done before? Type it in the box below — I'll find where its skills carry over.",
    emptyState("role", { path: "role" }),
    [],
  );
}

function roleCandidatesTurn(lead: string, candidates: TransferCandidate[]): ChatResponse {
  const choices = candidates.map((c) => ({ value: c.socCode, label: c.title }));
  return transferResponse(lead, emptyState("resolveRole", { path: "role", candidates }), choices);
}

function skillCardsTurn(pickedSkills: string[]): ChatResponse {
  const remaining = SKILL_CARDS.filter((c) => !pickedSkills.includes(c.value));
  const choices: DiscoveryChoice[] = remaining.map((c) => ({ value: c.value, label: c.label }));
  if (pickedSkills.length > 0) {
    choices.push({ value: "__continue__", label: "That's me — show me careers" });
  }
  const picked = SKILL_CARDS.filter((c) => pickedSkills.includes(c.value)).map((c) => c.label);
  const bluf =
    pickedSkills.length === 0
      ? "Pick a few things you're good at — plain words, no job titles. Tap all that fit."
      : `Got it: ${picked.join(", ")}. Add another, or show me the careers.`;
  const sections: AnswerSection[] = picked.length ? [{ heading: "What you can do", body: picked.map((p) => `• ${p}`).join("\n") }] : [];
  return transferResponse(bluf, emptyState("skillCards", { path: "skills", pickedSkills }), choices, sections);
}

/** Warm no-match / unrecognized-background recovery — always an obvious next tap (UC-6, scenario 4/5). */
function recoveryTurn(bluf: string): ChatResponse {
  return transferResponse(
    bluf,
    emptyState("path"),
    [
      { value: "__skillcards__", label: "Pick skills instead" },
      { value: "__discovery__", label: "Find careers that fit me" },
      { value: "__restart__", label: "Start over" },
    ],
    [
      {
        heading: "Let's find another way in",
        body: "Pick a few skills you have, switch to a guided interview about you, or start over.",
      },
    ],
  );
}

// ---- entry + dispatcher ----

/** Start the transfer journey (UC-4: the app initiates, with choices, never a blank prompt). */
export function startTransfer(): ChatResponse {
  return pathTurn();
}

/** Advance the transfer journey one turn with the user's answer. Deterministic; no model. */
export async function advanceTransfer(rawState: TransferState, rawAnswer: string): Promise<ChatResponse> {
  const state = normalizeState(rawState);
  const answer = rawAnswer.trim();

  // Global controls, honored from any step (recovery, pivots, restart).
  if (answer === "__restart__") return startTransfer();
  if (answer === "__discovery__") return startDiscovery(); // pivot into UC-3 (ADR-0010)
  if (answer === "__skillcards__") return skillCardsTurn([]);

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
      return startTransfer();
  }
}

// ---- step handlers ----

function stepPath(answer: string): ChatResponse {
  if (answer === "industry") return industryTurn();
  if (answer === "role") return roleTurn();
  if (answer === "skills") return skillCardsTurn([]);
  return pathTurn(); // unknown answer -> re-ask
}

function stepIndustry(answer: string): ChatResponse {
  const seed = getRetrieval().getIndustrySeed(answer);
  if (!seed) return industryTurn(); // unknown slug -> re-ask
  return editSkillsTurn(seed.industry.slug, seed.skills);
}

async function stepEditSkills(state: TransferState, answer: string): Promise<ChatResponse> {
  if (answer === "__continue__") {
    if (state.keptSkills.length === 0) {
      return recoveryTurn("You set every skill aside, so there's nothing to match on yet.");
    }
    return resultsFromSkills(state.keptSkills);
  }
  if (state.industrySlug && state.keptSkills.includes(answer)) {
    return editSkillsTurn(state.industrySlug, state.keptSkills.filter((s) => s !== answer));
  }
  // Unknown answer -> re-render the current edit turn.
  return state.industrySlug ? editSkillsTurn(state.industrySlug, state.keptSkills) : industryTurn();
}

async function stepRole(answer: string): Promise<ChatResponse> {
  if (!answer) return roleTurn();
  const resolved = await getRetrieval().resolveOccupation(answer);
  if (resolved.kind === "one") return resultsFromSoc(resolved.occupation);
  if (resolved.kind === "many" || resolved.kind === "did_you_mean") {
    const lead =
      resolved.kind === "did_you_mean"
        ? "Did you mean one of these? Pick the closest."
        : "A few jobs match — which one did you do?";
    return roleCandidatesTurn(lead, resolved.candidates.map((c) => ({ socCode: c.onetSocCode, title: c.title })));
  }
  // none -> unrecognized background: offer skill cards instead (scenario 5), never just an error.
  return recoveryTurn("I couldn't match that to an occupation in O*NET — let's work from your skills instead.");
}

async function stepResolveRole(state: TransferState, answer: string): Promise<ChatResponse> {
  const candidate = (state.candidates ?? []).find((c) => c.socCode === answer);
  if (!candidate) {
    // Invalid pick -> re-offer the candidates, or recover if none survived normalization.
    return state.candidates
      ? roleCandidatesTurn("Which one did you do?", state.candidates)
      : recoveryTurn("Let's try another way in.");
  }
  return resultsFromSoc({ title: candidate.title, onetSocCode: candidate.socCode, socCode: candidate.socCode.slice(0, 7) });
}

async function stepSkillCards(state: TransferState, answer: string): Promise<ChatResponse> {
  if (answer === "__continue__") {
    if (state.pickedSkills.length === 0) return skillCardsTurn([]);
    return resultsFromSkills(state.pickedSkills);
  }
  const card = SKILL_CARDS.find((c) => c.value === answer);
  if (!card) return skillCardsTurn(state.pickedSkills); // unknown answer -> re-ask
  const picked = state.pickedSkills.includes(card.value)
    ? state.pickedSkills
    : [...state.pickedSkills, card.value];
  return skillCardsTurn(picked);
}

// ---- results: map the background to a cited transfer shortlist via B4 ----

async function resultsFromSkills(phrases: string[]): Promise<ChatResponse> {
  const retrieval = getRetrieval();
  const background = retrieval.mapToBackground(phrases);
  const result = await retrieval.findTransferable(background);
  return renderTransfer(result);
}

async function resultsFromSoc(occ: OccupationRef): Promise<ChatResponse> {
  const result = await getRetrieval().findTransferable({ fromSocCode: occ.onetSocCode });
  return renderTransfer(result, occ.title);
}

/**
 * Render a B4 transfer result as the UC-4 shortlist. Pure — exported for unit tests. Each item
 * names the specific transferable skills (O*NET element names) and cites the occupation (UC-7);
 * cross-field moves (a different SOC major group than a source role) are flagged as non-obvious.
 */
export function renderTransfer(result: MatchResult<TransferMatch>, fromTitle?: string): ChatResponse {
  if (result.kind === "zero") {
    return recoveryTurn(
      fromTitle
        ? `${fromTitle} doesn't share enough with other O*NET careers to suggest a confident move.`
        : "I couldn't find a strong transfer from those skills.",
    );
  }

  const shortlist = result.matches.slice(0, SHORTLIST);
  const sections: AnswerSection[] = shortlist.map((m) => ({
    heading: m.crossField ? `${m.occupation.title} · a different field` : m.occupation.title,
    body: `What carries over: ${m.shared.join(", ")}.`,
  }));

  const citations: Citation[] = shortlist.map((m) => m.citation);
  const nextSteps: NextStep[] = shortlist.slice(0, 3).map((m) => ({ action: "select", label: m.occupation.title }));
  nextSteps.push({ action: "transfer", label: "Use my background" });
  nextSteps.push({ action: "discovery", label: "Find careers that fit me" });

  const many = result.kind === "too_many";
  const source = fromTitle ? ` from ${fromTitle}` : "";
  const bluf = many
    ? `A lot of careers reuse your skills${source} — here are the ${shortlist.length} closest. Tap one to dig in.`
    : `Here ${shortlist.length === 1 ? "is a career" : `are ${shortlist.length} careers`} your background${source} transfers to — tap one to dig in:`;

  return { refused: false, bluf, sections, citations, nextSteps };
}
