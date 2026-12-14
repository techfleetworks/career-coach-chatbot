import "server-only";
import type {
  ChatResponse,
  Citation,
  NextStep,
  AnswerSection,
  DiscoveryState,
  PlanState,
  PlanPhase,
  PlanBackground,
  TransferCandidate,
} from "@/shared/types";
import { getRetrieval } from "@/server/retrieval";
import type { Background, CareerPlan } from "@/server/retrieval/contract";
import { startDiscovery, advanceDiscovery } from "@/server/service/discovery";
import {
  startCapture,
  advanceCapture,
  normalizeCapture,
  safeCandidates,
  safeArray,
  type CaptureTurn,
} from "@/server/service/background-intake";
import { detectEducationCeiling, type EducationCeiling } from "@/server/service/intent";

// UC-9 app-led career plan (board E3). The third stateless journey (ADR-0011). It reuses the shared
// background-intake (same three-path capture as UC-4), then captures a goal — a target occupation,
// or an embedded UC-3 discovery when the user has none (the background is carried across) — and
// renders a grounded, transfer-first plan from `buildPlan`. Deterministic; the model is never used,
// and every plan part is a cited O*NET record (UC-7). No match recovers honestly (UC-6).

const PHASES: PlanPhase[] = ["capture", "goal", "discoverGoal", "resolveTarget"];

// ---- untrusted-state coercion (safeArray/safeCandidates shared from background-intake) ----

function safeBackground(x: unknown): PlanBackground | undefined {
  if (!x || typeof x !== "object") return undefined;
  const b = x as PlanBackground;
  const out: PlanBackground = {};
  if (Array.isArray(b.skills)) out.skills = safeArray(b.skills);
  if (Array.isArray(b.abilities)) out.abilities = safeArray(b.abilities);
  if (Array.isArray(b.knowledge)) out.knowledge = safeArray(b.knowledge);
  if (typeof b.fromSocCode === "string") out.fromSocCode = b.fromSocCode;
  return out;
}

function safeCeiling(x: unknown): { jobZone: number; phrase: string } | undefined {
  if (!x || typeof x !== "object") return undefined;
  const c = x as { jobZone?: unknown; phrase?: unknown };
  if (typeof c.jobZone === "number" && c.jobZone >= 1 && c.jobZone <= 5 && typeof c.phrase === "string") {
    return { jobZone: c.jobZone, phrase: c.phrase };
  }
  return undefined;
}

/** Coerce a client-echoed plan state to a safe shape — the wire is untrusted (validate at the edge). */
function normalizePlan(s: PlanState | undefined): PlanState {
  const phase = s && PHASES.includes(s.phase) ? s.phase : "capture";
  return {
    phase,
    capture: s?.capture ? normalizeCapture(s.capture) : undefined,
    background: safeBackground(s?.background),
    bgDescription: typeof s?.bgDescription === "string" ? s.bgDescription : undefined,
    sourceTitle: typeof s?.sourceTitle === "string" ? s.sourceTitle : undefined,
    discovery: s?.discovery, // advanceDiscovery re-validates its own sub-state
    candidates: safeCandidates(s?.candidates),
    goalCeiling: safeCeiling(s?.goalCeiling),
  };
}

// ---- entry + dispatcher ----

/** Carry the captured-background fields forward into a goal-phase plan state. */
function goalState(state: PlanState): PlanState {
  return {
    phase: "goal",
    background: state.background,
    bgDescription: state.bgDescription,
    sourceTitle: state.sourceTitle,
    goalCeiling: state.goalCeiling,
  };
}

/** Wrap a shared capture turn into a plan "capture" response (the `plan.capture` wire field). */
function wrapCapture(t: CaptureTurn): ChatResponse {
  return {
    refused: false,
    bluf: t.bluf,
    sections: t.sections,
    citations: t.citations,
    nextSteps: [],
    plan: { phase: "capture", capture: t.state },
    choices: t.choices,
    acceptsText: t.acceptsText,
  };
}

