import { test, expect } from "vitest";
import { startPlan, advancePlan, renderPlan } from "@/server/service/plan";
import { startTransfer, advanceTransfer } from "@/server/service/transfer";
import { isPlanStart, isTransferStart, isDiscoveryStart } from "@/server/service/intent";
import { getRetrieval } from "@/server/retrieval";
import type { PlanState } from "@/shared/types";
import type { CareerPlan } from "@/server/retrieval/contract";

// UC-9 app-led career plan (ADR-0011). Deterministic (no model). The journey reuses the shared
// background-intake (same capture as UC-4), captures a goal, and renders a grounded transfer-first
// plan from buildPlan. buildPlan's set logic and renderPlan's ordering/citations are tested over the
// real projection and with synthetic plans; the journey is driven end-to-end.

// ---- routing ----

test("isPlanStart fires on the plan label and phrasings, disjoint from the other journeys", () => {
  expect(isPlanStart("Build a career plan")).toBe(true); // opening-menu + results-chip label
  expect(isPlanStart("help me build a plan")).toBe(true);
  expect(isPlanStart("map out my career path")).toBe(true);
  expect(isPlanStart("plan my career")).toBe(true);
  // Must stay disjoint from the other journeys and their labels.
  expect(isPlanStart("Use my background")).toBe(false);
  expect(isPlanStart("Find careers that fit me")).toBe(false);
  expect(isTransferStart("Build a career plan")).toBe(false);
  expect(isDiscoveryStart("Build a career plan")).toBe(false);
});

// ---- entry + shared capture ----

test("startPlan initiates the shared three-path capture, never a blank prompt (UC-9)", () => {
  const r = startPlan();
  expect(r.plan?.phase).toBe("capture");
  expect(r.plan?.capture?.step).toBe("path");
  expect(r.choices!.map((c) => c.value).sort()).toEqual(["industry", "role", "skills"]);
});

test("the shared capture reaches the goal phase with a captured background (skills path)", async () => {
  const start = startPlan();
  const skills = await advancePlan(start.plan!, "skills");
  expect(skills.plan?.phase).toBe("capture");
  expect(skills.plan?.capture?.step).toBe("skillCards");

  const one = await advancePlan(skills.plan!, "working with numbers");
  expect(one.plan?.capture?.pickedSkills).toContain("working with numbers");

  const goal = await advancePlan(one.plan!, "__continue__");
  expect(goal.plan?.phase).toBe("goal");
  expect(goal.acceptsText).toBe(true); // accepts a typed target AND a "help me pick" choice
  expect(goal.plan?.background).toBeDefined();
  expect(goal.choices!.some((c) => c.value === "__discover__")).toBe(true);
});

test("the shared capture still powers the UC-4 transfer journey (extraction regression guard)", async () => {
  const s = startTransfer();
  const cards = await advanceTransfer(s.transfer!, "skills");
  const one = await advanceTransfer(cards.transfer!, "working with numbers");
  const res = await advanceTransfer(one.transfer!, "__continue__");
  expect(res.refused).toBe(false);
  if (res.citations.length) for (const c of res.citations) expect(c.source).toBe("ONET");
});

// ---- goal resolution ----

async function goalPhase(): Promise<PlanState> {
  const start = startPlan();
  const skills = await advancePlan(start.plan!, "skills");
  const one = await advancePlan(skills.plan!, "working with numbers");
  const goal = await advancePlan(one.plan!, "__continue__");
  return goal.plan!;
}

test("a known target resolves straight to a grounded, cited, transfer-first plan", async () => {
  const plan = await advancePlan(await goalPhase(), "registered nurse");
  expect(plan.refused).toBe(false);
  expect(plan.plan).toBeUndefined(); // the journey ends at a rendered plan
  // Transfer-FIRST: "what you already bring" precedes "what to build" (scenario 2).
  const headings = plan.sections.map((s) => s.heading);
  expect(headings[0]).toBe("What you already bring");
  const gapIdx = headings.indexOf("What to build");
  if (gapIdx >= 0) expect(headings.indexOf("What you already bring")).toBeLessThan(gapIdx);
  // Every citation is O*NET (scenario 4).
  expect(plan.citations.length).toBeGreaterThan(0);
  for (const c of plan.citations) expect(c.source).toBe("ONET");
  // The plan offers an obvious next tap (never a dead end).
  expect(plan.nextSteps.length).toBeGreaterThan(0);
});

