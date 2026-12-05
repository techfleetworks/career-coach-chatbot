# ADR 0001 — Ground wage data as OWL RDF linked to O\*NET, served via MCP

- Status: Accepted
- Date: 2026-12-05
- Deciders: Morgan Denner (project owner)

## Context

The career-coaching app is a **closed RAG**: it may answer only from grounded source
data, must cite that source, and must refuse honestly when the data does not cover a
question. The LLM (via OpenRouter) consumes only the text we assemble from retrieval — it
never reads the store directly. Retrieval will be served to the model through an **MCP
server**.

We need BLS OEWS wage figures to sit alongside O\*NET occupation data so a single occupation
can carry both its O\*NET profile and its wage estimate. O\*NET 31.0 ships natively as
RDF/XML (a UUID-keyed graph with `onetSOCCode`); OEWS ships as a flat XLSX workbook.

## Decision

Model OEWS as a small **OWL ontology (TBox)** plus **RDF data (ABox)** in Turtle, and link
each wage estimate to the O\*NET occupation(s) it is about by SOC code
(`oews:aboutOnetOccupation`, OEWS `OCC_CODE` → O\*NET `onetSOCCode` on the first 7
characters). Serve the combined graph to the retrieval layer via the MCP server. Also emit
CSV and JSON serializations of the same source for inspection and non-graph consumers.

The single source of truth is the upstream workbook plus the converter
(`tools/convert_oews_to_rdf.py`); all three artifacts are **generated, never hand-edited**.

## Alternatives considered

- **Relational store (e.g. Supabase/Postgres).** Rejected for the grounding layer: the
  owner chose RDF so the MCP server serves one machine-readable graph that natively joins
  to O\*NET's RDF, without maintaining a parallel relational copy of O\*NET.
- **CSV/JSON only (no ontology).** Insufficient: loses the typed, SPARQL-queryable graph
  links between a wage estimate and its O\*NET occupation. (CSV/JSON are still emitted as
  convenience serializations.)

## Consequences

- One graph spans occupations (O\*NET) and wages (OEWS); retrieval can traverse SOC links.
- Closed-RAG discipline is a property of the **retrieval + prompt** layer, not of the
  storage format — the format choice does not by itself guarantee it.
- **Open:** IRIs currently use the reserved placeholder `https://data.example.org/`
  (RFC 2606) and must be rebased to the real namespace before the MCP server serves them.
- **Open:** 12 detailed OEWS estimates have no exact O\*NET SOC match and are left unlinked
  (conservative — see `data/bls-oews/README.md`); a SOC crosswalk could bridge them later.
- BLS OEWS is public-domain; O\*NET is CC BY 4.0 and **requires attribution** that travels
  with any redistribution (see `README.md` and `data/bls-oews/README.md`).

## Verification

Provenance counts were reconciled against the source workbook on 2026-12-05 (rows 1,401 /
830 detailed; 818 O\*NET-linked; 7 suppressed `A_MEAN`; 29,802 + 105 triples, both
re-parsing clean). Re-run `tools/convert_oews_to_rdf.py` to reproduce.
