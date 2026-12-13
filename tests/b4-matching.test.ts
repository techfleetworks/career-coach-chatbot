import { test, expect } from "vitest";
import { getRetrieval } from "@/server/retrieval";

// Integration tests for the B4 discovery/transfer matching engine over the REAL O*NET projection
// (ADR-0008). Deterministic: no model, no state. These are B4's proof of behavior until Epic E
// wires it to the UI.
const retrieval = getRetrieval();

test("matchByProfile ranks a shortlist for a rich profile, each with why-it-fits + citation", async () => {
  const r = await retrieval.matchByProfile({
    interests: ["Social"],
    skills: ["Active Listening", "Service Orientation"],
    abilities: ["Oral Comprehension"],
    jobZoneMax: 4,
  });
  expect(["ok", "too_many"]).toContain(r.kind);
  if (r.kind === "ok" || r.kind === "too_many") {
    expect(r.matches.length).toBeGreaterThan(0);
    expect(r.matches.length).toBeLessThanOrEqual(5);
    expect(r.matches[0]!.matched.length).toBeGreaterThanOrEqual(2); // the top match fits multiple traits
    for (const m of r.matches) {
      expect(m.citation.source).toBe("ONET");
      expect(m.matched.length).toBeGreaterThan(0);
      if (m.jobZone != null) expect(m.jobZone).toBeLessThanOrEqual(4); // jobZoneMax respected
    }
  }
});

test("matchByProfile signals too_many for a single broad trait, so Epic E can narrow", async () => {
  const r = await retrieval.matchByProfile({ interests: ["Social"] });
  expect(r.kind).toBe("too_many");
  if (r.kind === "too_many") {
    expect(r.total).toBeGreaterThan(5);
    expect(r.matches.length).toBeLessThanOrEqual(5);
  }
});

test("matchByProfile signals zero and names a relaxable filter when nothing matches", async () => {
  const r = await retrieval.matchByProfile({ skills: ["Underwater Basket Weaving"] });
  expect(r.kind).toBe("zero");
  if (r.kind === "zero") expect(r.relaxable).toContain("skills");
});

test("findTransferable surfaces a non-obvious cross-field transfer from a held occupation", async () => {
  // From Registered Nurses (29-1141.00): O*NET shares many skills with management roles (11-xxxx).
  const r = await retrieval.findTransferable({ fromSocCode: "29-1141.00" });
  expect(["ok", "too_many"]).toContain(r.kind);
  if (r.kind === "ok" || r.kind === "too_many") {
    expect(r.matches.length).toBeGreaterThan(0);
    expect(r.matches.every((m) => m.occupation.onetSocCode !== "29-1141.00")).toBe(true); // excludes the source
    expect(r.matches.some((m) => m.crossField)).toBe(true); // at least one non-obvious transfer
    for (const m of r.matches) {
      expect(m.shared.length).toBeGreaterThan(0);
      expect(m.citation.source).toBe("ONET");
    }
  }
});

test("findTransferable matches explicit background skills and names the shared skill", async () => {
  const r = await retrieval.findTransferable({ skills: ["Active Listening", "Critical Thinking"] });
  expect(["ok", "too_many"]).toContain(r.kind);
  if (r.kind === "ok" || r.kind === "too_many") {
    const shared = r.matches.flatMap((m) => m.shared.map((s) => s.toLowerCase()));
    expect(shared.some((s) => s === "active listening" || s === "critical thinking")).toBe(true);
  }
});

test("findTransferable signals zero when the background shares nothing", async () => {
  const r = await retrieval.findTransferable({ skills: ["Nonexistent Skill XYZ"] });
  expect(r.kind).toBe("zero");
});

test("findTransferable distinguishes an unknown source occupation from a no-share result", async () => {
  const r = await retrieval.findTransferable({ fromSocCode: "99-9999.00" });
  expect(r.kind).toBe("zero");
  if (r.kind === "zero") expect(r.relaxable).toContain("source occupation not found");
});

test("matchByProfile does not double-count a trait requested in two categories", async () => {
  // "Active Listening" is an O*NET skill; passing it as both a skill and an ability must count once.
  const r = await retrieval.matchByProfile({ skills: ["Active Listening"], abilities: ["Active Listening"] });
  expect(["ok", "too_many"]).toContain(r.kind);
  if (r.kind === "ok" || r.kind === "too_many") {
    for (const m of r.matches) {
      const listens = m.matched.filter((t) => t.toLowerCase() === "active listening").length;
      expect(listens).toBeLessThanOrEqual(1);
      expect(m.score).toBe(m.matched.length);
    }
  }
});