test("an ambiguous target offers a pick-list (UC-5), and picking one builds the plan", async () => {
  const many = await advancePlan(await goalPhase(), "nurse");
  expect(many.plan?.phase).toBe("resolveTarget");
  expect(many.plan?.candidates!.length).toBeGreaterThan(1);
  const picked = many.plan!.candidates![0]!;
  const plan = await advancePlan(many.plan!, picked.socCode);
  expect(plan.refused).toBe(false);
  expect(plan.sections[0]!.heading).toBe("What you already bring");
});

test("an unrecognized target recovers honestly and re-asks the goal, never a dead end (UC-6)", async () => {
  const r = await advancePlan(await goalPhase(), "qwzzxy");
  expect(r.plan?.phase).toBe("goal");
  expect(r.choices!.some((c) => c.value === "__discover__")).toBe(true);
});

// ---- goal-unknown fork: embedded discovery carries the background (scenario 1) ----

test("the goal-unknown fork runs embedded UC-3 discovery, carrying the background", async () => {
  const goal = await goalPhase();
  const bg = goal.background;
  const disc = await advancePlan(goal, "__discover__");
  expect(disc.plan?.phase).toBe("discoverGoal");
  expect(disc.plan?.discovery?.step).toBe("interests");
  expect(disc.plan?.background).toEqual(bg); // background carried across the handoff
  expect(disc.choices!.length).toBeGreaterThan(0);
});

test("driving the embedded discovery to the end offers the discovered careers as targets", async () => {
  const goal = await goalPhase();
  let d = await advancePlan(goal, "__discover__"); // first interests turn
  // Drive the embedded interview to its result, always advancing toward the shortlist.
  for (let i = 0; i < 12 && d.plan?.phase === "discoverGoal"; i++) {
    const choices = d.choices ?? [];
    const pick =
      choices.find((c) => c.value === "__yes__") ??
      choices.find((c) => c.value === "__continue__") ??
      choices[0];
    expect(pick).toBeDefined(); // a guided turn always offers a tappable choice (never a dead end)
    d = await advancePlan(d.plan!, pick!.value);
  }
  // The background survived the whole handoff, and we are back at goal selection.
  expect(d.plan?.phase).toBe("goal");
  expect(d.plan?.background).toEqual(goal.background);
  if (d.choices && d.choices.length) {
    const plan = await advancePlan(d.plan!, d.choices[0]!.value);
    expect(plan.refused).toBe(false);
  }
});

// ---- untrusted state ----

test("a malformed plan wire state is normalized, not trusted", async () => {
  const bogus = {
    phase: "garbage",
    background: "oops",
    candidates: "x",
    goalCeiling: { jobZone: 99 },
  } as unknown as PlanState;
  const r = await advancePlan(bogus, "skills");
  expect(r.plan?.phase).toBe("capture"); // phase coerced
  expect(r.plan?.capture?.step).toBe("skillCards");
});

// ---- buildPlan: grounded set logic over the real projection ----

