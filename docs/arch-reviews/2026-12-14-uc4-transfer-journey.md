# Architecture review — E2 / UC-4 transfer journey (2026-12-14)

**Change:** `feat/uc4-transfer-journey` · **Verdict: PASS** (48/48 cells clean; 2 low notes, both
accepted as cleared — neither a violation).

Fresh-context review (general-purpose subagent, Opus 4.8) of the UC-4 "careers my background
transfers to" journey: a stateless service-layer state machine (`transfer.ts`) that captures a
background three ways (prior industry → SPF-seeded confirm/edit, past job title → `fromSocCode`,
or plain-language skill cards), maps it to O*NET via a committed crosswalk (ADR-0010), and returns
a cited cross-field shortlist through the existing B4 `findTransferable` engine. Machine-readable
entry: [`entries/20261214T153000Z-uc4-transfer-journey.json`](entries/20261214T153000Z-uc4-transfer-journey.json).

## The four questions — all clear

- **Boundary placement** — The SPF→O*NET crosswalk translation lives in the retrieval layer
  (`load.ts loadSpf`, `json-retrieval.ts mapToBackground`), exposed via the `RetrievalTools`
  contract. `transfer.ts` only orchestrates (`mapToBackground → findTransferable`); `route.ts`
  parses/delegates; `page.tsx` renders. The B4 engine is reused unchanged — no second matcher.
- **Data ownership** — Grounded-data reads stay in retrieval; the crosswalk is one committed file
  loaded once into `GraphData.crosswalk`. The SPF citation is minted once in `getIndustrySeed`,
  kept distinct from O*NET/BLS.
- **Dependency direction** — Grep battery over service/retrieval/config: zero real
  HTTP/DOM/fetch/req-res; the only `process.env` is in the config layer's own `env.ts`. The intent
  router stays pure (`import "server-only"` only). No import cycle (`transfer`→`discovery`, not
  back).
- **Error handling** — `loadSpf` reports then recovers to empty structures (degrades only the
  transfer paths, not O*NET/wage). Untrusted wire state is coerced by
  `normalizeState`/`safeArray`/`safeCandidates`. Every zero/unknown path recovers warmly with next
  taps (UC-6). No swallowed errors.

## Closed-RAG integrity — proven

Every crosswalk value resolves to an element that **exists** in the committed projection (10
skills / 47 abilities / 33 knowledge); **0** values are absent. Unmapped phrases are dropped (not
force-matched) → empty background → honest zero. **0** of the 29 SPF industries have a
fully-unmapped seed, so no industry path is structurally guaranteed to dead-end. The crosswalk is
framed (file header + ADR-0010) as a deterministic translation, analogous to intent routing — not
a fact source. Nothing un-grounded reaches the user.

## Two low notes — accepted, no change

1. `transfer.ts` — the past-title `candidate.title` is client-echoed into the user's own result
   BLUF. It is the user's own session text, React-escaped (no XSS); occupations stay grounded and a
   forged SOC hits `findTransferable`'s `sourceNotFound` → honest zero. Within ADR-0010's "edited
   state only changes the user's own result" model. Optional future hardening: re-derive the title
   from the resolved SOC.
2. `load.ts` — a crosswalk load failure also empties `industries`. This is *more* honest (the
   industry path needs the crosswalk or it dead-ends to recovery) and matches ADR-0010.

## Gates

`check:architecture` PASS (exit 0) · `tsc --noEmit` exit 0 · `vitest run` 64 passed (uc4: 15) ·
`next build` exit 0.
