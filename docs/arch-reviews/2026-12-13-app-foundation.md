# Architecture review — app foundation (closed-RAG chat)

- **Date:** 2026-12-13T15:03:33Z
- **Change ref:** `feat/app-foundation` (vs `origin/main`)
- **Reviewer:** judge-arch, fresh context (general-purpose subagent)
- **Standard:** ADR-0001/0002/0003 + four-layer closed-RAG design (no `decisions.md`; standard observed from committed ADRs)
- **Verdict:** 6 findings (0 high, 2 med, 4 low). Hard invariants clean. F1/F2/F3/F5/F6 fixed in-branch; F4 accepted. **PASS after fixes.**

Canonical machine-readable record: [`entries/20261213T150333Z-app-foundation.json`](entries/20261213T150333Z-app-foundation.json).

## Matrix (15 code files × 4 questions, 60 cells)

All cells cleared/n-a with evidence except: route.ts Q2 (F1), env.ts Q2 (F1 co-owner), load.ts Q4 (F3). Full per-cell matrix in the JSON entry.

- **Q1 boundary:** all clear — no business logic in `route.ts` (input validation only) or React components; service/retrieval own decisions.
- **Q2 ownership:** one issue (F1) — the length-bound had two owners and the validated one was unreachable. All retrieval/data read-only.
- **Q3 dependency direction:** all clear — domain/service/gateway/retrieval free of request/response/session/cookie/DOM; `src/shared` client-safe; key confined to the gateway via validated env.
- **Q4 error handling:** one low (F3, recover-without-report on load). Every other catch recovers/retries/reports.

## Findings & resolution

| # | Sev | Question | Where | Resolution |
|---|-----|----------|-------|-----------|
| F1 | med | ownership | route.ts + env.ts | **Fixed** — single key-independent `getMaxMessageChars()` owner; validated; route calls it. Verified 5000-char → HTTP 413. |
| F2 | med | over-eng | chat-service.ts | **Fixed** — removed dead bluf compute + misnamed param + void'd local. |
| F3 | low | error-handling | load.ts | **Fixed** — `console.error` before fallback; recovery kept. |
| F4 | low | over-eng | smoke-retrieval.mjs | **Accepted** — file disclaims being source of truth; tracked. |
| F5 | low | over-eng | page.tsx | **Fixed** — `send(s.label)`. |
| F6 | low | over-eng | env.ts | **Fixed** — removed dead `RETRIEVAL_INDEX_PATH`. |

## Grep battery (dependency direction)

Run over `src/server/` and `src/shared/`: no Next.js request/session/cookie/DOM objects in domain code; `fetch` only in the gateway (its job); `src/shared` imports nothing `server-only`; all 8 server modules import `server-only`. Full commands + output in the JSON entry.

## Mechanical gate

No repo-level `npm run check:architecture` gate exists yet — tracked by board ticket **H2** (CI gates). The review half (this record) is complete; the mechanical half is future work in that ticket.
