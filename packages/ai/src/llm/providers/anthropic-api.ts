import Anthropic from "@anthropic-ai/sdk";
import type {
  Message,
  MessageCreateParamsNonStreaming,
} from "@anthropic-ai/sdk/resources/messages";
import { assertLiveAllowed } from "../ci-guard.js";
import { LlmError } from "../errors.js";
import type { LlmProvider, LlmResponse, ModelTier } from "../types.js";

/** Structural subset of the SDK client, so tests pass a mock and never touch the network. */
export interface MessagesClient {
  messages: {
    create(
      params: MessageCreateParamsNonStreaming,
      options?: { signal?: AbortSignal },
    ): PromiseLike<Message>;
  };
}

/** Model ids typed against the SDK's `Model` union (SDK 1.14), not memory. */
export const API_MODELS = {
  fast: "claude-haiku-5-5",
  smart: "claude-sonnet-5-5",
} as const satisfies Record<ModelTier, MessageCreateParamsNonStreaming["model"]>;

export interface AnthropicApiConfig {
  apiKey?: string;
  client?: MessagesClient;
  models?: Partial<Record<ModelTier, string>>;
  /** Overrides the CI env var check. */
  ci?: boolean;
}

export interface AnthropicApiProvider extends LlmProvider {
  readonly name: "anthropic-api";
}

export function createAnthropicApiProvider(config: AnthropicApiConfig = {}): AnthropicApiProvider {
  let client = config.client;
  const models = { ...API_MODELS, ...config.models };
  return {
    name: "anthropic-api",
    async complete(req, signal) {
      assertLiveAllowed("anthropic-api", config.ci);
      const started = Date.now();
      if (!client) {
        if (!config.apiKey) throw new LlmError("api_error", "No Anthropic API key configured.");
        client = new Anthropic({ apiKey: config.apiKey });
      }
      let message: Message;
      try {
        message = await client.messages.create(
          {
            model: models[req.tier],
            max_tokens: req.maxOutputTokens,
            system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
            messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
          },
          signal ? { signal } : undefined,
        );
      } catch (err) {
        const status = (err as { status?: number } | null)?.status;
        throw new LlmError(
          "api_error",
          `Anthropic API call failed${status ? ` (${status})` : ""}.`,
          { cause: err },
        );
      }
      const text = message.content.map((b) => (b.type === "text" ? b.text : "")).join("");
      const response: LlmResponse = {
        text,
        usage: {
          inputTokens:
            message.usage.input_tokens + (message.usage.cache_creation_input_tokens ?? 0),
          outputTokens: message.usage.output_tokens,
          cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
        },
        model: message.model,
        provider: "anthropic-api",
        latencyMs: Date.now() - started,
      };
      return response;
    },
  };
}
