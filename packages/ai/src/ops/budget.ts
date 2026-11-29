import type { Feature, LlmRequest, ProviderName } from "../llm/types.js";

export interface ReserveContext {
  bucket: LlmRequest["bucket"];
  provider: ProviderName;
  feature: Feature;
}

/**
 * Atomic reservation before every live call. Implementations throw
 * `LlmError("budget_exhausted")` to refuse. The Postgres implementation arrives in T20.
 */
export interface BudgetGuard {
  reserve(ctx: ReserveContext): Promise<void>;
}

export const allowAllBudget: BudgetGuard = { reserve: async () => undefined };
