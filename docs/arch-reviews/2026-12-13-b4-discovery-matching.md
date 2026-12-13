# Architecture review — B4 discovery & transfer matching (feat/b4-discovery-matching)

- Date: 2026-12-13
- Change: branch `feat/b4-discovery-matching` (board ticket B4; ADR-0008)
- Mode: fresh-context subagent review, four-questions matrix over every changed code file
- Verdict: **PASS** — 5 findings, all low / low-med, none blocking. 4 fixed, 1 documented. Gates re-run green.

## Scope (3 code files)

- `src/server/retrieval/contract.ts` — new types (WorkerProfile, ProfileMatch, Background, TransferMatch, MatchResult) + two RetrievalTools methods.
- `src/server/retrieval/index.ts` — NullRetrieval gains both methods (honest zero).
- `src/server/retrieval/json-retrieval.ts` — matchByProfile + findTransferable over the O*NET projection.

Non-code reviewed for intent: `docs/adr/0008-discovery-transfer-matching.md`, `features/b4-discovery-matching.feature`, `tests/b4-matching.test.ts`.

## Matrix (file × four questions)

| File | Boundary | Ownership | Dependency | Error handling |
|---|---|---|---|---|
| contract.ts | n/a (types) | n/a | cleared (server-only; @/shared only) | n/a |
| index.ts | cleared | cleared | cleared | cleared |
| json-retrieval.ts | cleared | cleared (no this.data mutation) | cleared (grep clean) | cleared (guarded `!`, early zero) |

## Findings and resolutions

- **F1 (correctness, low-med)** — matchByProfile did not dedupe matched traits before scoring, unlike findTransferable; a trait requested in two categories could double-count. **Fixed** (dedupe + regression test).
- **F2 (boundary/DRY, low-med)** — new `onetCite` helper duplicated the inline ONET citation in getOccupationDetail. **Fixed** (getOccupationDetail now uses the one builder).
- **F3 (correctness, low)** — jobZoneMax keeps occupations with unknown Job Zone past the cap, undocumented. **Documented** (keep-on-unknown is intended; comment + ADR note).
- **F4 (error-handling, low)** — invalid `fromSocCode` with no explicit traits returned an ambiguous empty zero. **Fixed** (distinct "source occupation not found" reason + test).
- **F5 (determinism, low)** — interest top-2 cut lacked a tie secondary key. **Fixed** (element-name tiebreak).

## Gates after fixes

- `node scripts/check-architecture.mjs` → PASS (exit 0)
- `tsc --noEmit` → exit 0
- `vitest run` → 36 passed (b4-matching: 8)

Canonical record: `docs/arch-reviews/entries/20261213T195000Z-b4-discovery-matching.json`.
