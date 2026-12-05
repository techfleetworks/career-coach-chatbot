# O\*NET 31.0 occupation data (MVP table subset) — machine-readable dataset

The official **O\*NET 31.0 Database** in **RDF / Turtle**, bundled **unmodified** as the
grounded occupation source for the closed-RAG coach. This is the subset of O\*NET tables the
MVP use cases consume (see
[`../../docs/adr/0002-onet-dataset-scope.md`](../../docs/adr/0002-onet-dataset-scope.md)); it
is **not** the full 44-table O\*NET distribution. **All ~900–1,016 occupations are present**
(decision D-3); only unused *tables* are deferred, never occupations.

**Do not hand-edit.** These are upstream files. To change the set, re-fetch from O\*NET and
update the manifest below, per ADR-0002.

## What's here

Core occupation & identity

| File | What it is | Serves |
| --- | --- | --- |
| `Occupation.ttl` | Occupations: `onetSOCCode`, title, description, and links to tasks / ratings / titles / related occupations | UC-1, all |
| `JobTitle.ttl` | Alternate and sample job titles per occupation (for matching a user's phrase to an occupation) | UC-1, UC-5 |
| `ReportedJobTitle.ttl` | Titles incumbents actually report | UC-1, UC-5 |

Content-model dictionary (makes every rating readable)

| File | What it is | Serves |
| --- | --- | --- |
| `Element.ttl` | Names + definitions of every rated element: skills, abilities, knowledge, work activities, interests (RIASEC), work styles | all ratings |
| `Scale.ttl` | The rating scales (importance, level, …) | all ratings |
| `LevelScaleAnchor.ttl` | Anchor descriptions for level scales | UC-2, UC-3 |

Worker & occupation characteristics (ratings)

| File | What it is | Serves |
| --- | --- | --- |
| `Task.ttl` + `TaskRating.ttl` | Task statements and their importance / relevance / frequency | UC-1 |
| `EssentialSkillsRating.ttl` | O\*NET Skills per occupation | UC-2, UC-4, UC-9 |
| `KnowledgeRating.ttl` | Knowledge areas per occupation | UC-2, UC-4, UC-9 |
| `AbilitiesRating.ttl` | Abilities per occupation | UC-2, UC-3, UC-4, UC-9 |
| `WorkActivitiesRating.ttl` | Generalized work activities | UC-1 |
| `WorkStylesRating.ttl` | Work styles | UC-3 |
| `CareerInterestTypesRating.ttl` | RIASEC interest types | UC-3 |
| `TransferableSkillsRating.ttl` | Transferable skills | UC-4, UC-9 |

Education & preparation

| File | What it is | Serves |
| --- | --- | --- |
| `EducationRating.ttl` + `EducationCategory.ttl` | Typical education | UC-2, UC-9 |
| `TrainingAndExperienceRating.ttl` + `TrainingAndExperienceCategory.ttl` | Required training and experience | UC-2 |
| `JobZone.ttl` + `JobZoneRating.ttl` | Job Zone (overall preparation level) | UC-2, UC-3, UC-9 |

Links

| File | What it is | Serves |
| --- | --- | --- |
| `RelatedOccupationLinkage.ttl` | Occupation-to-occupation related links | UC-4, UC-9 |

Provenance

| File | What it is |
| --- | --- |
| `onet-31.0-readme.txt` | The upstream O\*NET readme (release + license), copied verbatim |

## The data model (how it connects)

- Each **`:Occupation`** (`onetSOCCode`, `title`, `description`) names its data with
  `:hasRating`, `:hasTask`, `:hasJobTitle`, `:hasReportedTitle`, and `:hasRelatedOccupation`.
- Each **`:XxxRating`** carries the survey statistics (`:dataValue`, `:n`, `:standardError`,
  CI bounds, `:domainSource`) and `:refersTo` the **`:Element`** it rates and the **`:Scale`**
  it is on. A rating does **not** name its occupation; the occupation names the rating.
- **`:Element`** is the dictionary: it holds the human-readable `:elementName` and
  `:description` for every skill, ability, knowledge area, activity, interest, and style.
  Without `Element.ttl`, every rating is an opaque UUID.
- **`RelatedOccupationLinkage`** `:linkedTo` other occupations (UC-4 / UC-9).

## Provenance (verified counts)

Verified on 2026-12-05 (`observed`; reproduce with the commands below):

- **22** Turtle tables + 1 upstream readme, **305.36 MB** on disk. Largest file
  `Occupation.ttl` **68.21 MB**. **No file exceeds GitHub's 100 MB hard limit**;
  `Occupation.ttl` and `TaskRating.ttl` (61.8 MB) exceed the 50 MB soft warning, which does
  not block a push.
- Occupations: **1,016**. Content-model elements: **3,006**. Alternate titles: **54,269**
  (plus 8,189 reported). Tasks: **18,838**, with **165,780** task ratings. Domain ratings:
  abilities 94,640 · knowledge 60,060 · skills 18,200 · work-activities 74,702 · work-styles
  37,422 · interests (RIASEC) 8,307 · transferable-skills 45,500 · education 11,495 ·
  training-&-experience 26,812. Related-occupation links: **18,460**.
- Counts are `rdf:type` subject tallies (`rg ' a :'`), a faithful proxy for record count;
  the 1,016 occupation count matches the published O\*NET-SOC total.

Reproduce:

```bash
# per-table record counts
rg -c ' a :' data/onet/*.ttl
# total size and the largest files
du -ch data/onet/*.ttl | tail -1
```

## Scope: included vs deferred

Included above = the tables UC-1…UC-10 read. **Deferred** (not in the MVP; re-addable later
per ADR-0002):

- `WorkContextRating` (133 MB) — a secondary UC-3 match signal and optional UC-10 enrichment,
  and the **only** file over GitHub's 100 MB limit.
- `SpecificInterestAreasRating` — fine-grained interest areas (the MVP matches on RIASEC
  general types).
- `SoftwareLinkage`, `SoftwareWorkplaceExample` — technology / software skills (a likely
  next enhancement).
- `MetadataValue`, `MetadataItem`, `MetadataItemResponse`, `SurveyBookletLocation` — survey
  administration metadata.
- `TaskDWALinkage`, `EmergingTask`, `TaskCategory`, `WorkContextCategory`, and the ten tiny
  element-to-element cross-link / interest-keyword files.

## Known limitations

- **Work Values are absent from this Turtle export.** UC-3 and UC-9 reference O\*NET work
  values, but this 44-file download defines no work-value elements or ratings. Verified
  (`observed`): no `WorkValue` class anywhere; the value names (Working Conditions,
  Recognition, Relationships, Independence, Support) are not in `Element.ttl`, while RIASEC
  interests and work styles are. Treat UC-3 / UC-9 "work values" as **unmet by the data on
  hand** until confirmed against the O\*NET Turtle dictionary
  (<https://www.onetcenter.org/dictionary/31.0/turtle/>).
- **Dangling references to deferred tables.** `Occupation.ttl` still asserts
  `:hasRating` / `:hasSoftware` / `:hasMetadata` / `:hasEmergingTask` edges that point at
  resources not defined here (≈305k `WorkContextRating`, ≈73k `SpecificInterestAreas`, ≈32k
  each `SoftwareLinkage` / `SoftwareWorkplaceExample` / `MetadataValue`, plus smaller sets).
  These are **valid RDF** (object IRIs with no further triples) and harmless to the MVP, which
  never dereferences them; the ingestion / MCP layer loads only the bundled subset. Closing
  them means re-adding the referenced tables.
- **Full referential integrity not yet parsed.** Headers (22/22), the linkage model, and
  `:refersTo → Element / Scale` were spot-checked (`observed`); a full RDF parse and
  integrity pass over the merged graph is deferred to the ingestion / MCP build
  (`not-assessed`).
- **IRIs are canonical O\*NET.** These files use `https://www.onetcenter.org/` IRIs and are
  unchanged; the placeholder-namespace note in the root README applies only to the
  OEWS-derived IRIs, not to these.

## Attribution (required)

This product uses data from the **O\*NET 31.0 Database** by the U.S. Department of Labor,
Employment and Training Administration (USDOL/ETA), used under the **CC BY 4.0** license
(<https://creativecommons.org/licenses/by/4.0/>). O\*NET® is a trademark of USDOL/ETA. The
files in this directory are the **official O\*NET 31.0 Turtle distribution, a subset of its
tables, copied verbatim** (byte-for-byte; see the verification in ADR-0002). Downstream use
must preserve this notice.

License terms: <https://www.onetcenter.org/license_db.html>. Upstream readme:
[`onet-31.0-readme.txt`](onet-31.0-readme.txt).
