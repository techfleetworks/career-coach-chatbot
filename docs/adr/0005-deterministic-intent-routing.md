# ADR 0005 — Route answer shape by deterministic intent, not by the LLM

- Status: Accepted
- Date: 2026-12-13
- Deciders: Morgan Denner (project owner)

## Context and problem

The chatbot now answers one shape of question: "explore what an occupation involves" (UC-1).
UC-2 ("what does it take to enter this career") needs a **different** answer shape from the same
occupation: required skills/knowledge/abilities plus typical education (O*NET Job Zone), with two
honesty forks — licensing (absent from O*NET) and a stated education ceiling.

So the service must decide, per turn, which journey the user is on. Two ways to decide:

1. Ask the LLM to classify the intent.
2. Classify deterministically from the user's words, in code, before any model call.

Forces: this is a **closed-RAG** app. The grounded, deterministic path must work with **no model
gateway configured** (ADR-0004), and every journey must be **testable without a live model**.
Routing is also a control-flow decision we want to be reproducible and auditable, not probabilistic.

## Decision

**Classify intent deterministically in the service layer, before retrieval and before any model
call.** A small pure function (`classifyIntent`) maps the message to an `Intent`
(`"explore" | "requirements"`) by keyword/phrase signals ("what does it take", "how to become",
"requirements", "qualifications", "qualify", "get into", "education", "degree"). Two more pure
detectors — `detectLicensingQuestion` and `detectEducationCeiling` — gate the UC-2 honesty forks.

The LLM is used **only** to phrase an answer from already-retrieved, already-routed grounded
records (ADR-0004). It never decides the route, so routing cannot drift, cannot cost a token, and
is fully unit-testable.

Education levels are mapped from O*NET's own **Job Zone** definitions (1–5), which are published
O*NET data, not invented: JZ1 little/none, JZ2 high-school/some, JZ3 vocational/associate, JZ4
bachelor's, JZ5 graduate. An education ceiling stated by the user is compared to the target's Job
Zone; if the target exceeds it, the app is honest and offers related occupations at or below the
ceiling (UC-2, UC-6).

## Options considered

- **LLM-based intent classification.** Rejected: fails the closed-RAG constraint (needs a live
  model), is non-deterministic, un-unit-testable without stubbing the gateway, and costs latency +
  tokens on every turn just to pick a branch.
- **Deterministic keyword routing (chosen).** Transparent, free, reproducible, testable offline.
  Honest limit: it is coarse — an unusual phrasing may route to "explore" instead of "requirements".
  That degrades gracefully (the explore answer still cites real data and the next-step chips let the
  user pick "what it takes"), and new signals are one-line additions with a test.
- **A Strategy class per intent.** Rejected now as over-engineering (two intents, YAGNI): a pure
  function returning an enum is enough. Revisit if intents grow past a handful.

## Consequences

- Routing is a pure, tested function; journeys are verifiable without a model or network.
- The keyword matcher will miss novel phrasings; this is bounded by graceful fallback + chips, and
  shrinks as signals are added (each with a test). A future evaluation set (board H3) measures it.
- No new dependency; no change to the retrieval contract's read-only, cited nature.
