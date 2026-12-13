import "server-only";
import type { Citation } from "@/shared/types";

// The MCP retrieval tool contract (board Epic B1). Every tool returns structured RECORDS
// plus source provenance — never prose. The service layer assembles prompts only from what
// these tools return (closed-RAG, ADR-0001/0003). The same contract is exposed in-process
// on Vercel and, for parity, as a standalone MCP server (ADR-0004).

/** A resolved occupation reference carried through to citations (UC-7). */
export interface OccupationRef {
  title: string;
  /** O*NET-SOC code, e.g. "29-1141.00". */
  onetSocCode: string;
  /** Plain SOC code (first 7 chars), used to join BLS wages. */
  socCode: string;
}

/** Outcome of resolving a user phrase to occupation(s) — B2. */
export type ResolveResult =
  | { kind: "one"; occupation: OccupationRef }
  | { kind: "many"; candidates: OccupationRef[] }
  | { kind: "did_you_mean"; candidates: OccupationRef[] }
  | { kind: "none"; closest: OccupationRef[] };

/** A named, cited fact pulled from the graph. The unit the grounding guard assembles. */
export interface GroundedRecord {
  /** e.g. "task", "skill", "knowledge", "education", "wage", "company_type". */
  facet: string;
  /** Plain-language content of the record. */
  text: string;
  /** The citation this single record carries. */
  citation: Citation;
}

/** A related occupation carried with its education level, for lower-barrier suggestions (UC-2). */
export interface RelatedOccupation {
  occupation: OccupationRef;
  /** O*NET Job Zone 1–5 (education/preparation level), or null if the graph has none. */
  jobZone: number | null;
  jobZoneName: string | null;
}

/** Structured wage facts from BLS OEWS for one occupation (B5, UC-8). Never estimated. */
export interface WageDetail {
  /** Annual median wage (the BLUF figure). Always present — null means no usable row. */
  annualMedian: number;
  annualMean: number | null;
  /** 10th and 90th percentile annual wages, for the range shown on expand. */
  annualPct10: number | null;
  annualPct90: number | null;
  hourlyMedian: number | null;
  /** OEWS release year, shown in the citation. */
  year: string;
  /** The BLS OEWS source row's occupation title (may differ from the O*NET title). */
  sourceTitle: string;
  /** The BLS OEWS citation these figures carry, kept distinct from O*NET (UC-7). */
  citation: Citation;
}

/** One occupation's detail facets, chunk-ready (top-N + full) — B3. */
export interface OccupationDetail {
  occupation: OccupationRef;
  /** O*NET Job Zone 1–5 for education-ceiling decisions (UC-2); null if absent. */
  jobZone: number | null;
  jobZoneName: string | null;
  records: GroundedRecord[];
  /** Related occupations with their Job Zones, for lower-barrier alternatives (UC-2/UC-6). */
  related: RelatedOccupation[];
}

/** The read-only retrieval surface. Implemented in-process over the generated index. */
export interface RetrievalTools {
  /** Resolve a phrase to occupation(s): exact / synonym / fuzzy / none (B2). */
  resolveOccupation(phrase: string): Promise<ResolveResult>;
  /** Pull an occupation's facets (B3). `topN` supports progressive disclosure. */
  getOccupationDetail(
    occupation: OccupationRef,
    opts?: { facets?: string[]; topN?: number },
  ): Promise<OccupationDetail>;
  /** One-line median wage by SOC from BLS OEWS; null when there is no row (B5, never estimates). */
  getWage(socCode: string): Promise<GroundedRecord | null>;
  /** Structured wage facts (median + range) by SOC; null when there is no usable row (UC-8). */
  getWageDetail(socCode: string): Promise<WageDetail | null>;
  /** Whether a usable index is loaded. When false, the app refuses honestly (closed-RAG). */
  isReady(): boolean;
}
