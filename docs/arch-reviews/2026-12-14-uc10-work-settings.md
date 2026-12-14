# Arch review — UC-10 work settings (SPF company-type journey)

- Date: 2026-12-14T21:30:00Z
- Change ref: `feat/uc10-work-settings`
- Method: fresh-context subagent (judge-arch), general-purpose on Opus
- Verdict: **PASS** — four-questions matrix observed clean; all six critical invariants proven held; 1 low finding fixed.

## Scope
Data layer (`contract.ts` `CompanyType` + `companyTypes()`, `load.ts` SPF parse, `json-retrieval.ts`
impl, `index.ts` Null), detectors (`intent.ts` `isWorkSettingsStart` / `namesCompanyTypes`), the journey
(`work-settings.ts`), routing + employer-copy (`chat-service.ts`), opening menu (`page.tsx`), ADR-0014,
`features/uc10-work-settings.feature` (5 scenarios), `tests/uc10-work-settings.test.ts` (7 tests).

## Four-questions matrix
Every cell `cleared` with evidence or `n/a` with reason — see the entry JSON. Detection pure in
`intent.ts`; render in the service; data access in retrieval (single owner); `src/shared` untouched.
Grep battery clean (no request/response/fetch/DOM in service or retrieval). SPF-unavailable degrades to
an honest refusal with a route (never a dead end).

## Critical invariants (proven held)
- **Closed-RAG / model never consulted (ADR-0001/0005):** `workSettingsTurn` reaches no `callModel`
  path; every answer cites only `{source:"SPF"}` (empty-data path cites `[]`); never emits O\*NET/BLS.
- **No culture claim (D-8) — the heart of the ticket:** every BLUF / "what differs" / "which fits you?"
  clause traces to an SPF deliverable name or a stakeholder; the spike's forbidden forms ("startup
  pace", "agency hustle", "corporate bureaucracy") appear nowhere; the value-framing is hedged ("if X
  matters to you") and routed to UC-3.
- **Company types, not employers:** no employer named; the present-all BLUF says so explicitly.
- **Deterministic routing (ADR-0005):** detectors are pure regex.
- **No false-positive hijack:** "consultant", "management consultant", "insurance agent", "registered
  nurse", "work at Google" all route elsewhere, not into the journey (ADR-0014 collision guard).
- **UC-6 employer regression:** employer bluf still "not specific companies", `citations:[]`, routes via
  MENU (settings + explore chips).

## Findings
| # | Q | Sev | File | Resolution |
|---|---|-----|------|-----------|
| 1 | ownership | low | work-settings.ts | **FIXED** — thread `CompanyType.citation` from the retrieval record instead of a local literal (two copies kept in sync; the contract field was dead). Now `t.citation` / `a.citation` / `first.citation`, matching every sibling consumer |
| 2 | over-engineering | info | work-settings.ts | **ACCEPTED** — compareTwo uses the first two of 3+ named types; deterministic, within ADR-0014's "compare two" |

## Mechanical gate
`npm run check:architecture` → PASS (exit 0) · `npx tsc --noEmit` → 0 · `npx vitest run` → 104/104 ·
`next build` → 0 (re-run after the fix).
