import "server-only";
import type { Citation } from "@/shared/types";
import type { GroundedRecord } from "./contract";

// The grounding guardrail (board B6). Closed-RAG discipline: the prompt is assembled ONLY
// from retrieved records. If there are no records, we refuse — the LLM is never asked to
// answer from its own knowledge or the open web.

export type Grounded =
  | { grounded: true; context: string; citations: Citation[] }
  | { grounded: false };

/** Assemble model context from retrieved records, or signal a refusal when there are none. */
export function assembleContextOrRefuse(records: GroundedRecord[]): Grounded {
  if (records.length === 0) {
    return { grounded: false };
  }

  const context = records.map((r) => `- [${r.facet}] ${r.text}`).join("\n");

  // De-duplicate citations by source + occupation, preserving order.
  const seen = new Set<string>();
  const citations: Citation[] = [];
  for (const r of records) {
    const key = `${r.citation.source}|${r.citation.onetSocCode ?? r.citation.label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    citations.push(r.citation);
  }

  return { grounded: true, context, citations };
}
