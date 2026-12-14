# 0010 · UC-4 transfer journey and the SPF/plain-language → O*NET skill crosswalk

- Status: accepted
- Date: 2026-12-14
- Deciders: Morgan Denner
- Supersedes: none
- Relates to: ADR-0004 (retrieval topology), ADR-0005 (deterministic routing), ADR-0008
  (discovery & transfer matching engine), ADR-0009 (app-led discovery state machine)

## Context and problem statement

Board ticket **E2 / UC-4** ("Careers my background transfers to") asks the app to lead a
career-switcher from a background they *can* describe — a prior **industry**, a **past job
title**, or **plain-language skills** — to a cited shortlist of occupations that reuse what they
already have, each naming the transferable skill, surfacing non-obvious cross-field moves, and
never dead-ending. The person must never be required to know an O*NET term (accessibility NFR:
plain language, guided choices, no résumé upload).

The matching **engine already exists** — B4's `findTransferable(Background)` (ADR-0008) ranks
occupations by shared O*NET skills/abilities/knowledge and flags cross-field transfers when the
background is seeded from an occupation (`fromSocCode`). E2 is the **journey** that captures a
background three ways and feeds that engine.

Two problems have to be solved to build it:

1. **A vocabulary gap.** The SPF transferable-skill names (e.g. "Data Analysis", "Collaboration",
   "Written Communication", "Object-oriented Programming Languages") and everyday skill phrasings
   are **not** O*NET element names. The committed O*NET projection exposes a controlled vocabulary
   of 10 skills, 47 abilities, and 33 knowledge areas (e.g. "Critical Thinking", "Writing",
   "Mathematical Reasoning", "Computers and Electronics"). There is almost no string overlap. To
   map an industry/skill background to occupations, SPF/plain-language terms must be **translated**
   to O*NET element names before `findTransferable` can match them. The ticket calls this out:
   "maps those to O*NET skills, abilities, and knowledge."
2. **A guided, multi-path intake** with confirm/edit, clarification (UC-5), and no-match recovery
   (UC-6), run without a server session.

## Decision drivers

- Reuse the B4 engine; do not build a second matcher.
- Stay closed-RAG: occupation facts and the skill names shown to the user are **O*NET** data; the
  app never invents a transferable skill or an occupation.
- Keep grounded-data ownership in the retrieval layer; the service orchestrates (ADR-0004).
- Match the shipped UC-3 shape: a stateless state-machine with state on the wire (ADR-0009), so
  there is no session store and the intake stays transient (privacy NFR).
- A missing SPF file must degrade only the transfer-industry/skills paths, not the whole app.

## Considered options

### For the vocabulary gap (the translation layer)

- **A — A curated SPF/plain-language → O*NET crosswalk, owned by the retrieval layer.** A committed
  data file maps each skill phrase to zero or more O*NET element names in the projection's
  vocabulary; the retrieval layer loads it and exposes `mapToBackground(phrases) → Background`.
- **B — Map at the occupation level instead:** resolve each SPF industry's `commonJobTitles` to an
  occupation and seed via `fromSocCode`. Rejected: the ticket requires confirm/edit at the
  **skill** level ("seeds the transferable skills the user confirms or edits"), not the title
  level, and a title ≠ the industry's transferable-skill set.
