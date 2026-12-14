# Architecture review — E3 / UC-9 career plan + shared background-intake (2026-12-14)

**Change:** `feat/uc9-career-plan` · **Verdict: PASS** (48/48 cells clean; closed-RAG integrity
proven; no import cycle; 3 low findings, all fixed). Machine-readable entry:
[`entries/20261214T174500Z-uc9-career-plan.json`](entries/20261214T174500Z-uc9-career-plan.json).

Fresh-context review (general-purpose subagent, Opus 4.8) of the UC-9 "build a career plan" journey:
the UC-4 background capture extracted into a shared leaf (`background-intake.ts`) that both the
transfer journey and the new `plan.ts` drive; a grounded `buildPlan` retrieval tool; and a plan
state-machine (capture → goal → embedded UC-3 discovery → plan) rendering a transfer-first, cited plan.

## The four questions — all clear

- **Boundary placement** — The plan *computation* (transfers / gap / stepping stones) lives in
  `buildPlan` in the retrieval layer, which owns the graph (ADR-0004). `plan.ts` orchestrates;
  `renderPlan` is pure formatting; `route.ts` parses/delegates; `page.tsx` renders. The capture is one
  implementation (`background-intake.ts`), shared by UC-4 and UC-9 — the dedup ADR-0011 mandates.
- **Data ownership** — The related-occupation derivation, found duplicated between `getOccupationDetail`
  and `buildPlan` (FINDING-1), is now a single private `relatedOccupations(rec)` helper. Background is
  carried as wire state and re-validated server-side; no mirrored state.
- **Dependency direction** — Grep battery clean: zero `request/response/fetch/DOM` in service/retrieval
  (the only `response` hits are JSDoc about the `ChatResponse` wire object); `src/shared` stays
  client-safe. **No import cycle**: `background-intake.ts` imports neither journey (leaf);
  `transfer.ts` and `plan.ts` do not import each other; `plan.ts → discovery.ts` is one-way.
- **Error handling** — `buildPlan` null → honest goal recovery; discovery-no-fit → goal recovery with
  the background preserved; unresolved goal → re-ask; zero transfers now points at the gap rather than
  at stepping-stone roles that may not be shown (FINDING-3). Route reports (400/413/502), never swallows.

## Closed-RAG integrity — proven

Every element name the user sees is a filtered subset of a real O*NET record: `transfers`/`gap` are
subsets of the target's `factNames(important*)`; each stepping stone's `sharedWith*` are filtered from
that stone's own facts. The untrusted, client-echoed background is used **only as a filter predicate**
(`bgByLower.has(...)`) and is never itself rendered as a fact — a poisoned background can only relabel
the attacker's own real target elements as transfer vs gap. A spoofed target SOC misses `bySoc.get` →
`buildPlan` returns null → honest recovery; a spoofed candidate title appears only in an error string,
never as a fact (`renderPlan` uses the resolved record's title). **0 fabrication paths.**

## Three low findings — all fixed, re-run green

1. `json-retrieval.ts` — duplicated related-occupation projection → extracted to a shared private helper.
2. `plan.ts` — `safeArray` re-declared → now exported from `background-intake.ts` and imported.
3. `plan.ts renderPlan` — empty-transfers body pointed at stepping-stone roles that could be absent →
   gated on `steppingStones.length`.

## Gates

`check:architecture` PASS (exit 0) · `tsc --noEmit` exit 0 · `vitest run` 79 passed (uc9: 15; uc4: 15
unchanged — the extraction regression guard) · `next build` exit 0.

Note: the regex mechanical gate does not yet assert the no-import-cycle or no-fabrication invariants
(verified here by grep + read); pinning them mechanically is board ticket **H2** (CI) or an
`arch-encode` rule.
