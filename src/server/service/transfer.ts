import "server-only";
import type { ChatResponse, Citation, NextStep, AnswerSection } from "@/shared/types";
import { getRetrieval } from "@/server/retrieval";
import type { MatchResult, TransferMatch } from "@/server/retrieval/contract";
import { startDiscovery } from "@/server/service/discovery";
import {
  startCapture,
  advanceCapture,
  type CaptureTurn,
  type CaptureState,
} from "@/server/service/background-intake";

// UC-4 app-led transfer journey (board E2). A thin consumer of the shared background-intake
// (ADR-0011): it drives the three-path capture, then on completion maps the background to a cited
// cross-field shortlist via the B4 engine. Capture and recovery live in background-intake.ts; this
// file owns only the UC-4 ending (findTransferable + renderTransfer). The model is never used.

const SHORTLIST = 5;

/** Wrap a neutral capture turn into a UC-4 response (the `transfer` wire field). */
function wrapTurn(t: CaptureTurn): ChatResponse {
  return {
    refused: false,
    bluf: t.bluf,
    sections: t.sections,
    citations: t.citations,
    nextSteps: [],
    transfer: t.state,
    choices: t.choices,
    acceptsText: t.acceptsText,
  };
}

/** Start the transfer journey (UC-4: the app initiates, with choices, never a blank prompt). */
export function startTransfer(): ChatResponse {
  return wrapTurn(startCapture());
}

/** Advance the transfer journey one turn with the user's answer. Deterministic; no model. */
export async function advanceTransfer(rawState: CaptureState, rawAnswer: string): Promise<ChatResponse> {
  const outcome = await advanceCapture(rawState, rawAnswer);
  switch (outcome.kind) {
    case "turn":
      return wrapTurn(outcome.turn);
    case "pivot-discovery":
      return startDiscovery(); // pivot into UC-3 (ADR-0010)
    case "captured": {
      const { background, sourceTitle } = outcome.captured;
      const result = await getRetrieval().findTransferable(background);
      return renderTransfer(result, sourceTitle);
    }
  }
}

/**
 * Render a B4 transfer result as the UC-4 shortlist. Pure — exported for unit tests. Each item
 * names the specific transferable skills (O*NET element names) and cites the occupation (UC-7);
 * cross-field moves (a different SOC major group than a source role) are flagged as non-obvious.
 * A zero result recovers warmly with obvious next taps (UC-6), never a dead end.
 */
export function renderTransfer(result: MatchResult<TransferMatch>, fromTitle?: string): ChatResponse {
  if (result.kind === "zero") {
    return recoveryShortlist(
      fromTitle
        ? `${fromTitle} doesn't share enough with other O*NET careers to suggest a confident move.`
        : "I couldn't find a strong transfer from those skills.",
    );
  }

  const shortlist = result.matches.slice(0, SHORTLIST);
  const sections: AnswerSection[] = shortlist.map((m) => ({
    heading: m.crossField ? `${m.occupation.title} · a different field` : m.occupation.title,
    body: `What carries over: ${m.shared.join(", ")}.`,
  }));

  const citations: Citation[] = shortlist.map((m) => m.citation);
  const nextSteps: NextStep[] = shortlist.slice(0, 3).map((m) => ({ action: "select", label: m.occupation.title }));
  nextSteps.push({ action: "transfer", label: "Use my background" });
  nextSteps.push({ action: "discovery", label: "Find careers that fit me" });

  const many = result.kind === "too_many";
  const source = fromTitle ? ` from ${fromTitle}` : "";
  const bluf = many
    ? `A lot of careers reuse your skills${source} — here are the ${shortlist.length} closest. Tap one to dig in.`
    : `Here ${shortlist.length === 1 ? "is a career" : `are ${shortlist.length} careers`} your background${source} transfers to — tap one to dig in:`;

  return { refused: false, bluf, sections, citations, nextSteps };
}

/** The zero-result recovery for the transfer shortlist: never a dead end (UC-6). */
function recoveryShortlist(bluf: string): ChatResponse {
  return {
    refused: false,
    bluf,
    sections: [
      {
        heading: "Let's find another way in",
        body: "Pick a few skills you have, switch to a guided interview about you, or start over.",
      },
    ],
    citations: [],
    nextSteps: [],
    transfer: { step: "path", keptSkills: [], pickedSkills: [] },
    choices: [
      { value: "__skillcards__", label: "Pick skills instead" },
      { value: "__discovery__", label: "Find careers that fit me" },
      { value: "__restart__", label: "Start over" },
    ],
  };
}
