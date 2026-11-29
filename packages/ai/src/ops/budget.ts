import type { Queryable } from "../embeddings/types.js";
import { LlmError } from "../llm/errors.js";
import type { Feature, LlmRequest, ProviderName } from "../llm/types.js";

export interface ReserveContext {
  bucket: LlmRequest["bucket"];
  provider: ProviderName;
  feature: Feature;
}

/**
 * Atomic reservation before every live call. Implementations throw
 * `LlmError("budget_exhausted")` to refuse. `settle` adds the estimated cost once the call ends.
 */
export interface BudgetGuard {
  reserve(ctx: ReserveContext): Promise<void>;
  settle?(ctx: ReserveContext, costUsd: number): Promise<void>;
}

export const allowAllBudget: BudgetGuard = { reserve: async () => undefined };

export interface BudgetLimits {
  /** Live calls per UTC day, per bucket. */
  callLimit: Record<LlmRequest["bucket"], number>;
  /** API-equivalent estimate in USD per UTC day, per bucket. */
  budgetUsd: number;
}

export const BUDGET_MESSAGE =
  "The daily live-model budget is used up. Recorded answers still work; live answers resume tomorrow (UTC).";

// One statement: the row is created or locked, the limits are checked against the locked row, and
// the counter moves only when they pass. Parallel reserves serialize on the row lock, so calls can
// never exceed the limit. Zero rows returned means refused.
const RESERVE_SQL = `
INSERT INTO daily_budget (day, bucket, calls, est_cost_usd)
SELECT (now() AT TIME ZONE 'utc')::date, $1, 1, 0
WHERE $2::int > 0 AND $3::numeric > 0
ON CONFLICT (day, bucket) DO UPDATE
  SET calls = daily_budget.calls + 1
  WHERE daily_budget.calls < $2::int AND daily_budget.est_cost_usd < $3::numeric
RETURNING calls`;

const SETTLE_SQL = `
UPDATE daily_budget SET est_cost_usd = est_cost_usd + $2::numeric
WHERE day = (now() AT TIME ZONE 'utc')::date AND bucket = $1`;

/** Postgres-backed guard over the `daily_budget` counter table (owner pool). */
export function createPostgresBudget(pool: Queryable, limits: BudgetLimits): BudgetGuard {
  return {
    async reserve({ bucket }) {
      const res = await pool.query(RESERVE_SQL, [
        bucket,
        limits.callLimit[bucket],
        limits.budgetUsd,
      ]);
      if (res.rows.length === 0) throw new LlmError("budget_exhausted", BUDGET_MESSAGE);
    },
    async settle({ bucket }, costUsd) {
      if (costUsd > 0) await pool.query(SETTLE_SQL, [bucket, costUsd.toFixed(4)]);
    },
  };
}

export interface BudgetUsage {
  calls: number;
  limit: number;
  estCostUsd: number;
  budgetUsd: number;
}

/** Today's live calls and estimated cost for one bucket (zeros when nothing ran yet). */
export async function readBudgetUsage(
  pool: Queryable,
  limits: BudgetLimits,
  bucket: LlmRequest["bucket"] = "app",
): Promise<BudgetUsage> {
  const { rows } = await pool.query<{ calls: number; cost: string }>(
    `SELECT calls, est_cost_usd::text AS cost FROM daily_budget
     WHERE day = (now() AT TIME ZONE 'utc')::date AND bucket = $1`,
    [bucket],
  );
  return {
    calls: rows[0]?.calls ?? 0,
    limit: limits.callLimit[bucket],
    estCostUsd: Number(rows[0]?.cost ?? 0),
    budgetUsd: limits.budgetUsd,
  };
}
