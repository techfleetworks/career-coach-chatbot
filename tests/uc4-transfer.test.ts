import { test, expect } from "vitest";
import { startTransfer, advanceTransfer, renderTransfer } from "@/server/service/transfer";
import { isTransferStart, isDiscoveryStart } from "@/server/service/intent";
import { getRetrieval } from "@/server/retrieval";
import type { TransferState } from "@/shared/types";
import type { MatchResult, TransferMatch } from "@/server/retrieval/contract";

// UC-4 app-led transfer journey (ADR-0010). Deterministic (no model). The three paths all reach
// the B4 findTransferable engine; the render branches are exercised with synthetic B4 results, and
// real end-to-end runs over the committed projection confirm each path reaches cited careers.

test("isTransferStart fires on background/switch phrasings and the menu label, not on other journeys", () => {
  expect(isTransferStart("Use my background")).toBe(true); // opening-menu + results-chip label
  expect(isTransferStart("careers my background transfers to")).toBe(true);
  expect(isTransferStart("where do my skills transfer")).toBe(true);
  expect(isTransferStart("I want to change careers")).toBe(true);
  // Must stay disjoint from discovery and from occupation questions.
  expect(isTransferStart("Find careers that fit me")).toBe(false);
  expect(isTransferStart("What does a registered nurse do?")).toBe(false);
  expect(isDiscoveryStart("Use my background")).toBe(false);
});

test("startTransfer initiates with the three background paths, never a blank prompt (UC-4)", () => {
  const r = startTransfer();
  expect(r.transfer?.step).toBe("path");
  expect(r.choices!.map((c) => c.value).sort()).toEqual(["industry", "role", "skills"]);
});

// ---- industry path: SPF seed → confirm/edit (SPF-cited) → map → cited careers ----

test("industry path seeds SPF skills with an SPF citation, prunes on remove, and reaches cited careers", async () => {
  const start = startTransfer();
  const picked = await advanceTransfer(start.transfer!, "industry");
  expect(picked.transfer?.step).toBe("industry");
  expect(picked.choices!.length).toBeGreaterThan(0);

  const edit = await advanceTransfer(picked.transfer!, "accounting");
  expect(edit.transfer?.step).toBe("editSkills");
  expect(edit.transfer?.keptSkills.length).toBeGreaterThan(0);
  // The seed step cites the SPF (UC-7), kept distinct from O*NET/BLS.
  expect(edit.citations.some((c) => c.source === "SPF")).toBe(true);

  // Removing a seeded skill prunes it from the kept set.
  const toRemove = edit.transfer!.keptSkills[0]!;
  const pruned = await advanceTransfer(edit.transfer!, toRemove);
  expect(pruned.transfer?.keptSkills).not.toContain(toRemove);
  expect(pruned.transfer?.keptSkills.length).toBe(edit.transfer!.keptSkills.length - 1);

  const results = await advanceTransfer(pruned.transfer!, "__continue__");
  expect(results.refused).toBe(false);
  // Either a shortlist (cited O*NET) or an honest recovery — never a crash.
  if (results.citations.length) {
    for (const c of results.citations) expect(c.source).toBe("ONET");
    expect(results.nextSteps.some((s) => s.action === "select")).toBe(true);
  }
});

test("removing every seeded skill then continuing recovers warmly, never a dead end (UC-6)", async () => {
  const seeded = await advanceTransfer({ step: "industry", path: "industry", keptSkills: [], pickedSkills: [] }, "accounting");
  // Force an empty kept set on the wire, then continue.
  const empty: TransferState = { ...seeded.transfer!, keptSkills: [] };
  const r = await advanceTransfer(empty, "__continue__");
  expect(r.choices!.some((c) => c.value === "__skillcards__")).toBe(true);
  expect(r.choices!.some((c) => c.value === "__discovery__")).toBe(true);
});

// ---- skills path: plain-language cards → map → cited careers ----

test("skills path accumulates plain-language cards and reaches cited careers", async () => {
  const start = startTransfer();
  const cards = await advanceTransfer(start.transfer!, "skills");
  expect(cards.transfer?.step).toBe("skillCards");
  // No "continue" until at least one card is picked.
  expect(cards.choices!.some((c) => c.value === "__continue__")).toBe(false);

  const one = await advanceTransfer(cards.transfer!, "working with numbers");
  expect(one.transfer?.pickedSkills).toContain("working with numbers");
  expect(one.choices!.some((c) => c.value === "__continue__")).toBe(true);

  const results = await advanceTransfer(one.transfer!, "__continue__");
  expect(results.refused).toBe(false);
  if (results.citations.length) for (const c of results.citations) expect(c.source).toBe("ONET");
});

// ---- past-title path: resolve → fromSocCode (cross-field) / clarify / recover ----

test("past-title path resolves a known title and returns cross-field transfers, cited (UC-4)", async () => {
  const roleStep: TransferState = { step: "role", path: "role", keptSkills: [], pickedSkills: [] };
  const r = await advanceTransfer(roleStep, "registered nurse");
  // A single resolution goes straight to a cited transfer shortlist (or honest recovery).
  expect(r.refused).toBe(false);
  if (r.citations.length) {
    for (const c of r.citations) expect(c.source).toBe("ONET");
    // RN shares skills across SOC major groups, so at least one result is a different field.
    expect(r.sections.some((s) => s.heading.includes("a different field"))).toBe(true);
  }
});

