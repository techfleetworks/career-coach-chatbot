# Architecture review — F1 / UC-5 guided clarification (2026-12-14)

**Change:** `feat/uc5-clarification` · **Verdict: PASS** (20/20 cells clean; 0 violations;
ADR-0005 / stateless / closed-RAG upheld; 2 info advisories, both addressed). Machine-readable
entry: [`entries/20261214T193000Z-uc5-clarification.json`](entries/20261214T193000Z-uc5-clarification.json).

Fresh-context review (general-purpose subagent, Opus 4.8) of UC-5 "the app owns the forks": pure
intent detectors (`classifyIntents`, `isVagueInterest`, `resolveOrdinal`), a wire-carried
`ClarifyState` shortlist, vague-input→UC-3 routing, ordinal-follow-up confirmation, multi-intent
sequencing, and occupation-carrying next-step chips.

## The four questions — all clear

- **Boundary placement** — All routing/clarification logic lives in the service layer; the pure
  detectors live in `intent.ts`; `route.ts` only parses and delegates; `page.tsx` only echoes the
  wire state. No business rule leaked into the handler or the view.
- **Data ownership** — The shortlist is produced once (from `resolveOccupation` candidates) and
  carried on the wire, not stored server-side; `confirmPick` re-emits the same shortlist. Chip
  labels embed the occupation title as transient routing text that is re-resolved next turn, not a
  persisted second copy of any fact.
- **Dependency direction** — Grep battery clean: zero `request/response/session/fetch/DOM` in
  service/retrieval (only doc-comment prose mentions "response"); `src/shared` has no `server-only`
  / `@/server` import; no import cycle. React escapes the reflected title (no
  `dangerouslySetInnerHTML`).
- **Error handling** — Every new branch continues: a clarify miss falls through to a normal resolve;
  a vague miss falls to the UC-6 menu; an empty candidate set falls to the menu; a malformed
  client-echoed shortlist item falls through (title guard). No new catch, nothing swallowed, no
  dead end.

## Invariants — hard-checked

- **ADR-0005 (model never routes)** — upheld. The three detectors are pure regex; vague→discovery
  and ordinal→confirm are `if` branches *before* any model call.
- **Stateless / privacy (ADR-0009/10/11)** — upheld. `clarify` rides the wire with no session
  store and is re-validated each turn. A spoofed `clarify` cannot inject an ungrounded occupation:
  `confirmPick` only *displays* the title and asks the user to tap; the tap re-runs
  `resolveOccupation`, so a fabricated title resolves to `none` → refusal, never into a grounded
  answer.
- **Closed-RAG** — upheld. No new path emits an ungrounded fact; `sequenceMulti` prepends only a
  static phrase + the grounded occupation title and leaves the grounded answer untouched.
- **Ordering / no-misfire** — `isVagueInterest` is consulted only after `resolveOccupation` returns
  `none` (so "I want to be a nurse" resolves normally); `resolveOrdinal` is end-anchored so "first
  responders" / "3d artists" do not misfire.

## Advisories — both addressed

1. The chip↔classifier round-trip is an implicit contract → the test now asserts the pay and
   requirements chips **re-route** to the same occupation and intent, not just that labels contain
   the title.
2. The shallow `clarify` cast could render "You mean undefined?" on a malformed item → `handleTurn`
   now only confirms a shortlist item with a non-empty string title; a malformed/spoofed item falls
   through. (Hardening all four wire-state casts uniformly is left to C4 input hardening.)

## Gates

`check:architecture` PASS · `tsc --noEmit` exit 0 · `vitest run` 89 passed (uc5: 10 new; the other
79 unchanged — the occupation-carrying chip change broke no D/E test) · `next build` exit 0.
