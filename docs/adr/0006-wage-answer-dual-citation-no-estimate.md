# ADR 0006 — Wage answer: a deterministic journey, dual-cited, that never estimates

- Status: accepted
- Date: 2026-12-13
- Deciders: Morgan Denner
- Supersedes: none. Extends ADR-0005 (deterministic intent routing) and builds on ADR-0004 (retrieval topology).

## Context and problem statement

Board ticket D3 (UC-8) adds a wage journey: a user asks "how much does a nurse make?" and
gets a bottom-line median wage, with ranges on request, cited to **BLS OEWS** kept visibly
distinct from the **O*NET** occupation, and an honest "no figure" when OEWS has no annual
median for that occupation. Wage is the one fact in this app that comes from a *different*
source (BLS) than the occupation identity (O*NET), and it is the fact a user is most likely to
want invented when it is missing. So the decision is about two things: how the wage question is
routed and answered, and how the app refuses to estimate.

The foundation already retrieves a single median line (`getWage`) and surfaces it inside the
explore answer (UC-1). D3 needs a *dedicated* answer: median up front, percentiles/mean/hourly
on expand, dual citation, and a no-estimate honesty fork.

## Decision drivers

- Closed-RAG discipline: never invent or estimate a wage; a missing figure must be honest (UC-6).
- UC-7: the BLS wage and the O*NET occupation must be cited as distinct sources.
- Testability without a model key (consistent with ADR-0005): routing and the answer shape must
  be deterministic and unit-testable; the LLM only phrases already-retrieved figures.
- Don't disturb the shipped explore answer (D1), which uses the single-line `getWage`.
- Out of scope, stated: employment outlook and regional/state wages (board scope for D3).

## Considered options

1. **Let the LLM answer the wage question from a free-form prompt.** Rejected: the model could
   invent a number, add outlook, or blur the BLS/O*NET distinction. Wage is exactly where
   fabrication is most tempting and most harmful.
2. **Extend `getWage` to return several records (median + range).** Rejected: `getWage` is used
   by the explore answer as one summary line; making it multi-record conflates the BLUF-vs-expand
   decision (which belongs to the service) with retrieval, and disturbs a shipped journey.
3. **Chosen: a structured `getWageDetail` primitive in retrieval + a `buildWage` formatter in the
   service, with "wage" added as a third deterministic intent.** Retrieval owns the wage *facts*
   (median, 10th/90th percentile, mean, hourly, year, source title, BLS citation) read-only from
   OEWS. The service decides BLUF vs expand, pairs the BLS citation with an O*NET citation, and
   owns the no-estimate honesty fork. `getWage` (the explore one-liner) is **derived from**
   `getWageDetail`, so there is a single wage derivation.

## Decision outcome

Chosen: option 3.

- **Routing:** `classifyIntent` (ADR-0005) gains a `"wage"` intent, detected by word-boundary
  wage signals (`how much`, `pay`, `salary`, `wage(s)`, `earn*`, `paid`). Requirements still takes
  precedence over wage over explore. Three words are deliberately NOT signals: "make" (it
  substring-matches "makeup artist"; "how much" covers "what does a nurse make"), and **"compensation"
  and "income"**, because those are O*NET occupation-title words ("Compensation and Benefits
  Managers", "income tax preparers") — using them as signals would both misroute questions about
  those occupations and strip the title word from the resolver phrase. The same two words are
  excluded from `occupationPhrase`'s wage-noun stripping for the same reason.
- **Retrieval:** `getWageDetail(socCode) → WageDetail | null`. Null when there is no OEWS row **or**
  no annual median — both yield the honest no-figure answer. `getWage` calls it and formats the
  one-line median for explore.
- **Service `buildWage`:** BLUF median; a "Pay range" section (10th–90th percentile, mean, hourly)
  shown on expand; a "Source" line naming BLS OEWS and O*NET distinctly and stating outlook/region
  are out of scope; citations `[BLS OEWS, O*NET]`. When `getWageDetail` is null, an honest
  "no annual median wage" answer with the O*NET citation only — it never estimates.
- **Rendered deterministically, NOT phrased by the model.** Unlike explore/requirements, the wage
  answer does not go through the LLM phrasing seam. Wage is a hard figure and the fact a user is
  most likely to want invented; letting the model reword the headline would risk a silent digit
  drift that nothing verifies. So the exact grounded number ships as-is. This is what makes the
  no-fabrication guarantee hold for the path that actually ships, not only for a fallback.

## Consequences

- Good: wage answers are deterministic, dual-cited, and cannot fabricate a figure; the honesty
  fork is unit-tested over real data (Dancers, 27-2031.00, has no OEWS annual median).
- Good: a single wage derivation (`getWageDetail`); explore keeps its one-line summary unchanged.
- Cost / accepted: percentile labels assume OEWS `annualPct10`/`annualPct90` semantics; employment
  outlook and regional wages are out of scope and the answer says so; an occupation OEWS reports
  only hourly for (e.g. Dancers) is treated as "no annual median", which is honest but not a range.
- Confirmation: `tests/intent.test.ts` (wage classification incl. the "makeup" guard),
  `tests/uc8-wages.test.ts` (BLUF + dual citation, ranges on expand, no-figure honesty),
  `features/uc8-wages.feature`, and `npm run check:architecture`.
```
