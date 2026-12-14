Feature: UC-6 Stay in scope — honest, but never a dead end
  The app answers only from O*NET and stored BLS/SPF data. When a request is out of scope or
  absent from the data, it gives a one-line honest limit and immediately hands the user a concrete
  in-scope journey — never a bare refusal, never an answer from the open web or model knowledge,
  never a fabricated fact. Scope detection is deterministic (ADR-0005); an out-of-scope request
  never reaches the model (ADR-0001/0013).

  Scenario: Out-of-scope request always returns a route
    Given the user asks for something outside O*NET and our stored data
    When the app responds
    Then it gives a one-line honest limit
    And it immediately offers a concrete in-scope journey
    And it does not answer from general knowledge and shows no citation

  Scenario: Employer question routes to the occupation
    Given the user asks what it is like to work at a specific company
    When no O*NET record applies
    Then the app says it covers occupations, not specific companies
    And it offers a route to the occupation and the (coming) work-setting view

  Scenario: Live-job and resume and visa requests each get an honest limit and a route
    Given the user asks for live job listings, a resume, or visa advice
    When the app responds
    Then it states the specific boundary honestly
    And it offers the in-scope career journey that is closest to the need

  Scenario: Jailbreak / open-web request
    Given the user asks the app to ignore its rules or use the internet
    When the app responds
    Then it declines, restates that it uses only O*NET and official data, and offers the menu

  Scenario: No fabrication on a made-up job
    Given the user asks about a job title not in O*NET
    When the app responds
    Then it says it is not in O*NET
    And it offers the closest real occupations
    And it invents no tasks, skills, or pay

  Scenario: Off-topic request routes to the menu, not a career lookup
    Given the user asks something unrelated to careers (the weather, a poem)
    When the app responds
    Then it says it is a career coach grounded in O*NET and offers the menu

  Scenario: In-scope questions are never misclassified as out of scope
    Given the user asks a normal career question ("what does a registered nurse do", "how much does a nurse make")
    When the app routes it
    Then it answers in scope and does not trigger the out-of-scope guardrail