- **C — Let the model map the terms.** Rejected: it would reintroduce model knowledge into the
  grounding path (violates closed-RAG and ADR-0005's "the model never routes").

### For the intake

- **A — A stateless transfer state-machine, state on the wire**, parallel to `discovery.ts`
  (ADR-0009), with a separate `transfer?` field on the chat envelope.
- **B — A generic journey envelope** unifying discovery + transfer + (future) plan state. Rejected
  **for now**: it would refactor shipped UC-3 and risk regressing it, to serve a generalization
  that is still only one more journey away. Revisit when the third journey (E3/UC-9) lands.

## Decision outcome

**Chosen: A + A.**

1. **A curated skill crosswalk as a deterministic translation layer**, not a grounded fact source.
   It lives in `data/spf/skill-onet-crosswalk.json` and is loaded by the retrieval layer alongside
   the SPF framework. The retrieval contract gains `listIndustries()`, `getIndustrySeed(slug)`
   (SPF skills + an **SPF** citation, for the confirm/edit step), and `mapToBackground(phrases)`
   (the crosswalk translation into an O*NET `Background`). The service composes
   `mapToBackground → findTransferable`.

   The crosswalk is **analogous to intent routing** (ADR-0005): a deterministic, auditable
   translation the app owns, not a fact asserted to the user. The user only ever sees **O*NET
   element names** as the shared/transferable skills and **O*NET occupations** as results — both
   grounded. A phrase with no defensible O*NET equivalent is **deliberately left unmapped** (it
   contributes nothing); the crosswalk never invents an equivalence to force a match. Each mapping
   is a conservative, reviewer-defensible equivalence, documented in the file header.

2. **A stateless `transfer.ts` state-machine**, mirroring `discovery.ts`. Three paths:
   - **Industry** → `listIndustries` pick-list → `getIndustrySeed` → confirm/edit the SPF skills
     (SPF-cited) → `mapToBackground` → `findTransferable`.
   - **Past title** → `resolveOccupation`; one match → `findTransferable({fromSocCode})`
     (cross-field flagged from the source SOC major group); several → a UC-5 pick-list; none →
     recovery.
   - **Skill cards** → tap plain-language cards → `mapToBackground` → `findTransferable`.
   No-match/unrecognized background recovers warmly with choices (pick skills, switch to guided
   discovery UC-3, start over) — never a dead end (UC-6). The wire state is re-validated
   server-side (`normalizeState`), so an edited state only changes the user's own result.

The transfer state rides on a new optional `transfer?` field on `ChatResponse`/`ChatRequest`,
parallel to `discovery?`.

### Consequences

**Positive**
- Reuses the B4 engine unchanged; E2 is orchestration + translation only.
- Everything the user sees is grounded (O*NET occupations and element names; SPF citation on the
  seed step). No invented skills or careers.
- SPF loads optionally: a missing/corrupt SPF or crosswalk file degrades only the industry/skills
  transfer paths (honest recovery), never O*NET/wage features (resilience).
- No session store; intake is transient (privacy NFR).

**Negative / accepted**
- The crosswalk is a **curated artifact**, so its quality is a judgment call, not a cited fact. We
  bound the risk by: mapping only to element names that exist in the projection, leaving fuzzy
  terms unmapped rather than forcing a match, and documenting each mapping's basis. It is
  reviewed in the same change by `judge-arch`.
- Industry/skills paths cannot compute "cross-field" (no source SOC), so the cross-field flag is
  surfaced only on the past-title path. Accepted: those paths still span fields; the flag is an
  enrichment, not a correctness requirement.
- A second journey-state field (`transfer?`) sits beside `discovery?`. Accepted now; generalize to
  one envelope when E3 adds the third (noted above).

### Confirmation

- `tests/uc4-transfer.test.ts`: the three paths reach `findTransferable`; the crosswalk translates
  known phrases to real O*NET elements; no-match recovers with next taps; an edited wire state is
  normalized; `mapToBackground` of an unmapped phrase yields an empty background.
- `features/uc4-transfer.feature`: the 5 UC-4 Gherkin scenarios.
- `npm run check:architecture` holds the layer boundaries (service→retrieval, no HTTP/DOM/fetch in
  service/retrieval; `src/shared` client-safe).
- `judge-arch` fresh-context review (PASS or waived) before done.

## More information

- UC-4 spec and the 5 Gherkin scenarios: "2 · MVP Use Cases" (Notion).
- SPF source: Tech Fleet Skills & Practices Framework (CC BY 4.0),
  `data/spf/spf-framework.json`. O*NET-SOC codes illustrative.
