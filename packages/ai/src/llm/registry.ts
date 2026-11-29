import { LlmError } from "./errors.js";
import type { FixtureSet } from "./fixtures.js";
import { type FakeScriptItem, createFakeProvider } from "./providers/fake.js";
import { createReplayProvider } from "./providers/replay.js";
import type { LlmProvider, ProviderName } from "./types.js";

export interface ProviderConfig {
  /** True when the CI env var is set: live providers refuse to run. */
  ci?: boolean;
  replay?: { fixtures?: FixtureSet; chunkDelayMs?: number };
  fake?: { script?: FakeScriptItem[] };
  /** Opaque settings for providers registered by T10 (timeouts, key presence, ...). */
  live?: Record<string, unknown>;
}

export type ProviderFactory = (config: ProviderConfig) => LlmProvider;

const LIVE: readonly ProviderName[] = ["claude-cli", "anthropic-api"];
const factories = new Map<ProviderName, ProviderFactory>([
  ["replay", (c) => createReplayProvider(c.replay)],
  ["fake", (c) => createFakeProvider(c.fake?.script)],
]);

/** T10 registers claude-cli and anthropic-api here. */
export function registerProvider(name: ProviderName, factory: ProviderFactory): void {
  factories.set(name, factory);
}

/** AI_PROVIDER accepts "api" as an alias of "anthropic-api". */
export function parseProviderName(raw: string): ProviderName {
  const name = raw === "api" ? "anthropic-api" : raw;
  if (!["replay", "claude-cli", "anthropic-api", "fake"].includes(name)) {
    throw new Error(`Unknown AI provider "${raw}".`);
  }
  return name as ProviderName;
}

export function createProvider(
  rawName: ProviderName | "api",
  config: ProviderConfig = {},
): LlmProvider {
  const name = parseProviderName(rawName);
  const ci =
    config.ci ??
    Boolean(
      (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.CI,
    );
  if (LIVE.includes(name) && ci) {
    throw new LlmError("live_disabled_in_ci", `Provider ${name} is disabled when CI is set.`);
  }
  const factory = factories.get(name);
  if (!factory) throw new Error(`LLM provider "${name}" is not registered.`);
  return factory(config);
}
