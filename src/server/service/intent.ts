import "server-only";

// Deterministic intent routing for the closed-RAG service (ADR-0005). Pure functions: no model,
// no network, fully unit-testable. The LLM only phrases an already-routed, already-grounded
// answer — it never decides the route.

export type Intent = "explore" | "requirements" | "wage";

// Signals that the user is asking "what does it take to enter this career" (UC-2) rather than
// "what does this occupation involve" (UC-1). Coarse on purpose; misses degrade to "explore",
// which still cites real data and offers a "what it takes" chip.
const REQUIREMENT_SIGNALS = [
  "what does it take",
  "what it takes",
  "how do i become",
  "how do you become",
  "how to become",
  "become a ",
  "become an ",
  "get into",
  "break into",
  "requirement",
  "qualification",
  "qualify",
  "do i need",
  "what do i need",
  "education",
  "degree",
  "schooling",
  "licens",
  "licenc",
  "certif",
  "credential",
];

// Signals that the user is asking about pay (UC-8). Word-boundary matched so "make" never
// mis-fires on "makeup artist"; "how much" covers the "what does a nurse make" phrasing.
// "compensation" and "income" are deliberately EXCLUDED: they are O*NET occupation-title words
// ("Compensation and Benefits Managers", "income tax preparers"), so using them as wage signals
// would misroute and mangle questions about those very occupations.
const WAGE_SIGNALS = /\b(how much|pay|salary|salaries|wage|wages|earns?|earning|earnings|paid)\b/;

// Requirements (UC-2) takes precedence over wage (UC-8) over explore (UC-1). A misroute degrades
// to a still-grounded, still-cited answer that offers the other journeys as chips.
export function classifyIntent(message: string): Intent {
  const m = message.toLowerCase();
  if (REQUIREMENT_SIGNALS.some((s) => m.includes(s))) return "requirements";
  if (WAGE_SIGNALS.test(m)) return "wage";
  return "explore";
}