/** Start the plan journey (UC-9: the app initiates with the shared background capture). */
export function startPlan(): ChatResponse {
  return wrapCapture(startCapture());
}

/** Advance the plan journey one turn with the user's answer. Deterministic; no model. */
export async function advancePlan(rawState: PlanState, rawAnswer: string): Promise<ChatResponse> {
  const state = normalizePlan(rawState);
  const answer = rawAnswer.trim();
  switch (state.phase) {
    case "capture":
      return planCapture(state, answer);
    case "goal":
      return planGoal(state, answer);
    case "discoverGoal":
      return planDiscoverGoal(state, answer);
    case "resolveTarget":
      return planResolveTarget(state, answer);
    default:
      return startPlan();
  }
}

// ---- phase: capture (delegate to the shared background-intake) ----

async function planCapture(state: PlanState, answer: string): Promise<ChatResponse> {
  const capture = state.capture ?? { step: "path" as const, keptSkills: [], pickedSkills: [] };
  const outcome = await advanceCapture(capture, answer);
  switch (outcome.kind) {
    case "turn":
      return wrapCapture(outcome.turn);
    case "pivot-discovery":
      // Recovery with no captured background -> fall back to standalone UC-3 discovery (honest).
      return startDiscovery();
    case "captured": {
      const c = outcome.captured;
      return goalTurn({
        phase: "goal",
        background: { ...c.background } as PlanBackground,
        bgDescription: c.description,
        sourceTitle: c.sourceTitle,
      });
    }
  }
}

// ---- phase: goal (resolve a target, or run embedded discovery to choose one) ----

/** The goal prompt: accepts a typed target AND a "help me pick" choice (acceptsText). */
function goalTurn(state: PlanState, bluf?: string): ChatResponse {
  return {
    refused: false,
    bluf:
      bluf ??
      `Good — I've got ${state.bgDescription ?? "your background"}. Now, what career are you aiming for? Type it below, or let me help you find one.`,
    sections: [],
    citations: [],
    nextSteps: [],
    plan: goalState(state),
    choices: [{ value: "__discover__", label: "Help me pick a direction" }],
    acceptsText: true,
  };
}

async function planGoal(state: PlanState, answer: string): Promise<ChatResponse> {
  if (answer === "__discover__") {
    // Goal-unknown fork (scenario 1): run guided UC-3 discovery to choose a target, carrying the
    // captured background so the plan resumes from the skills the user already has.
    return wrapDiscoverStep(state, startDiscovery());
  }
  if (!answer) return goalTurn(state);

  const ceiling = detectEducationCeiling(answer);
  const resolved = await getRetrieval().resolveOccupation(answer);
  if (resolved.kind === "one") {
    return buildAndRenderPlan(state, resolved.occupation.onetSocCode, resolved.occupation.title, ceiling);
  }
  if (resolved.kind === "many" || resolved.kind === "did_you_mean") {
    const lead =
      resolved.kind === "did_you_mean"
        ? "Did you mean one of these? Pick your target."
        : "A few careers match — which is your target?";
    const candidates = resolved.candidates.map((c) => ({ socCode: c.onetSocCode, title: c.title }));
    return targetCandidatesTurn(state, lead, candidates, ceiling);
  }
  // none -> honest recovery (UC-6), re-ask the goal.
  return goalTurn(state, `I couldn't find "${answer}" in O*NET. Type another target career, or tap to get help.`);
}

function targetCandidatesTurn(
  state: PlanState,
  lead: string,
  candidates: TransferCandidate[],
  ceiling: EducationCeiling | null,
): ChatResponse {
  return {
    refused: false,
    bluf: lead,
    sections: [],
    citations: [],
    nextSteps: [],
    plan: {
      phase: "resolveTarget",
      background: state.background,
      bgDescription: state.bgDescription,
      sourceTitle: state.sourceTitle,
      candidates,
      goalCeiling: ceiling ? { jobZone: ceiling.jobZone, phrase: ceiling.phrase } : state.goalCeiling,
    },
    choices: candidates.map((c) => ({ value: c.socCode, label: c.title })),
  };
}

