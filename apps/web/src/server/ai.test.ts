import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getEmbeddings, getLlm } from "./ai";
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
});
