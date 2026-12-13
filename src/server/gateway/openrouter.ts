import "server-only";
import { getServerEnv } from "@/server/config/env";

// Model Gateway (board C1). OpenRouter is called ONLY from here, server-side. The key comes
// from validated env (never the client bundle). Failures are typed so the service layer can
// recover / retry / report (board C3) rather than swallow them.

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_TIMEOUT_MS = 30_000;

export type GatewayErrorKind = "config" | "timeout" | "upstream" | "network";

export class GatewayError extends Error {
  constructor(
    readonly kind: GatewayErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "GatewayError";
  }
}

export interface ModelCall {
  system: string;
  user: string;
}

/** Call the model through OpenRouter and return the assistant text. Throws GatewayError. */
export async function callModel(
  { system, user }: ModelCall,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<string> {
  const env = getServerEnv();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(OPENROUTER_URL, {
      method: "POST",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
        "Content-Type": "application/json",
        ...(env.OPENROUTER_APP_URL ? { "HTTP-Referer": env.OPENROUTER_APP_URL } : {}),
        "X-Title": env.OPENROUTER_APP_TITLE,
      },
      body: JSON.stringify({
        model: env.OPENROUTER_MODEL,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        temperature: 0.2,
      }),
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new GatewayError("timeout", `Model request timed out after ${timeoutMs}ms`);
    }
    throw new GatewayError("network", `Model request failed: ${(err as Error).message}`);
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new GatewayError("upstream", `OpenRouter error ${res.status}: ${detail}`, res.status);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) {
    throw new GatewayError("upstream", "OpenRouter returned no message content");
  }
  return content;
}
