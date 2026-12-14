import "server-only";
import type { ChatResponse, Citation, NextStep, AnswerSection, DiscoveryState, TransferState, PlanState } from "@/shared/types";
import { getRetrieval } from "@/server/retrieval";
import type { GroundedRecord, OccupationRef, OccupationDetail } from "@/server/retrieval/contract";
import { assembleContextOrRefuse } from "@/server/retrieval/grounding";
import { callModel, GatewayError } from "@/server/gateway/openrouter";
import { isGatewayConfigured } from "@/server/config/env";
import {
  classifyIntent,
  occupationPhrase,
  detectLicensingQuestion,
  detectEducationCeiling,
  isDiscoveryStart,
  isTransferStart,
  isPlanStart,
  JOB_ZONE_EDUCATION,
} from "@/server/service/intent";
import { startDiscovery, advanceDiscovery } from "@/server/service/discovery";
import { startTransfer, advanceTransfer } from "@/server/service/transfer";
import { startPlan, advancePlan } from "@/server/service/plan";

// Service layer (board C). Orchestrates one closed-RAG turn: resolve → retrieve detail +
// wage → ground-or-refuse → (optionally) phrase with the model. Never answers from model
// knowledge: if nothing is retrieved, it refuses honestly (UC-6). If the model gateway is
// down/unconfigured, it still answers from the grounded records (C3 recover), never guesses.

const MENU: NextStep[] = [
  { action: "explore", label: "Explore a career" },
  { action: "requirements", label: "What it takes" },
  { action: "fit", label: "Find careers that fit me" },
  { action: "transfer", label: "Use my background" },
  { action: "plan", label: "Build a career plan" },
  { action: "settings", label: "Compare work settings" },
];

const SYSTEM_PROMPT = [
  "You are a career coach that answers ONLY from the grounded O*NET and BLS records provided",
  "in the context. Never use outside knowledge, the open web, or invent tasks, skills, pay, or",
  "requirements. If the context does not contain the answer, say you do not have it.",
  "Lead with a one-sentence bottom-line, then a few short, scannable points. Be concise and warm.",
].join(" ");

function refusal(bluf: string, detail: string, nextSteps: NextStep[] = MENU): ChatResponse {
  const sections: AnswerSection[] = detail ? [{ heading: "What I can do", body: detail }] : [];
  return { refused: true, bluf, sections, citations: [], nextSteps };
}

const FACET_HEADINGS: Record<string, string> = {
  task: "What they do",
  skill: "Top skills",
  knowledge: "Key knowledge",
  ability: "Key abilities",
  work_activity: "Main work activities",
  work_style: "Distinctive work styles",
  interest: "Interest profile (RIASEC)",
  work_context: "Work context",
  education: "Typical preparation",
  wage: "Typical pay",
  related: "Related careers",
};

/** Deterministic, fully-grounded rendering straight from the records (no model needed). */
function renderGrounded(
  occ: OccupationRef,
  records: GroundedRecord[],
  citations: Citation[],
): ChatResponse {
  const byFacet = new Map<string, string[]>();
  for (const r of records) {
    const list = byFacet.get(r.facet) ?? [];
    list.push(r.text);
    byFacet.set(r.facet, list);
  }
  const order = ["task", "skill", "knowledge", "ability", "work_activity", "education", "wage", "related"];
  const sections: AnswerSection[] = [];
  for (const facet of order) {
    const items = byFacet.get(facet);
    if (!items || items.length === 0) continue;
    sections.push({ heading: FACET_HEADINGS[facet] ?? facet, body: items.map((i) => `• ${i}`).join("\n") });
  }
  return {
    refused: false,
    bluf: `${occ.title} — grounded summary below.`,
    sections,
    citations,
    nextSteps: nextStepsFor(),
  };
}

function nextStepsFor(): NextStep[] {
  return [
    { action: "requirements", label: "What it takes" },
    { action: "pay", label: "Pay" },
    { action: "related", label: "Careers like this" },
  ];
}

