import "server-only";
import type { Citation } from "@/shared/types";
import type {
  RetrievalTools,
  ResolveResult,
  OccupationRef,
  OccupationDetail,
  GroundedRecord,
  RelatedOccupation,
  WageDetail,
  WorkerProfile,
  ProfileMatch,
  Background,
  TransferMatch,
  MatchResult,
  IndustryRef,
  IndustrySeed,
  CareerPlan,
  SteppingStone,
  CompanyType,
} from "./contract";
import type { GraphData, OnetRecord, OewsRecord } from "./load";

// In-memory Repository over the committed JSON projection (ADR-0004). Read-only; no user
// input is ever used as a query language. Resolution is exact → contains → token-overlap →
// fuzzy, then an honest no-match. Every returned record carries its own citation (UC-7).

const STOPWORDS = new Set(["a", "an", "the", "of", "and", "or", "for", "to", "in", "as", "my"]);
const MAX_CANDIDATES = 6;

// Discovery/transfer matching (B4) tuning.
const SHORTLIST = 5; // UC-3/UC-4 return a 3–5 shortlist.
const TOO_MANY_LEADERS = 15; // more than this many occupations tied at the top score = too broad.
const TOP_INTERESTS = 2; // an occupation "has" a RIASEC interest if it is among its 2 strongest.

function factNames(facts?: { element: string }[]): string[] {
  return (facts ?? []).map((f) => f.element);
}
function lowerSet(names?: string[]): Set<string> {
  return new Set((names ?? []).map((s) => s.toLowerCase()));
}
/** Push each fact whose element name is in `want` (case-insensitive), keeping O*NET's own casing. */
function matchNamed(want: Set<string>, facts: { element: string }[] | undefined, out: string[]): void {
  for (const f of facts ?? []) if (want.has(f.element.toLowerCase())) out.push(f.element);
}
/** The occupation's strongest RIASEC interests (by level), lower-cased, for profile matching. */
function topInterestNames(rec: OnetRecord, n: number): Set<string> {
  return new Set(
    (rec.occupationalInterest ?? [])
      .slice()
      // Stable secondary key so the top-N cut is principled, not input-order-dependent, when levels tie.
      .sort((a, b) => (b.interestLevel ?? 0) - (a.interestLevel ?? 0) || a.element.localeCompare(b.element))
      .slice(0, n)
      .map((x) => x.element.toLowerCase()),
  );
}
/** SOC major group (first two digits) — the axis for "cross-field" transfers. */
function majorGroup(soc: string): string {
  return soc.slice(0, 2);
}

function normalize(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

function tokens(s: string): string[] {
  return normalize(s)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2 && !STOPWORDS.has(t));
}

/** Naive, symmetric plural stem: drops one trailing "s" so nurse≈nurses, developer≈developers. */
function stem(token: string): string {
  return token.endsWith("s") ? token.slice(0, -1) : token;
}

/** Classic Levenshtein distance, for typo "did you mean" only. */
function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  let curr = new Array<number>(n + 1).fill(0);
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1]! + 1, prev[j]! + 1, prev[j - 1]! + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n]!;
}

export class JsonRetrieval implements RetrievalTools {
  constructor(private readonly data: GraphData) {}

  isReady(): boolean {
    return true;
  }

  private ref(rec: OnetRecord): OccupationRef {
    return {
      title: rec.title,
      onetSocCode: rec.onetSOCCode,
      socCode: rec.onetSOCCode.slice(0, 7),
    };
  }

