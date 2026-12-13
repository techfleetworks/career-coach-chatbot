# ADR 0003 — Serve the grounded graph on Vercel via an in-process retrieval module over the committed JSON projection

- Status: Accepted
- Date: 2026-12-13
- Deciders: Morgan Denner (project owner)
- Related: [ADR-0001](0001-wage-data-as-owl-rdf.md) (wage data as OWL RDF, served via MCP),
  [ADR-0002](0002-onet-dataset-scope.md) (O\*NET dataset scope)

## Context

The app is a **closed RAG**: the LLM (via OpenRouter) answers only from text we assemble
from retrieval, cites the source, and refuses when the grounded data does not cover a
question. The app is hosted on **Vercel** (project owner: Tech Fleet), on free tiers, with
the model key server-side only.

The grounded data is **already built and committed on `main`** — this ADR is about how to
serve it, not how to build it:

- `ontology/onet.ttl`, `ontology/oews.ttl`, `ontology/spf.ttl` — three curated OWL
  ontologies (TBox).
- `data/onet/onet-occupations-31_0.{ttl,json}` — a **compact curated projection** of O\*NET
  31.0: 1,016 occupations (923 with full rating sets), each flattened to top-N salient facts
  (skills/knowledge/abilities/work-activities/work-styles/RIASEC-interests/work-context/
  core-tasks/job-zone/related), psychometrics dropped. **25 MB Turtle / 8.6 MB JSON.**
- `data/bls-oews/oews-national-2025-05.{ttl,json,csv}` — BLS OEWS wages (1.2 MB), joined to
  O\*NET by native IRI / SOC.
- `data/spf/spf-framework.{ttl,json}` — Tech Fleet SPF company-types + job-industries (56 K).

Earlier drafting assumed the **306 MB raw 22-table O\*NET subset** (the superseded
`add-onet-rdf-dataset` branch, ADR-0002). That premise is wrong for `main`: the committed
projection is **~8.6 MB JSON**, small enough to hold in memory. So the problem is not "too
big to load" — it is "load and index it once, cleanly, behind a stable seam."

The JSON record is retrieval-ready: each occupation is a flat object with `onetSOCCode`,
`title`, `description`, `jobZone`/`jobZoneName`, and arrays of self-describing facts
(`{element, elementID, importance|value}`), each already carrying the label needed to cite
it. SPF is structured `companyTypes[]` + `jobIndustries[]`. OEWS is keyed by SOC.

## Decision

**An in-process retrieval module (Repository) loads the committed JSON projection once per
serverless instance and answers lookups from in-memory indexes, behind the board's Epic-B
MCP tool contract.** No external store and no build-time SQLite for the MVP — the data is
small enough that an in-memory index is the right-sized choice.

Concretely:

- **Load once (cold start), query in-process.** A module under `src/server/retrieval/` reads
  `data/onet/onet-occupations-31_0.json`, `data/spf/spf-framework.json`, and the OEWS JSON,
  and builds in-memory maps: title / token index for the resolver (B2), SOC → wage (B5),
  SOC → occupation detail (B3), and SPF company-type lookup (B5). Module-scope singleton, so
  the ~8.6 MB parse happens at most once per instance.
- **Repository behind the MCP tool contract (`src/server/retrieval/contract.ts`).** Exposes
  `resolveOccupation`, `getOccupationDetail`, `getWage` (and, as the feature epics land,
  `matchByProfile`, `findTransfers`, `getCompanyType`), each returning records + source
  provenance, never prose. The service layer calls it in-process; the key never leaves the
  server.
- **The JSON is a read serialization of the committed graph, not a new source of truth.**
  Both the `.ttl` and `.json` are generated from the O\*NET Turtle by
  `tools/convert_onet_to_rdf.py` and are never hand-edited (ADR-0001/0002 convention).
- **Vercel file access.** The data files are included in the function via Next.js
  `outputFileTracingIncludes` so the module can read them at runtime.
- **Model access = Gateway (`src/server/gateway/openrouter.ts`).** OpenRouter is called only
  from the service layer; the key is an env var.
