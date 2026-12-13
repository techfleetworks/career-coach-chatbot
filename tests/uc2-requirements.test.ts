import { test, expect, beforeAll } from "vitest";
import { handleTurn } from "@/server/service/chat-service";
import type { AnswerSection } from "@/shared/types";

// Integration tests for UC-2 over the REAL committed O*NET projection. We force the grounded
// (no-model) path so assertions are deterministic; the model only ever rephrases these records.
// isGatewayConfigured reads the env live, so clearing the key before the first turn is enough.
beforeAll(() => {
  delete process.env.OPENROUTER_API_KEY;
});

const bodies = (sections: AnswerSection[]) => sections.map((s) => s.body).join("\n").toLowerCase();
const headings = (sections: AnswerSection[]) => sections.map((s) => s.heading);

test("UC-2: 'what it takes' returns the requirements answer, cited", async () => {
  const r = await handleTurn("what does it take to become a registered nurse");
  expect(r.refused).toBe(false);
  expect(r.bluf).toBe("What it takes to become Registered Nurses:");
  expect(headings(r.sections)).toContain("Typical preparation");
  expect(headings(r.sections)).toContain("Core skills to build");
  expect(headings(r.sections)).toContain("Knowledge to build");
  expect(headings(r.sections)).toContain("Key abilities");
  expect(
    r.citations.some((c) => c.source === "ONET" && c.occupationTitle === "Registered Nurses"),
  ).toBe(true);
});

test("UC-2: an explore question is not misrouted to requirements", async () => {
  const r = await handleTurn("what does a registered nurse do");
  expect(r.refused).toBe(false);
  expect(r.bluf).not.toBe("What it takes to become Registered Nurses:");
  expect(headings(r.sections)).toContain("What they do");
});

test("UC-2: licensing is handled honestly (O*NET has no license data)", async () => {
  const r = await handleTurn("what license do I need to become a registered nurse");
  expect(bodies(r.sections)).toContain("doesn't track licenses");
});

test("UC-2: a high-school ceiling the role exceeds is answered honestly", async () => {
  const r = await handleTurn(
    "what does it take to become a registered nurse if I only have a high school diploma",
  );
  expect(bodies(r.sections)).toContain("more than a high school diploma");
});

test("UC-2: a bachelor's degree is acknowledged as meeting the preparation", async () => {
  const r = await handleTurn(
    "I have a bachelor's degree, what does it take to become a registered nurse",
  );
  expect(bodies(r.sections)).toContain("meets the typical preparation");
});
