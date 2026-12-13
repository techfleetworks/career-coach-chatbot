# Architecture review — D2 (UC-2 "what it takes")

- **Date:** 2026-12-13T16:07:00Z
- **Change ref:** `feat/uc2-what-it-takes` (vs `origin/main`)
- **Reviewer:** judge-arch, fresh context (general-purpose subagent)
- **Standard:** ADR-0004 (retrieval topology) + ADR-0005 (intent routing) + four-layer closed-RAG design
- **Verdict:** PASS — 0 blocking violations, 5 advisory findings. F1/F4/F5 fixed, F2 pinned with tests, F3 accepted (documented).

Canonical record: [`entries/20261213T160700Z-uc2-what-it-takes.json`](entries/20261213T160700Z-uc2-what-it-takes.json).

## Hard invariants (all clean)

- **Boundary:** intent routing + requirements/ceiling logic live in the service; the route stays thin; the Job-Zone/education mapping is in the domain/service layer.
- **Ownership:** `related[]` and the display `related` records are both read-only projections of one record, computed per request (now derived once). No stored/mirrored fact.
- **Dependency direction:** `intent.ts` imports only `server-only`; no request/response/DOM in service/retrieval; `src/shared` stays client-safe; key confined to the gateway.
- **Error handling:** `phraseOrGround` recovers on `GatewayError`, else re-throws → route returns 502. No swallowed errors; closed-RAG honesty notes survive even if the model ignores them (they're in the deterministic fallback).

## Findings & resolution

| # | Sev | Where | Resolution |
|---|-----|-------|-----------|
| F1 | med | intent.ts `occupationPhrase` | **Fixed** — strip with/without/but/only situation tails; +2 unit cases. |
| F2 | med | json-retrieval strict-winner | **Pinned** — `tests/resolver.test.ts` (winner→one, tie→many, none→none); accepted per ADR-0005. |
| F3 | low | json-retrieval `stem` | **Accepted** — naive but symmetric; documented. |
| F4 | low | json-retrieval related | **Fixed** — derive `related[]` once; display formatted from it. |
| F5 | low | no mechanical gate | **Fixed** — added `npm run check:architecture` (`scripts/check-architecture.mjs`). Full CI wiring + mutation test = board H2. |

## Gates

- `npm run check:architecture` — **PASS** (new this change).
- `tsc --noEmit` — clean. `vitest run` — **15/15** pass. Production build — green.
