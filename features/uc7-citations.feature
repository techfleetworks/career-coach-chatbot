# UC-7 — Citation rendering across answers (board ticket D4). Every grounded answer shows a
# visible, per-source citation; the three sources are visually distinct by color + icon + text,
# never by color alone; occupations show their O*NET-SOC code; wages cite BLS OEWS + year.
#
# Executable assertions for the text layer live in tests/citation.test.ts; the visual component
# (icons/colors/aria) is covered by typecheck + build. Full Cucumber CI wiring is ticket H2.

Feature: Citation rendering (UC-7)
  As someone weighing a career
  I want every claim to show where it came from
  So that I can verify and trust the answer

  Scenario: Every grounded answer shows the occupation title and its O*NET-SOC code
    Given an answer grounded in O*NET facts for Registered Nurses
    When the answer is rendered
    Then a source citation shows "O*NET", the occupation title, and the O*NET-SOC code

  Scenario: Wage figures cite BLS OEWS with the year, distinct from O*NET
    Given a wage answer grounded in BLS OEWS data
    When the answer is rendered
    Then a citation shows "BLS OEWS" with the data year
    And it is visually distinct from the O*NET citation (different color, icon, and label)

  Scenario: SPF facts cite the Tech Fleet SPF, distinct from O*NET and BLS
    Given an answer that uses a Tech Fleet SPF fact
    When the answer is rendered
    Then a citation names the Tech Fleet SPF
    And it is visually distinct from the O*NET and BLS citations

  Scenario: Source distinction never relies on color alone
    Given citations from more than one source
    When the answer is rendered
    Then each source is tellable by its icon and its text label, not only its color
    And each citation carries an accessible label that names its source in words
