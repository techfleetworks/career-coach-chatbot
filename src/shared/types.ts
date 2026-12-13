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
}

/** The request body the chat API accepts. */
export interface ChatRequest {
  message: string;
}