  async resolveOccupation(phrase: string): Promise<ResolveResult> {
    const q = normalize(phrase);
    if (!q) return { kind: "none", closest: [] };
    const { titles } = this.data;

    // 1) exact title
    const exact = titles.filter((t) => t.titleLower === q);
    if (exact.length === 1) return { kind: "one", occupation: this.refBySoc(exact[0]!.socCode) };
    if (exact.length > 1) return { kind: "many", candidates: this.refs(exact.map((t) => t.socCode)) };

    // 2) substring either direction (e.g. "registered nurse" ⊂ "registered nurses")
    const contains = titles.filter((t) => t.titleLower.includes(q) || q.includes(t.titleLower));
    if (contains.length === 1) return { kind: "one", occupation: this.refBySoc(contains[0]!.socCode) };
    if (contains.length > 1) {
      const sorted = contains.sort((a, b) => a.titleLower.length - b.titleLower.length);
      return { kind: "many", candidates: this.refs(sorted.slice(0, MAX_CANDIDATES).map((t) => t.socCode)) };
    }

    // 3) token overlap, plural-insensitive (e.g. "software developer make" → Software Developers).
    //    A uniquely top-scoring title resolves to one; a tie stays an honest pick-list (UC-5).
    const qTokens = new Set(tokens(q).map(stem));
    if (qTokens.size > 0) {
      const scored = titles
        .map((t) => {
          const tt = new Set(tokens(t.title).map(stem));
          let score = 0;
          for (const tok of qTokens) if (tt.has(tok)) score++;
          return { t, score };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score || a.t.titleLower.length - b.t.titleLower.length);
      if (scored.length > 0) {
        const topScore = scored[0]!.score;
        const leaders = scored.filter((x) => x.score === topScore);
        if (leaders.length === 1) {
          return { kind: "one", occupation: this.refBySoc(leaders[0]!.t.socCode) };
        }
        return { kind: "many", candidates: this.refs(scored.slice(0, MAX_CANDIDATES).map((x) => x.t.socCode)) };
      }
    }

    // 4) fuzzy "did you mean" for typos; else honest no-match with closest
    const byDistance = titles
      .map((t) => ({ t, d: levenshtein(q, t.titleLower) }))
      .sort((a, b) => a.d - b.d);
    const best = byDistance[0];
    const closest = byDistance.slice(0, 3).map((x) => this.refBySoc(x.t.socCode));
    if (best && best.d <= Math.max(2, Math.floor(q.length * 0.34))) {
      return { kind: "did_you_mean", candidates: closest };
    }
    return { kind: "none", closest };
  }

  async getOccupationDetail(
    occupation: OccupationRef,
    opts?: { facets?: string[]; topN?: number },
  ): Promise<OccupationDetail> {
    const rec = this.data.bySoc.get(occupation.onetSocCode);
    if (!rec) return { occupation, jobZone: null, jobZoneName: null, records: [], related: [] };

    const cite = this.onetCite(rec);
    const want = opts?.facets ? new Set(opts.facets) : null;
    const cap = opts?.topN;
    const out: GroundedRecord[] = [];

    const push = (facet: string, text: string) => {
      if (want && !want.has(facet)) return;
      out.push({ facet, text, citation: cite });
    };
    const slice = <T>(arr: T[] | undefined): T[] => (cap ? (arr ?? []).slice(0, cap) : (arr ?? []));

    for (const t of slice(rec.coreTask)) push("task", t);
    for (const s of slice(rec.importantSkill)) push("skill", `${s.element} (importance ${s.importance})`);
    for (const k of slice(rec.importantKnowledge)) push("knowledge", `${k.element} (importance ${k.importance})`);
    for (const a of slice(rec.importantAbility)) push("ability", `${a.element} (importance ${a.importance})`);
    for (const w of slice(rec.keyWorkActivity)) push("work_activity", `${w.element} (importance ${w.importance})`);
    for (const ws of slice(rec.distinctiveWorkStyle)) push("work_style", `${ws.element} (distinctiveness ${ws.distinctivenessRank})`);
    for (const oi of slice(rec.occupationalInterest)) push("interest", `${oi.element} (RIASEC level ${oi.interestLevel})`);
    for (const wc of slice(rec.workContextFeature)) push("work_context", `${wc.element} (context ${wc.contextLevel})`);
    if (rec.jobZoneName) push("education", rec.jobZoneName);

    // Structured related occupations with their Job Zones (decision input for UC-2 education
    // ceilings), via the shared helper so UC-2 (getOccupationDetail) and UC-9 (buildPlan) use ONE
    // derivation. The display records are formatted from the same list (single derivation).
    const related = this.relatedOccupations(rec);
    for (const r of slice(related)) push("related", `${r.occupation.title} (${r.occupation.onetSocCode})`);

    return {
      occupation,
      jobZone: rec.jobZone ?? null,
      jobZoneName: rec.jobZoneName ?? null,
      records: out,
      related,
    };
  }

  async getWageDetail(socCode: string): Promise<WageDetail | null> {
    const soc7 = socCode.slice(0, 7);
    const row: OewsRecord | undefined = this.data.oewsBySoc7.get(soc7);
    if (!row || row.wages.annualMedianWage == null) return null;
    const year = this.data.oewsYear;
    return {
      annualMedian: row.wages.annualMedianWage,
      annualMean: row.wages.annualMeanWage ?? null,
      annualPct10: row.wages.annualPct10 ?? null,
      annualPct90: row.wages.annualPct90 ?? null,
      hourlyMedian: row.wages.hourlyMedianWage ?? null,
      year,
      sourceTitle: row.occupationTitle,
      citation: {
        source: "BLS_OEWS",
        label: `BLS OEWS ${year}`,
        occupationTitle: row.occupationTitle,
        onetSocCode: socCode,
        year,
      },
    };
  }

  // The explore one-liner is derived from the structured detail, so there is a single wage
  // derivation (the service's wage journey formats the ranges from getWageDetail directly).
  async getWage(socCode: string): Promise<GroundedRecord | null> {
    const detail = await this.getWageDetail(socCode);
    if (!detail) return null;
    const median = detail.annualMedian.toLocaleString("en-US");
    return {
      facet: "wage",
      text: `Typical pay: about $${median}/year (median).`,
      citation: detail.citation,
    };
  }

  // B4/UC-3: rank occupations by overlap with a worker-characteristics profile. Interests match
  // when the profile interest is among the occupation's strongest (every occupation carries all
  // six RIASEC, so presence alone is meaningless); skills/abilities/work-styles match by presence
  // among the occupation's important/distinctive facts. Additive score = count of matched traits.
  async matchByProfile(profile: WorkerProfile): Promise<MatchResult<ProfileMatch>> {
    const wantInterests = lowerSet(profile.interests);
    const wantStyles = lowerSet(profile.workStyles);
    const wantAbilities = lowerSet(profile.abilities);
    const wantSkills = lowerSet(profile.skills);

    const relaxable: string[] = [];
    if (wantInterests.size) relaxable.push("interests");
    if (wantStyles.size) relaxable.push("work styles");
    if (wantAbilities.size) relaxable.push("abilities");
    if (wantSkills.size) relaxable.push("skills");
    if (profile.jobZoneMax != null) relaxable.push("education level");

    if (wantInterests.size + wantStyles.size + wantAbilities.size + wantSkills.size === 0) {
      return { kind: "zero", relaxable };
    }

    const scored: { rec: OnetRecord; matched: string[] }[] = [];
    for (const rec of this.data.bySoc.values()) {
      // Keep-on-unknown: only EXCLUDE when the Job Zone is known and exceeds the cap. An occupation
      // with no Job Zone is not "needing more than the cap", so it stays (its match carries jobZone null).
      if (profile.jobZoneMax != null && rec.jobZone != null && rec.jobZone > profile.jobZoneMax) continue;
      const matched: string[] = [];
      if (wantInterests.size) {
        const top = topInterestNames(rec, TOP_INTERESTS);
        for (const i of profile.interests ?? []) if (top.has(i.toLowerCase())) matched.push(i);
      }
      matchNamed(wantStyles, rec.distinctiveWorkStyle, matched);
      matchNamed(wantAbilities, rec.importantAbility, matched);
      matchNamed(wantSkills, rec.importantSkill, matched);
      // Dedupe so a trait requested in two categories (or listed on the record twice) is not
      // double-counted — the same scoring rule findTransferable uses, so UC-3/UC-4 scores compare.
      if (matched.length) scored.push({ rec, matched: [...new Set(matched)] });
    }
    if (scored.length === 0) return { kind: "zero", relaxable };

    scored.sort((a, b) => b.matched.length - a.matched.length || a.rec.title.localeCompare(b.rec.title));
    const topScore = scored[0]!.matched.length;
    const leaders = scored.filter((s) => s.matched.length === topScore).length;
    const matches = scored.slice(0, SHORTLIST).map((s) => this.toProfileMatch(s.rec, s.matched));
    if (leaders > TOO_MANY_LEADERS) return { kind: "too_many", matches, total: scored.length };
    return { kind: "ok", matches };
  }

  // B4/UC-4: find occupations that share skills/abilities/knowledge with a background. The
  // background is explicit traits and/or seeded from an occupation the person already has
  // (fromSocCode). Cross-field (different SOC major group) results are the non-obvious transfers.
  async findTransferable(bg: Background): Promise<MatchResult<TransferMatch>> {
    const skills = [...(bg.skills ?? [])];
    const abilities = [...(bg.abilities ?? [])];
    const knowledge = [...(bg.knowledge ?? [])];
    let sourceSoc: string | null = null;
    let sourceMajor: string | null = null;
    let sourceNotFound = false;
    if (bg.fromSocCode) {
      const src = this.data.bySoc.get(bg.fromSocCode);
      if (src) {
        sourceSoc = src.onetSOCCode;
        sourceMajor = majorGroup(src.onetSOCCode);
        skills.push(...factNames(src.importantSkill));
        abilities.push(...factNames(src.importantAbility));
        knowledge.push(...factNames(src.importantKnowledge));
      } else {
        sourceNotFound = true;
      }
    }
    const wantSkills = lowerSet(skills);
    const wantAbilities = lowerSet(abilities);
    const wantKnowledge = lowerSet(knowledge);

    const relaxable: string[] = [];
    if (wantSkills.size) relaxable.push("skills");
    if (wantAbilities.size) relaxable.push("abilities");
    if (wantKnowledge.size) relaxable.push("knowledge");

    if (wantSkills.size + wantAbilities.size + wantKnowledge.size === 0) {
      // Honest refusal: distinguish "the occupation you named is not in our data" from
      // "it exists but shares nothing", so the journey can tell the user which it is.
      if (sourceNotFound) return { kind: "zero", relaxable: ["source occupation not found"] };
      return { kind: "zero", relaxable };
    }

    const scored: { rec: OnetRecord; shared: string[]; crossField: boolean }[] = [];
    for (const rec of this.data.bySoc.values()) {
      if (sourceSoc && rec.onetSOCCode === sourceSoc) continue;
      const shared: string[] = [];
      matchNamed(wantSkills, rec.importantSkill, shared);
      matchNamed(wantAbilities, rec.importantAbility, shared);
      matchNamed(wantKnowledge, rec.importantKnowledge, shared);
      if (shared.length) {
        scored.push({
          rec,
          shared: [...new Set(shared)],
          crossField: sourceMajor != null && majorGroup(rec.onetSOCCode) !== sourceMajor,
        });
      }
    }
    if (scored.length === 0) return { kind: "zero", relaxable };

    scored.sort((a, b) => b.shared.length - a.shared.length || a.rec.title.localeCompare(b.rec.title));
    const topScore = scored[0]!.shared.length;
    const leaders = scored.filter((s) => s.shared.length === topScore).length;
    const matches: TransferMatch[] = scored.slice(0, SHORTLIST).map((s) => ({
      occupation: this.ref(s.rec),
      shared: s.shared,
      score: s.shared.length,
      crossField: s.crossField,
      citation: this.onetCite(s.rec),
    }));
    if (leaders > TOO_MANY_LEADERS) return { kind: "too_many", matches, total: scored.length };
    return { kind: "ok", matches };
  }

  // B4/UC-9: build a grounded plan from a background to a target occupation. Everything is derived
  // from O*NET records: `transfers`/`gap` are the intersection/difference of the two occupations'
  // important elements (skills + knowledge + abilities), and stepping stones are occupations that
  // share ≥1 element with BOTH the background and the target. Nothing is invented. Returns null when
  // the target SOC is absent, so the journey can recover honestly (UC-6).
  async buildPlan(bg: Background, targetSoc: string): Promise<CareerPlan | null> {
    const target = this.data.bySoc.get(targetSoc);
    if (!target) return null;

    // Resolve the background to its O*NET element set (explicit traits + an occupation seed), keeping
    // a lower→display map so the user sees O*NET's own casing.
    const bgByLower = new Map<string, string>();
    const addNames = (names: string[]) => {
      for (const n of names) bgByLower.set(n.toLowerCase(), n);
    };
    addNames(bg.skills ?? []);
    addNames(bg.abilities ?? []);
    addNames(bg.knowledge ?? []);
    let sourceTitle: string | undefined;
    let sourceCitation: Citation | undefined;
    let sourceSoc: string | undefined;
    if (bg.fromSocCode) {
      const src = this.data.bySoc.get(bg.fromSocCode);
      if (src) {
        sourceSoc = src.onetSOCCode;
        sourceTitle = src.title;
        sourceCitation = this.onetCite(src);
        addNames(factNames(src.importantSkill));
        addNames(factNames(src.importantAbility));
        addNames(factNames(src.importantKnowledge));
      }
    }

    // The target's important elements (what the target requires), deduped, O*NET casing preserved.
    const targetReq = [
      ...factNames(target.importantSkill),
      ...factNames(target.importantKnowledge),
      ...factNames(target.importantAbility),
    ];
    const targetReqUnique = [...new Set(targetReq)];
    const transfers = targetReqUnique.filter((n) => bgByLower.has(n.toLowerCase()));
    const gap = targetReqUnique.filter((n) => !bgByLower.has(n.toLowerCase()));

    // Stepping stones: occupations that share ≥1 element with the background AND ≥1 with the target,
    // ranked by total overlap. Exclude the target and the source occupation itself.
    const targetReqLower = new Set(targetReqUnique.map((n) => n.toLowerCase()));
    const scored: { rec: OnetRecord; withYou: string[]; withTarget: string[] }[] = [];
    for (const rec of this.data.bySoc.values()) {
      if (rec.onetSOCCode === targetSoc || rec.onetSOCCode === sourceSoc) continue;
      const facets = [
        ...new Set([
          ...factNames(rec.importantSkill),
          ...factNames(rec.importantKnowledge),
          ...factNames(rec.importantAbility),
        ]),
      ];
      const withYou = facets.filter((n) => bgByLower.has(n.toLowerCase()));
      const withTarget = facets.filter((n) => targetReqLower.has(n.toLowerCase()));
      if (withYou.length && withTarget.length) scored.push({ rec, withYou, withTarget });
    }
    scored.sort(
      (a, b) =>
        b.withYou.length + b.withTarget.length - (a.withYou.length + a.withTarget.length) ||
        a.rec.title.localeCompare(b.rec.title),
    );
    const steppingStones: SteppingStone[] = scored.slice(0, 3).map((s) => ({
      occupation: this.ref(s.rec),
      sharedWithYou: s.withYou,
      sharedWithTarget: s.withTarget,
      citation: this.onetCite(s.rec),
    }));

    const relatedTargets = this.relatedOccupations(target);

    return {
      target: this.ref(target),
      targetJobZone: target.jobZone ?? null,
      targetJobZoneName: target.jobZoneName ?? null,
      transfers,
      gap,
      targetTasks: (target.coreTask ?? []).slice(0, 4),
      steppingStones,
      relatedTargets,
      sourceTitle,
      sourceCitation,
      targetCitation: this.onetCite(target),
    };
  }

  // UC-4 industry path: the SPF industries a user can pick, in SPF display order.
  listIndustries(): IndustryRef[] {
    return this.data.industries.map((i) => ({ slug: i.slug, name: i.name }));
  }

  // UC-4 industry path: the SPF transferable-skill seed for one industry, SPF-cited (UC-7). The
  // skills are SPF vocabulary that the user confirms/edits; mapToBackground translates the kept set.
  getIndustrySeed(slug: string): IndustrySeed | null {
    const entry = this.data.industryBySlug.get(slug);
    if (!entry) return null;
    return {
      industry: { slug: entry.slug, name: entry.name },
      skills: [...entry.skills],
      citation: { source: "SPF", label: "Tech Fleet SPF" },
    };
  }

  // UC-10 work-settings journey: the SPF company types (operating models), SPF-cited (UC-7). These
  // describe company TYPES, not employers, and carry no culture claim (D-8 / Work-Environment spike).
  companyTypes(): CompanyType[] {
    return this.data.companyTypes.map((c) => ({
      slug: c.slug,
      name: c.name,
      keyDeliverables: [...c.keyDeliverables],
      stakeholders: [...c.stakeholders],
      citation: { source: "SPF", label: "Tech Fleet SPF" },
    }));
  }

  // Translate SPF/plain-language skill phrases to an O*NET Background via the committed crosswalk
  // (ADR-0010). Deterministic translation, never a grounded fact: an unmapped phrase is dropped,
  // so an all-unmapped input returns an empty background and findTransferable then zeroes honestly.
  mapToBackground(phrases: string[]): Background {
    const skills = new Set<string>();
    const abilities = new Set<string>();
    const knowledge = new Set<string>();
    for (const phrase of phrases) {
      const entry = this.data.crosswalk.get(phrase.toLowerCase().trim());
      if (!entry) continue;
      for (const s of entry.skills ?? []) skills.add(s);
      for (const a of entry.abilities ?? []) abilities.add(a);
      for (const k of entry.knowledge ?? []) knowledge.add(k);
    }
    const bg: Background = {};
    if (skills.size) bg.skills = [...skills];
    if (abilities.size) bg.abilities = [...abilities];
    if (knowledge.size) bg.knowledge = [...knowledge];
    return bg;
  }

  // Related occupations with their Job Zones — the single derivation shared by getOccupationDetail
  // (UC-2 education ceilings) and buildPlan (UC-9 lower-barrier alternatives). Read-only.
  private relatedOccupations(rec: OnetRecord): RelatedOccupation[] {
    return (rec.relatedOccupation ?? []).map((r) => {
      const linked = this.data.bySoc.get(r.onetSOCCode);
      return {
        occupation: { title: r.title, onetSocCode: r.onetSOCCode, socCode: r.onetSOCCode.slice(0, 7) },
        jobZone: linked?.jobZone ?? null,
        jobZoneName: linked?.jobZoneName ?? null,
      };
    });
  }

  private toProfileMatch(rec: OnetRecord, matched: string[]): ProfileMatch {
    return {
      occupation: this.ref(rec),
      jobZone: rec.jobZone ?? null,
      jobZoneName: rec.jobZoneName ?? null,
      matched,
      score: matched.length,
      citation: this.onetCite(rec),
    };
  }

  private onetCite(rec: OnetRecord): Citation {
    return { source: "ONET", label: "O*NET", occupationTitle: rec.title, onetSocCode: rec.onetSOCCode };
  }

  private refBySoc(soc: string): OccupationRef {
    const rec = this.data.bySoc.get(soc)!;
    return this.ref(rec);
  }

  private refs(socs: string[]): OccupationRef[] {
    return socs.map((s) => this.refBySoc(s));
  }
}
