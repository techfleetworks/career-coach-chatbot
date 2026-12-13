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

test("classifyIntent routes pay questions to 'wage'", () => {
  expect(classifyIntent("how much does a registered nurse make")).toBe("wage");
  expect(classifyIntent("what's the pay for a software developer")).toBe("wage");
  expect(classifyIntent("registered nurse salary")).toBe("wage");
  expect(classifyIntent("how much do dancers earn")).toBe("wage");
});

test("classifyIntent leaves explore questions as 'explore'", () => {
  expect(classifyIntent("what does a registered nurse do")).toBe("explore");
  expect(classifyIntent("tell me about software developers")).toBe("explore");
  expect(classifyIntent("registered nurse")).toBe("explore");
  // "make" must not mis-fire on "makeup artist" (word-boundary guard, not a wage signal).
  expect(classifyIntent("what does a makeup artist do")).toBe("explore");
  // Occupation titles that ARE wage words must not misroute: "compensation"/"income" are excluded.
  expect(classifyIntent("what does a compensation and benefits manager do")).toBe("explore");
  expect(classifyIntent("tell me about income tax preparers")).toBe("explore");
});

test("occupationPhrase keeps wage words that are part of an occupation title", () => {
  // "compensation" is a title word, not stripped, so the occupation still resolves.
  expect(occupationPhrase("what does a compensation and benefits manager do")).toBe(
    "compensation and benefits manager",
  );
  // A genuine pay question about that occupation still routes to wage and keeps the title.
  expect(classifyIntent("how much does a compensation and benefits manager make")).toBe("wage");
  expect(occupationPhrase("how much does a compensation and benefits manager make")).toBe(
    "compensation and benefits manager",
  );
});

test("occupationPhrase reduces pay questions to the bare occupation phrase", () => {
  expect(occupationPhrase("how much does a registered nurse make")).toBe("registered nurse");
  expect(occupationPhrase("what's the pay for a software developer")).toBe("software developer");
  expect(occupationPhrase("registered nurse salary")).toBe("registered nurse");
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
