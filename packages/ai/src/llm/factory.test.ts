import { describe, expect, it } from "vitest";
import { registerLiveProviders } from "./factory.js";
import { createProvider } from "./registry.js";

describe("registerLiveProviders", () => {
  it("makes claude-cli and anthropic-api creatable, with or without settings", () => {
    registerLiveProviders();
    registerLiveProviders(); // idempotent
    expect(createProvider("claude-cli", { ci: false }).name).toBe("claude-cli");
    expect(createProvider("api", { ci: false }).name).toBe("anthropic-api");
    expect(
      createProvider("claude-cli", {
        ci: false,
        live: {
          claudeCliPath: "/opt/claude",
          claudeCliTimeoutMs: 1500,
          claudeCliEnv: { PATH: "/bin" },
          modelFast: "haiku",
          modelSmart: "sonnet",
        },
      }).name,
    ).toBe("claude-cli");
    expect(
      createProvider("anthropic-api", { ci: false, live: { anthropicApiKey: "unused" } }).name,
    ).toBe("anthropic-api");
  });

  it("still refuses to run a live provider in CI", async () => {
    registerLiveProviders();
    expect(() => createProvider("claude-cli", { ci: true })).toThrowError(
      expect.objectContaining({ code: "live_disabled_in_ci" }),
    );
  });
});
