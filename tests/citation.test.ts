import { test, expect } from "vitest";
import { SOURCE_META, citationText, citationAriaLabel } from "@/shared/citation";
import type { Citation, Source } from "@/shared/types";

// Pure unit tests for the citation text layer (UC-7 / ADR-0007). The visual component is covered
// by typecheck + build; these pin the TEXTUAL distinction that must not depend on color.

const onet: Citation = {
  source: "ONET",
  label: "O*NET",
  occupationTitle: "Registered Nurses",
  onetSocCode: "29-1141.00",
};
const bls: Citation = {
  source: "BLS_OEWS",
  label: "BLS OEWS 2025",
  occupationTitle: "Registered Nurses",
  onetSocCode: "29-1141",
  year: "2025",
};
const spf: Citation = { source: "SPF", label: "Tech Fleet SPF", occupationTitle: "Discovery" };

test("citationText shows the occupation title and O*NET-SOC code for O*NET facts", () => {
  expect(citationText(onet)).toBe("O*NET: Registered Nurses (29-1141.00)");
});

test("citationText shows the BLS year (carried in the label), distinct from O*NET", () => {
  expect(citationText(bls)).toContain("BLS OEWS 2025");
  expect(citationText(bls)).not.toBe(citationText(onet));
});

test("citationText drops the SOC parens when there is no code (e.g. SPF facts)", () => {
  expect(citationText(spf)).toBe("Tech Fleet SPF: Discovery");
});

test("citationText falls back to the bare label when there is no occupation", () => {
  expect(citationText({ source: "ONET", label: "O*NET" })).toBe("O*NET");
});

test("SOURCE_META names every source distinctly, in words (not by color)", () => {
  const sources: Source[] = ["ONET", "BLS_OEWS", "SPF"];
  const names = sources.map((s) => SOURCE_META[s].name);
  for (const n of names) expect(n.length).toBeGreaterThan(0);
  expect(new Set(names).size).toBe(sources.length); // all distinct
});

test("citationAriaLabel names the source in words for screen readers", () => {
  expect(citationAriaLabel(bls)).toContain("BLS OEWS wage data");
  expect(citationAriaLabel(onet)).toContain("O*NET occupational data");
});
