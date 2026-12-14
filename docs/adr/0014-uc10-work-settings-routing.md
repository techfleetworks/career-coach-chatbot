# 0014 — UC-10 work settings: a deterministic, SPF-grounded company-type journey (no culture claims)

- Status: accepted
- Date: 2026-12-14
- Deciders: Morgan Denner
- Supersedes: none
- Related: ADR-0001 (closed-RAG — answer only from O\*NET + stored BLS/SPF), ADR-0005 (deterministic routing — the model never routes), ADR-0010 (SPF industries in the projection), ADR-0013 (UC-6 out-of-scope routing; the employer case hands off to here), D-8, the "Spike · Work-Environment Data" finding, UC-10, UC-6, UC-7

## Context and problem statement

UC-10 ("What different work settings are like") lets a job seeker compare **operating models** —
in-house, agency, freelance & consulting, startup — so they can choose an environment, not just an
occupation. It is also the honest, in-scope destination for UC-6 employer questions ("what's it like
to work at Google?").

The **Work-Environment spike** (and decision D-8) established the hard constraint: there is **no
authoritative, public, occupation-keyed dataset** that encodes "startup vs. agency vs. in-house
culture," and the only sources with real culture content are proprietary and ToS-restricted — they
fail our cite-everything bar. What we **can** cite is the **Tech Fleet Skills & Practices Framework
(SPF) Company Type** layer: for each of the four types, its **key deliverables** and **stakeholders**.
That data is already committed (`data/spf/spf-framework.json`, `companyTypes`), CC BY 4.0.

So the problem is: how to ship UC-10 grounded **only** in the SPF company-type facts — describing a
type, comparing two, tying the comparison to the user's UC-3 work values, and handling a named-company
question — **without** making a subjective culture claim, naming a specific employer, or inventing
anything, and without the model deciding scope (ADR-0005).

## Decision drivers

- **Closed-RAG + no fabrication** (ADR-0001): every company-type fact comes from the SPF records and
  carries an SPF citation, kept distinct from O\*NET/BLS (UC-7). No culture adjectives, no employer.
- **Deterministic routing** (ADR-0005): detecting the work-settings intent and which type(s) a message
  names is pure service-layer logic, like every other route.
- **Honest boundary** (D-8 / spike): the journey answers "what's an agency like vs. in-house," never
  "what's it like at [Company]"; a named company routes to the occupation (UC-1) + the type view.
- **Reuse, don't duplicate**: the data already loads for UC-4 industries; add the company-type layer
  through the same SPF loader and the same retrieval contract, not a new path.

## Considered options

### Option 1 — A deterministic, single-turn work-settings journey over the SPF company-type layer (chosen)

Extend the retrieval contract with `companyTypes(): CompanyType[]` (loaded by the existing `loadSpf`,
degrading honestly to `[]`). Add `isWorkSettingsStart` and `namesCompanyTypes` to `intent.ts` (pure
regex). A new `work-settings.ts` service module renders three deterministic shapes from the SPF facts —
**present all four**, **describe one**, **compare two** — each SPF-cited, BLUF-first and chunked, with
the comparison's "which fits you?" tied to UC-3 work values (framed as the user's values, routing to
discovery). The UC-6 employer route (ADR-0013) now offers this view instead of "coming soon." No model
call; no state on the wire (it is single-turn).

### Option 2 — Enrich with O\*NET Work Context / BLS firm-size data as the main answer

Rejected as the primary layer. The spike showed these describe the **occupation generically** or the
**firm**, not the org type, and attaching them to "your experience in this setting" is an inference,
not a measured fact. Per the ticket they are **optional enrichment, each labeled distinctly** — so
they are deferred, not the spine of UC-10, and nothing unlabeled is presented as a company-type fact.

### Option 3 — Let the model describe what each setting is like

Rejected. It violates ADR-0001/0005 and is exactly how a subjective culture claim ("agency hustle,"
"startup chaos") gets invented — the spike's explicit non-goal.

## Decision outcome

Chosen: **Option 1.** A deterministic SPF-company-type journey. The facts (deliverables, stakeholders)
are grounded and SPF-cited; the compare's value-framing is derived strictly from those facts (whether a
**Client** is a stakeholder; whether the deliverables are project-based vs. product/venture) and is
phrased as "if this matters to you," routing to UC-3 for the user's actual values — never asserted as
culture. A named company gets the UC-6 "types, not employers" line plus the occupation (UC-1) and this
view.

### Consequences

- Good: real, citable value ("agency vs. in-house, by what each delivers and who you work with") with
  no overpromise; fully deterministic and unit-testable; the model is never consulted.
- Good: closes the F2 loop — the employer route now routes to a built view, not "coming soon."
- Good: reuses the SPF loader and the `{source:"SPF"}` citation; no second data path.
- Bad / accepted: the "which fits you?" value hooks are an **inference from the SPF facts**, not SPF
  facts themselves; they are labeled as considerations ("if X matters to you") and routed to UC-3, never
  cited as SPF or stated as culture.
- Bad / accepted: O\*NET Work Context / BLS firm-size **enrichment is deferred** (optional per the
  ticket). Because the journey cites **only** SPF, nothing is ever presented as unlabeled enrichment —
  the "enrichment kept separate" guarantee holds by construction until enrichment is added.
- Bad / accepted: `namesCompanyTypes` includes "consulting/consultant," which overlaps the Management
  Analysts occupation; it is therefore **not** a top-level trigger — it only resolves a type **after**
  `isWorkSettingsStart` has already matched an explicit settings frame, so an occupation query never
  routes here. Documented and tested.

### Confirmation

`features/uc10-work-settings.feature` encodes the four UC-10 scenarios; `tests/uc10-work-settings.test.ts`
asserts: describing a type lists its SPF deliverables + stakeholders and cites **only** SPF; comparing
two contrasts their deliverables/stakeholders and offers the UC-3 "find what fits me" route; a named
company gets "types, not employers" + the occupation and type view with no culture claim and no
citation; every work-settings response cites `SPF` and never O\*NET/BLS (enrichment stays separate); and
an occupation query ("consultant") is **not** hijacked into the journey. The architecture gate, `tsc`,
and a fresh-context `judge-arch` review gate the change.
