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
} from "./contract";
import type { GraphData, OnetRecord, OewsRecord } from "./load";

// In-memory Repository over the committed JSON projection (ADR-0004). Read-only; no user
// input is ever used as a query language. Resolution is exact → contains → token-overlap →
// fuzzy, then an honest no-match. Every returned record carries its own citation (UC-7).

const STOPWORDS = new Set(["a", "an", "the", "of", "and", "or", "for", "to", "in", "as", "my"]);
const MAX_CANDIDATES = 6;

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

    const cite: Citation = {
      source: "ONET",
      label: "O*NET",
      occupationTitle: rec.title,
      onetSocCode: rec.onetSOCCode,
    };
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
    // ceilings), derived once read-only from the record. The display records are formatted
    // from this same list so there is a single derivation.
    const related: RelatedOccupation[] = (rec.relatedOccupation ?? []).map((r) => {
      const linked = this.data.bySoc.get(r.onetSOCCode);
      return {
        occupation: { title: r.title, onetSocCode: r.onetSOCCode, socCode: r.onetSOCCode.slice(0, 7) },
        jobZone: linked?.jobZone ?? null,
        jobZoneName: linked?.jobZoneName ?? null,
      };
    });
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

  private refBySoc(soc: string): OccupationRef {
    const rec = this.data.bySoc.get(soc)!;
    return this.ref(rec);
  }

  private refs(socs: string[]): OccupationRef[] {
    return socs.map((s) => this.refBySoc(s));
  }
}