/** Handle one user turn. Returns a structured, cited, closed-RAG response. */
export async function handleTurn(
  rawMessage: string,
  discovery?: DiscoveryState,
  transfer?: TransferState,
  plan?: PlanState,
): Promise<ChatResponse> {
  const message = rawMessage.trim();
  const retrieval = getRetrieval();

  if (!retrieval.isReady()) {
    return refusal(
      "My grounded career data isn't loaded for this deployment yet.",
      "Once the O*NET data is available I can explore careers, what it takes, pay, and plans — all cited.",
    );
  }

  // Guided journeys whose state travels on the wire (ADR-0009/0010/0011). Routed before occupation
  // resolution: they ask about the person/background, not a job title. An in-flight journey (state
  // echoed back) continues; otherwise a start phrase opens one. The transfer/plan past-title and
  // goal steps feed typed titles through advance*, so the in-flight state checks must come first.
  if (plan) return advancePlan(plan, message);
  if (transfer) return advanceTransfer(transfer, message);
  if (discovery) return advanceDiscovery(discovery, message);
  if (isPlanStart(message)) return startPlan();
  if (isTransferStart(message)) return startTransfer();
  if (isDiscoveryStart(message)) return startDiscovery();

  const resolved = await retrieval.resolveOccupation(occupationPhrase(message));

  if (resolved.kind === "none") {
    const closest = resolved.closest.map((c) => c.title).join(", ");
    return refusal(
      "I couldn't find that in O*NET.",
      closest ? `Closest matches I do have: ${closest}.` : "Try a job title, or pick a journey below.",
    );
  }

  if (resolved.kind === "many" || resolved.kind === "did_you_mean") {
    const lead =
      resolved.kind === "did_you_mean" ? "Did you mean one of these?" : "A few careers match — which one?";
    const chips: NextStep[] = resolved.candidates.map((c) => ({ action: `select`, label: c.title }));
    return {
      refused: false,
      bluf: lead,
      sections: [],
      citations: [],
      nextSteps: chips.length ? chips : MENU,
    };
  }

  // Single occupation resolved — route by intent (ADR-0005). Wage needs no occupation detail.
  const occ = resolved.occupation;
  const intent = classifyIntent(message);
  if (intent === "wage") return buildWage(occ);

  const detail = await retrieval.getOccupationDetail(occ, { topN: 5 });
  if (intent === "requirements") return buildRequirements(message, occ, detail);
  return buildExplore(message, occ, detail);
}

/** The O*NET occupation citation, kept visibly distinct from the BLS wage source (UC-7). */
function onetCitation(occ: OccupationRef): Citation {
  return { source: "ONET", label: "O*NET", occupationTitle: occ.title, onetSocCode: occ.onetSocCode };
}

function nextStepsForWage(): NextStep[] {
  return [
    { action: "explore", label: "What they do" },
    { action: "requirements", label: "What it takes" },
    { action: "related", label: "Careers like this" },
  ];
}

/**
 * UC-8: wages. BLUF median up front, ranges/percentiles on expand, the BLS OEWS source kept
 * visibly distinct from the O*NET occupation (UC-7). When OEWS has no annual median for the
 * occupation, it says so honestly and never estimates or invents a figure (UC-6).
 */
