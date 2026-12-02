import "server-only";
import { z } from "zod";

/** The only database role the read-only URL may use (docs/architecture.md section 6). */
export const READONLY_ROLE = "churn_ro";

/** An empty `FOO=` line in `.env` means "unset", so defaults and optional fields apply. */
function dropEmpty(raw: unknown): unknown {
  if (typeof raw !== "object" || raw === null) return raw;
  return Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== ""));
}

const postgresUrl = z
  .string()
  .url()
  // Zod 4 runs refinements even after .url() failed; new URL() would then throw a TypeError whose
  // `input` is the raw URL, password included. Never construct it from an unparsed string.
  .refine(
    (u) => URL.canParse(u) && /^postgres(ql)?:$/.test(new URL(u).protocol),
    "must be a postgres:// URL",
  );

function readonlyUrl(label: string) {
  return postgresUrl.refine((u) => {
    if (!URL.canParse(u)) return false;
    const parsed = new URL(u);
    // pg lets ?user= override the username in the authority, so a query user is never allowed.
    if (parsed.searchParams.has("user")) return false;
    try {
      return decodeURIComponent(parsed.username) === READONLY_ROLE;
    } catch {
      return false;
    }
  }, `${label} must connect as the ${READONLY_ROLE} role (no ?user= override)`);
}

const positiveInt = (fallback: number) => z.coerce.number().int().nonnegative().default(fallback);

const schema = z.object({
  DATABASE_URL: postgresUrl.optional(),
  DATABASE_URL_READONLY: readonlyUrl("DATABASE_URL_READONLY").optional(),
  DATABASE_URL_RATELIMIT: postgresUrl.optional(),
  DATABASE_URL_TEST: postgresUrl.optional(),
  DATABASE_URL_TEST_READONLY: readonlyUrl("DATABASE_URL_TEST_READONLY").optional(),

  AI_PROVIDER: z.enum(["replay", "claude-cli", "api"]).default("replay"),
  AI_MODEL_FAST: z.string().min(1).default("haiku"),
  AI_MODEL_SMART: z.string().min(1).default("sonnet"),
  CLAUDE_CLI_PATH: z.string().min(1).default("claude"),
  CLAUDE_CLI_TIMEOUT_MS: positiveInt(60_000),
  ANTHROPIC_API_KEY_DEMO: z.string().min(1).optional(),

  EMBEDDING_PROVIDER: z.enum(["precomputed", "local", "fake"]).default("precomputed"),
  EMBEDDINGS_FROZEN: z.enum(["0", "1"]).default("0"),

  DAILY_LLM_CALL_LIMIT: positiveInt(300),
  DAILY_LLM_CALL_LIMIT_EVAL: positiveInt(2000),
  DAILY_ACTION_CAP: positiveInt(20),
  DAILY_BUDGET_USD: z.coerce.number().nonnegative().default(2),
  REPLAY_CHUNK_DELAY_MS: positiveInt(8),

  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().url().optional(),
  SEED_ALLOW_REMOTE: z.enum(["0", "1"]).default("0"),
  PUBLIC_DEMO: z.enum(["0", "1"]).default("0"),
});

export type Env = z.infer<typeof schema>;

/** Parses and validates an environment record. Throws a ZodError naming every bad variable. */
export function parseEnv(raw: Record<string, string | undefined>): Env {
  return schema.parse(dropEmpty(raw));
}

let cached: Env | undefined;

/** Validated server environment, parsed once from `process.env`. The only place the app reads it. */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

/** True when the deployment is the public read-only demo (ADR-038). */
export function isPublicDemo(): boolean {
  return getEnv().PUBLIC_DEMO === "1";
}

/** Test hook: forget the cached parse. */
export function resetEnvCache(): void {
  cached = undefined;
}
