# Permanent BDD index for UC-2 (board D2). Executable assertions live in
# tests/uc2-requirements.test.ts and tests/intent.test.ts. Full Cucumber wiring in CI is
# board ticket H2; these scenarios are enforced today by `npm test` (node:test).

Feature: UC-2 — Learn what it takes to enter a career
  As someone considering a career change, I want to know the skills, knowledge, abilities,
  and education a career requires — with honest handling of licensing and my own education —
  grounded only in O*NET and cited.

  Background:
    Given the grounded O*NET data is loaded

  Scenario: A "what it takes" question returns the requirements answer
    When I ask "what does it take to become a registered nurse"
    Then the answer leads with "What it takes to become Registered Nurses"
    And it includes a "Typical preparation" section from the O*NET Job Zone
    And it includes core skills, knowledge, and abilities
    And it cites the occupation (O*NET)

  Scenario: An "explore" question is not misrouted to requirements
    When I ask "what does a registered nurse do"
    Then the answer is the explore shape, not the requirements shape

  Scenario: Licensing is handled honestly — O*NET has no license data
    When I ask "what license do I need to become a registered nurse"
    Then the answer states O*NET does not track licenses or certifications
    And it does not invent a specific license

  Scenario: A stated education ceiling the target exceeds is honest, with alternatives or none
    When I ask "what does it take to become a registered nurse if I only have a high school diploma"
    Then the answer states the role needs more than a high school diploma
    And it offers related careers at or below that level, or is honest that none fit

  Scenario: A stated education that meets the target is acknowledged
    When I ask "I have a bachelor's degree, what does it take to become a registered nurse"
    Then the answer confirms the education meets the typical preparation
