import { test, expect, beforeAll } from "vitest";
import { handleTurn } from "@/server/service/chat-service";
import { isWorkSettingsStart, namesCompanyTypes } from "@/server/service/intent";

// UC-10 work settings over the REAL SPF projection, model off (deterministic, SPF-only — the journey
// never calls the model). Facts come only from the SPF company-type layer (ADR-0014).
beforeAll(() => {
  delete process.env.OPENROUTER_API_KEY;
});

// ---- pure routing detectors (no model, no network) ----

test("isWorkSettingsStart fires on settings intent, not on occupation queries", () => {
  expect(isWorkSettingsStart("compare work settings")).toBe(true);
  expect(isWorkSettingsStart("what's an agency like")).toBe(true);
  expect(isWorkSettingsStart("agency vs in-house")).toBe(true);
  expect(isWorkSettingsStart("what's it like working at a startup")).toBe(true);
  expect(isWorkSettingsStart("what's freelance like")).toBe(true);
  // NOT settings — ordinary occupation questions (consultant collides with Management Analysts).
  expect(isWorkSettingsStart("how much does a consultant make")).toBe(false);
  expect(isWorkSettingsStart("what does a management consultant do")).toBe(false);
  expect(isWorkSettingsStart("what does a registered nurse do")).toBe(false);
  expect(isWorkSettingsStart("what's it like to work at Google")).toBe(false);
});

test("namesCompanyTypes returns the SPF slugs in canonical order", () => {
  expect(namesCompanyTypes("agency vs in-house")).toEqual(["in-house-company", "agency"]);
  expect(namesCompanyTypes("what's a startup like")).toEqual(["startup"]);
  expect(namesCompanyTypes("freelance or consulting")).toEqual(["freelance-and-consulting"]);
  expect(namesCompanyTypes("what does a nurse do")).toEqual([]);
});

// ---- the UC-10 scenarios, end to end over the real SPF data ----

test("UC-10: describing a type lists its SPF deliverables + stakeholders and cites only SPF", async () => {
  const r = await handleTurn("what's an agency like");
  expect(r.refused).toBe(false);
  const text = `${r.bluf}\n${r.sections.map((s) => s.body).join("\n")}`;
  expect(text).toContain("Statement of Work"); // an agency SPF deliverable
  expect(text).toContain("Client"); // an agency SPF stakeholder
  expect(r.citations.length).toBeGreaterThan(0);
  expect(r.citations.every((c) => c.source === "SPF")).toBe(true); // SPF-only, distinct from O*NET/BLS
});

test("UC-10: comparing two settings contrasts them and ties to UC-3 work values, with a route", async () => {
  const r = await handleTurn("agency vs in-house");
  expect(r.refused).toBe(false);
  expect(r.citations.every((c) => c.source === "SPF")).toBe(true);
  // Contrast present, and tied to work values (UC-3).
  expect(r.sections.some((s) => s.heading === "What differs")).toBe(true);
  expect(r.sections.some((s) => /work values|fits you/i.test(s.heading))).toBe(true);
  // The Client is the real SPF differentiator between agency and in-house.
  const differs = r.sections.find((s) => s.heading === "What differs");
  expect(differs?.body).toContain("Client");
  // Offers the UC-3 guided-discovery route (never a dead end).
  expect(r.nextSteps.some((s) => /fit/i.test(s.label))).toBe(true);
});

test("UC-10: 'compare work settings' presents all four SPF company types", async () => {
  const r = await handleTurn("compare work settings");
  expect(r.refused).toBe(false);
  expect(r.sections.length).toBe(4);
  const headings = r.sections.map((s) => s.heading);
  expect(headings).toEqual(
    expect.arrayContaining(["In-house Company", "Agency", "Freelance and Consulting", "Startup"]),
  );
  expect(r.citations.every((c) => c.source === "SPF")).toBe(true);
});

test("UC-10 scenario 3: a named-company question stays in scope with no culture claim", async () => {
  const r = await handleTurn("what's it like to work at Google?");
  expect(r.refused).toBe(true); // UC-6 employer route
  expect(r.bluf.toLowerCase()).toContain("not specific companies");
  expect(r.citations.length).toBe(0); // no culture claim, nothing cited
  // Offers the occupation (UC-1) and the company-type view (UC-10).
  expect(r.nextSteps.some((s) => /compare work settings/i.test(s.label))).toBe(true);
  expect(r.nextSteps.some((s) => /explore/i.test(s.label))).toBe(true);
});

test("UC-10 scenario 4: every work-settings answer cites only SPF (enrichment stays separate)", async () => {
  for (const q of ["compare work settings", "what's a startup like", "agency vs in-house"]) {
    const r = await handleTurn(q);
    expect(r.citations.every((c) => c.source === "SPF")).toBe(true);
    expect(r.citations.some((c) => c.source === "ONET" || c.source === "BLS_OEWS")).toBe(false);
  }
});
