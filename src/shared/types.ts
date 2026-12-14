// Wire types shared between the service layer and the UI. No server-only imports here,
// so the client bundle can import these without pulling in secrets or the retrieval index.

/** The three grounded sources. Citations keep them visibly distinct (UC-7). */
export type Source = "ONET" | "BLS_OEWS" | "SPF";

/** A single visible source citation attached to an answer or an item (UC-7). */
export interface Citation {
  source: Source;
  /** Human-readable label, e.g. "O*NET" or "BLS OEWS 2025". */
  label: string;
  /** Occupation title the fact came from, when applicable. */
  occupationTitle?: string;
  /** O*NET-SOC code, when applicable. */
  onetSocCode?: string;
  /** Data year, for BLS OEWS. */
  year?: string;
}

/** A tappable next step the app proposes after every answer (interaction principle 1). */
export interface NextStep {
  /** Stable id of the journey/action this chip starts. */
  action: string;
  /** Button label shown to the user. */
  label: string;
}

/** One expandable section of a chunked, progressively-disclosed answer (principle 2). */
export interface AnswerSection {
  heading: string;
  body: string;
}

/** The structured response the service layer returns — never one text blob (C2). */
export interface ChatResponse {
  /** True when the app honestly declined (out of scope / no grounded data) — UC-6. */
  refused: boolean;
  /** Bottom-line-up-front one-liner (principle 2). */
  bluf: string;
  /** Chunked detail sections, shown progressively. */
  sections: AnswerSection[];
  /** Per-answer source citations (UC-7). Empty on a pure refusal. */
  citations: Citation[];
  /** Proposed next taps — always present so there is an obvious next step. */
  nextSteps: NextStep[];
  /** Present on a guided-discovery turn: the state the client must echo back (UC-3). */
  discovery?: DiscoveryState;
  /** Present on a transfer-journey turn: the state the client must echo back (UC-4). */
  transfer?: TransferState;
  /** Present on a plan-journey turn: the state the client must echo back (UC-9). */
  plan?: PlanState;
  /** Tappable intake options for a guided turn (choices, never a blank prompt) — UC-3/UC-4. */
  choices?: DiscoveryChoice[];
  /**
   * True when this turn also accepts a typed answer (not only tappable choices): the transfer
   * past-title step and the plan goal step. The UI then echoes the journey state with typed input,
   * so the free-text answer continues the journey instead of starting a fresh query (UC-4/UC-9).
   */
  acceptsText?: boolean;
  /**
   * Present when the app just showed a shortlist (one-title-many / did-you-mean): the candidates,
   * carried so a positional follow-up ("the second one") resolves against them without re-asking
   * (UC-5). The client echoes it back; the server re-validates it, so an edited copy only changes
   * the user's own result.
   */
  clarify?: ClarifyState;
}

// ---- Guided clarification context (UC-5) ----

/** One client-safe shortlist candidate, carried for a UC-5 positional follow-up. */
export interface ShortlistItem {
  title: string;
  onetSocCode: string;
}

/** The shortlist the app just showed, carried on the wire so "the second one" resolves (UC-5). */
export interface ClarifyState {
  shortlist: ShortlistItem[];
}

// ---- App-led discovery (UC-3) ----
// A stateless guided intake: the server returns the next question with tappable choices plus the
// state so far, and the client echoes that state back with the chosen answer. No server-side
// session store, so the architecture stays stateless and the state is transient by construction
// (privacy NFR: nothing persisted). The server re-validates every answer against the step's
// allowed choices, so an edited wire state only changes the user's own result — no trust boundary.

/** Where the guided intake is in its flow. */
export type DiscoveryStep =
  | "interests"
  | "resolveInterest"
  | "workStyles"
  | "abilities"
  | "reflect"
  | "narrowSkills";

/** The worker-characteristics picture built so far, in canonical O*NET element names. */
export interface DiscoveryProfile {
  interests: string[];
  workStyles: string[];
  abilities: string[];
  skills: string[];
}

