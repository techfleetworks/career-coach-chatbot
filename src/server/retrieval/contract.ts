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

/**
 * A worker-characteristics profile for app-led discovery (B4/UC-3). All fields optional; more
 * fields narrow the match. Names are O*NET element names ("Social", "Active Listening") that the
 * intake journey (E1) maps its tappable choices to. Deferred: SPF-industry seeding (needs SPF in
 * the projection, ticket A4).
 */
export interface WorkerProfile {
  /** RIASEC interest names. An occupation matches when the interest is among its strongest. */
  interests?: string[];
  workStyles?: string[];
  abilities?: string[];
  skills?: string[];
  /** Education ceiling: exclude occupations needing more than this O*NET Job Zone (1–5). */
  jobZoneMax?: number;
}

/** One occupation matched to a profile, with the characteristics that matched (the "why it fits"). */
export interface ProfileMatch {
  occupation: OccupationRef;
  jobZone: number | null;
  jobZoneName: string | null;
  /** The profile characteristics this occupation matched — shown to the user as "why it fits you". */
  matched: string[];
  score: number;
  citation: Citation;
}

/**
 * A background to find transferable careers from (B4/UC-4). Either explicit characteristics, or
 * seed from an occupation the person already has via `fromSocCode` (its own important
 * skills/abilities/knowledge become the background).
 */
export interface Background {
  skills?: string[];
  abilities?: string[];
  knowledge?: string[];
  /** O*NET-SOC code of an occupation to seed the background from (e.g. "29-1141.00"). */
  fromSocCode?: string;
}

/** An SPF job industry the user can pick as a background (UC-4 industry path). */
export interface IndustryRef {
  slug: string;
  name: string;
}

/**
 * The SPF transferable skills an industry seeds, for the user to confirm or edit before mapping
 * (UC-4). The skills are SPF vocabulary (not O*NET); `mapToBackground` translates the kept ones.
 */
export interface IndustrySeed {
  industry: IndustryRef;
  /** SPF transferable skills (technical + interpersonal), deduped, order preserved. */
  skills: string[];
  /** The SPF citation these seeded skills carry (UC-7), kept distinct from O*NET/BLS. */
  citation: Citation;
}

/**
 * One SPF company type (operating model) — In-house, Agency, Freelance & Consulting, Startup — with
 * its key deliverables and stakeholders, for the work-settings journey (UC-10). SPF-cited, kept
 * distinct from O*NET/BLS (UC-7). These describe company TYPES, never a specific employer, and carry
 * no subjective culture claim (D-8 / Work-Environment spike).
 */
export interface CompanyType {
  slug: string;
  name: string;
  /** What this operating model typically produces (SPF). */
  keyDeliverables: string[];
  /** Who you typically work with in this model (SPF). */
  stakeholders: string[];
  /** The SPF citation these facts carry (UC-7), kept distinct from O*NET/BLS. */
  citation: Citation;
}

/** One occupation that shares characteristics with a background — a transferable move (UC-4). */
export interface TransferMatch {
  occupation: OccupationRef;
  /** The shared skills/abilities/knowledge that transfer — named for the user. */
  shared: string[];
  score: number;
  /** True when it is in a different SOC major group — a non-obvious cross-field transfer. */
  crossField: boolean;
  citation: Citation;
}

/** One occupation that bridges a background and a target: it shares skills with both (UC-9). */
export interface SteppingStone {
  occupation: OccupationRef;
  /** Elements this stone shares with the user's background. */
  sharedWithYou: string[];
  /** Elements this stone shares with the target occupation. */
  sharedWithTarget: string[];
  citation: Citation;
}

/**
 * A grounded career plan from a background to a target occupation (B4/UC-9). Every field is derived
 * from O*NET records — `transfers`/`gap` are the set intersection/difference of the two occupations'
 * important elements, stepping stones share elements with both. Nothing is invented; the service
 * renders it transfer-first and cites each part (UC-7). `related*` feed the UC-2 education-ceiling
 * honesty (lower-barrier alternatives) when the user states a schooling limit.
 */
export interface CareerPlan {
  target: OccupationRef;
  targetJobZone: number | null;
  targetJobZoneName: string | null;
  /** Target's important elements the background already has — the "what transfers" lead. */
  transfers: string[];
  /** Target's important elements the background does not have yet — the gap to build. */
  gap: string[];
  /** The target's core tasks (where you're going). */
  targetTasks: string[];
  steppingStones: SteppingStone[];
  /** The target's related occupations with Job Zones, for lower-barrier alternatives (UC-2). */
  relatedTargets: RelatedOccupation[];
  /** When the background came from a past occupation (role path): its title and O*NET citation. */
  sourceTitle?: string;
  sourceCitation?: Citation;
  targetCitation: Citation;
}

/**
 * Match outcome with the signals the discovery journey (Epic E) uses: `ok` ranks a 3–5 shortlist;
 * `too_many` means the input was too broad to discriminate (narrow it); `zero` means nothing
 * matched and names the filters that could be relaxed.
 */
export type MatchResult<T> =
  | { kind: "ok"; matches: T[] }
  | { kind: "too_many"; matches: T[]; total: number }
  | { kind: "zero"; relaxable: string[] };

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
  /** Rank occupations by overlap with a worker-characteristics profile (B4/UC-3). */
  matchByProfile(profile: WorkerProfile): Promise<MatchResult<ProfileMatch>>;
  /** Find occupations that share skills/abilities/knowledge with a background (B4/UC-4). */
  findTransferable(background: Background): Promise<MatchResult<TransferMatch>>;
  /**
   * Build a grounded career plan from a background to a target occupation (B4/UC-9): what transfers,
   * the gap, stepping-stone occupations, and the target's tasks/preparation — all from O*NET.
   * Returns null when the target SOC is not in the projection (the journey recovers honestly).
   */
  buildPlan(background: Background, targetSoc: string): Promise<CareerPlan | null>;
  /** The SPF job industries a user can pick as a background (UC-4 industry path). */
  listIndustries(): IndustryRef[];
  /** The SPF transferable-skill seed for one industry, SPF-cited; null if unknown (UC-4). */
  getIndustrySeed(slug: string): IndustrySeed | null;
  /** The SPF company types (operating models) for the work-settings journey (UC-10). SPF-cited. */
  companyTypes(): CompanyType[];
  /**
   * Translate SPF/plain-language skill phrases to an O*NET `Background` via the committed
   * crosswalk (ADR-0010) — a deterministic translation, not a grounded fact. Phrases with no
   * O*NET equivalent in the projection are dropped, so an all-unmapped input yields an empty
   * background (and `findTransferable` then returns an honest zero).
   */
  mapToBackground(phrases: string[]): Background;
  /** Whether a usable index is loaded. When false, the app refuses honestly (closed-RAG). */
  isReady(): boolean;
}
