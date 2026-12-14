import "server-only";
import type { ChatResponse, NextStep, AnswerSection } from "@/shared/types";
import type { CompanyType } from "@/server/retrieval/contract";
import { getRetrieval } from "@/server/retrieval";
import { namesCompanyTypes } from "@/server/service/intent";

// UC-10 work-settings journey (board F3). Deterministic and SPF-grounded: it describes the four SPF
// company TYPES (operating models) by their key deliverables and stakeholders, compares two, and ties
// the comparison to the user's work values (UC-3). It never calls the model, never names a specific
// employer, and makes no subjective culture claim — only the SPF facts, SPF-cited, kept distinct from
// O*NET/BLS (UC-7). The SPF citation is threaded from the retrieval record (its single owner), never
// re-declared here. Single-turn: no state travels on the wire. (D-8 / Work-Environment spike, ADR-0014.)

/** Discovery (UC-3) route — the label matches isDiscoveryStart so a tap continues into discovery. */
const DISCOVERY_CHIP: NextStep = { action: "fit", label: "Find careers that fit me" };
/** Re-enter the journey at "present all four" — the label matches isWorkSettingsStart. */
const ALL_SETTINGS_CHIP: NextStep = { action: "settings", label: "Compare work settings" };

/** Short noun for a describe chip, chosen so the label re-matches isWorkSettingsStart + namesCompanyTypes. */
function chipNoun(slug: string): string {
  switch (slug) {
    case "in-house-company":
      return "in-house";
    case "agency":
      return "an agency";
    case "freelance-and-consulting":
      return "freelance";
    case "startup":
      return "a startup";
    default:
      return slug;
  }
}

/** A chip that re-enters the journey to describe one type ("What's an agency like"). */
function describeChip(t: CompanyType): NextStep {
  return { action: "settings", label: `What's ${chipNoun(t.slug)} like` };
}

/** A chip that re-enters the journey to compare two types ("Agency vs. In-house Company"). */
function compareChip(a: CompanyType, b: CompanyType): NextStep {
  return { action: "settings", label: `${a.name} vs. ${b.name}` };
}

function bullets(items: string[]): string {
  return items.map((i) => `• ${i}`).join("\n");
}

/** The two SPF fact sections for one type — deliverables and stakeholders, each a bullet list. */
function typeSections(t: CompanyType): AnswerSection[] {
  return [
    { heading: `${t.name} — key deliverables`, body: bullets(t.keyDeliverables) },
    { heading: `${t.name} — who you work with`, body: bullets(t.stakeholders) },
  ];
}

function hasClient(t: CompanyType): boolean {
  return t.stakeholders.some((s) => /client/i.test(s));
}

/**
 * A plain-language read of what the SPF deliverables ARE (not a culture claim): project-based client
 * work, a new venture, or an owned product. Derived strictly from the deliverable names, so it stays
 * grounded in the SPF facts — never an invented "startup pace / agency hustle" claim (spike).
 */
function deliverableStyle(t: CompanyType): string {
  const d = t.keyDeliverables.join(" ").toLowerCase();
  if (/pitch deck/.test(d)) return "building something new from the ground up";
  if (/statement of work|project hand-?off/.test(d)) return "project-based work that scopes, delivers, and hands off";
  return "owning a product or plan over time";
}

/** A one-line BLUF strictly restating the SPF facts: the deliverables, and whether a Client is served. */
function blufFor(t: CompanyType): string {
  const deliv = t.keyDeliverables.join(" and ");
  const who = hasClient(t)
    ? "delivered to a Client and their end-users"
    : "built for internal teams and your own end-users";
  return `${t.name}: work centers on ${deliv}, ${who}.`;
}

/** Describe one SPF company type — BLUF + deliverables + stakeholders, SPF-cited (UC-10 scenario 1). */
function describeOne(t: CompanyType, types: CompanyType[]): ChatResponse {
  // Offer a contrasting partner for the compare chip (client-facing vs. not), else any other type.
  const partner =
    types.find((o) => o.slug !== t.slug && hasClient(o) !== hasClient(t)) ??
    types.find((o) => o.slug !== t.slug);
  const chips: NextStep[] = [];
  if (partner) chips.push(compareChip(t, partner));
  chips.push(DISCOVERY_CHIP, ALL_SETTINGS_CHIP);
  return {
    refused: false,
    bluf: blufFor(t),
    sections: typeSections(t),
    citations: [t.citation],
    nextSteps: chips,
  };
}

