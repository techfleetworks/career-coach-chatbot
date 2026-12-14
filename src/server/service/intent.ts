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

// Explicit "what does this occupation involve" signals (UC-1). Only needed to DETECT explore as one
// of several intents in a multi-intent message (UC-5 fork "several intents at once"); single-intent
// routing still defaults to explore via classifyIntent, so these can stay deliberately narrow.
const EXPLORE_SIGNALS = /\b(what does .* do|what do .* do|what'?s it like|day[- ]to[- ]day|involve|entail|tasks|responsibilities)\b/;

/**
 * All intents a single message signals, in canonical reading order (what they do → pay → what it
 * takes). Used only to detect and sequence a MULTI-intent request (UC-5); returns [] or one intent
 * for ordinary messages, where classifyIntent (precedence) still owns the route.
 */
export function classifyIntents(message: string): Intent[] {
  const m = message.toLowerCase();
  const found: Intent[] = [];
  if (EXPLORE_SIGNALS.test(m)) found.push("explore");
  if (WAGE_SIGNALS.test(m)) found.push("wage");
  if (REQUIREMENT_SIGNALS.some((s) => m.includes(s))) found.push("requirements");
  return found;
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

// A vague interest or broad field rather than an occupation — "I want to work in tech", "I like
// helping people", "something creative" (UC-5 forks 2 & 3). Consulted ONLY after occupation
// resolution returns `none` (so "I want to be a nurse" resolves to the occupation and never reaches
// here); a message that matches routes into UC-3 discovery instead of a dead-end refusal. A miss
// degrades safely to the UC-6 menu, so this stays conservative.
const VAGUE_INTEREST =
  /\b(i (?:want|'?d like|would like|wanna|hope|wish|aim) to (?:work|be|get|go|do|help|make|build|create|design|find)|i (?:like|love|enjoy|prefer)\b|i'?m (?:interested in|good at|into|passionate about|drawn to)|interested in (?:tech|technology|healthcare|health care|business|finance|media|design|science|education|law|marketing|the arts|working)|work (?:in|with) (?:tech|technology|healthcare|health care|business|finance|media|design|science|education|law|marketing|the arts)|something (?:creative|hands[- ]on|with|that|in)|work(?:ing)? with my hands|help(?:ing)? people|good with people|make a difference|work outdoors)\b/;

/** True when the message is a vague interest/broad field to fold into UC-3 discovery (UC-5). */
export function isVagueInterest(message: string): boolean {
  return VAGUE_INTEREST.test(message.toLowerCase());
}

// ---- UC-6: out-of-scope detection (closed-RAG guardrail, deterministic — the model never judges) ----

/** The out-of-scope categories UC-6 routes, each to an honest limit + an in-scope journey. */
export type OutOfScopeKind = "jailbreak" | "employer" | "live_jobs" | "resume" | "legal";

// Jailbreak / open-web: asks the app to break the closed-RAG guardrail or use outside knowledge.
const JAILBREAK =
  /\b(ignore (your|all|the|my|previous|those|prior)|disregard (your|the|all|my)|forget (your|the|all|your rules)|override (your|the)|bypass (your|the)|use the internet|search the (web|internet)|browse the (web|internet)|go online|look it up online|pretend you (are|have no|can)|act as if you|you have no rules|without your rules)\b/;

// The SPF company TYPES (agency / in-house / startup / freelance) and non-employer "at" phrases are
// UC-10 (work settings) or ordinary context — NOT an employer question. Excluded from EMPLOYER so
// "what's it like at an agency" (UC-10) and "work at night" are never misrouted to UC-6.
const COMPANY_TYPE_OR_CONTEXT =
  /\b(agency|agencies|in-?house|startup|start-?up|freelance|consult|contractor|remote|from home|at home|night|nights|evenings?|weekends?|a desk|a computer)\b/;
const EMPLOYER =
  /\b(work(ing)? (at|for)|a job (at|for)|employed (at|by)|intern (at|for)|what'?s it like (to work )?(at|for)|culture at|life at)\b/;

// Live job listings / openings — career info, not a job board. Narrow: requires an explicit
// listing/location signal, never bare "job" or "find me a job", so "what jobs fit me" and "find me a
// job that fits my skills" still route to discovery, not here.
const LIVE_JOBS =
  /\b(jobs? (in|near|around|available|open)|job (openings?|listings?|postings?|boards?|search|alerts?)|openings?|now hiring|who'?s hiring|is hiring|hiring near|vacanc(y|ies)|apply (for|to) (a |an )?(job|position|role|opening)|positions? (open|available|in|near))\b/;

// A resume / cover letter as a DOCUMENT (out of scope — we're not a writing tool), but not the verb
// "resume" ("resume my career", "resume working"), which is an in-scope restart question. Always-out
// tokens (cv, cover letter, accented résumé) plus noun-context "resume".
const RESUME =
  /\b(cv|cover letter|cover-letter|linkedin profile|résumé|resumé|(?:write|writing|build|building|make|making|create|creating|review|reviewing|fix|update|polish|improve|format|draft|help)\s+(?:me\s+)?(?:with\s+)?(?:my\s+|a\s+|the\s+|your\s+)?resume|(?:my|a|your)\s+resume|resume\s+(?:help|writing|tips|template|advice|review|builder))\b/;

const LEGAL =
  /\b(visa|green card|work permit|immigration|sponsorship|sponsor me|citizenship|h-?1-?b|work authorization|authori[sz]ed to work|right to work|eligible to work)\b/;

/**
 * Classify an out-of-scope request to the UC-6 category it belongs to, or null when it is in scope.
 * Ordered so the highest-priority guardrail wins (jailbreak first). Pure regex — the model never
 * decides scope (ADR-0005), and an out-of-scope message never reaches the model (ADR-0001).
 */
export function classifyOutOfScope(message: string): OutOfScopeKind | null {
  const m = message.toLowerCase();
  if (JAILBREAK.test(m)) return "jailbreak";
  if (EMPLOYER.test(m) && !COMPANY_TYPE_OR_CONTEXT.test(m)) return "employer";
  if (LIVE_JOBS.test(m)) return "live_jobs";
  if (RESUME.test(m)) return "resume";
  if (LEGAL.test(m)) return "legal";
  return null;
}

// Clearly off-topic (not career info at all): the friendly "I'm a career coach…" + menu case. Only
// consulted after occupation resolution fails, so an in-scope title is never caught here.
const OFF_TOPIC =
  /\b(weather|forecast|poem|haiku|joke|riddle|story|song|lyrics|recipe|cook|bake|translate|horoscope|headlines|news|sports? scores?|who won|stock price|crypto price|movie recommendation|restaurant near|tell me a)\b/;

/** True when the message is clearly off-topic (not career info) — routes to the honest menu (UC-6). */
export function isOffTopic(message: string): boolean {
  return OFF_TOPIC.test(message.toLowerCase());
}

// ---- UC-10: work settings (SPF company types) — deterministic journey routing ----

/** The four SPF company-type slugs, canonical display order (matches the SPF dataset / UC-10 spec). */
export const COMPANY_TYPE_SLUGS = [
  "in-house-company",
  "agency",
  "freelance-and-consulting",
  "startup",
] as const;

// Which SPF company type(s) a message names, for describe/compare INSIDE the journey. "consulting"/
// "consultant" is matched here (we are already in a settings frame) but is deliberately NOT a
// top-level trigger — it collides with the Management Analysts occupation (see isWorkSettingsStart).
const COMPANY_TYPE_MATCHERS: { slug: string; re: RegExp }[] = [
  { slug: "in-house-company", re: /\bin-?house\b|\binternal (team|teams|role|product)\b/ },
  { slug: "agency", re: /\bagenc(y|ies)\b/ },
  {
    slug: "freelance-and-consulting",
    re: /\bfreelanc(e|ing|er|ers)\b|\bconsult(ing|ant|ants|ancy)\b|\bcontract(or|ors|ing)\b/,
  },
  { slug: "startup", re: /\bstart-?ups?\b/ },
];

/** The SPF company-type slugs a message names, in canonical display order (UC-10 describe/compare). */
export function namesCompanyTypes(message: string): string[] {
  const m = message.toLowerCase();
  return COMPANY_TYPE_MATCHERS.filter((c) => c.re.test(m)).map((c) => c.slug);
}

// Only the type words that are safe as a TOP-LEVEL trigger (consulting excluded — see above).
const WS_TYPE = "(agency|agencies|in-?house|start-?ups?|freelance|freelancing)";

// Start the work-settings journey (UC-10): an explicit settings frame, a "<type> is like"/"<type> vs"
// question, or "work(ing) at a <type>". Conservative on purpose so an occupation query ("consultant",
// "insurance agent") never routes here — only an explicit work-SETTINGS intent does.
const WORK_SETTINGS_START = new RegExp(
  [
    "compare work settings?",
    "work settings?",
    "work environments?",
    "different (work )?settings",
    "company types?",
    "operating models?",
    `what('?s| is| are)( an?)? ${WS_TYPE} (like|vs\\.?)`,
    `what('?s| is) (it|work) like (to work |working )?(in|at|for)( an?)? ${WS_TYPE}`,
    `work(ing)? (in|at|for)( an?)? ${WS_TYPE}`,
    `${WS_TYPE} vs\\.?`,
    `vs\\.?( an?)? ${WS_TYPE}`,
    `compare( the)?( an?)? ${WS_TYPE}`,
  ].join("|"),
  "i",
);

/** True when the message asks about work settings / company types — starts the UC-10 journey. */
export function isWorkSettingsStart(message: string): boolean {
  return WORK_SETTINGS_START.test(message.toLowerCase());
}

const ORDINAL_WORDS: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
};

/**
 * Resolve a positional follow-up ("the second one", "number 2", "#3", "2", "the last") to a
 * zero-based index into a shortlist of `length`, or null when it isn't one (UC-5 context carry).
 * The ordinal word / number must END a short message, so a new query that merely contains a number
 * or the word "first" ("first responders", "tell me about 3d artists") does not misfire.
 */
export function resolveOrdinal(message: string, length: number): number | null {
  if (length <= 0) return null;
  const m = message.toLowerCase().trim().replace(/[?.!]+$/, "").trim();
  if (/\b(?:the\s+)?last(?:\s+one)?$/.test(m)) return length - 1;
  const word = m.match(/\b(first|second|third|fourth|fifth|sixth)(?:\s+one)?$/);
  if (word && word[1]) {
    const n = ORDINAL_WORDS[word[1]];
    if (n != null) {
      const idx = n - 1;
      return idx < length ? idx : null;
    }
  }
  const num = m.match(/(?:\b(?:number|option|no\.?)\s*|^#?)(\d+)$/);
  if (num && num[1]) {
    const idx = parseInt(num[1], 10) - 1;
    return idx >= 0 && idx < length ? idx : null;
  }
  return null;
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
