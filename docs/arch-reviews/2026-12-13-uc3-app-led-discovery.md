# Architecture review — UC-3 app-led discovery (feat/uc3-app-led-discovery)

- Date: 2026-12-13
- Change: branch `feat/uc3-app-led-discovery` (board ticket E1; ADR-0009)
- Mode: fresh-context subagent review, four-questions matrix over every changed code file
- Verdict: **PASS** — 4 findings (1 med, 3 low), none blocking. All 4 addressed (3 fixed, 1 pinned by test). Gates re-run green.

## Scope (6 code files)

`src/shared/types.ts` (wire types), `src/server/service/discovery.ts` (NEW state-machine),
`src/server/service/chat-service.ts` (routing), `src/server/service/intent.ts` (isDiscoveryStart),
`src/app/api/chat/route.ts` (pass-through), `src/app/page.tsx` (choices UI).

Reviewed for intent: `docs/adr/0009-app-led-discovery-state-machine.md`, `features/uc3-app-led-discovery.feature`, `tests/uc3-discovery.test.ts`.

## Matrix (file × four questions)

| File | Boundary | Ownership | Dependency | Error handling |
|---|---|---|---|---|
| shared/types.ts | cleared (data) | n/a | cleared (client-safe) | n/a |
| service/discovery.ts | cleared | cleared (stateless) | cleared (no egress/DOM) | cleared |
| service/chat-service.ts | cleared (thin branch) | cleared | cleared | cleared |
| service/intent.ts | **F1 (med)** | n/a | cleared (pure) | n/a |
| api/chat/route.ts | cleared (thin) | cleared | cleared (type-only) | cleared (reports) |
| app/page.tsx | cleared (view) | cleared | cleared (no @/server) | cleared |

## Findings and resolutions

- **F1 (boundary/correctness, med)** — the discovery regex matched "right for me"/"suits me",
  hijacking named-occupation questions ("Is a registered nurse right for me?") into the generic
  intake, since discovery routes before resolution. **Fixed** — removed those phrasings; negative
  tests added.
- **F2 (ownership/trust, low)** — `normalizeState` validated the `conflict` shape but not its
  values, so a tampered state could push an arbitrary string into the profile. **Fixed** — conflict
  entries intersected with known interest tokens; regression test added.
- **F3 (boundary/smell, low)** — the shortlist "Start over" worked only because its label matched
  the router regex; fragile. **Pinned** — a test now asserts the restart label satisfies
  `isDiscoveryStart`, so a rename fails CI.
- **F4 (a11y, low)** — the choices button group rendered outside the live region. **Fixed** —
  `aria-live="polite"` on the choices group.

Cleared with evidence: no secret leak, no boundary/ownership/dependency violation, no swallowed
error. `src/shared` stays client-safe (no `server-only`/`@/server`); the client bundle imports no
`@/server/*`; the gateway remains the only egress; discovery holds no state between turns; the
relax and narrow loops terminate.

## Gates after fixes

- `node scripts/check-architecture.mjs` → PASS (exit 0)
- `tsc --noEmit` → exit 0
- `vitest run` → 49 passed (uc3-discovery: 13)

Canonical record: `docs/arch-reviews/entries/20261213T201500Z-uc3-app-led-discovery.json`.
