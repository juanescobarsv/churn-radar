import "server-only";
import { createFakeEmbeddingProvider } from "@churn/ai/embeddings/fake";
import { createLocalEmbeddingProvider } from "@churn/ai/embeddings/local";
import { createPrecomputedEmbeddingProvider } from "@churn/ai/embeddings/precomputed";
import type { EmbeddingProvider } from "@churn/ai/embeddings/types";
import { buildChildEnv } from "@churn/ai/llm/providers/claude-cli";
import { registerLiveProviders } from "@churn/ai/llm/factory";
import { createProvider } from "@churn/ai/llm/registry";
import type { LlmProvider } from "@churn/ai/llm/types";
import {
  type BudgetLimits,
  type BudgetUsage,
  createPostgresBudget,
  readBudgetUsage,
} from "@churn/ai/ops/budget";
import { createDbSink, withAccounting } from "@churn/ai/ops/accounting";
import { getDb, getOwnerPool } from "./db";
import { getEnv, isPublicDemo } from "./env";

/** Daily limits from the validated env (calls per bucket, estimated USD). */
export function budgetLimits(): BudgetLimits {
  const env = getEnv();
  return {
    callLimit: { app: env.DAILY_LLM_CALL_LIMIT, eval: env.DAILY_LLM_CALL_LIMIT_EVAL },
    budgetUsd: env.DAILY_BUDGET_USD,
  };
}

/** Today's live calls and estimated cost; null when there is no database to count in. */
export async function getAiUsage(): Promise<BudgetUsage | null> {
  if (!getEnv().DATABASE_URL) return null;
  try {
    return await readBudgetUsage(getOwnerPool(), budgetLimits());
  } catch (e) {
    if ((e as { code?: string }).code === "42P01") return null; // not migrated yet
    throw e;
  }
}

export interface GetLlmOptions {
  /** Can only move from live to replay; it never enables a live provider. */
  forceReplay?: boolean;
}

/** The configured LLM provider, wrapped with accounting. Replay is the default. */
export function getLlm(options: GetLlmOptions = {}): LlmProvider {
  const env = getEnv();
  // Public demo: recorded answers only, whatever the provider settings say (ADR-038).
  if (isPublicDemo()) {
    return createProvider("replay", { replay: { chunkDelayMs: env.REPLAY_CHUNK_DELAY_MS } });
  }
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
    budget: createPostgresBudget(getOwnerPool(), budgetLimits()),
    onLogError: (err) => console.error("ai_calls insert failed", err),
  });
}

/**
 * Embeddings from the validated env; `precomputed` reads stored query vectors (ADR-006).
 * `query_embeddings` is a base table that `churn_ro` cannot read (ADR-014), so the precomputed
 * lookup (one fixed parameterized SELECT) runs on the owner pool (ADR-032).
 */
export function getEmbeddings(): EmbeddingProvider {
  // The local provider downloads a model from huggingface.co; the demo never does.
  if (isPublicDemo()) return createPrecomputedEmbeddingProvider(getOwnerPool());
  switch (getEnv().EMBEDDING_PROVIDER) {
    case "fake":
      return createFakeEmbeddingProvider();
    case "local":
      return createLocalEmbeddingProvider();
    case "precomputed":
      return createPrecomputedEmbeddingProvider(getOwnerPool());
  }
}
