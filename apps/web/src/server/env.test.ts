import { z } from "zod";
import { afterEach, describe, expect, it } from "vitest";
import { READONLY_ROLE, getEnv, parseEnv, resetEnvCache } from "./env";

// Credentials are built at runtime so no secret-shaped literal is committed.
const secret = `pw${Math.random().toString(36).slice(2)}`;
const url = (user: string, port = 5434) => `postgres://${user}:${secret}@localhost:${port}/churn`;

describe("parseEnv", () => {
  it("applies defaults for an empty environment", () => {
    const env = parseEnv({});
    expect(env.AI_PROVIDER).toBe("replay");
    expect(env.EMBEDDING_PROVIDER).toBe("precomputed");
    expect(env.AI_MODEL_FAST).toBe("haiku");
    expect(env.AI_MODEL_SMART).toBe("sonnet");
    expect(env.CLAUDE_CLI_PATH).toBe("claude");
    expect(env.CLAUDE_CLI_TIMEOUT_MS).toBe(60_000);
    expect(env.DAILY_LLM_CALL_LIMIT).toBe(300);
    expect(env.DAILY_LLM_CALL_LIMIT_EVAL).toBe(2000);
    expect(env.DAILY_BUDGET_USD).toBe(2);
    expect(env.DAILY_ACTION_CAP).toBe(20);
    expect(env.REPLAY_CHUNK_DELAY_MS).toBe(8);
    expect(env.EMBEDDINGS_FROZEN).toBe("0");
    expect(env.SEED_ALLOW_REMOTE).toBe("0");
    expect(env.DATABASE_URL).toBeUndefined();
  });

  it("treats empty strings as unset", () => {
    const env = parseEnv({ AI_PROVIDER: "", ANTHROPIC_API_KEY_DEMO: "", DATABASE_URL: "" });
    expect(env.AI_PROVIDER).toBe("replay");
    expect(env.ANTHROPIC_API_KEY_DEMO).toBeUndefined();
  });

  it("coerces numbers", () => {
    expect(parseEnv({ DAILY_BUDGET_USD: "0.5", REPLAY_CHUNK_DELAY_MS: "0" })).toMatchObject({
      DAILY_BUDGET_USD: 0.5,
      REPLAY_CHUNK_DELAY_MS: 0,
    });
  });

  it("accepts a read-only URL for the churn_ro role", () => {
    const env = parseEnv({
      DATABASE_URL: url("churn"),
      DATABASE_URL_READONLY: url(READONLY_ROLE),
      DATABASE_URL_TEST_READONLY: url(READONLY_ROLE),
    });
    expect(env.DATABASE_URL_READONLY).toBe(url("churn_ro"));
  });

  it.each(["DATABASE_URL_READONLY", "DATABASE_URL_TEST_READONLY"])(
    "rejects %s when the user is not churn_ro",
    (key) => {
      expect(() => parseEnv({ [key]: url("churn") })).toThrow(/churn_ro/);
      expect(() => parseEnv({ [key]: url("postgres") })).toThrow(/churn_ro/);
    },
  );

  it("rejects a ?user= override of the read-only role", () => {
    const sneaky = `${url(READONLY_ROLE)}?user=churn`;
    expect(() => parseEnv({ DATABASE_URL_READONLY: sneaky })).toThrow(z.ZodError);
  });

  it("throws a ZodError that never leaks the password for an unparsable URL", () => {
    const bad = `postgres://churn_ro:${secret}@local host:5434/churn`;
    for (const key of ["DATABASE_URL", "DATABASE_URL_READONLY"]) {
      let err: unknown;
      try {
        parseEnv({ [key]: bad });
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(z.ZodError);
      expect(JSON.stringify(err, Object.getOwnPropertyNames(err as object))).not.toContain(secret);
      expect((err as Error).message).not.toContain(secret);
    }
  });

  it("rejects a non-postgres URL", () => {
    expect(() => parseEnv({ DATABASE_URL: "http://localhost:5434/churn" })).toThrow();
    expect(() => parseEnv({ DATABASE_URL: "not a url" })).toThrow();
  });

  it("rejects an unknown AI_PROVIDER or EMBEDDING_PROVIDER", () => {
    expect(() => parseEnv({ AI_PROVIDER: "openai" })).toThrow(/AI_PROVIDER/);
    expect(() => parseEnv({ EMBEDDING_PROVIDER: "remote" })).toThrow(/EMBEDDING_PROVIDER/);
  });
});

describe("getEnv", () => {
  afterEach(resetEnvCache);

  it("parses process.env once and caches the result", () => {
    const first = getEnv();
    expect(getEnv()).toBe(first);
    resetEnvCache();
    expect(getEnv()).not.toBe(first);
  });
});
