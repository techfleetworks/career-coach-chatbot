// Pure, client-safe citation formatting shared by the UI (UC-7). No server-only import and no
// React, so it is unit-testable and safe in the client bundle. Source distinction here is
// TEXTUAL (a full source name + the visible label each carry) so the UI never leans on color
// alone to tell O*NET, BLS, and SPF apart (WCAG 1.4.1 "Use of Color").
import type { Citation, Source } from "./types";

export interface SourceMeta {
  /** Full, human-readable source name — used for the chip's accessible label / tooltip. */
  name: string;
}

/** One entry per grounded source. Kept exhaustive over `Source` so a new source must be named. */
export const SOURCE_META: Record<Source, SourceMeta> = {
  ONET: { name: "O*NET occupational data" },
  BLS_OEWS: { name: "BLS OEWS wage data" },
  SPF: { name: "Tech Fleet Skills & Practices Framework" },
};

/**
 * The visible chip text for one citation: the source label (which already carries the BLS year,
 * e.g. "BLS OEWS 2025"), then the occupation title and its O*NET-SOC code when present, so every
 * grounded fact shows exactly which occupation and source it came from.
 */
export function citationText(c: Citation): string {
  if (!c.occupationTitle) return c.label;
  return `${c.label}: ${c.occupationTitle}${c.onetSocCode ? ` (${c.onetSocCode})` : ""}`;
}

/** The full accessible description for a citation, naming the source in words (not by color). */
export function citationAriaLabel(c: Citation): string {
  return `Source — ${SOURCE_META[c.source].name}. ${citationText(c)}`;
}
