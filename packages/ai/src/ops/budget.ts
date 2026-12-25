import type { Queryable } from "../embeddings/types.js";
import { LlmError } from "../llm/errors.js";
import type { Feature, LlmRequest, ProviderName } from "../llm/types.js";

export interface ReserveContext {
  bucket: LlmRequest["bucket"];
  provider: ProviderName;
  feature: Feature;
  /** Estimated cost of the call, held against the budget until it settles. */
  estCostUsd: number;
}

/** What `reserve` took. `settle` needs it back: a call can end on a later UTC day than it began. */
export interface Reservation {
  day: string;
  bucket: LlmRequest["bucket"];
  estCostUsd: number;
}

/**
 * Atomic reservation before every live call. Implementations throw
 * `LlmError("budget_exhausted")` to refuse. `settle` replaces the reserved estimate with the actual cost
 * once the call ends (0 for a failed call).
 */
export interface BudgetGuard {
  reserve(ctx: ReserveContext): Promise<Reservation>;
  settle?(reservation: Reservation, costUsd: number): Promise<void>;
}

export const allowAllBudget: BudgetGuard = {
  reserve: async ({ bucket, estCostUsd }) => ({ day: "", bucket, estCostUsd }),
};

export interface BudgetLimits {
  /** Live calls per UTC day, per bucket. */
  callLimit: Record<LlmRequest["bucket"], number>;
  /** API-equivalent estimate in USD per UTC day, per bucket. */
  budgetUsd: number;
}

export const BUDGET_MESSAGE =
  "The daily live-model budget is used up. Recorded answers still work; live answers resume tomorrow (UTC).";

// One statement: the row is created or locked, the limits are checked against the locked row, and
// the counters move only when they pass. Parallel reserves serialize on the row lock, so neither
// the calls nor the reserved dollars can exceed their limit. Zero rows returned means refused.
const RESERVE_SQL = `
INSERT INTO daily_budget (day, bucket, calls, est_cost_usd)
SELECT (now() AT TIME ZONE 'utc')::date, $1, 1, $4::numeric
WHERE $2::int > 0 AND $3::numeric > 0 AND $4::numeric <= $3::numeric
ON CONFLICT (day, bucket) DO UPDATE
  SET calls = daily_budget.calls + 1, est_cost_usd = daily_budget.est_cost_usd + $4::numeric
  WHERE daily_budget.calls < $2::int
    AND daily_budget.est_cost_usd < $3::numeric
    AND daily_budget.est_cost_usd + $4::numeric <= $3::numeric
RETURNING day::text AS day`;

const SETTLE_SQL = `
UPDATE daily_budget SET est_cost_usd = GREATEST(0, est_cost_usd + $3::numeric - $4::numeric)
WHERE day = $1::date AND bucket = $2`;

/** Postgres-backed guard over the `daily_budget` counter table (owner pool). */
export function createPostgresBudget(pool: Queryable, limits: BudgetLimits): BudgetGuard {
  return {
    async reserve({ bucket, estCostUsd }) {
      const res = await pool.query<{ day: string }>(RESERVE_SQL, [
        bucket,
        limits.callLimit[bucket],
        limits.budgetUsd,
        estCostUsd.toFixed(4),
      ]);
      const day = res.rows[0]?.day;
      if (day === undefined) throw new LlmError("budget_exhausted", BUDGET_MESSAGE);
      return { day, bucket, estCostUsd };
    },
    async settle({ day, bucket, estCostUsd }, costUsd) {
      await pool.query(SETTLE_SQL, [day, bucket, costUsd.toFixed(4), estCostUsd.toFixed(4)]);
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
