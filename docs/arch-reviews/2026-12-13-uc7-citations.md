# Architecture review — D4 (UC-7 citation rendering)

- **Date:** 2026-12-13T19:06:00Z
- **Change ref:** `feat/uc7-citations` (branched from `main`, which already has D2 + D3)
- **Reviewer:** judge-arch, fresh context (general-purpose subagent)
- **Standard:** ADR-0007 + the four-layer design (shared is client-safe) + UC-7
- **Verdict:** PASS — 0 blocking, 2 low notes (neither a regression; both accepted/deferred).

Canonical record: [`entries/20261213T190600Z-uc7-citations.json`](entries/20261213T190600Z-uc7-citations.json).

## Hard invariants (all clean)

- **Dependency direction (the risk for this change):** the client bundle cannot reach server-only
  code or the OpenRouter key. `src/shared/citation.ts` is React-free and imports only `./types`
  (type-only); `Citations.tsx` imports only react/MUI/`@shared`; no `@/server` import in any app
  component or shared file (only `route.ts`, the boundary).
- **Boundary:** citation *text* in the pure shared module, *visual* treatment in the component,
  `page.tsx` is wiring only (the inline chip was deleted).
- **Ownership:** one source of truth for citation text (`citationText`); the duplicate label
  template in `page.tsx` was removed, not left behind.
- **Error handling:** empty citations render nothing; `Source`→color/icon/meta maps are exhaustive
  `Record<Source,…>`, so an unstyled source is a compile error, never a runtime `undefined`.
- **Accessibility:** distinction is color + icon + leading text label + a words-only `aria-label`;
  SOC code and BLS year shown; the row is a labelled `role="group"`.

## Low notes

| # | Sev | Where | Resolution |
|---|-----|-------|-----------|
| L1 | low | citation.ts | **Accepted/deferred** — BLS year stored in both `Citation.year` and the label; only the label renders. Pre-existing (D3/foundation), documented in ADR-0006/0007. The clean fix ripples into merged D3 code, so it's left for a small follow-up, not widened into this UI PR. |
| L2 | low | Citations.tsx | **Accepted** — array-index keys on static, non-reordered lists. No action. |

## Gates

- `npm run check:architecture` — **PASS** (exit 0).
- `tsc --noEmit` — clean. `vitest run` — **28/28** pass. Production build — green.
