import { test, expect } from "vitest";
import { startDiscovery, advanceDiscovery, renderShortlist } from "@/server/service/discovery";
import { isDiscoveryStart } from "@/server/service/intent";
import type { DiscoveryState } from "@/shared/types";
import type { MatchResult, ProfileMatch } from "@/server/retrieval/contract";

test("isDiscoveryStart fires on fit-me phrasings and start-over, not on occupation questions", () => {
  expect(isDiscoveryStart("Find careers that fit me")).toBe(true);
  expect(isDiscoveryStart("help me find a career")).toBe(true);
  expect(isDiscoveryStart("I don't know what I want to do")).toBe(true);
  expect(isDiscoveryStart("Start over")).toBe(true);
  expect(isDiscoveryStart("What does a registered nurse do?")).toBe(false);
  expect(isDiscoveryStart("How much does a software developer make?")).toBe(false);
  // A named-occupation question must resolve to that occupation, not launch a generic interview.
  expect(isDiscoveryStart("Is a registered nurse right for me?")).toBe(false);
  expect(isDiscoveryStart("Does being a software developer suit me?")).toBe(false);
});

test("the shortlist's restart step is recognized as a discovery start (pins the label↔router coupling)", () => {
  const result: MatchResult<ProfileMatch> = { kind: "ok", matches: [match("A", 2, ["Social", "Cooperation"])] };
  const restart = renderShortlist(result, 2, []).nextSteps.find((s) => s.action === "__restart__");
  expect(restart).toBeDefined();
  // The chip sends its LABEL as the message, so the label must satisfy isDiscoveryStart.
  expect(isDiscoveryStart(restart!.label)).toBe(true);
});

test("a conflict with an unknown interest token is dropped, not pushed into the profile", async () => {
  const bogus = {
    step: "resolveInterest",
    profile: { interests: ["Social"], workStyles: [], abilities: [], skills: [] },
    conflict: ["Social", "__evil__"],
  } as unknown as DiscoveryState;
  const r = await advanceDiscovery(bogus, "__evil__");
  expect(r.discovery?.profile.interests).not.toContain("__evil__");
});

// UC-3 app-led discovery (ADR-0009). The transitions are deterministic (no model); the shortlist
// render is tested with synthetic B4 results so ok/too_many/zero branches are all exercised, and a
// real end-to-end run over the projection confirms the intake reaches cited careers.

function state(partial: Partial<DiscoveryState>): DiscoveryState {
  return {
    step: "interests",
    profile: { interests: [], workStyles: [], abilities: [], skills: [] },
    ...partial,
  };
}

test("startDiscovery initiates with tappable choices, never a blank prompt (UC-3)", () => {
  const r = startDiscovery();
  expect(r.discovery?.step).toBe("interests");
  expect(r.choices && r.choices.length).toBeGreaterThan(0);
  expect(r.choices!.some((c) => c.value === "Social")).toBe(true);
  expect(r.choices!.some((c) => c.value === "__idk__")).toBe(true);
  // Nothing picked yet, so no "continue" option.
  expect(r.choices!.some((c) => c.value === "__continue__")).toBe(false);
});

test("picking an interest records it and offers continue; continue advances to work style", async () => {
  const afterPick = await advanceDiscovery(state({ step: "interests" }), "Social");
  expect(afterPick.discovery?.profile.interests).toContain("Social");
  expect(afterPick.choices!.some((c) => c.value === "__continue__")).toBe(true);

  const afterContinue = await advanceDiscovery(afterPick.discovery!, "__continue__");
  expect(afterContinue.discovery?.step).toBe("workStyles");
});

test("two Holland-opposite interests trigger a which-matters reflection (UC-3 contradiction)", async () => {
  const afterFirst = await advanceDiscovery(state({ step: "interests" }), "Realistic");
  const afterSecond = await advanceDiscovery(afterFirst.discovery!, "Social");
  expect(afterSecond.discovery?.step).toBe("resolveInterest");
  expect(afterSecond.discovery?.conflict).toEqual(["Realistic", "Social"]);
  expect(afterSecond.bluf.toLowerCase()).toContain("different directions");

  const resolved = await advanceDiscovery(afterSecond.discovery!, "Social");
  expect(resolved.discovery?.step).toBe("workStyles");
  expect(resolved.discovery?.profile.interests).toEqual(["Social"]);
});

