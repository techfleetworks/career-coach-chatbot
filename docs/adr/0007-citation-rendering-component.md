# ADR 0007 — Citations are a dedicated, source-distinct presentation component

- Status: accepted
- Date: 2026-12-13
- Deciders: Morgan Denner
- Builds on: ADR-0001/0004 (closed-RAG, every record carries a citation) and the UC-7 requirement.

## Context and problem statement

Board ticket D4 (UC-7) is the user-facing half of grounding: every grounded answer must show a
visible, per-source citation so a user can verify and trust each claim. The three sources must be
**visually distinct** — O*NET occupational facts, BLS OEWS wages (with the data year), and the
Tech Fleet SPF — and each cited occupation must show its O*NET-SOC code. The same mechanism must
also work per-item for the shortlist and plan answers still to come (Epic E).

The foundation already attached `Citation[]` to every response and rendered a basic chip inline in
`page.tsx`, distinguished by color and the source label. Two gaps remained: the distinction leaned
on color plus label only (no non-color, non-text affordance and no explicit accessibility), and the
chip was inline in the page, so a future per-item shortlist/plan would have to duplicate it.

## Decision drivers

- UC-7: per-source, per-item citations; sources visibly distinct; SOC code shown; BLS year shown.
- Accessibility (WCAG 1.4.1 "Use of Color"): the source must be tellable without relying on color.
- Reuse: one citation contract for per-message and per-item (Epic E) rendering — no second copy.
- Testability without a DOM: the text formatting must be a pure function.

## Considered options

1. **Keep the inline chip in `page.tsx`.** Rejected: not reusable for per-item shortlists/plans
   (Epic E would copy it), and its distinction was color + label only, with no stated a11y.
2. **Chosen: a reusable `Citations` / `CitationChip` component plus a pure `src/shared/citation.ts`.**
   The pure module owns the text (full source name + visible label + SOC code); the component owns
   the visual treatment and distinguishes each source **three ways — color, icon, and the leading
   text label** — so color is never the only cue. Both the component and the pure module are
   client-safe (no `server-only`), and the text helpers are unit-tested.

## Decision outcome

Chosen: option 2.

- `src/shared/citation.ts` (pure, client-safe): `SOURCE_META` (full name per source, exhaustive
  over `Source`), `citationText(c)` (label + occupation + SOC), `citationAriaLabel(c)` (names the
  source in words).
- `src/app/components/Citations.tsx`: `CitationChip` (color + distinct icon + text + aria-label)
  and `Citations` (a labelled `role="group"` of chips). Source → color and source → icon maps are
  exhaustive over `Source`, so adding a source is a compile error until it is styled.
- `page.tsx` renders `<Citations citations={r.citations} />`; the inline chip is removed.

## Consequences

- Good: one citation contract, reused per-message now and per-item for Epic E; distinction is
  color + icon + text (robust and accessible); the text formatting is unit-tested.
- Cost / accepted: SPF styling is defined though SPF facts are not surfaced in an answer yet
  (they arrive with the SPF-backed journeys); per-item usage lands with Epic E. The three source
  colors reuse the theme's primary/secondary plus `warning` for SPF; the full G0 design system may
  restyle them later.
- Confirmation: `tests/citation.test.ts` (citationText shows title + SOC; BLS label carries the
  year; SOURCE_META is exhaustive and names each source), `features/uc7-citations.feature`,
  `npm run check:architecture`, and the production build (component type-checks).
```
