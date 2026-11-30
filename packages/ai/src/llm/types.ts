// Provider contract (docs/architecture.md section 6.1). T10 adds claude-cli and anthropic-api.
export type ProviderName = "replay" | "claude-cli" | "anthropic-api" | "fake";
export type Feature = "rerank" | "ticket_qa" | "playbook" | "propose" | "ask" | "judge";
export type ModelTier = "fast" | "smart"; // haiku | sonnet

export interface LlmMessage {
  role: "user" | "assistant";
  content: string;
}

export interface LlmRequest {
  feature: Feature;
  tier: ModelTier;
  promptVersion: string;
  system: string;
  messages: LlmMessage[];
  maxOutputTokens: number;
  /** Session identity (ADR-017): the user-level input and the step in the tool loop. */
  replay: { input: string; step: number };
  requestId: string;
  bucket: "app" | "eval";
}

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
}

export interface LlmResponse {
  text: string;
  usage: LlmUsage;
  model: string;
  provider: ProviderName;
  latencyMs: number;
}

export interface LlmProvider {
  readonly name: ProviderName;
  complete(req: LlmRequest, signal?: AbortSignal): Promise<LlmResponse>;
}