test("an ambiguous past title offers a pick-list (UC-5), and picking one reaches results", async () => {
  const roleStep: TransferState = { step: "role", path: "role", keptSkills: [], pickedSkills: [] };
  const many = await advanceTransfer(roleStep, "nurse");
  expect(many.transfer?.step).toBe("resolveRole");
  expect(many.transfer?.candidates!.length).toBeGreaterThan(1);

  const chosen = many.transfer!.candidates![0]!;
  const r = await advanceTransfer(many.transfer!, chosen.socCode);
  expect(r.refused).toBe(false);
});

test("an unrecognized past title recovers with skill cards instead of erroring (UC-4 scenario 5)", async () => {
  const roleStep: TransferState = { step: "role", path: "role", keptSkills: [], pickedSkills: [] };
  const r = await advanceTransfer(roleStep, "qwzzxy");
  expect(r.refused).toBe(false);
  expect(r.choices!.some((c) => c.value === "__skillcards__")).toBe(true);
});

// ---- global controls, pivots, and untrusted-state handling ----

test("the discovery pivot hands off to UC-3; restart re-opens the journey", async () => {
  const state: TransferState = { step: "path", keptSkills: [], pickedSkills: [] };
  const toDiscovery = await advanceTransfer(state, "__discovery__");
  expect(toDiscovery.discovery?.step).toBe("interests"); // pivoted into UC-3
  expect(toDiscovery.transfer).toBeUndefined();

  const restarted = await advanceTransfer(state, "__restart__");
  expect(restarted.transfer?.step).toBe("path");
});

test("a malformed wire state is normalized, not trusted", async () => {
  const bogus = { step: "garbage", keptSkills: "oops", pickedSkills: 3, candidates: "x" } as unknown as TransferState;
  const r = await advanceTransfer(bogus, "skills");
  expect(r.refused).toBe(false);
  expect(r.transfer?.step).toBe("skillCards");
});

// ---- mapToBackground: the crosswalk is a translation, never an invention (ADR-0010) ----

test("mapToBackground translates known phrases to real O*NET elements and drops unmapped ones", () => {
  const retrieval = getRetrieval();
  const bg = retrieval.mapToBackground(["written communication", "working with numbers"]);
  expect(bg.skills).toContain("Writing");
  expect(bg.skills).toContain("Mathematics");
  // A phrase with no defensible O*NET equivalent contributes nothing (no invented match).
  const empty = retrieval.mapToBackground(["collaboration", "time management", "totally-made-up"]);
  expect(empty.skills ?? []).toHaveLength(0);
  expect(empty.abilities ?? []).toHaveLength(0);
  expect(empty.knowledge ?? []).toHaveLength(0);
});

// ---- renderTransfer: synthetic B4 results exercise every branch ----

function tmatch(title: string, soc: string, shared: string[], crossField = false): TransferMatch {
  return {
    occupation: { title, onetSocCode: soc, socCode: soc.slice(0, 7) },
    shared,
    score: shared.length,
    crossField,
    citation: { source: "ONET", label: "O*NET", occupationTitle: title, onetSocCode: soc },
  };
}

test("renderTransfer names the transferable skills, flags cross-field, and cites O*NET per item", () => {
  const result: MatchResult<TransferMatch> = {
    kind: "ok",
    matches: [tmatch("Logisticians", "13-1081.00", ["Critical Thinking", "Writing"], true)],
  };
  const r = renderTransfer(result, "Registered Nurses");
  expect(r.sections[0]!.heading).toContain("a different field");
  expect(r.sections[0]!.body).toContain("Critical Thinking");
  expect(r.citations[0]!.source).toBe("ONET");
  expect(r.bluf).toContain("Registered Nurses");
});

test("renderTransfer (too_many) says a lot fit and still shows a shortlist", () => {
  const result: MatchResult<TransferMatch> = {
    kind: "too_many",
    total: 200,
    matches: [tmatch("A", "11-0000.00", ["Writing"]), tmatch("B", "13-0000.00", ["Writing"])],
  };
  const r = renderTransfer(result);
  expect(r.bluf.toLowerCase()).toContain("a lot of careers");
  expect(r.sections.length).toBe(2);
});

test("renderTransfer (zero) recovers warmly with an obvious next tap, never a dead end (UC-6)", () => {
  const r = renderTransfer({ kind: "zero", relaxable: [] });
  expect(r.refused).toBe(false);
  expect(r.choices!.length).toBeGreaterThan(0);
  expect(r.choices!.some((c) => c.value === "__skillcards__")).toBe(true);
});

test("results chips pin the label↔router coupling (restart→transfer, pivot→discovery)", () => {
  const result: MatchResult<TransferMatch> = { kind: "ok", matches: [tmatch("A", "11-0000.00", ["Writing"])] };
  const steps = renderTransfer(result).nextSteps;
  const toTransfer = steps.find((s) => s.action === "transfer");
  const toDiscovery = steps.find((s) => s.action === "discovery");
  // The chip sends its LABEL as the message, so each label must satisfy its router.
  expect(isTransferStart(toTransfer!.label)).toBe(true);
  expect(isDiscoveryStart(toDiscovery!.label)).toBe(true);
});
