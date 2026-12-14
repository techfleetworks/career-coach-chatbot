Feature: UC-10 What different work settings are like
  The app describes the four Tech Fleet SPF company types — In-house, Agency, Freelance & Consulting,
  Startup — by their key deliverables and stakeholders, cited to the SPF and kept distinct from
  O*NET/BLS. It compares two settings and ties the contrast to the user's UC-3 work values. It stays
  honest about the boundary: it describes company TYPES, not specific employers, and makes no
  subjective culture claim. Routing is deterministic (ADR-0005/0014); the model is never consulted.

  Scenario: Describe a company type from SPF
    Given the user asks what a company type is like
    When the app answers
    Then it describes that SPF company type's key deliverables and stakeholders, BLUF-first and chunked
    And it cites the Tech Fleet Skills & Practices Framework

  Scenario: Compare two settings against what the user values
    Given the user is weighing two company types
    When the app compares them
    Then it contrasts their deliverables and stakeholders
    And it ties the contrast to the user's work values from UC-3
    And it offers the guided-discovery route to find what fits them

  Scenario: Named-company question stays in scope
    Given the user asks what it is like to work at a specific company
    When no employer-level data exists in scope
    Then the app says it describes company types, not specific employers
    And it offers the occupation (UC-1) and the relevant company-type view instead
    And it makes no subjective culture claim and cites nothing

  Scenario: Enrichment is kept separate and cited (SPF-only today)
    Given a work-settings answer
    When the app presents it
    Then every citation is the Tech Fleet SPF, distinct from O*NET and BLS
    And no O*NET or BLS figure is presented as a company-type fact

  Scenario: An occupation query is not hijacked into the work-settings journey
    Given the user asks an ordinary occupation question that happens to mention "consultant"
    When the app routes it
    Then it does not start the work-settings journey
