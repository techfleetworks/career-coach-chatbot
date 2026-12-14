import { test, expect, beforeAll } from "vitest";
import { handleTurn } from "@/server/service/chat-service";
import {
  isVagueInterest,
  classifyIntents,
  resolveOrdinal,
} from "@/server/service/intent";
// UC-5 guided clarification over the REAL committed projection. The model is off, so routing and
// rendering are deterministic (ADR-0005/0012). isGatewayConfigured reads env live.
beforeAll(() => {
  delete process.env.OPENROUTER_API_KEY;
});

// ---- pure routing helpers (no model, no network) ----

test("isVagueInterest fires on preferences/broad fields, not on occupations or off-topic", () => {
  expect(isVagueInterest("I like helping people")).toBe(true);
  expect(isVagueInterest("I want to work in tech")).toBe(true);
  expect(isVagueInterest("I'm interested in healthcare")).toBe(true);
  expect(isVagueInterest("something creative")).toBe(true);
  // Not vague: a real occupation question, and genuinely out-of-scope requests (those get UC-6).
  expect(isVagueInterest("what does a registered nurse do")).toBe(false);
  expect(isVagueInterest("what's the weather")).toBe(false);
  expect(isVagueInterest("write my resume")).toBe(false);
});

test("classifyIntents returns all signaled intents in canonical order, else at most one", () => {
  expect(classifyIntents("what does a registered nurse do, pay, and what it takes")).toEqual([
    "explore",
    "wage",
    "requirements",
  ]);
  expect(classifyIntents("how much does a nurse make").length).toBeLessThanOrEqual(1);
  expect(classifyIntents("what does it take to become a nurse")).toEqual(["requirements"]);
});

test("resolveOrdinal maps a positional follow-up to an index, and ignores non-ordinals", () => {
  expect(resolveOrdinal("the second one", 3)).toBe(1);
  expect(resolveOrdinal("second", 3)).toBe(1);
  expect(resolveOrdinal("number 2", 3)).toBe(1);
  expect(resolveOrdinal("2", 3)).toBe(1);
  expect(resolveOrdinal("the first", 3)).toBe(0);
  expect(resolveOrdinal("the last one", 3)).toBe(2);
  // Out of range, and messages that merely contain a number/word but are a fresh query.
  expect(resolveOrdinal("the fifth", 3)).toBe(null);
  expect(resolveOrdinal("first responders", 3)).toBe(null);
  expect(resolveOrdinal("tell me about 3d artists", 3)).toBe(null);
  expect(resolveOrdinal("the second one", 0)).toBe(null);
});

// ---- the four UC-5 scenarios, end to end ----

test("UC-5: a one-title-many query is a numbered, tappable shortlist carried on the wire", async () => {
  const r = await handleTurn("nurses");
  expect(r.refused).toBe(false);
  expect(r.clarify?.shortlist.length ?? 0).toBeGreaterThanOrEqual(2);
  // Every pick is a tappable chip whose label is the occupation title.
  expect(r.nextSteps.length).toBeGreaterThanOrEqual(2);
  expect(r.nextSteps.every((s) => s.action === "select")).toBe(true);
  // Numbered so "the second one" has a referent.
  expect(r.sections.some((s) => /1\.\s/.test(s.body))).toBe(true);
});

test("UC-5: context carries — 'the second one' confirms the 2nd candidate before answering", async () => {
  const first = await handleTurn("nurses");
  const shortlist = first.clarify?.shortlist ?? [];
  expect(shortlist.length).toBeGreaterThanOrEqual(2);

  const r = await handleTurn("the second one", undefined, undefined, undefined, { shortlist });
  expect(r.bluf).toBe(`You mean ${shortlist[1]!.title}?`);
  // It confirms (does not answer yet) and re-carries the shortlist for a re-pick.
  expect(r.clarify?.shortlist.length).toBe(shortlist.length);
});

test("UC-5: after a shortlist, a fresh occupation query is answered, not read as a pick", async () => {
  const first = await handleTurn("nurses");
  const shortlist = first.clarify?.shortlist ?? [];
  const r = await handleTurn("what does a registered nurse do", undefined, undefined, undefined, {
    shortlist,
  });
  expect(r.bluf.startsWith("You mean ")).toBe(false);
  expect(r.sections.some((s) => s.heading === "What they do")).toBe(true);
});

test("UC-5: a vague interest is folded into guided discovery, not a refusal", async () => {
  const r = await handleTurn("I like helping people");
  expect(r.discovery).toBeDefined();
  expect(r.refused).toBe(false);
  // It asks the first guided question with tappable choices (UC-3), never a blank prompt.
  expect((r.choices?.length ?? 0)).toBeGreaterThan(0);
});

test("UC-5: an out-of-scope request still refuses honestly (vague routing stays conservative)", async () => {
  const r = await handleTurn("what's the weather today");
  expect(r.refused).toBe(true);
  expect(r.discovery).toBeUndefined();
});

test("UC-5: several intents are sequenced one step at a time, app-paced", async () => {
  const r = await handleTurn("what does a registered nurse do, how much is the pay, and what does it take");
  expect(r.refused).toBe(false);
  // Leads with the sequence plan and answers the first intent (what they do) now.
  expect(r.bluf.startsWith("I'll take Registered Nurses one step at a time")).toBe(true);
  expect(r.sections.some((s) => s.heading === "What they do")).toBe(true);
  // Offers the remaining intents as occupation-carrying chips, in order.
  const labels = r.nextSteps.map((s) => s.label);
  expect(labels.some((l) => l.startsWith("Pay for Registered Nurses"))).toBe(true);
  expect(labels.some((l) => l.startsWith("What it takes to become Registered Nurses"))).toBe(true);
});

test("UC-5: post-answer next-step chips carry the occupation so context is not lost", async () => {
  const r = await handleTurn("what does a registered nurse do");
  expect(r.nextSteps.length).toBeGreaterThan(0);
  expect(r.nextSteps.every((s) => s.label.includes("Registered Nurses"))).toBe(true);

  // The chip LABEL must round-trip: a bare, stateless label send re-routes to the SAME occupation
  // AND the SAME intent (the implicit chip↔classifier contract), not merely contain the title.
  const payChip = r.nextSteps.find((s) => s.action === "pay");
  expect(payChip).toBeDefined();
  const paid = await handleTurn(payChip!.label);
  expect(paid.bluf.toLowerCase()).toContain("typical pay for registered nurses");

  const reqChip = r.nextSteps.find((s) => s.action === "requirements");
  expect(reqChip).toBeDefined();
  const req = await handleTurn(reqChip!.label);
  expect(req.bluf).toBe("What it takes to become Registered Nurses:");
});
