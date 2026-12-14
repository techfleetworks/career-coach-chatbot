# 11. Career plan journey (UC-9) and a shared background-intake

- Status: accepted
- Date: 2026-12-14
- Supersedes: none
- Superseded by: none
- Relates to: ADR-0004 (retrieval owns grounded computation), ADR-0005 (deterministic routing, the model never routes), ADR-0009 (UC-3 discovery state-machine), ADR-0010 (UC-4 transfer journey + SPF→O*NET crosswalk)

## Context and Problem Statement

E3/UC-9 is "build a career plan from my background and my goal." The app must capture a background
(a prior industry, a past job title, or plain-language skills — exactly what UC-4 already captures),
capture a goal (a target occupation, or run UC-3 discovery to choose one when the user has none),
then produce a plan that **leads with what already transfers**, names the gap between the two O*NET
skill sets, suggests stepping-stone occupations, and stays honest about preparation (typical Job-Zone
preparation, never a guarantee or a timeline; pay from BLS per UC-8).

Two design problems:

1. **Background capture already exists** in `transfer.ts` (UC-4): the same three-path intake
   (industry seed → confirm/edit, past role → resolve, skill cards). UC-9 needs the identical
   capture, then a *different* ending (build a plan instead of showing transfers). Re-implementing
   the capture in a `plan.ts` would be a second copy of ~120 lines of state-machine logic — the
   exact drift ADR-0010 foresaw ("revisit when the third journey lands"). It has landed.

2. **The plan itself is a grounded computation** over two O*NET occupations' skill sets: the
   intersection (what transfers), the difference (the gap), and occupations sharing skills with
   both (stepping stones). Where does that computation live, and where does the goal-unknown fork
   (hand off to UC-3, then resume the plan) sit without an import cycle?

## Decision Drivers

- No second implementation of the background capture (global rule: never create a second way to do
  something that already has a way; the third consumer now justifies the shared abstraction).
- Grounded computation stays in the retrieval layer, which owns the graph (ADR-0004); the service
  orchestrates and renders.
- No import cycle between the two journeys that share capture.
- The model never routes and never invents; the plan is 100% derived from O*NET records (ADR-0005),
  each part cited (UC-7), and recovers honestly when data is absent (UC-6).
- Preserve the shipped UC-3 and UC-4 behavior (their test suites are the regression guard).

## Considered Options

1. **Extract the background capture into a leaf `background-intake.ts` that both `transfer.ts`
   (UC-4) and `plan.ts` (UC-9) drive; add a `buildPlan` retrieval tool for the grounded plan; a
   `plan.ts` state-machine owns goal capture, an embedded UC-3 discovery for the goal-unknown fork,
   and rendering.**
2. **No extraction — `plan.ts` re-implements the three-path capture**, sharing only the data
   (option tables) and the retrieval calls.
3. **A single generic "journey envelope"** that unifies discovery, transfer, and plan wire state and
   step dispatch in one module.

## Decision Outcome

Chosen: **Option 1.**

- **`background-intake.ts`** (new, leaf: imports only shared types + retrieval) owns the capture
  state-machine and returns a discriminated `CaptureOutcome` — `turn` (ask again), `captured` (a
  ready `Background` plus provenance), or `pivot-discovery` (the user chose "find a fit for me" from
  recovery). It knows nothing about transfers or plans and never wraps a wire field itself; each
  caller wraps the neutral `CaptureTurn` into its own wire field. `CaptureState` is the existing
  `TransferState` shape, so UC-4's wire contract and tests are unchanged.
- **`transfer.ts`** becomes a thin consumer: wrap capture turns in the `transfer` wire field; on
  `captured`, call `findTransferable` and render the UC-4 shortlist (unchanged output).
- **`plan.ts`** (new) is a second consumer: wrap capture turns in `plan.capture`; on `captured`,
  store the `Background` and move to goal capture. Goal capture resolves a typed/picked target
  occupation (→ `buildPlan`), or on "help me pick" runs an **embedded UC-3 discovery** (reusing
  `advanceDiscovery`, carrying the captured background across every discovery turn), then offers the
  discovered occupations as targets. No import cycle: both journeys import the leaf; neither imports
  the other; `plan.ts` reuses `discovery.ts` one-way.
- **`buildPlan(background, targetSoc)`** is a new retrieval tool returning a `CareerPlan` record:
  `transfers` = target's required elements the background already has; `gap` = the rest; stepping
  stones = occupations sharing ≥1 element with both the background and the target; plus the target's
  tasks, Job Zone, and related occupations (for lower-barrier alternatives). All element names are
  real projection facts (no invention). The service renders it transfer-first, chunked, and cited,
  and applies the UC-2 education-ceiling honesty when the user states one.
- A new `acceptsText` flag on `ChatResponse` lets the goal turn offer a "help me pick" choice **and**
  accept a typed target in the same turn (the UC-4 role step kept its no-choices convention).

### Consequences

- Good: one background capture, reused by two journeys and ready for a fourth; the plan computation
  is grounded and owned by retrieval; the goal-unknown fork reuses real UC-3 discovery with no
  duplication and no cycle; UC-3/UC-4 outputs are unchanged (their suites still pass).
- Good: every plan part is a cited O*NET record; absent data recovers honestly (UC-6); preparation
  is stated as typical, never a guarantee or timeline.
- Bad / accepted: `transfer.ts` was refactored (not merely extended), so UC-4's tests are now the
  load-bearing proof that capture behavior did not change — an accepted cost, paid once. A third
  wire-state field (`plan`) joins `discovery` and `transfer`; the full journey-envelope unification
  (Option 3) is deliberately **still deferred** — doing it now would refactor three shipped journeys
  at once. The three fields are wrapped uniformly by the UI, so the cost is small and bounded.
- Bad / accepted: the embedded discovery carries the background as plain wire arrays through the
  goal-selection turns; like all journey state it is client-echoed and re-validated server-side, so
  an edited background only changes the editor's own plan (same trust model as ADR-0009/0010).

## Rejected Options

- **Option 2 (re-implement capture):** a second copy of the three-path state machine — the precise
  duplication the global rules forbid and ADR-0010 said to remove at the third journey.
- **Option 3 (generic journey envelope):** the right long-term shape, but unifying three shipped
  journeys' wire state and dispatch in this PR risks regressing UC-1/2/3/4 for a refactor UC-9 does
  not need. Deferred, now with three concrete consumers to design it against.

## Confirmation

`tests/uc9-plan.test.ts` exercises: the shared capture reused by the plan journey (industry/role/
skills → a `Background`); goal resolution (typed target → plan; ambiguous → UC-5 pick-list; unknown
→ honest recovery); the goal-unknown embedded-discovery fork preserving the background; `buildPlan`'s
transfer/gap/stepping-stone set logic over the real projection; the transfer-first ordering (what
transfers is rendered before the gap); the Job-Zone-too-high honesty with lower-barrier alternatives;
and that every rendered plan part carries an O*NET citation. UC-3 (`uc3-discovery`) and UC-4
(`uc4-transfer`) suites must stay green (capture-extraction regression guard). `features/uc9-plan.feature`
holds the six UC-9 scenarios. The mechanical architecture gate (`npm run check:architecture`) and a
fresh-context `judge-arch` review gate "done".
