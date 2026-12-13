// Data-level smoke check for the retrieval approach (ADR-0003). Reads the committed JSON
// projection and exercises resolve + wage-join against known benchmarks. This is a quick
// reconciliation aid, NOT the source of truth — the TypeScript module in
// src/server/retrieval is. Run: node tools/smoke-retrieval.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const onet = JSON.parse(readFileSync(join(root, "data/onet/onet-occupations-31_0.json"), "utf8"));
const oews = JSON.parse(readFileSync(join(root, "data/bls-oews/oews-national-2025-05.json"), "utf8"));

const titles = onet.records.map((r) => ({ soc: r.onetSOCCode, title: r.title, lower: r.title.toLowerCase() }));
const oewsBySoc7 = new Map();
for (const row of oews.records) {
  if (!oewsBySoc7.has(row.socCode) || row.socGroupLevel === "detailed") oewsBySoc7.set(row.socCode, row);
}

const STOP = new Set(["a", "an", "the", "of", "and", "or", "for", "to", "in", "as", "my"]);
const toks = (s) => s.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2 && !STOP.has(t));
function lev(a, b) {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = t;
    }
  }
  return dp[b.length];
}

function resolve(phrase) {
  const q = phrase.toLowerCase().trim();
  const exact = titles.filter((t) => t.lower === q);
  if (exact.length) return { kind: "one/many", hits: exact.slice(0, 6).map((t) => t.title) };
  const contains = titles.filter((t) => t.lower.includes(q) || q.includes(t.lower));
  if (contains.length) return { kind: contains.length === 1 ? "one" : "many", hits: contains.slice(0, 6).map((t) => t.title) };
  const qt = new Set(toks(q));
  const scored = titles
    .map((t) => ({ t, s: toks(t.title).filter((x) => qt.has(x)).length }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.t.lower.length - b.t.lower.length);
  if (scored.length) return { kind: scored.length === 1 ? "one" : "many", hits: scored.slice(0, 6).map((x) => x.t.title) };
  const byD = titles.map((t) => ({ t, d: lev(q, t.lower) })).sort((a, b) => a.d - b.d);
  const near = byD[0];
  return {
    kind: near.d <= Math.max(2, Math.floor(q.length * 0.34)) ? "did_you_mean" : "none",
    hits: byD.slice(0, 3).map((x) => x.t.title),
  };
}

console.log("occupations:", onet.records.length, "| oews detailed rows:", oewsBySoc7.size);
for (const q of ["registered nurse", "nurse", "data analyst", "phlebotmist", "underwater basket weaver"]) {
  const r = resolve(q);
  console.log(`\nresolve("${q}") => ${r.kind}`);
  console.log("  ", r.hits.join(" | "));
}
const soc = "29-1141";
const w = oewsBySoc7.get(soc);
console.log(`\nwage join ${soc}: ${w ? "$" + w.wages.annualMedianWage.toLocaleString() + "/yr (" + w.occupationTitle + ")" : "NO ROW"}`);