async function buildWage(occ: OccupationRef): Promise<ChatResponse> {
  const wage = await getRetrieval().getWageDetail(occ.socCode);
  const onet = onetCitation(occ);

  if (!wage) {
    return {
      refused: false,
      bluf: `I don't have a BLS wage figure for ${occ.title}.`,
      sections: [
        {
          heading: "No annual wage on file",
          body: `BLS OEWS doesn't publish an annual median wage that joins to ${occ.title} (O*NET-SOC ${occ.onetSocCode}). I won't estimate or invent one.`,
        },
      ],
      citations: [onet],
      nextSteps: nextStepsForWage(),
    };
  }

  const dollars = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
  const bluf = `Typical pay for ${occ.title}: about ${dollars(wage.annualMedian)}/year (median).`;

  const rangeLines: string[] = [];
  if (wage.annualPct10 != null && wage.annualPct90 != null) {
    rangeLines.push(`• ${dollars(wage.annualPct10)}–${dollars(wage.annualPct90)}/year (10th–90th percentile)`);
  }
  if (wage.annualMean != null) rangeLines.push(`• ${dollars(wage.annualMean)}/year (mean)`);
  if (wage.hourlyMedian != null) rangeLines.push(`• $${wage.hourlyMedian.toFixed(2)}/hour (median)`);

  const sections: AnswerSection[] = [];
  if (rangeLines.length) sections.push({ heading: "Pay range", body: rangeLines.join("\n") });
  sections.push({
    heading: "Source",
    body: `Wage: ${wage.citation.label}. Occupation: O*NET (${occ.onetSocCode}). Employment outlook and regional pay are out of scope.`,
  });

  // Rendered DETERMINISTICALLY, never phrased by the model (ADR-0006). Wage is a hard figure
  // and the one fact a user is most likely to want invented; letting the model reword the
  // headline risks a silent digit drift with no verification, so the exact grounded number
  // ships as-is. Dual citation, BLS first (the headline fact) then O*NET, kept distinct (UC-7).
  return {
    refused: false,
    bluf,
    sections,
    citations: [wage.citation, onet],
    nextSteps: nextStepsForWage(),
  };
}

/** UC-1: what the occupation involves — tasks/activities/skills + wage, BLUF + chunked. */
async function buildExplore(
  message: string,
  occ: OccupationRef,
  detail: OccupationDetail,
): Promise<ChatResponse> {
  const retrieval = getRetrieval();
  const wage = await retrieval.getWage(occ.socCode);
  const records: GroundedRecord[] = wage ? [...detail.records, wage] : detail.records;

  const grounded = assembleContextOrRefuse(records);
  if (!grounded.grounded) {
    return refusal(
      `I don't have grounded detail for ${occ.title} yet.`,
      "Try another career, or pick a journey below.",
    );
  }
  const deterministic = renderGrounded(occ, records, grounded.citations);
  return phraseOrGround(message, occ, grounded.context, grounded.citations, deterministic, nextStepsFor());
}

const REQUIREMENT_HEADINGS: Record<string, string> = {
  education: "Typical preparation",
  skill: "Core skills to build",
  knowledge: "Knowledge to build",
  ability: "Key abilities",
};

/**
 * UC-2: what it takes to enter the career — education/Job Zone + skills/knowledge/abilities,
 * with the two closed-RAG honesty forks: licensing (absent from O*NET) and a stated education
 * ceiling (compare Job Zones; offer lower-barrier related occupations when the target exceeds it).
 */
