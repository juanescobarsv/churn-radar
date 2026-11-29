import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { budgetLimits, getAiUsage, getEmbeddings, getLlm } from "./ai";
import { resetEnvCache } from "./env";

describe("server/ai", () => {
  beforeEach(() => {
    vi.stubEnv("CI", "");
    vi.stubEnv("DATABASE_URL", "");
    resetEnvCache();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    resetEnvCache();
  });

  it("defaults to replay", () => {
    vi.stubEnv("AI_PROVIDER", "");
    expect(getLlm().name).toBe("replay");
  });

  it("uses the configured live provider, and forceReplay moves it back to replay", () => {
    vi.stubEnv("AI_PROVIDER", "claude-cli");
    vi.stubEnv("DATABASE_URL", "postgres://u:p@localhost:5432/db");
    expect(getLlm().name).toBe("claude-cli");
    expect(getLlm({ forceReplay: true }).name).toBe("replay");
  });

  it("throws a config error when a live provider has no DATABASE_URL", () => {
    vi.stubEnv("AI_PROVIDER", "claude-cli");
    expect(() => getLlm()).toThrow(/DATABASE_URL/);
    expect(getLlm({ forceReplay: true }).name).toBe("replay");
  });

  it("forceReplay never enables a live provider", () => {
    vi.stubEnv("AI_PROVIDER", "replay");
    expect(getLlm({ forceReplay: false }).name).toBe("replay");
  });

  it("builds the fake embedding provider from the env", () => {
    vi.stubEnv("EMBEDDING_PROVIDER", "fake");
    expect(getEmbeddings().name).toBe("fake");
  });

  it("hands the precomputed provider the owner pool, never the read-only one", () => {
    vi.stubEnv("EMBEDDING_PROVIDER", "precomputed");
    vi.stubEnv("DATABASE_URL", "postgres://u:p@localhost:5432/db");
    vi.stubEnv("DATABASE_URL_READONLY", "");
    resetEnvCache();
    // Throws "DATABASE_URL_READONLY is not set" if it still reaches for the read-only pool.
    expect(getEmbeddings().name).toBe("precomputed");
  });

  it("maps the daily limits from the env", () => {
    vi.stubEnv("DAILY_LLM_CALL_LIMIT", "11");
    vi.stubEnv("DAILY_LLM_CALL_LIMIT_EVAL", "22");
    vi.stubEnv("DAILY_BUDGET_USD", "0.5");
    resetEnvCache();
    expect(budgetLimits()).toEqual({ callLimit: { app: 11, eval: 22 }, budgetUsd: 0.5 });
  });

  it("reports no usage without a database", async () => {
    expect(await getAiUsage()).toBeNull();
  });
});
