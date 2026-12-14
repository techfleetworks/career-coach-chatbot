import { NextResponse } from "next/server";
import { handleTurn } from "@/server/service/chat-service";
import { getMaxMessageChars } from "@/server/config/env";
import type { DiscoveryState, TransferState, PlanState, ClarifyState } from "@/shared/types";

// Chat API (board C1 entrypoint). Runs on the Node runtime because retrieval reads the
// bundled JSON from disk. The OpenRouter key stays server-side. Errors are reported, never
// swallowed (C3).
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  let body: { message?: unknown; discovery?: unknown; transfer?: unknown; plan?: unknown; clarify?: unknown };
  try {
    body = (await req.json()) as {
      message?: unknown;
      discovery?: unknown;
      transfer?: unknown;
      plan?: unknown;
      clarify?: unknown;
    };
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const message = typeof body.message === "string" ? body.message : "";
  if (!message.trim()) {
    return NextResponse.json({ error: "message is required" }, { status: 400 });
  }

  // The journey states are client-echoed and untrusted; each service re-validates every field
  // against the step's allowed choices (normalizeState), so pass them through as-is.
  const discovery =
    body.discovery && typeof body.discovery === "object"
      ? (body.discovery as DiscoveryState)
      : undefined;
  const transfer =
    body.transfer && typeof body.transfer === "object"
      ? (body.transfer as TransferState)
      : undefined;
  const plan =
    body.plan && typeof body.plan === "object" ? (body.plan as PlanState) : undefined;
  const clarify =
    body.clarify && typeof body.clarify === "object" ? (body.clarify as ClarifyState) : undefined;

  // Input hardening (C4): bound the message length using the validated owner (env.ts). Real
  // per-client rate limiting is its own ticket (C4) and needs shared storage on serverless.
  const maxChars = getMaxMessageChars();
  if (message.length > maxChars) {
    return NextResponse.json({ error: `message too long (max ${maxChars} characters)` }, { status: 413 });
  }

  try {
    const result = await handleTurn(message, discovery, transfer, plan, clarify);
    return NextResponse.json(result);
  } catch (err) {
    console.error("chat turn failed", err);
    return NextResponse.json(
      { error: "The coach hit an unexpected error. Please try again." },
      { status: 502 },
    );
  }
}
