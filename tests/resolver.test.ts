import { test, expect } from "vitest";
import { getRetrieval } from "@/server/retrieval";

// Pins the resolver behavior over the REAL projection, including the strict-winner rule
// (ADR-0005): a uniquely top-scoring token match resolves to one, a tie stays a pick-list.
const retrieval = getRetrieval();

test("a bare title resolves to one occupation", async () => {
  const r = await retrieval.resolveOccupation("registered nurse");
  expect(r.kind).toBe("one");
  if (r.kind === "one") expect(r.occupation.title).toBe("Registered Nurses");
});

test("a uniquely top-scoring token match resolves to one (strict winner)", async () => {
  const r = await retrieval.resolveOccupation("software developer make");
  expect(r.kind).toBe("one");
  if (r.kind === "one") expect(r.occupation.title).toBe("Software Developers");
});

test("a genuinely ambiguous phrase stays a pick-list (tie → many)", async () => {
  const r = await retrieval.resolveOccupation("nurse");
  expect(r.kind).toBe("many");
});

test("a non-matching phrase is honest (none), never fabricated", async () => {
  const r = await retrieval.resolveOccupation("underwater basket weaver");
  expect(r.kind).toBe("none");
});
