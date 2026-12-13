import "server-only";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Loads the committed JSON projection (ADR-0004) once and builds in-memory indexes.
// The JSON files are the generated read serialization of the grounded graph; this module
// never writes them. If the files are not present/readable, load() returns null and the
// retrieval layer falls back to an honest refusal (closed-RAG).

interface OnetWeightedFact {
  element: string;
  elementID: string;
  importance?: number;
  distinctivenessRank?: number;
  interestLevel?: number;
  contextLevel?: number;
}

interface OnetRelated {
  onetSOCCode: string;
  title: string;
}

export interface OnetRecord {
  onetSOCCode: string;
  title: string;
  description: string;
  onetOccupationIRI: string;
  jobZone?: number;
  jobZoneName?: string;
  importantSkill?: OnetWeightedFact[];
  importantKnowledge?: OnetWeightedFact[];
  importantAbility?: OnetWeightedFact[];
  keyWorkActivity?: OnetWeightedFact[];
  distinctiveWorkStyle?: OnetWeightedFact[];
  occupationalInterest?: OnetWeightedFact[];
  workContextFeature?: OnetWeightedFact[];
  coreTask?: string[];
  relatedOccupation?: OnetRelated[];
}

interface OewsWages {
  annualMedianWage?: number;
  annualMeanWage?: number;
  annualPct10?: number;
  annualPct90?: number;
  hourlyMedianWage?: number;
}

export interface OewsRecord {
  socCode: string;
  occupationTitle: string;
  socGroupLevel: string;
  release: string;
  wages: OewsWages;
}

export interface TitleEntry {
  socCode: string; // O*NET-SOC (10 char)
  title: string;
  titleLower: string;
}

export interface GraphData {
  bySoc: Map<string, OnetRecord>;
  titles: TitleEntry[];
  oewsBySoc7: Map<string, OewsRecord>;
  oewsYear: string;
}

const DATA_DIR = join(process.cwd(), "data");

function readJson<T>(...parts: string[]): T {
  const path = join(DATA_DIR, ...parts);
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

let cache: GraphData | null | undefined;

/** Load and index the projection. Returns null if the data files are unavailable. */
export function loadGraph(): GraphData | null {
  if (cache !== undefined) return cache;
  try {
    const onet = readJson<{ records: OnetRecord[] }>("onet", "onet-occupations-31_0.json");
    const oews = readJson<{ records: OewsRecord[]; release?: string }>(
      "bls-oews",
      "oews-national-2025-05.json",
    );

    const bySoc = new Map<string, OnetRecord>();
    const titles: TitleEntry[] = [];
    for (const rec of onet.records) {
      bySoc.set(rec.onetSOCCode, rec);
      titles.push({
        socCode: rec.onetSOCCode,
        title: rec.title,
        titleLower: rec.title.toLowerCase(),
      });
    }

    // Prefer detailed rows; key by 7-char SOC so O*NET-SOC joins on the first 7 chars.
    const oewsBySoc7 = new Map<string, OewsRecord>();
    for (const row of oews.records) {
      const existing = oewsBySoc7.get(row.socCode);
      if (!existing || row.socGroupLevel === "detailed") {
        oewsBySoc7.set(row.socCode, row);
      }
    }
    const oewsYear = (oews.release?.match(/\d{4}/)?.[0]) ?? "2025";

    cache = { bySoc, titles, oewsBySoc7, oewsYear };
    return cache;
  } catch (err) {
    // Recover (fall back to an honest no-data refusal) AND report: this is the app's single
    // most important SLI — a missing/corrupt projection must be visible to operators, not
    // indistinguishable from "intentionally no data".
    console.error(`[retrieval] failed to load graph projection from ${DATA_DIR}:`, err);
    cache = null;
    return null;
  }
}