// Signals that the user wants the app to lead a discovery intake about the PERSON, not a specific
// occupation (UC-3). "start over" re-enters the intake from a finished shortlist's chip. Matched by
// word boundary so none mis-fires inside an occupation question.
// "right for me"/"suits me" are deliberately NOT here: "Is a registered nurse right for me?"
// names an occupation and must resolve to it, not launch a generic interview.
const DISCOVERY_START =
  /\b(careers that fit|find (me )?a fit|find careers that fit|help me (find|figure)|figure out what|don'?t know what|not sure what|where do i (start|begin)|start over)\b/;

/** True when the message asks the app to lead the UC-3 app-led discovery intake. */
export function isDiscoveryStart(message: string): boolean {
  return DISCOVERY_START.test(message.toLowerCase());
}

// Signals that the user wants the UC-4 transfer journey — "where does my background carry over".
// "Use my background" is the opening-menu and results-chip label, so it must match here. Kept
// disjoint from DISCOVERY_START and from occupation questions (no bare "background" alone).
const TRANSFER_START =
  /\b(use (my|the) background|careers my background|background (i already have|transfers)|where (my|do my) skills (transfer|carry)|transfer my skills|skills transfer to|switch careers|change careers|career change|changing careers|change direction)\b/;

/** True when the message asks the app to lead the UC-4 background-transfer journey. */
export function isTransferStart(message: string): boolean {
  return TRANSFER_START.test(message.toLowerCase());
}

// Signals that the user wants the UC-9 career-plan journey — "build a plan from my background to a
// goal". "Build a career plan" is the opening-menu and results-chip label, so it must match here.
// Kept disjoint from DISCOVERY_START and TRANSFER_START (and checked after both in chat-service).
const PLAN_START =
  /\b(build (me )?(a )?career plan|build (me )?a plan|career plan|make (me )?a (career )?plan|map (out )?(a|my) (career )?(plan|path)|plan my (career|path))\b/;

/** True when the message asks the app to lead the UC-9 career-plan journey. */
export function isPlanStart(message: string): boolean {
  return PLAN_START.test(message.toLowerCase());
}

/**
 * Reduce a natural-language question to the occupation phrase the resolver should match, so an
 * embedded title ("what does it take to become a registered nurse") resolves like the bare title.
 * Degrades to the original message when stripping would empty it (then the resolver decides).
 */
export function occupationPhrase(message: string): string {
  let m = ` ${message.toLowerCase()} `;
  // Drop a trailing clause that states the user's situation rather than the occupation:
  // "... if I only have a high school diploma", "... without a college degree", "... with a GED".
  m = m.replace(/\b(if|with|without|but|only)\b[^?]*$/s, " ");
  // Keep what follows a "become/be/into/about a(n) ___" pivot, if present.
  const pivot = m.match(/\b(?:become|be|into|about)\s+(?:a|an|the)?\s*([a-z0-9 ,'/-]+)$/s);
  if (pivot && pivot[1]) m = ` ${pivot[1]} `;
  // Strip question lead-ins and requirement words.
  m = m.replace(
    /\b(what does it take|what it takes|what do i need|how do i|how do you|how to|tell me about|how much(?: does| do| is| are| can| will)?|what'?s the|what'?s|what does|what is|what are|explore|requirements?|qualifications?|to enter|to get into|do i need)\b/g,
    " ",
  );
  // Strip wage lead-ins and nouns so a pay question resolves to the bare title (UC-8).
  m = m.replace(/\bhow much\b/g, " ");
  m = m.replace(/\b(pay|salary|salaries|wage|wages|earns?|earning|earnings|paid)\b/g, " ");
  // Strip trailing explore verbs ("... do", "... involve").
  m = m.replace(/\b(do|does|involve|involves|mean|means|entail|entails|make|makes|pay|pays)\b\s*$/g, " ");
  // Strip bare articles/fillers.
  m = m.replace(/\b(a|an|the|to|for|as|of)\b/g, " ");
  m = m.replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  return m || message.toLowerCase().trim();
}

/** True when the user asks about licensing/certification — which O*NET does not track (UC-2). */
export function detectLicensingQuestion(message: string): boolean {
  const m = message.toLowerCase();
  return ["licens", "licenc", "certif", "credential", "board exam", "registration"].some((s) =>
    m.includes(s),
  );
}

// O*NET's own Job Zone education levels (1–5), from the published O*NET Job Zone definitions.
// Documented O*NET data, not invented.
export const JOB_ZONE_EDUCATION: Record<number, string> = {
  1: "little or no preparation — usually no formal credential required",
  2: "some preparation — typically a high school diploma",
  3: "medium preparation — often a vocational certificate or associate degree",
  4: "considerable preparation — typically a bachelor's degree",
  5: "extensive preparation — typically a graduate or professional degree",
};

export interface EducationCeiling {
  /** The highest Job Zone this education level reaches. */
  jobZone: number;
  /** Human phrase for the ceiling, used in the honest reply. */
  phrase: string;
}

/** Detect a stated education ceiling in the message, mapped to a max Job Zone (UC-2). */
export function detectEducationCeiling(message: string): EducationCeiling | null {
  const m = message.toLowerCase();
  if (/\b(ph\.?d|doctorate|doctoral|graduate degree|master'?s)\b/.test(m)) {
    return { jobZone: 5, phrase: "a graduate degree" };
  }
  if (/\b(bachelor'?s|undergraduate degree|four-year degree|college degree)\b/.test(m)) {
    return { jobZone: 4, phrase: "a bachelor's degree" };
  }
  if (/\b(associate'?s|associate degree|two-year degree|vocational|trade school|certificate)\b/.test(m)) {
    return { jobZone: 3, phrase: "an associate degree or vocational training" };
  }
  if (/\b(high school|highschool|hs diploma|ged|no degree|without a degree|no college)\b/.test(m)) {
    return { jobZone: 2, phrase: "a high school diploma" };
  }
  return null;
}
