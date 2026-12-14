# UC-3 — App-led discovery (worker characteristics). The app starts, asks about the PERSON, maps
# to O*NET via the B4 engine, and returns a cited shortlist. State travels on the wire (ADR-0009).
#
# Executable assertions: tests/uc3-discovery.test.ts. Full Cucumber CI wiring is ticket H2.

Feature: App-led discovery (UC-3)
  As someone who knows what they like but not what to call it
  I want the app to ask about me and suggest careers
  So that I don't need to already know the answer

  Scenario: The app initiates with guided choices, not a blank prompt
    Given I ask the app to help me find a fit
    When the discovery intake starts
    Then it asks what kind of work pulls me in, with tappable choices

  Scenario: It builds a picture and reflects it back to confirm
    Given I have chosen an interest, a work style, and an ability
    When the intake reaches the reflect step
    Then it shows me the picture it heard and asks me to confirm before matching

  Scenario: Confirming maps me to a cited shortlist with a reason per item
    Given I confirm the picture
    When the app matches me to O*NET
    Then I get a shortlist, each career with a one-line "why it fits you" and an O*NET citation

  Scenario: "I don't know" offers a simpler either-or
    Given I am asked about my interests
    When I answer that I'm not sure
    Then it offers a simpler either-or to help me choose

  Scenario: Two opposing interests are reflected back to resolve
    Given I pick two interests that pull in different directions
    When the app notices the tension
    Then it reflects it back and asks which one matters more

  Scenario: Too many matches leads to one narrowing question
    Given my picture matches a very large number of careers
    When the app would otherwise show a vague list
    Then it asks one more question to narrow before showing the shortlist

  Scenario: No full match relaxes one filter and says what changed
    Given nothing matches everything I chose
    When the app loosens the search
    Then it sets aside one filter, says which, and shows what fits the rest — or admits it found nothing