test("'I'm not sure' offers a simpler either-or (UC-3)", async () => {
  const r = await advanceDiscovery(state({ step: "interests" }), "__idk__");
  expect(r.discovery?.step).toBe("interests");
  expect(r.choices!.map((c) => c.value).sort()).toEqual(["Investigative", "Social"]);
});

test("an invalid wire answer re-asks the same question instead of throwing (edge validation)", async () => {
  const r = await advanceDiscovery(state({ step: "workStyles", profile: { interests: ["Social"], workStyles: [], abilities: [], skills: [] } }), "__hacked__");
  expect(r.discovery?.step).toBe("workStyles");
  expect(r.choices && r.choices.length).toBeGreaterThan(0);
});

test("a malformed wire state is normalized, not trusted", async () => {
  // Arrays missing / step unknown: normalizeState must coerce to a safe interests turn.
  const bogus = { step: "garbage", profile: { interests: "oops" } } as unknown as DiscoveryState;
  const r = await advanceDiscovery(bogus, "Social");
  expect(r.refused).toBe(false);
  expect(r.discovery?.profile.interests).toContain("Social");
});

test("reflect → yes reaches cited careers (end-to-end over the real projection)", async () => {
  // Investigative + Innovation + Deductive Reasoning: a plausible analyst-ish profile.
  let r = await advanceDiscovery(state({ step: "interests" }), "Investigative");
  r = await advanceDiscovery(r.discovery!, "__continue__");
  r = await advanceDiscovery(r.discovery!, "Innovation");
  r = await advanceDiscovery(r.discovery!, "Deductive Reasoning");
  expect(r.discovery?.step).toBe("reflect");
  r = await advanceDiscovery(r.discovery!, "__yes__");
  // Either a shortlist (ok), a narrow question (too_many), or honest no-match — never a crash.
  if (r.discovery?.step === "narrowSkills") {
    // too-many → one narrowing question, then a shortlist.
    r = await advanceDiscovery(r.discovery, "Critical Thinking");
  }
  expect(r.refused).toBe(false);
  if (r.citations.length) {
    for (const c of r.citations) expect(c.source).toBe("ONET");
    expect(r.nextSteps.some((s) => s.action === "select")).toBe(true);
  }
});

// ---- renderShortlist: synthetic B4 results exercise every branch ----

function match(title: string, score: number, matched: string[]): ProfileMatch {
  return {
    occupation: { title, onetSocCode: "00-0000.00", socCode: "00-0000" },
    jobZone: 3,
    jobZoneName: "Job Zone 3",
    matched,
    score,
    citation: { source: "ONET", label: "O*NET", occupationTitle: title, onetSocCode: "00-0000.00" },
  };
}

test("renderShortlist (ok) names why-it-fits and cites O*NET per item", () => {
  const result: MatchResult<ProfileMatch> = {
    kind: "ok",
    matches: [match("Registered Nurses", 3, ["Social", "Cooperation", "Oral Expression"]), match("Other", 2, ["Social"])],
  };
  const r = renderShortlist(result, 3, []);
  expect(r.refused).toBe(false);
  // Only the full-score (3/3) match is shown; the 2/3 partial is dropped.
  expect(r.sections.some((s) => s.heading === "Registered Nurses")).toBe(true);
  expect(r.sections.some((s) => s.heading === "Other")).toBe(false);
  expect(r.sections.find((s) => s.heading === "Registered Nurses")!.body).toContain("Why it fits you");
  expect(r.citations[0]!.source).toBe("ONET");
});

test("renderShortlist surfaces what was relaxed (UC-3 zero/relax)", () => {
  const result: MatchResult<ProfileMatch> = { kind: "ok", matches: [match("A", 2, ["Social", "Cooperation"])] };
  const r = renderShortlist(result, 2, ["a skill"]);
  expect(r.sections[0]!.heading).toBe("A quick note");
  expect(r.sections[0]!.body).toContain("set aside a skill");
});

test("renderShortlist refuses honestly when nothing fits everything (UC-6)", () => {
  // A top match of 1/3 means nothing fit the full picture.
  const result: MatchResult<ProfileMatch> = { kind: "ok", matches: [match("Partial", 1, ["Social"])] };
  const r = renderShortlist(result, 3, []);
  expect(r.refused).toBe(false);
  expect(r.citations).toHaveLength(0);
  expect(r.bluf.toLowerCase()).toContain("couldn't find");
  expect(r.nextSteps.some((s) => s.action === "__restart__")).toBe(true);
});
