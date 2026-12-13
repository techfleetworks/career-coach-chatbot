# B4 — Discovery & transfer matching tools (retrieval layer). The deterministic engine behind
# UC-3 (app-led discovery), UC-4 (transferable careers), and UC-9 (career plan). No UI or
# conversation here — those are Epic E; this file documents the matching CONTRACT.
#
# Executable assertions live in tests/b4-matching.test.ts (over the real O*NET projection). The
# full UC-3/UC-4 journey Gherkin lives with E1/E2. Full Cucumber CI wiring is ticket H2.

Feature: Discovery & transfer matching (B4)
  As the discovery journeys (Epic E)
  I need to map a profile or a background to cited occupation shortlists
  So that a person can find careers that fit them or that their background transfers to

  Scenario: A worker-characteristics profile yields a ranked, cited shortlist
    Given a profile of interests, skills, abilities, and an education ceiling
    When I match it to occupations
    Then I get a shortlist of up to five, each naming the matched characteristics and citing O*NET
    And no match exceeds the stated education ceiling

  Scenario: A profile that is too broad signals "too many" so the journey can narrow
    Given a profile with a single common trait that many occupations share
    When I match it to occupations
    Then the result signals too-many with a total count, not a misleadingly precise shortlist

  Scenario: A profile that matches nothing signals "zero" and names what to relax
    Given a profile whose only trait exists in no occupation
    When I match it to occupations
    Then the result signals zero and names the filters that could be relaxed

  Scenario: A held occupation surfaces non-obvious cross-field transfers
    Given a background seeded from an occupation the person already has
    When I find transferable occupations
    Then at least one result is in a different field, naming the shared skills, citing O*NET
    And the source occupation itself is excluded

  Scenario: An explicit background names the transferable skill per result
    Given a background given as a list of skills
    When I find transferable occupations
    Then each result names which of those skills it shares