- **Standalone MCP server is optional parity, not the production path.** The same module can
  back a standalone MCP server (`src/mcp/`) for local dev / real MCP clients (honouring
  ADR-0001's "served via MCP" intent), but the hosted app calls the module directly.

## Alternatives considered

- **Build-time SQLite index + FTS5.** Better fuzzy / synonym search and scales past memory.
  Rejected for the MVP: native-binding friction on Vercel and unnecessary machinery for an
  8.6 MB dataset. It is the **documented escalation path** if in-memory title matching proves
  weak or the projection grows (and pairs naturally with vector search, D-6).
- **Parse the 25 MB Turtle in the function (rdflib/N3 + SPARQL).** Rejected: re-parsing RDF
  per cold start is far more expensive than loading the equivalent JSON, with no MVP benefit;
  the JSON projection exists precisely for non-graph consumers.
- **A separate always-on triplestore / SPARQL endpoint.** Rejected for the MVP (an always-on
  service to host/secure/pay for against the free-tier goal); revisit only if a feature needs
  graph-wide SPARQL or vector retrieval (D-6).
- **Hosted SQLite (Turso / libSQL).** Vercel-friendly, but a hosted dependency the MVP does
  not need at 8.6 MB. Kept as a fallback alongside the SQLite escalation.
- **Relational store for the grounding layer (Supabase/Postgres).** Rejected in ADR-0001; not
  reopened.

## Consequences

- **It deploys on Vercel and stays closed-RAG.** Retrieval is fast in-memory lookup; the LLM
  only ever sees assembled, cited records.
- **Cold-start cost is one ~8.6 MB JSON parse per instance,** amortized across requests on
  that instance. Acceptable; measured against the perf budget (board NFR-Perf).
- **Synonym / alternate-title resolution is limited by the projection.** The JSON keeps
  `title` + `description` but not O\*NET's alternate/lay titles (JobTitle/ReportedJobTitle
  were dropped in the projection). B2 will resolve on title + description tokens + fuzzy
  matching for now; adding alternate titles to the projection (a converter change) is the
  path to full synonym coverage ("coder" → Software Developers). Tracked as a known limit.
- **Work Values are absent** (O\*NET 31.0 ships no WorkValuesRating — see
  `data/onet/README.md`); UC-3/UC-9 lean on RIASEC interests, work styles, and work context
  instead. Not a topology issue.
- **The in-memory module and the standalone MCP server share one implementation,** so they
  cannot diverge in logic.
- **Escalation is a module-internal change.** Swapping in-memory for SQLite/Turso/vector does
  not change the `RetrievalTools` interface or any caller.

## Pattern-decision record

- **Problem / forces:** serve an 8.6 MB JSON / 25 MB TTL grounded projection to closed-RAG
  retrieval on Vercel serverless, free tier, key server-side; lookups are narrow (resolve,
  detail, wage, match, transfer, company-type). `[observed: data/onet/onet-occupations-31_0.json
  = 8.6 MB, 1,016 records; data/spf 56 K; data/bls-oews 1.2 MB — in the repo on main]`
- **Lifetime forces:** more facets later (alternate titles, transferable skills), possible
  vector retrieval (D-6), a second consumer (a real MCP client) — all served by keeping one
  tool contract and one load seam.
- **Cost of deferring the seam:** retrieval leaking into route handlers/components is the
  drift CLAUDE.md warns of; the Repository seam is cheap now, expensive to retrofit.
- **Decision:** Repository (in-memory retrieval module) + Gateway (OpenRouter) + Service
  Layer, with an optional Adapter exposing the Repository as an MCP server. No pattern added
  for storage beyond in-memory maps — right-sized for 8.6 MB (YAGNI on SQLite/triplestore).
- **Pros / cons accepted:** pro — Vercel-deployable, zero infra, one data-access seam,
  closed-RAG preserved; con — a per-instance load, and synonym coverage limited until
  alternate titles are projected.
- **Failure/rot prevented:** data access leaking across routes; an over-built store for a
  small dataset.
- **Security trade-off:** read-only in-memory data; no user-controlled query language;
  OpenRouter key server-side only (owasp-secure-coding-bdd).
- **Operational cost:** one JSON parse per cold start; a source-vs-index sanity check in CI.
- **Simpler alternative rejected:** none simpler is correct — in-memory IS the simple option;
  SQLite/triplestore would be the over-build here.
- **Adopt safely:** greenfield; the `RetrievalTools` interface is fixed first so the
  in-memory → SQLite/Turso/vector swap is reversible without touching callers.
- **Verify correct application:** contract tests on the tools (benchmark "nurse" →
  Registered Nurses, wage-by-SOC, no-match refusal); data access confined to
  `src/server/retrieval/` (candidate arch-gate rule, arch-encode). Closed-RAG eval set (H3).
- **Verification status:** `[not-assessed — becomes observed when the contract tests run green]`
- **Real guarantee:** the closed-RAG invariant is held by the grounding guard + the eval gate
  (H3), not the store format; retrieval correctness by the contract tests.

## Verification

Not yet assessed — recorded before the retrieval module exists. Done when: the module loads
the committed JSON and its indexes reconcile against `occupationCount` (1,016); the contract
tests pass (resolver benchmark, wage-by-SOC, no-match refusal); and data access is confined
to `src/server/retrieval/`.