async function buildRequirements(
  message: string,
  occ: OccupationRef,
  detail: OccupationDetail,
): Promise<ChatResponse> {
  const wanted = new Set(["education", "skill", "knowledge", "ability"]);
  const reqRecords = detail.records.filter((r) => wanted.has(r.facet));

  const grounded = assembleContextOrRefuse(reqRecords);
  if (!grounded.grounded) {
    return refusal(
      `I don't have grounded requirements for ${occ.title} yet.`,
      "Try another career, or pick a journey below.",
    );
  }

  const byFacet = new Map<string, string[]>();
  for (const r of reqRecords) {
    const list = byFacet.get(r.facet) ?? [];
    list.push(r.text);
    byFacet.set(r.facet, list);
  }
  const sections: AnswerSection[] = [];
  for (const facet of ["education", "skill", "knowledge", "ability"]) {
    const items = byFacet.get(facet);
    if (!items || items.length === 0) continue;
    sections.push({
      heading: REQUIREMENT_HEADINGS[facet] ?? facet,
      body: items.map((i) => `• ${i}`).join("\n"),
    });
  }

  const notes = requirementNotes(message, detail);
  for (const note of notes) sections.push({ heading: "Honest note", body: note });

  const deterministic: ChatResponse = {
    refused: false,
    bluf: `What it takes to become ${occ.title}:`,
    sections,
    citations: grounded.citations,
    nextSteps: [
      { action: "explore", label: "What they do" },
      { action: "pay", label: "Pay" },
      { action: "related", label: "Careers like this" },
    ],
  };

  // Fold the honesty notes into the model context so phrasing keeps them (never invents a license).
  const context = notes.length
    ? `${grounded.context}\n\nHonesty notes (preserve these; do not contradict or drop them):\n${notes
        .map((n) => `- ${n}`)
        .join("\n")}`
    : grounded.context;
  return phraseOrGround(message, occ, context, grounded.citations, deterministic, deterministic.nextSteps);
}

/** The UC-2 honesty forks as grounded notes: licensing absence and a stated education ceiling. */
function requirementNotes(message: string, detail: OccupationDetail): string[] {
  const notes: string[] = [];

  if (detectLicensingQuestion(message)) {
    notes.push(
      `O*NET doesn't track licenses or certifications, so I can't confirm specific licensing for ${detail.occupation.title}. I won't invent one — the typical education is listed above.`,
    );
  }

  const ceiling = detectEducationCeiling(message);
  if (ceiling && detail.jobZone != null) {
    if (ceiling.jobZone >= detail.jobZone) {
      notes.push(
        `${ceiling.phrase} meets the typical preparation (Job Zone ${detail.jobZone}) for ${detail.occupation.title}.`,
      );
    } else {
      const target = JOB_ZONE_EDUCATION[detail.jobZone] ?? `Job Zone ${detail.jobZone}`;
      const lower = detail.related
        .filter((r) => r.jobZone != null && r.jobZone <= ceiling.jobZone)
        .map((r) => `${r.occupation.title} (${r.jobZoneName ?? `Job Zone ${r.jobZone}`})`);
      const alt = lower.length
        ? `Related careers that fit ${ceiling.phrase}: ${lower.join("; ")}.`
        : `The related careers O*NET lists for it also need more than ${ceiling.phrase}, so I won't pretend there's an easy lower-barrier match.`;
      notes.push(
        `${detail.occupation.title} typically needs ${target}, which is more than ${ceiling.phrase}. ${alt}`,
      );
    }
  }

  return notes;
}

/** Phrase the grounded context with the model, or return the deterministic grounded answer (C3). */
async function phraseOrGround(
  message: string,
  occ: OccupationRef,
  context: string,
  citations: Citation[],
  deterministic: ChatResponse,
  nextSteps: NextStep[],
): Promise<ChatResponse> {
  if (!isGatewayConfigured()) return deterministic;

  try {
    const user = `User asked: "${message}"\n\nGrounded records for ${occ.title} (O*NET-SOC ${occ.onetSocCode}):\n${context}\n\nAnswer the user using ONLY these records.`;
    const text = await callModel({ system: SYSTEM_PROMPT, user });
    const [first, ...rest] = text.split("\n").filter((l) => l.trim().length > 0);
    const sections: AnswerSection[] = rest.length
      ? [{ heading: "Details", body: rest.join("\n") }]
      : deterministic.sections;
    return { refused: false, bluf: first ?? deterministic.bluf, sections, citations, nextSteps };
  } catch (err) {
    // C3: recover — the model is optional phrasing; the grounded facts still answer the user.
    if (err instanceof GatewayError) {
      return {
        ...deterministic,
        sections: [
          { heading: "Note", body: "Showing grounded O*NET facts directly (AI phrasing was unavailable)." },
          ...deterministic.sections,
        ],
      };
    }
    throw err;
  }
}