async function planResolveTarget(state: PlanState, answer: string): Promise<ChatResponse> {
  const candidate = (state.candidates ?? []).find((c) => c.socCode === answer);
  if (!candidate) {
    return state.candidates
      ? targetCandidatesTurn(state, "Which is your target?", state.candidates, null)
      : goalTurn(state, "Let's try again — type your target career.");
  }
  const ceiling: EducationCeiling | null = state.goalCeiling
    ? { jobZone: state.goalCeiling.jobZone, phrase: state.goalCeiling.phrase }
    : null;
  return buildAndRenderPlan(state, candidate.socCode, candidate.title, ceiling);
}

// ---- phase: discoverGoal (embedded UC-3 discovery, background carried) ----

/** Wrap one embedded-discovery turn into a plan "discoverGoal" response, carrying the background. */
function wrapDiscoverStep(state: PlanState, d: ChatResponse): ChatResponse {
  return {
    refused: false,
    bluf: d.bluf,
    sections: d.sections,
    citations: d.citations,
    nextSteps: [],
    plan: {
      phase: "discoverGoal",
      background: state.background,
      bgDescription: state.bgDescription,
      sourceTitle: state.sourceTitle,
      discovery: d.discovery,
      goalCeiling: state.goalCeiling,
    },
    choices: d.choices ?? [],
  };
}

async function planDiscoverGoal(state: PlanState, answer: string): Promise<ChatResponse> {
  const sub = (state.discovery ?? {}) as DiscoveryState;
  const d = await advanceDiscovery(sub, answer);
  if (d.discovery) {
    // Still interviewing — stay in discoverGoal.
    return wrapDiscoverStep(state, d);
  }
  // Discovery produced a result. Its shortlist occupations are in the "select" next steps.
  const titles = d.nextSteps.filter((s) => s.action === "select").map((s) => s.label);
  if (titles.length === 0) {
    // No fit found — recover to the goal prompt (UC-6), background preserved.
    return goalTurn(state, "That didn't land on a clear fit. Type a target career, or start over.");
  }
  // Offer the discovered careers as targets; picking (or typing) one builds the plan.
  return {
    refused: false,
    bluf: "Based on what you told me, these careers fit you. Pick one as your goal, or type another.",
    sections: d.sections,
    citations: d.citations,
    nextSteps: [],
    plan: goalState(state),
    choices: titles.map((t) => ({ value: t, label: t })),
    acceptsText: true,
  };
}

// ---- building + rendering the plan ----

async function buildAndRenderPlan(
  state: PlanState,
  targetSoc: string,
  targetTitle: string,
  ceiling: EducationCeiling | null,
): Promise<ChatResponse> {
  const background: Background = state.background ?? {};
  const plan = await getRetrieval().buildPlan(background, targetSoc);
  if (!plan) {
    return goalTurn(state, `I couldn't build a plan for ${targetTitle} — it isn't in my O*NET data. Try another target.`);
  }
  return renderPlan(plan, state.bgDescription ?? "your background", ceiling);
}

function eduPhrase(plan: CareerPlan): string | null {
  return plan.targetJobZoneName ?? (plan.targetJobZone != null ? `Job Zone ${plan.targetJobZone}` : null);
}

/**
 * Render a grounded plan: transfer-FIRST (what already carries over, scenario 2), then where you're
 * going, the gap, stepping-stone roles, and first moves — each cited to O*NET (UC-7). When the user
 * stated a schooling ceiling below the target's Job Zone, lead with an honest note and lower-barrier
 * alternatives (scenario 5). Pure — exported for unit tests.
 */
