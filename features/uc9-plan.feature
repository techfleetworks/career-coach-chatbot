Feature: UC-9 — Build a career plan from background and goals
  As a career switcher, I want a concrete, grounded plan from the skills I already have to a goal,
  leading with what transfers, so a career change feels like building on my background, not starting
  over. The plan is 100% grounded in O*NET (preparation is typical, never a guarantee or timeline;
  pay comes from BLS per UC-8), each part cited (UC-7), and it never dead-ends (UC-6).

  Background:
    Given the career coach is grounded only in the committed O*NET and SPF projection
    And the app leads the plan journey with tappable choices, never a blank prompt

  Scenario: The user has no target — discovery chooses one, then the plan is built
    Given I have described my background but I don't know what to aim for
    When I ask the app to help me pick a direction
    Then the app runs the guided UC-3 discovery about me to choose a target
    And it carries my captured background across the discovery
    And only then does it build the plan toward the target I chose

  Scenario: Lead with transferable skills, not the gap
    Given I have described a background and named a target career
    When the app builds the plan
    Then it first names the skills the target needs that I already have, each cited to O*NET
    And only after that does it show the gap I still need to build

  Scenario: A background from a different, non-standard field still finds what transfers
    Given my background is plain-language skills rather than a standard job title
    When the app builds the plan toward my target
    Then it works from my individual O*NET skills, abilities, and knowledge
    And it still finds the skills that transfer toward the target

  Scenario: Grounded, cited gap analysis
    Given I have a background and a target
    When the app computes the gap
    Then the gap is the difference between the two occupations' O*NET skill sets
    And every occupation used for my background, the target, and the stepping stones is cited
    And the app states nothing that is not in the retrieved O*NET records

  Scenario: The target needs much more schooling than the user wants
    Given I said I don't want years more schooling
    And my target typically needs more preparation than that
    When the app builds the plan
    Then it says so plainly, as typical preparation and not a guarantee
    And it offers lower-barrier related targets when O*NET lists any
    And it never pretends an easy lower-barrier match exists when none does

  Scenario: The plan is delivered in chunks, never one wall of text
    Given the app has built my plan
    Then it leads with a one-line headline
    And it breaks the plan into expandable parts: what transfers, where I'm going, the gap, stepping stones, first moves
    And every part that states an O*NET fact carries its citation
