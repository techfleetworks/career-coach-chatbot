# UC-8 — Wages (board ticket D3). BLUF median, ranges on expand, BLS OEWS + O*NET dual
# citation kept distinct, and an honest "no figure" that never estimates.
#
# Executable assertions for these scenarios live in tests/uc8-wages.test.ts (integration over
# the real OEWS projection) and tests/intent.test.ts (wage routing). Full Cucumber CI wiring is
# board ticket H2; this file is the permanent, enumerated behavioral index.

Feature: Wages (UC-8)
  As someone weighing a career
  I want the typical pay for an occupation, grounded in BLS data
  So that I can judge it honestly, without invented numbers

  Scenario: Median pay up front, cited to BLS and O*NET distinctly
    Given the grounded OEWS projection is loaded
    When I ask "how much does a registered nurse make"
    Then the answer leads with the median annual wage for Registered Nurses
    And it cites "BLS OEWS" for the wage, distinct from the "O*NET" occupation
    And it never states an employment outlook or a regional wage (out of scope)

  Scenario: Ranges and percentiles on request
    Given the grounded OEWS projection is loaded
    When I ask "registered nurse salary"
    Then an expandable "Pay range" section shows the 10th–90th percentile, mean, and hourly median

  Scenario: An occupation with no OEWS annual median is answered honestly
    Given the grounded OEWS projection is loaded
    When I ask "how much do dancers make"
    Then the answer says it has no BLS annual wage figure for Dancers
    And it does not estimate, invent, or show any dollar amount
    And it cites only the O*NET occupation, because there is no BLS figure to cite
