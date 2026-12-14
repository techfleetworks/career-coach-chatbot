Feature: UC-5 Guided clarification — the app owns the forks
  The app narrows inside a journey it already started: it presents tappable choices itself,
  folds freeform input into the nearest journey, carries context across turns, and paces one
  step at a time. The user never has to know the perfect question. Routing is deterministic
  (the model never routes, ADR-0005); clarification context rides the wire (ADR-0012).

  Scenario: The app owns the fork, with choices
    Given a title that matches several O*NET occupations
    When the user asks about "nurses"
    Then the app presents the matching occupations as a numbered, tappable shortlist
    And it carries that shortlist on the wire so a follow-up can resolve against it
    And the user never has to know what to ask

  Scenario: Freeform input is routed into a journey, not interrogated
    Given the user types a vague interest with no occupation ("I like helping people")
    When the app receives it
    Then the app folds it into the guided discovery journey (UC-3) and asks the first question
    And it does not reply with a blank "what do you want to know?"

  Scenario: A broad field routes into discovery, not a refusal
    Given the user types a broad field ("I want to work in tech")
    When the app cannot resolve it to an occupation
    Then the app starts the guided discovery journey rather than a dead-end refusal

  Scenario: Context carries across turns
    Given the app just showed a numbered shortlist and carried it on the wire
    When the user types "the second one"
    Then the app confirms it means the second occupation from that shortlist before answering

  Scenario: A positional follow-up that is actually a new query is not misread
    Given the app just showed a shortlist
    When the user types a fresh occupation question instead of an ordinal
    Then the app answers the new question and does not treat it as a shortlist pick

  Scenario: One step at a time, app-paced
    Given a request that packs several intents ("what does a registered nurse do, pay, and what it takes")
    When the app leads
    Then it answers the single most useful thing first (what they do)
    And it announces the order and offers the remaining intents as next steps, not a form dump

  Scenario: Next-step chips carry the occupation so context is not lost
    Given the app has answered about a single occupation
    When it offers next-step chips
    Then each chip's label carries the occupation title, so tapping it routes back to that occupation