/** Compare two SPF company types — contrast deliverables/stakeholders + tie to UC-3 values (scenario 2). */
function compareTwo(a: CompanyType, b: CompanyType): ChatResponse {
  const diff: string[] = [];
  const aOnlyStake = a.stakeholders.filter((s) => !b.stakeholders.includes(s));
  const bOnlyStake = b.stakeholders.filter((s) => !a.stakeholders.includes(s));
  if (aOnlyStake.length) diff.push(`Only ${a.name} works with: ${aOnlyStake.join(", ")}.`);
  if (bOnlyStake.length) diff.push(`Only ${b.name} works with: ${bOnlyStake.join(", ")}.`);
  const aOnlyDeliv = a.keyDeliverables.filter((d) => !b.keyDeliverables.includes(d));
  const bOnlyDeliv = b.keyDeliverables.filter((d) => !a.keyDeliverables.includes(d));
  if (aOnlyDeliv.length) diff.push(`${a.name} delivers ${aOnlyDeliv.join(", ")}; ${b.name} doesn't.`);
  if (bOnlyDeliv.length) diff.push(`${b.name} delivers ${bOnlyDeliv.join(", ")}; ${a.name} doesn't.`);
  if (diff.length === 0) {
    diff.push(`${a.name} and ${b.name} share the same SPF deliverables and stakeholders.`);
  }

  // Tie the contrast to the user's UC-3 work values — framed as what to weigh (not a culture claim),
  // derived from the SPF facts, and routed to UC-3 (the discovery chip) for the user's own values.
  const fit =
    `What fits you depends on what you value. ${a.name} is ${deliverableStyle(a)}` +
    `${hasClient(a) ? ", working directly with a Client" : ""}. ` +
    `${b.name} is ${deliverableStyle(b)}${hasClient(b) ? ", working directly with a Client" : ""}. ` +
    `Not sure what matters most to you? I can walk you through it.`;

  return {
    refused: false,
    bluf: `${a.name} vs. ${b.name}: ${a.name} delivers ${a.keyDeliverables.join(" and ")}; ${b.name} delivers ${b.keyDeliverables.join(" and ")}.`,
    sections: [
      ...typeSections(a),
      ...typeSections(b),
      { heading: "What differs", body: bullets(diff) },
      { heading: "Which fits you? (your work values — UC-3)", body: fit },
    ],
    citations: [a.citation],
    nextSteps: [DISCOVERY_CHIP, ALL_SETTINGS_CHIP],
  };
}

/** Present all four SPF company types as choices — BLUF per type, SPF-cited (UC-10 entry). */
function presentAll(types: CompanyType[]): ChatResponse {
  const first = types[0];
  const sections: AnswerSection[] = types.map((t) => ({
    heading: t.name,
    body: `${blufFor(t)}\nKey deliverables: ${t.keyDeliverables.join(", ")}.\nWho you work with: ${t.stakeholders.join(", ")}.`,
  }));
  const chips: NextStep[] = types.map((t) => describeChip(t));
  chips.push(DISCOVERY_CHIP);
  return {
    refused: false,
    bluf: "Four work settings, by what each delivers and who you work with. These are company types — not specific employers.",
    sections,
    citations: first ? [first.citation] : [],
    nextSteps: chips,
  };
}

/**
 * Handle a UC-10 work-settings turn. Names two types → compare; one → describe; none → present all
 * four. Honest recovery when the SPF layer is unavailable (never a dead end). Pure + SPF-only.
 */
export function workSettingsTurn(message: string): ChatResponse {
  const types = getRetrieval().companyTypes();
  if (types.length === 0) {
    return {
      refused: true,
      bluf: "I don't have the Tech Fleet work-settings data loaded right now.",
      sections: [
        {
          heading: "What I can do",
          body: "I can still explore a career, show what it takes, give typical pay, or build a plan — pick one below.",
        },
      ],
      citations: [],
      nextSteps: [DISCOVERY_CHIP],
    };
  }
  const bySlug = new Map(types.map((t) => [t.slug, t]));
  const picked = namesCompanyTypes(message)
    .map((s) => bySlug.get(s))
    .filter((t): t is CompanyType => t != null);
  const [a, b] = picked;
  if (a && b) return compareTwo(a, b);
  if (a) return describeOne(a, types);
  return presentAll(types);
}
