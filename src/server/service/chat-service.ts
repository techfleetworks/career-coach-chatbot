import "server-only";
import type { ChatResponse, Citation, NextStep, AnswerSection } from "@/shared/types";
import { getRetrieval } from "@/server/retrieval";
import type { GroundedRecord, OccupationRef } from "@/server/retrieval/contract";
import { assembleContextOrRefuse } from "@/server/retrieval/grounding";
import { callModel, GatewayError } from "@/server/gateway/openrouter";
import { isGatewayConfigured } from "@/server/config/env";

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
  description: string,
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
    bluf: `${occ.title}: ${description.split(". ")[0]}.`,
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
export async function handleTurn(rawMessage: string): Promise<ChatResponse> {
  const message = rawMessage.trim();
  const retrieval = getRetrieval();

  if (!retrieval.isReady()) {
    return refusal(
      "My grounded career data isn't loaded for this deployment yet.",
      "Once the O*NET data is available I can explore careers, what it takes, pay, and plans — all cited.",
    );
  }

  const resolved = await retrieval.resolveOccupation(message);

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

  // Single occupation resolved — pull grounded detail + wage.
  const occ = resolved.occupation;
  const detail = await retrieval.getOccupationDetail(occ, { topN: 5 });
  const wage = await retrieval.getWage(occ.socCode);
  const records: GroundedRecord[] = wage ? [...detail.records, wage] : detail.records;

  const grounded = assembleContextOrRefuse(records);
  if (!grounded.grounded) {
    return refusal(
      `I don't have grounded detail for ${occ.title} yet.`,
      "Try another career, or pick a journey below.",
    );
  }

  const description =
    detail.records.find((r) => r.facet === "task")?.text ?? `the work of ${occ.title}`;
  const deterministic = renderGrounded(occ, occ.title, records, grounded.citations);
  // Keep the BLUF honest: derive it from a core task rather than inventing a summary.
  deterministic.bluf = `${occ.title} — grounded summary below.`;
  void description;

  if (!isGatewayConfigured()) {
    return deterministic;
  }

  try {
    const user = `User asked: "${message}"\n\nGrounded records for ${occ.title} (O*NET-SOC ${occ.onetSocCode}):\n${grounded.context}\n\nAnswer the user about this occupation using ONLY these records.`;
    const text = await callModel({ system: SYSTEM_PROMPT, user });
    const [first, ...rest] = text.split("\n").filter((l) => l.trim().length > 0);
    const sections: AnswerSection[] = rest.length
      ? [{ heading: "Details", body: rest.join("\n") }]
      : deterministic.sections;
    return {
      refused: false,
      bluf: first ?? deterministic.bluf,
      sections,
      citations: grounded.citations,
      nextSteps: nextStepsFor(),
    };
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
