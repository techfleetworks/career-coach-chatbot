# ADR 0009 — App-led discovery as a stateless state-machine, state on the wire

- Status: accepted
- Date: 2026-12-13
- Deciders: Morgan Denner
- Builds on: ADR-0005 (deterministic intent routing), ADR-0008 (B4 matching engine). Implements
  board ticket E1 (UC-3).

## Context and problem statement

UC-3 is app-led discovery: the app starts, asks about the **person** (interests, work style,
abilities) one question at a time with tappable choices, reflects the picture back to confirm,
then maps it to a cited 3–5 shortlist via the B4 matching engine. Every answer so far has been a
single stateless turn (`handleTurn(message) → ChatResponse`); a guided intake needs state that
spans turns. Where should that state live?

Two project constraints bear on this: the privacy NFR wants chat context **transient**, with
minimal PII and nothing persisted; and ticket C5 (lightweight multi-turn memory) is scoped to
reference-resolution for follow-ups like "what about the second one?" (UC-5), **not** to the
discovery intake. So E1 should not wait on C5, and must not quietly introduce a persistent store.

## Decision drivers

- Keep the architecture stateless and deterministic (consistent with ADR-0005): no model in the
  flow, unit-testable transitions.
- Honor the privacy NFR: transient by construction, no server-side chat store, minimal PII.
- Reuse B4 for the matching; the intake only gathers a profile and renders B4's result.
- Don't take on a persistence/eviction/trust-boundary burden E1 doesn't need.

## Considered options

1. **Server-side session store (build C5 first).** Hold the in-progress profile in a keyed
   server session. Rejected for E1: it adds a persistence layer to provision, evict, and secure on
   serverless, creates a store of user answers to retain/delete, and solves a problem UC-3 doesn't
   have. C5 remains the right home for UC-5 reference-resolution, separately.
2. **Model-driven conversational intake.** Let the LLM run the interview. Rejected: non-deterministic,
   not unit-testable, and against ADR-0005 (the model never decides the route); it would also risk
   un-grounded questions.
3. **Chosen: a stateless state-machine with the state on the wire.** The server returns the next
   question, its tappable choices, and a `DiscoveryState` snapshot; the client echoes that snapshot
   back with the chosen answer. The server holds nothing between turns.

## Decision outcome

Chosen: option 3.

- `DiscoveryState` (interests → resolveInterest → workStyles → abilities → reflect → narrowSkills)
  is a plain wire type in `src/shared`; the client treats it as opaque and echoes it. The
  state-machine logic lives in `src/server/service/discovery.ts` (server-only).
- The wire state is **untrusted**: `normalizeState` coerces it to a safe shape and every answer is
  re-validated against the step's allowed choices. Because discovery performs no sensitive action,
  a tampered state only changes the user's own result — no trust boundary is crossed.
- **AND-semantics with relax:** the shortlist is only occupations that fit *everything* picked
  (B4's top-score tier). When nothing fits it all, one filter is relaxed (skills → abilities →
  work style, interests last) and the response says what was set aside (UC-3 zero/relax).
- **Too-many → narrow:** when more than the B4 cap fit everything, the app asks one more
  (skills) question before showing the list (UC-3 too-many).
- **Contradiction:** picking two Holland-hexagon-opposite interests triggers a reflect-which-matters
  turn (UC-3 contradiction). **"I don't know"** offers a simpler either-or (UC-3).

## Consequences

- Good: no persistence (privacy NFR satisfied by construction); deterministic and unit-testable;
  reuses B4; E1 ships without waiting on C5; honest no-match instead of an invented fit (UC-6).
- Cost / accepted: the state is visible and tamperable on the wire (acceptable — no sensitive
  action, server re-validates); typing free text mid-intake exits discovery into normal handling
  (the guided path is via choices); the intake only offers traits that actually occur in the
  projection, so the choice set is curated, not exhaustive. **C5 is still needed** for UC-5
  follow-up reference-resolution ("the second one") — a separate concern, not a blocker here.
- Confirmation: `tests/uc3-discovery.test.ts` (start, transitions, Holland contradiction, I-don't-know
  either-or, reflect→results, too-many→narrow, zero/relax render, honest no-match, wire-state
  validation), `features/uc3-app-led-discovery.feature` (7 scenarios), and `npm run check:architecture`.
```