export function renderPlan(plan: CareerPlan, bgDescription: string, ceiling: EducationCeiling | null): ChatResponse {
  const target = plan.target.title;
  const edu = eduPhrase(plan);
  const sections: AnswerSection[] = [];
  const citations: Citation[] = [plan.targetCitation];
  if (plan.sourceCitation) citations.push(plan.sourceCitation);

  // 1) Lead with what transfers (never the gap).
  sections.push({
    heading: "What you already bring",
    body: plan.transfers.length
      ? `From ${bgDescription}, these skills ${target} needs are already yours: ${plan.transfers.join(", ")}.`
      : plan.steppingStones.length
        ? `Your background doesn't overlap the top skills ${target} lists — the stepping-stone roles below bridge that gap.`
        : `Your background doesn't overlap the top skills ${target} lists yet — the gap below is where to start.`,
  });

  // 2) Where you're going.
  if (plan.targetTasks.length) {
    sections.push({ heading: `What ${target} do`, body: plan.targetTasks.map((t) => `• ${t}`).join("\n") });
  }
  if (edu) {
    sections.push({
      heading: "Typical preparation",
      body: `${edu}. This is the typical preparation O*NET reports — not a guarantee or a timeline.`,
    });
  }

  // 3) The gap (grounded, cited by the target citation already attached).
  if (plan.gap.length) {
    sections.push({
      heading: "What to build",
      body: `Skills ${target} needs that aren't in your background yet: ${plan.gap.slice(0, 6).join(", ")}.`,
    });
  }

  // 4) Stepping stones (each cited).
  if (plan.steppingStones.length) {
    sections.push({
      heading: "Stepping-stone roles",
      body: plan.steppingStones
        .map(
          (s) =>
            `• ${s.occupation.title} — shares ${s.sharedWithYou.slice(0, 3).join(", ")} with you and ${s.sharedWithTarget
              .slice(0, 3)
              .join(", ")} with ${target}`,
        )
        .join("\n"),
    });
    for (const s of plan.steppingStones) citations.push(s.citation);
  }

  // 5) First moves.
  const moves = plan.gap.slice(0, 3);
  sections.push({
    heading: "Your first moves",
    body: moves.length
      ? `Start building ${moves.join(", ")}.${edu ? ` Typical path: ${edu}.` : ""} Then target the stepping-stone roles above.`
      : `You're already well-aligned — go after roles that use ${plan.transfers.slice(0, 3).join(", ")}.`,
  });

  // Job-Zone honesty (scenario 5): stated ceiling below the target's preparation level.
  let bluf = `Here's a plan from ${bgDescription} to ${target}, leading with what already transfers.`;
  if (ceiling && plan.targetJobZone != null && ceiling.jobZone < plan.targetJobZone) {
    const lower = plan.relatedTargets
      .filter((r) => r.jobZone != null && r.jobZone <= ceiling.jobZone)
      .map((r) => `${r.occupation.title} (${r.jobZoneName ?? `Job Zone ${r.jobZone}`})`);
    sections.unshift({
      heading: "An honest note on schooling",
      body: `${target} typically needs ${edu ?? "more preparation"}, which is more than ${ceiling.phrase}. ${
        lower.length
          ? `Lower-barrier related targets: ${lower.join("; ")}.`
          : `The related careers O*NET lists also need more than ${ceiling.phrase}, so I won't pretend there's an easy lower-barrier match.`
      }`,
    });
    bluf = `${target} usually needs more schooling than ${ceiling.phrase} — here's the honest plan, plus lower-barrier targets.`;
  }

  const nextSteps: NextStep[] = [
    { action: "requirements", label: `What it takes to become ${target}` },
    { action: "wage", label: `How much ${target} make` },
    { action: "plan", label: "Build a career plan" },
  ];

  return { refused: false, bluf, sections, citations, nextSteps };
}
