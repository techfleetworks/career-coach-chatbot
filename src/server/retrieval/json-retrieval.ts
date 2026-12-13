import "server-only";
import type { Citation } from "@/shared/types";
import type {
  RetrievalTools,
  ResolveResult,
  OccupationRef,
  OccupationDetail,
  GroundedRecord,
} from "./contract";
import type { GraphData, OnetRecord, OewsRecord } from "./load";

// In-memory Repository over the committed JSON projection (ADR-0003). Read-only; no user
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

    // 3) token overlap (e.g. "data analyst" → titles sharing "data"/"analyst")
    const qTokens = new Set(tokens(q));
    if (qTokens.size > 0) {
      const scored = titles
        .map((t) => {
          const tt = new Set(tokens(t.title));
          let score = 0;
          for (const tok of qTokens) if (tt.has(tok)) score++;
          return { t, score };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score || a.t.titleLower.length - b.t.titleLower.length);
      if (scored.length === 1) return { kind: "one", occupation: this.refBySoc(scored[0]!.t.socCode) };
      if (scored.length > 1) {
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
    if (!rec) return { occupation, records: [] };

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
    for (const r of slice(rec.relatedOccupation)) push("related", `${r.title} (${r.onetSOCCode})`);

    return { occupation, records: out };
  }

  async getWage(socCode: string): Promise<GroundedRecord | null> {
    const soc7 = socCode.slice(0, 7);
    const row: OewsRecord | undefined = this.data.oewsBySoc7.get(soc7);
    if (!row || row.wages.annualMedianWage == null) return null;
    const year = this.data.oewsYear;
    const median = row.wages.annualMedianWage.toLocaleString("en-US");
    return {
      facet: "wage",
      text: `Typical pay: about $${median}/year (median).`,
      citation: {
        source: "BLS_OEWS",
        label: `BLS OEWS ${year}`,
        occupationTitle: row.occupationTitle,
        onetSocCode: socCode,
        year,
      },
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
