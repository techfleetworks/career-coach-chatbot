import { test, expect } from "vitest";
import {
  classifyIntent,
  occupationPhrase,
  detectLicensingQuestion,
  detectEducationCeiling,
  JOB_ZONE_EDUCATION,
} from "@/server/service/intent";

// Pure unit tests for the deterministic intent router (ADR-0005). No data, no model.

test("classifyIntent routes requirement questions to 'requirements'", () => {
  expect(classifyIntent("what does it take to become a registered nurse")).toBe("requirements");
  expect(classifyIntent("how to become a software developer")).toBe("requirements");
  expect(classifyIntent("what degree do I need for data science")).toBe("requirements");
  expect(classifyIntent("what license does a nurse need")).toBe("requirements");
});

test("classifyIntent leaves explore questions as 'explore'", () => {
  expect(classifyIntent("what does a registered nurse do")).toBe("explore");
  expect(classifyIntent("tell me about software developers")).toBe("explore");
  expect(classifyIntent("registered nurse")).toBe("explore");
});

test("occupationPhrase reduces embedded questions to the bare occupation phrase", () => {
  expect(occupationPhrase("what does it take to become a registered nurse")).toBe("registered nurse");
  expect(occupationPhrase("what does a registered nurse do")).toBe("registered nurse");
  expect(
    occupationPhrase("I have a bachelor's degree, what does it take to become a registered nurse"),
  ).toBe("registered nurse");
  expect(
    occupationPhrase("what does it take to become a registered nurse if I only have a high school diploma"),
  ).toBe("registered nurse");
  expect(occupationPhrase("registered nurse")).toBe("registered nurse");
  // A situation clause stated without "if" must not leak into the resolver phrase (F1).
  expect(occupationPhrase("how to become a nurse without a college degree")).toBe("nurse");
  expect(
    occupationPhrase("what does it take to become a software developer with no degree"),
  ).toBe("software developer");
});

test("detectEducationCeiling maps stated education to a max Job Zone", () => {
  expect(detectEducationCeiling("I only have a high school diploma")?.jobZone).toBe(2);
  expect(detectEducationCeiling("without a degree")?.jobZone).toBe(2);
  expect(detectEducationCeiling("I have an associate degree")?.jobZone).toBe(3);
  expect(detectEducationCeiling("I have a bachelor's degree")?.jobZone).toBe(4);
  expect(detectEducationCeiling("I have a master's")?.jobZone).toBe(5);
  expect(detectEducationCeiling("what does a nurse do")).toBeNull();
});

test("detectLicensingQuestion fires only on licensing/certification questions", () => {
  expect(detectLicensingQuestion("what license do I need to become a nurse")).toBe(true);
  expect(detectLicensingQuestion("do I need a certification")).toBe(true);
  expect(detectLicensingQuestion("what does a nurse do")).toBe(false);
});

test("JOB_ZONE_EDUCATION covers all five O*NET Job Zones", () => {
  for (let z = 1; z <= 5; z++) {
    expect(typeof JOB_ZONE_EDUCATION[z]).toBe("string");
  }
});
