import "server-only";
import type {
  RetrievalTools,
  ResolveResult,
  OccupationDetail,
  OccupationRef,
  GroundedRecord,
  WageDetail,
  WorkerProfile,
  ProfileMatch,
  Background,
  TransferMatch,
  MatchResult,
  IndustryRef,
  IndustrySeed,
  CareerPlan,
  CompanyType,
} from "./contract";
import { loadGraph } from "./load";
import { JsonRetrieval } from "./json-retrieval";

// Retrieval module = Repository over the grounded graph (ADR-0004). It loads the committed
// JSON projection once per instance. If the data files are unavailable, it falls back to a
// Null retrieval that is NOT ready — so the service layer refuses honestly (closed-RAG)
// rather than guessing.

/** Honest no-data retrieval: used when the projection cannot be loaded. */
class NullRetrieval implements RetrievalTools {
  isReady(): boolean {
    return false;
  }
  async resolveOccupation(_phrase: string): Promise<ResolveResult> {
    return { kind: "none", closest: [] };
  }
  async getOccupationDetail(
    occupation: OccupationRef,
    _opts?: { facets?: string[]; topN?: number },
  ): Promise<OccupationDetail> {
    return { occupation, jobZone: null, jobZoneName: null, records: [], related: [] };
  }
  async getWage(_socCode: string): Promise<GroundedRecord | null> {
    return null;
  }
  async getWageDetail(_socCode: string): Promise<WageDetail | null> {
    return null;
  }
  async matchByProfile(_profile: WorkerProfile): Promise<MatchResult<ProfileMatch>> {
    return { kind: "zero", relaxable: [] };
  }
  async findTransferable(_background: Background): Promise<MatchResult<TransferMatch>> {
    return { kind: "zero", relaxable: [] };
  }
  async buildPlan(_background: Background, _targetSoc: string): Promise<CareerPlan | null> {
    return null;
  }
  listIndustries(): IndustryRef[] {
    return [];
  }
  getIndustrySeed(_slug: string): IndustrySeed | null {
    return null;
  }
  companyTypes(): CompanyType[] {
    return [];
  }
  mapToBackground(_phrases: string[]): Background {
    return {};
  }
}

let instance: RetrievalTools | null = null;

/** Returns the process-wide retrieval module (loads the projection on first use). */
export function getRetrieval(): RetrievalTools {
  if (instance) return instance;
  const graph = loadGraph();
  instance = graph ? new JsonRetrieval(graph) : new NullRetrieval();
  return instance;
}
