# ADR 0008 — Deterministic discovery & transfer matching over O*NET characteristics

- Status: accepted
- Date: 2026-12-13
- Deciders: Morgan Denner
- Builds on: ADR-0004 (in-memory Repository over the committed projection). Consumed by the
  discovery journeys E1 (UC-3), E2 (UC-4), E3 (UC-9).

## Context and problem statement

Board ticket B4 adds the matching engine the discovery use cases need: (a) map a
worker-characteristics profile (interests, work values/styles, abilities, Job Zone) to a ranked
occupation shortlist (UC-3), and (b) find occupations that share skills/abilities/knowledge with a
person's background, surfacing non-obvious cross-field transfers (UC-4/UC-9). Each result must name
the matched or shared characteristic and carry a citation, and the tool must signal when the input
is too broad (so the journey can narrow) or matches nothing (so it can relax a filter).

B4 is a retrieval-layer capability with no UI or conversational journey of its own — those are
Epic E. It is delivered ahead of its consumers because all three discovery use cases depend on it;
the unit tests are its proof of behavior until E1 wires it to the UI.

## Decision drivers

- Deterministic and unit-testable (consistent with ADR-0005): no model, no network, no state.
- Closed-RAG: results are real O*NET occupations with the matched characteristic named and cited.
- The journey (Epic E) needs explicit too-many / zero signals to narrow or relax.
- Vector/embedding search is explicitly deferred (project decision D-6).

## Considered options

1. **Vector/embedding similarity search over characteristic text.** Deferred (D-6): heavier, needs
   an index and a model, and is not required to ship useful keyword/filter matching now.
2. **Presence-based interest matching** (an occupation "has" an interest if it lists it). Rejected:
   every O*NET occupation carries all six RIASEC interests (confirmed: 923 each), so presence is
   meaningless — it would match everything.
3. **Chosen: deterministic overlap scoring with a strongest-interest rule.** Interests match when
   the profile interest is among the occupation's **top-2 strongest** RIASEC (its Holland
   character); skills/abilities/knowledge/work-styles match by **presence** among the occupation's
   important/distinctive facts (those lists are already filtered to the significant ones). Score is
   the additive count of matched traits; ties break by title.

## Decision outcome

Chosen: option 3.

- `matchByProfile(profile) → MatchResult<ProfileMatch>`: filters by `jobZoneMax`, scores overlap,
  returns a top-5 shortlist with the matched traits ("why it fits you") + citation.
- `findTransferable(background) → MatchResult<TransferMatch>`: background is explicit traits and/or
  seeded from an occupation (`fromSocCode`); returns occupations sharing skills/abilities/knowledge,
  naming the shared traits, flagging **cross-field** results (different SOC major group) as the
  non-obvious transfers.
- `MatchResult` signals: `ok` (a rankable 3–5 shortlist), `too_many` (more than 15 occupations tied
  at the top score — too broad; returns a preview + total so Epic E narrows), `zero` (nothing
  matched; names the relaxable filters).

## Consequences

- Good: deterministic, fully unit-tested over the real projection; names the matched/shared trait
  per result and cites O*NET; gives Epic E the narrow/relax signals it needs; surfaces non-obvious
  cross-field transfers (benchmark: Registered Nurses → management roles share many skills).
- Cost / accepted: match quality depends on the intake (E1) mapping its tappable choices to
  **canonical O*NET element names**; the additive OR-score means a single broad trait is reported
  as `too_many` rather than a weak ranking (by design). **SPF-industry seeding is deferred** until
  SPF is in the projection (ticket A4), as is vector search (D-6).
- Scoring and signal details (fixed after the fresh-context review): a trait is counted once even
  if requested in two categories (both tools dedupe before scoring, so UC-3 and UC-4 scores are
  comparable); the interest top-N cut breaks level ties by element name for determinism; `jobZoneMax`
  is **keep-on-unknown** (an occupation with no Job Zone is not excluded, since it is not "needing
  more than the cap"); and an unresolved `fromSocCode` returns a distinct `zero` reason ("source
  occupation not found") so the journey can honestly say the named occupation is not in the data.
- Confirmation: `tests/b4-matching.test.ts` (shortlist shape + citations, too_many on a broad
  trait, zero + relaxable, cross-field transfer from a held occupation, explicit-skill transfer,
  zero transfer), `features/b4-discovery-matching.feature`, and `npm run check:architecture`.
```
