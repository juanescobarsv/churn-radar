import { createAnthropicApiProvider } from "./providers/anthropic-api.js";
import { createClaudeCliProvider } from "./providers/claude-cli.js";
import { type ProviderConfig, registerProvider } from "./registry.js";

/** Settings carried in `ProviderConfig.live`; all optional. */
export interface LiveSettings {
  claudeCliPath?: string;
  claudeCliTimeoutMs?: number;
  /** Already-allowlisted child environment (use `buildChildEnv`). */
  claudeCliEnv?: Record<string, string | undefined>;
  /** CLI model aliases (AI_MODEL_FAST / AI_MODEL_SMART). The API provider uses SDK-typed ids. */
  modelFast?: string;
  modelSmart?: string;
  anthropicApiKey?: string;
}

function settings(config: ProviderConfig): LiveSettings {
  return (config.live ?? {}) as LiveSettings;
}

let registered = false;

/** Registers claude-cli and anthropic-api with the registry. Idempotent. */
export function registerLiveProviders(): void {
  if (registered) return;
  registered = true;
  registerProvider("claude-cli", (config) => {
    const s = settings(config);
    return createClaudeCliProvider({
      ...(s.claudeCliPath ? { binary: s.claudeCliPath } : {}),
      ...(s.claudeCliTimeoutMs ? { timeoutMs: s.claudeCliTimeoutMs } : {}),
      ...(s.claudeCliEnv ? { env: s.claudeCliEnv } : {}),
      models: {
        ...(s.modelFast ? { fast: s.modelFast } : {}),
        ...(s.modelSmart ? { smart: s.modelSmart } : {}),
      },
    });
  });
  registerProvider("anthropic-api", (config) => {
    const s = settings(config);
    return createAnthropicApiProvider(s.anthropicApiKey ? { apiKey: s.anthropicApiKey } : {});
  });
}