test("buildPlan: transfers are target skills the background has; gap is the rest; both grounded", async () => {
  const retrieval = getRetrieval();
  const rn = await retrieval.resolveOccupation("registered nurse");
  expect(rn.kind).toBe("one");
  if (rn.kind !== "one") return;
  const soc = rn.occupation.onetSocCode;
  const detail = await retrieval.getOccupationDetail(rn.occupation);
  const skillRec = detail.records.find((r) => r.facet === "skill");
  expect(skillRec).toBeDefined();
  // A skill the target itself requires, used as the (explicit) background — must transfer.
  const skillName = skillRec!.text.replace(/\s*\(importance.*$/, "");

  const plan = await retrieval.buildPlan({ skills: [skillName] }, soc);
  expect(plan).not.toBeNull();
  if (!plan) return;
  expect(plan.transfers).toContain(skillName);
  expect(plan.gap).not.toContain(skillName);
  // transfers and gap partition the target's required elements (disjoint).
  expect(plan.transfers.filter((t) => plan.gap.includes(t))).toHaveLength(0);
  // Stepping stones share with BOTH sides, each cited to O*NET.
  for (const s of plan.steppingStones) {
    expect(s.sharedWithYou.length).toBeGreaterThan(0);
    expect(s.sharedWithTarget.length).toBeGreaterThan(0);
    expect(s.citation.source).toBe("ONET");
  }
  expect(plan.targetCitation.source).toBe("ONET");
});

test("buildPlan returns null for an unknown target SOC (honest, journey recovers)", async () => {
  const plan = await getRetrieval().buildPlan({ skills: ["Mathematics"] }, "99-9999.99");
  expect(plan).toBeNull();
});

// ---- renderPlan: ordering, citations, and the Job-Zone honesty fork (scenario 5) ----

function synthPlan(): CareerPlan {
  return {
    target: { title: "Software Developers", onetSocCode: "15-1252.00", socCode: "15-1252" },
    targetJobZone: 4,
    targetJobZoneName: "considerable preparation — typically a bachelor's degree",
    transfers: ["Critical Thinking"],
    gap: ["Programming"],
    targetTasks: ["Write and test code."],
    steppingStones: [
      {
        occupation: { title: "Web Developers", onetSocCode: "15-1254.00", socCode: "15-1254" },
        sharedWithYou: ["Critical Thinking"],
        sharedWithTarget: ["Programming"],
        citation: { source: "ONET", label: "O*NET", occupationTitle: "Web Developers", onetSocCode: "15-1254.00" },
      },
    ],
    relatedTargets: [
      {
        occupation: { title: "Web Developers", onetSocCode: "15-1254.00", socCode: "15-1254" },
        jobZone: 3,
        jobZoneName: "Job Zone Three",
      },
    ],
    targetCitation: { source: "ONET", label: "O*NET", occupationTitle: "Software Developers", onetSocCode: "15-1252.00" },
  };
}

test("renderPlan leads with what transfers, chunks the plan, and cites every part (UC-7)", () => {
  const r = renderPlan(synthPlan(), "your teaching background", null);
  const headings = r.sections.map((s) => s.heading);
  expect(headings[0]).toBe("What you already bring");
  expect(headings.indexOf("What you already bring")).toBeLessThan(headings.indexOf("What to build"));
  expect(r.sections[0]!.body).toContain("Critical Thinking");
  expect(headings).toContain("Stepping-stone roles");
  expect(headings).toContain("Your first moves");
  for (const c of r.citations) expect(c.source).toBe("ONET");
  // The "build a career plan" next step must satisfy its router (label↔router coupling).
  const planChip = r.nextSteps.find((s) => s.action === "plan");
  expect(isPlanStart(planChip!.label)).toBe(true);
});

test("renderPlan is honest when the target needs more schooling than the user wants (scenario 5)", () => {
  // Ceiling at high-school (Job Zone 2), target needs Job Zone 4 — say so; no lower-barrier related at <=2.
  const r = renderPlan(synthPlan(), "your background", { jobZone: 2, phrase: "a high school diploma" });
  expect(r.sections[0]!.heading).toContain("honest note");
  expect(r.bluf.toLowerCase()).toContain("more schooling");
  expect(r.sections[0]!.body).toContain("won't pretend"); // no fake lower-barrier match

  // Ceiling at associate (Job Zone 3) — Web Developers (Job Zone 3) is offered as lower-barrier.
  const r3 = renderPlan(synthPlan(), "your background", { jobZone: 3, phrase: "an associate degree" });
  expect(r3.sections[0]!.heading).toContain("honest note");
  expect(r3.sections[0]!.body).toContain("Web Developers");
});

test("renderPlan does not add the honesty note when the user's ceiling meets the target", () => {
  const r = renderPlan(synthPlan(), "your background", { jobZone: 4, phrase: "a bachelor's degree" });
  expect(r.sections[0]!.heading).toBe("What you already bring");
  expect(r.bluf.toLowerCase()).toContain("leading with what already transfers");
});
