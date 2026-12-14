# 0012 — UC-5 guided clarification: deterministic forks, freeform→journey routing, wire-carried shortlist context

- Status: accepted
- Date: 2026-12-14
- Deciders: Morgan Denner
- Supersedes: none
- Related: ADR-0005 (deterministic intent routing — the model never routes), ADR-0009/0010/0011 (stateless wire-state journeys), UC-5, UC-6

## Context and problem statement

UC-5 ("Guided clarification — the app narrows, the user never has to") is a cross-cutting
guardrail inside every journey, not a journey of its own. The product stance: **the app owns the
forks**; a user should rarely have to know what to ask. Three of its six planned forks already
ship from the D/E work — one-title-many-occupations and typo/partial-title both fall out of
`resolveOccupation` (`many` / `did_you_mean` → a tappable pick-list). Three are not yet handled:

1. **Freeform vague/broad input** ("I want to work in tech", "I like helping people") currently
   falls to `resolveOccupation` → `none` → the UC-6 refusal menu. The spec requires it be
   **folded into the nearest guided journey** (UC-3 discovery) and continue — "never a blank
   'what do you want to know?'".
2. **A follow-up that needs context** ("what about the second one?") after a shortlist currently
   re-runs `resolveOccupation("the second one")` → `none` → refusal. The spec requires the app to
   **carry the shortlist and confirm** which occupation it means before answering.
3. **Several intents at once** ("what does a nurse do, pay, what it takes") currently routes to a
   single intent by precedence. The spec requires the app to **sequence them one at a time,
   app-paced**, doing the single most useful thing first.

A fourth, quieter gap blocks fork 2: the post-answer next-step **chips lose the occupation**.
Chips are rendered as a bare `send(label)` with no state, so "Pay" / "What it takes" / "Careers
like this" resolve to no occupation and dead-end — the opposite of "context carries across turns".

The ticket's Background names C5 (server-side multi-turn memory) as the mechanism for context
carry. C5 is unbuilt, and the whole architecture is deliberately **stateless** (no session store;
the privacy NFR keeps nothing server-side). So the real decision is *where* UC-5's context lives.

## Decision drivers

- **ADR-0005 must hold**: routing stays deterministic; the model never decides a route. UC-5 is
  pure branch ownership, so it must be pure, testable service-layer logic.
- **Stateless / privacy NFR must hold** (ADR-0009/0010/0011): context travels on the wire and is
  re-validated server-side every turn; no server session store.
- **Never a dead end** (UC-6): every path, including an unrecognized follow-up, lands on a route.
- **Reuse, don't duplicate**: the three wire-state journeys already exist; UC-5 should ride the
  same wire, not introduce a parallel mechanism.

## Considered options

### Option 1 — Extend the deterministic service-layer routing; carry the shortlist on the wire (chosen)

- Add pure helpers to `intent.ts`: `isVagueInterest` (first-person preference / broad-field
  detection), `classifyIntents` (all signaled intents, canonical order), and `resolveOrdinal`
  (map "the second one" / "number 2" / "last" to an index). No model, no network, fully unit-tested.
- Carry the just-shown shortlist as a minimal `ClarifyState { shortlist: ShortlistItem[] }` on the
  wire (client-safe title + O\*NET-SOC code), exactly like the journey states. On the next turn, if
  `clarify` is present and the message resolves to an ordinal, the app **confirms** that occupation
  before answering; otherwise it falls through (a tapped title resolves normally; a new query
  starts fresh).
- In the `resolveOccupation === none` branch, route a vague-interest message into **UC-3 discovery**
  rather than the refusal menu.
- On a resolved single occupation with ≥2 intents, answer the first (canonical order: what they do →
  pay → what it takes) and sequence the rest as occupation-carrying chips, with a one-line plan.
- Make every post-answer chip **carry the occupation title** in its label so context carries and no
  chip dead-ends (replacing the non-routing "Careers like this" chip, which has no handler).

### Option 2 — Build C5 (server-side conversation memory) and remember the last shortlist + intents there

Rejected. It contradicts the stateless/privacy NFR (ADR-0009/0010/0011), adds a session store and
its lifecycle/retention duties, and duplicates what the wire already carries. The wire-state pattern
already solves "remember the last turn" without server memory.

### Option 3 — Let the model classify vague input and resolve "the second one"

Rejected. It violates ADR-0005 (the model never routes), is non-deterministic and hard to test, and
risks ungrounded routing (the model inventing which occupation "the second one" is). UC-5 is branch
ownership, which is exactly what the deterministic layer is for.

## Decision outcome

Chosen: **Option 1.** UC-5's context rides the existing wire as a small `ClarifyState`, and all
three new forks are deterministic service-layer logic. This upholds ADR-0005 and the stateless
privacy NFR, reuses the journey pattern rather than adding C5, and turns three dead-ends (vague
input, ordinal follow-up, lost-occupation chips) into continued journeys.

### Consequences

- Good: no new infrastructure; no model routing; every new branch is a pure, unit-tested function;
  the latent "chips lose the occupation" dead-end is fixed for every answer, not just UC-5.
- Good: UC-5 context-carry is transient by construction (nothing persisted) — the privacy NFR holds.
- Bad / accepted: `isVagueInterest`, `classifyIntents`, and `resolveOrdinal` are heuristic regex
  detectors; a miss degrades safely (a missed vague-interest falls to the UC-6 menu, a missed
  ordinal falls through to a fresh resolve) but is not a *guarantee* of perfect routing. Mitigated
  by keeping them conservative (ordinal only matches a shortlist follow-up at the end of a short
  message; vague-interest is only consulted after occupation resolution fails) and by BDD coverage.
- Bad / accepted: `ClarifyState` adds a fourth optional wire field the client must echo. Kept
  minimal (title + SOC) and re-validated server-side, so an edited wire state only changes the
  user's own result (no trust boundary), consistent with the journey states.

### Confirmation

`features/uc5-clarification.feature` encodes the four UC-5 scenarios; `tests/uc5-clarification.test.ts`
asserts: a numbered shortlist carries `clarify`; "the second one" confirms the second candidate
before answering; vague input routes into discovery; multiple intents sequence one at a time;
post-answer chips carry the occupation. The architecture gate (`npm run check:architecture`), `tsc`,
and a fresh-context `judge-arch` review gate the change.
