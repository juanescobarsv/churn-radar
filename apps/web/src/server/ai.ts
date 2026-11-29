import "server-only";
import { createFakeEmbeddingProvider } from "@churn/ai/embeddings/fake";
import { createLocalEmbeddingProvider } from "@churn/ai/embeddings/local";
import { createPrecomputedEmbeddingProvider } from "@churn/ai/embeddings/precomputed";
import type { EmbeddingProvider } from "@churn/ai/embeddings/types";
import { buildChildEnv } from "@churn/ai/llm/providers/claude-cli";
import { registerLiveProviders } from "@churn/ai/llm/factory";
import { createProvider } from "@churn/ai/llm/registry";
import type { LlmProvider } from "@churn/ai/llm/types";
import { allowAllBudget } from "@churn/ai/ops/budget";
import { createDbSink, withAccounting } from "@churn/ai/ops/accounting";
import { getDb, getReadonlyPool } from "./db";
import { getEnv } from "./env";

export interface GetLlmOptions {
  /** Can only move from live to replay; it never enables a live provider. */
  forceReplay?: boolean;
}

/** The configured LLM provider, wrapped with accounting. Replay is the default. */
export function getLlm(options: GetLlmOptions = {}): LlmProvider {
  const env = getEnv();
  registerLiveProviders();
  const live = env.AI_PROVIDER !== "replay" && !options.forceReplay;
  if (live && !env.DATABASE_URL) {
    // Accounting and the budget guard need the database; never run live calls without them.
    throw new Error("AI_PROVIDER is live but DATABASE_URL is not set; refusing unaccounted calls.");
  }
  const provider = createProvider(live ? env.AI_PROVIDER : "replay", {
    replay: { chunkDelayMs: env.REPLAY_CHUNK_DELAY_MS },
    live: {
      claudeCliPath: env.CLAUDE_CLI_PATH,
      claudeCliTimeoutMs: env.CLAUDE_CLI_TIMEOUT_MS,
      claudeCliEnv: buildChildEnv(process.env),
      modelFast: env.AI_MODEL_FAST,
      modelSmart: env.AI_MODEL_SMART,
      anthropicApiKey: env.ANTHROPIC_API_KEY_DEMO,
    },
  });
  // Replay has no ai_calls row: it is free and the budget guard exempts it.
  if (!live) return provider;
  return withAccounting(provider, {
    sink: createDbSink(getDb()),
    budget: allowAllBudget, // T20 swaps in the Postgres guard
    onLogError: (err) => console.error("ai_calls insert failed", err),
  });
}

/** Embeddings from the validated env; `precomputed` reads stored query vectors (ADR-006). */
export function getEmbeddings(): EmbeddingProvider {
  switch (getEnv().EMBEDDING_PROVIDER) {
    case "fake":
      return createFakeEmbeddingProvider();
    case "local":
      return createLocalEmbeddingProvider();
    case "precomputed":
      return createPrecomputedEmbeddingProvider(getReadonlyPool());
  }
}
