# UC-4 — Careers my background transfers to. The app leads a career-switcher from a background
# they can describe (a prior industry, a past job title, or plain-language skills) to a cited
# cross-field shortlist via the B4 engine. SPF seeds industry skills; a committed crosswalk maps
# SPF/plain-language terms to O*NET (ADR-0010). State travels on the wire. No dead ends (UC-6).
#
# Executable assertions: tests/uc4-transfer.test.ts. Full Cucumber CI wiring is ticket H2.

Feature: Careers your background transfers to (UC-4)
  As someone changing direction from any field
  I want to see careers that reuse the skills I already have
  So that I don't start from zero

  Scenario: Prior industry seeds the transferable skills
    Given the user picks a prior industry instead of a job title
    When the app looks up that industry in the Tech Fleet SPF
    Then it offers the technical and interpersonal skills that typically transfer from it
    And the user confirms or edits them before the app maps them to O*NET and finds fits
    And the seeded skills are cited to the SPF, distinct from O*NET

  Scenario: Skills as the anchor instead of a title
    Given the user describes what they can do in plain words, not a job title
    When the app looks for fits
    Then it maps those words to O*NET skills, abilities, and knowledge
    And it returns occupations that share them, naming the transferable skill for each, with O*NET citations

  Scenario: Background from an unrelated or non-standard field
    Given the user names a past role
    When the app builds the transfer list from that occupation's skills
    Then it works from the individual shared skills, not a single occupation match
    And it surfaces transfers into different fields, each cited

  Scenario: No strong matches — offer ways forward, never dead-end
    Given a background with no strong related matches
    When the app has nothing close to show
    Then it says so plainly and warmly, not as an error
    And it offers concrete next actions as choices: pick skills, switch to guided discovery, or start over
    And the user always has an obvious next tap

  Scenario: Background not recognized — guide to a resolution
    Given the app cannot resolve the user's described past title
    When it would otherwise error
    Then it does not just report an error
    And it offers plain-language skill cards to pick from instead
    And it confirms the user's picks before continuing, so they never get stuck
