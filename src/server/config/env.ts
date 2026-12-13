import "server-only";
import { z } from "zod";

// Server-side-only environment access (ADR-0004, OWASP). Importing this from a client
// component is a build error because of "server-only". Validation is lazy (at first use,
// at runtime) so a missing key never breaks the build — only the request that needs it.

const EnvSchema = z.object({
  OPENROUTER_API_KEY: z.string().min(1, "OPENROUTER_API_KEY is required"),
  OPENROUTER_MODEL: z.string().min(1).default("anthropic/claude-3.5-sonnet"),
  OPENROUTER_APP_URL: z.string().optional(),
  OPENROUTER_APP_TITLE: z.string().default("Tech Fleet Career Coach"),
});

// The input-length bound is owned here (one owner) and validated independently of the
// gateway key, so the boundary (route.ts) can enforce it on the grounded-only path even
// when OPENROUTER_API_KEY is unset. A garbage value falls back to the safe default.
const MaxMessageCharsSchema = z.coerce.number().int().positive().default(2000);

export type ServerEnv = z.infer<typeof EnvSchema>;

let cached: ServerEnv | null = null;

/** Validate and return server env. Throws a clear error if OPENROUTER_API_KEY is missing. */
export function getServerEnv(): ServerEnv {
  if (cached) return cached;
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => i.message).join("; ");
    throw new Error(`Invalid server environment: ${issues}`);
  }
  cached = parsed.data;
  return cached;
}

/** True when the model gateway is configured. Lets routes report "not configured" cleanly. */
export function isGatewayConfigured(): boolean {
  return Boolean(process.env.OPENROUTER_API_KEY);
}

/** Validated max message length (key-independent). Garbage input falls back to the default. */
export function getMaxMessageChars(): number {
  const parsed = MaxMessageCharsSchema.safeParse(process.env.MAX_MESSAGE_CHARS);
  return parsed.success ? parsed.data : 2000;
}
