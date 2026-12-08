# ADR 0002 — Bundle the MVP table subset of O\*NET 31.0 Turtle as raw repo data

- Status: **Superseded by [ADR-0003](0003-onet-spf-curated-projections.md)** (2026-12-08).
  The raw table bundle was replaced by a curated, flattened O\*NET projection; the raw
  `.ttl` tables described below have been removed from the repo. This ADR is retained for
  history. The reasoning below (GitHub size limits, table-vs-row scope) still documents why
  the raw approach was tried.
- Date: 2026-12-05
- Deciders: Morgan Denner (project owner)
- Related: [ADR-0001](0001-wage-data-as-owl-rdf.md) (serve the grounded graph via MCP),
  [ADR-0003](0003-onet-spf-curated-projections.md) (the superseding decision)

## Context

The closed-RAG coach grounds every answer in O\*NET (occupations) alongside BLS OEWS (wages,
ADR-0001). O\*NET 31.0 ships natively as an RDF / Turtle distribution: **44 `.ttl` tables,
481 MB** on disk. We need the O\*NET occupation data owned in the repo so the MCP server can
serve one graph.

Two forces collide:

1. **A GitHub hard limit.** One table, `WorkContextRating.ttl`, is **133 MB**, above GitHub's
   **100 MB per-file hard limit** — a plain `git push` of it is rejected. Three more
   (`Occupation.ttl` 68 MB, `TaskRating.ttl` 62 MB, `AbilitiesRating.ttl` 41 MB) are over the
   50 MB soft-warning line.
2. **The app reads only part of the data.** Mapping the 44 tables against the MVP use cases
   (UC-1…UC-10 on `2 · MVP Use Cases`) shows the app consumes **22 tables (~305 MB)**:
   occupations, titles, tasks + task ratings, skills / knowledge / abilities / work-activities
   / work-styles / RIASEC-interests / transferable-skills ratings, education / training /
   Job-Zone, related occupations, and the Element / Scale dictionary. The remaining ~176 MB
   (chiefly `WorkContextRating`, plus specific-interest, software, survey-metadata, and
   element cross-link tables) is **not read by any MVP use case**.

Decision D-3 ("load all ~900–1,016 occupations; full coverage avoids artificial gaps") is
about **occupation coverage (rows)**, not **table breadth (columns)**. Trimming tables does
not drop a single occupation.

## Decision

Bundle the **22-table MVP subset** of O\*NET 31.0 Turtle under [`data/onet/`](../../data/onet/),
**copied verbatim** from the official distribution (unmodified, canonical
`https://www.onetcenter.org/` IRIs). Commit the files **raw**, exactly as the BLS OEWS set is
committed — **no Git LFS**. Defer the ~176 MB of tables the MVP does not read (listed in
[`data/onet/README.md`](../../data/onet/README.md)); they are re-addable later without
reworking what ships now. All ~900–1,016 occupations are retained (D-3 honored).

## Alternatives considered

- **All 44 tables via Git LFS.** A literal "full data model," raw Turtle. Rejected for the
  MVP: it consumes the org's finite GitHub LFS storage and bandwidth, forces every clone to
  install `git-lfs`, and still ships 176 MB the app never reads. Git LFS becomes the right
  tool only if a later feature needs `WorkContextRating` (>100 MB) in the repo.
- **Gzip every table (`.ttl.gz`, ~70–100 MB total).** Keeps a plain `git clone` working with
  no LFS. Rejected for now: it diverges from the raw-`.ttl` convention ADR-0001 set for OEWS,
  and once the unused tables are trimmed the raw subset already fits comfortably, so the
  compression buys nothing.
- **Fetch script, no data in the repo.** Smallest repo. Rejected: the goal is the data model
  physically in the repo as one source of truth, and a live dependency on onetcenter.org at
  build time is a reliability and reproducibility cost.
- **Relational store (Supabase / Postgres).** Rejected in ADR-0001 for the grounding layer;
  not reopened here.

## Consequences

- **A plain `git clone` works** with no LFS and no org LFS quota or bandwidth cost; the
  largest file is `Occupation.ttl` at 68 MB (a GitHub soft warning, not a block).
- **The data is one source of truth, owned in the repo,** and the MCP server loads only the
  subset it serves.
- **Dangling references to deferred tables.** `Occupation.ttl` still asserts `:hasRating` /
  `:hasSoftware` / `:hasMetadata` / `:hasEmergingTask` edges that point at resources not
  defined in the subset (≈305k `WorkContextRating`, ≈73k `SpecificInterestAreas`, ≈32k each
  `SoftwareLinkage` / `SoftwareWorkplaceExample` / `MetadataValue`, plus smaller sets). These
  are **valid RDF** (object IRIs without further triples) and harmless to the MVP, which never
  dereferences them. The cost: anyone loading the graph into a strict triple store sees
  unresolved object IRIs. Closing them means re-adding the referenced tables.
- **Work Values gap (independent of this trim).** This O\*NET Turtle download defines no
  work-value elements or ratings, yet UC-3 / UC-9 reference work values. Tracked in
  `data/onet/README.md`; to be confirmed against the O\*NET Turtle dictionary.
- **Re-adding a deferred table is a copy + a README/ADR note.** `WorkContextRating` (>100 MB)
  additionally requires Git LFS or a split at that time.
- O\*NET is **CC BY 4.0 and requires attribution** that travels with redistribution (see the
  root `README.md` and `data/onet/README.md`). These files are unmodified; the "has modified"
  statement in the root README refers to the OEWS→O\*NET linkage, not to these raw tables.

## Verification

Reconciled against the source download on 2026-12-05 (`observed`; re-runnable):

- **File set:** 22 `.ttl` + 1 readme copied; `305.36 MB`; **no file > 100 MB**
  (`Get-ChildItem data/onet -Filter *.ttl | ? { $_.Length/1MB -gt 100 }` → none).
- **Unmodified:** each bundled `.ttl` is byte-for-byte identical to its source
  (SHA-256 compared against `Downloads/db_31_0_turtle/db_31_0_turtle/`).
- **Headers:** 22/22 begin with the O\*NET `PREFIX : <https://www.onetcenter.org/rdf/schema/onet/>`.
- **Counts:** occupations 1,016; elements 3,006; task ratings 165,780; etc. via
  `rg -c ' a :' data/onet/*.ttl`.
- **Linkage:** occupation → ratings via `:hasRating`; each rating `:refersTo` `Element` + `Scale`
  (both bundled); `RelatedOccupationLinkage :linkedTo Occupation`. Spot-checked on
  `AbilitiesRating`, `KnowledgeRating`, `CareerInterestTypesRating`, `WorkStylesRating`.
- **Not assessed:** a full RDF parse / referential-integrity pass over the merged graph
  (deferred to the ingestion / MCP build).
