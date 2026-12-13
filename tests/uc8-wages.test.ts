import { test, expect, beforeAll } from "vitest";
import { handleTurn } from "@/server/service/chat-service";
import type { AnswerSection } from "@/shared/types";

// Integration tests for UC-8 (wages) over the REAL committed OEWS projection. Force the
// grounded (no-model) path so assertions are deterministic; the model only ever rephrases
// the same BLS figures and can never invent one.
beforeAll(() => {
  delete process.env.OPENROUTER_API_KEY;
});

const bodies = (sections: AnswerSection[]) => sections.map((s) => s.body).join("\n");
const headings = (sections: AnswerSection[]) => sections.map((s) => s.heading);

test("UC-8: a pay question leads with the median and cites BLS OEWS + O*NET, distinct", async () => {
  const r = await handleTurn("how much does a registered nurse make");
  expect(r.refused).toBe(false);
  expect(r.bluf).toMatch(/^Typical pay for Registered Nurses: about \$[\d,]+\/year \(median\)\.$/);
  // Dual citation, kept visibly distinct (UC-7): the wage is BLS OEWS, the occupation is O*NET.
  expect(r.citations.some((c) => c.source === "BLS_OEWS")).toBe(true);
  expect(r.citations.some((c) => c.source === "ONET" && c.occupationTitle === "Registered Nurses")).toBe(true);
});

test("UC-8: ranges/percentiles are available on expand", async () => {
  const r = await handleTurn("registered nurse salary");
  expect(headings(r.sections)).toContain("Pay range");
  expect(bodies(r.sections)).toMatch(/10th–90th percentile/);
});

test("UC-8: an occupation whose title is a wage word still resolves (no misroute/over-strip)", async () => {
  // "compensation" is both a wage word and part of this title; it must not be stripped away.
  const r = await handleTurn("how much does a compensation and benefits manager make");
  expect(r.refused).toBe(false);
  expect(r.bluf).toContain("Compensation and Benefits Managers");
});

test("UC-8: an occupation with no OEWS annual median is answered honestly, never estimated", async () => {
  // Dancers (27-2031.00) resolves in O*NET but BLS OEWS has no annual median for it.
  const r = await handleTurn("how much do dancers make");
  expect(r.bluf).toContain("don't have a BLS wage figure");
  expect(bodies(r.sections)).toContain("won't estimate or invent one");
  // No fabricated dollar figure anywhere in the answer.
  expect(r.bluf + bodies(r.sections)).not.toMatch(/\$\d/);
  // Only the O*NET occupation is cited; there is no BLS figure to cite.
  expect(r.citations.some((c) => c.source === "BLS_OEWS")).toBe(false);
  expect(r.citations.some((c) => c.source === "ONET")).toBe(true);
});