/** The snapshot the client echoes back each turn (state-on-the-wire). */
export interface DiscoveryState {
  step: DiscoveryStep;
  profile: DiscoveryProfile;
  /** Set once the shortlist has already been narrowed, so narrowing can't loop. */
  narrowed?: boolean;
  /** The two conflicting interests to choose between, during resolveInterest. */
  conflict?: [string, string];
}

/** One tappable intake option — never a blank prompt (UC-3 interaction principle). */
export interface DiscoveryChoice {
  /** Canonical O*NET element name, or a control token (e.g. "__continue__", "__idk__"). */
  value: string;
  /** Friendly label shown on the button. */
  label: string;
}

// ---- App-led background transfer (UC-4) ----
// A second stateless journey, parallel to discovery (ADR-0010). It captures a background three
// ways — a prior industry (SPF-seeded, confirm/edit), a past job title (resolved → fromSocCode),
// or plain-language skill cards — then maps it to O*NET and finds where it transfers, each cited.
// Like discovery, the state travels on the wire and is re-validated server-side every turn.

/** Where the transfer journey is in its flow. */
export type TransferStep =
  | "path"
  | "industry"
  | "editSkills"
  | "role"
  | "resolveRole"
  | "skillCards";

/** Which background the user chose to describe. */
export type TransferPath = "industry" | "role" | "skills";

/** One occupation candidate carried through a UC-5 clarification on the past-title path. */
export interface TransferCandidate {
  socCode: string;
  title: string;
}

/** The snapshot the client echoes back each turn (state-on-the-wire). */
export interface TransferState {
  step: TransferStep;
  path?: TransferPath;
  /** The industry slug chosen (industry path). */
  industrySlug?: string;
  /** The SPF seed being confirmed/edited (industry path); pruned as the user removes skills. */
  keptSkills: string[];
  /** Plain-language skill cards accumulated (skills path). */
  pickedSkills: string[];
  /** Occupation candidates to disambiguate (past-title path, resolveRole step). */
  candidates?: TransferCandidate[];
}

// ---- App-led career plan (UC-9) ----
// A third stateless journey (ADR-0011). It reuses the UC-4 background capture (a shared
// background-intake), then captures a goal — a target occupation, or an embedded UC-3 discovery when
// the user has none — and renders a grounded, transfer-first plan. State travels on the wire and is
// re-validated server-side every turn, like discovery and transfer.

/** Where the plan journey is in its flow. */
export type PlanPhase = "capture" | "goal" | "discoverGoal" | "resolveTarget";

/** A wire-safe background (plain arrays), structurally the retrieval `Background`. */
export interface PlanBackground {
  skills?: string[];
  abilities?: string[];
  knowledge?: string[];
  /** O*NET-SOC code of a past occupation to seed from (role path). */
  fromSocCode?: string;
}

/** The snapshot the client echoes back each plan turn (state-on-the-wire). */
export interface PlanState {
  phase: PlanPhase;
  /** The shared background-capture sub-state, during the "capture" phase (same shape as UC-4). */
  capture?: TransferState;
  /** The captured background, carried once capture completes (goal / discoverGoal / resolveTarget). */
  background?: PlanBackground;
  /** Human description of the background, for the plan BLUFs. */
  bgDescription?: string;
  /** Title of the past occupation the background came from (role path). */
  sourceTitle?: string;
  /** The embedded UC-3 discovery sub-state, during the "discoverGoal" phase (goal-unknown fork). */
  discovery?: DiscoveryState;
  /** Target candidates to disambiguate (goal path, resolveTarget step). */
  candidates?: TransferCandidate[];
  /** A schooling ceiling the user stated with the goal, carried so the plan can stay honest (UC-2). */
  goalCeiling?: { jobZone: number; phrase: string };
}

/** The request body the chat API accepts. */
export interface ChatRequest {
  message: string;
  /** Present while a guided-discovery intake is in flight (UC-3); echoed from the last response. */
  discovery?: DiscoveryState;
  /** Present while a transfer journey is in flight (UC-4); echoed from the last response. */
  transfer?: TransferState;
  /** Present while a plan journey is in flight (UC-9); echoed from the last response. */
  plan?: PlanState;
  /** Present after a shortlist, so a positional follow-up ("the second one") resolves (UC-5). */
  clarify?: ClarifyState;
}
