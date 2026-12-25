import type { LlmRequest, LlmUsage } from "../llm/types.js";

/** Date the table below was written. Prices drift; the cost is an estimate, actual spend is $0. */
export const PRICE_TABLE_DATE = "2026-11-29";

/** USD per million tokens. API-equivalent list prices used to size a subscription workload. */
export interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
}

export const PRICES_USD_PER_MTOK: Record<string, ModelPrice> = {
  haiku: { input: 1, output: 5, cacheRead: 0.1 },
  sonnet: { input: 3, output: 15, cacheRead: 0.3 },
};

/** Maps an alias or full model id (haiku, claude-haiku-5-5, ...) to a table row. */
export function priceFor(model: string): ModelPrice | undefined {
  const lower = model.toLowerCase();
  if (lower.includes("haiku")) return PRICES_USD_PER_MTOK.haiku;
  if (lower.includes("sonnet")) return PRICES_USD_PER_MTOK.sonnet;
  return undefined;
}

/** API-equivalent cost in USD; 0 for models without a price (replay, fake, unknown). */
export function estimateCostUsd(model: string, usage: LlmUsage): number {
  const price = priceFor(model);
  if (!price) return 0;
  const cacheRead = usage.cacheReadTokens ?? 0;
  return (
    (usage.inputTokens * price.input +
      usage.outputTokens * price.output +
      cacheRead * price.cacheRead) /
    1_000_000
  );
}

/**
 * Cost to reserve before a call: the full output allowance plus the prompt at three characters per
 * token, which overcounts English text. Whatever the provider adds to the prompt is not included.
 */
export function estimateRequestCostUsd(req: LlmRequest): number {
  const chars = req.messages.reduce((n, m) => n + m.content.length, req.system.length);
  return estimateCostUsd(req.tier === "fast" ? "haiku" : "sonnet", {
    inputTokens: Math.ceil(chars / 3),
    outputTokens: req.maxOutputTokens,
  });
}
