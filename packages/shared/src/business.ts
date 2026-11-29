// Money arithmetic shared by the dashboard, the tools and the playbooks. All amounts are integer
// cents. Expected loss is churn probability times MRR (docs/architecture.md section 5.1).

export interface ScoredAccount {
  /** Churn probability in [0, 1]. */
  pChurn: number;
  mrrCents: number;
}

function check(a: ScoredAccount): void {
  if (!(a.pChurn >= 0 && a.pChurn <= 1)) throw new RangeError("pChurn must be between 0 and 1");
  if (!Number.isFinite(a.mrrCents) || a.mrrCents < 0) {
    throw new RangeError("mrrCents must be a non-negative number");
  }
}

/** Expected MRR loss of one account, in cents (rounded). */
export function expectedLossCents(a: ScoredAccount): number {
  check(a);
  return Math.round(a.pChurn * a.mrrCents);
}

/** MRR at risk: the sum of expected losses, in cents. */
export function mrrAtRisk(accounts: readonly ScoredAccount[]): number {
  return accounts.reduce((sum, a) => sum + expectedLossCents(a), 0);
}

/**
 * Expected revenue saved by contacting the `k` accounts with the largest expected loss, when a
 * contact saves an account with probability `saveRate`. `k` larger than the list means all of it.
 */
export function expectedSavedRevenue(
  accounts: readonly ScoredAccount[],
  k: number,
  saveRate: number,
): number {
  if (!Number.isInteger(k) || k < 0) throw new RangeError("k must be a non-negative integer");
  if (!(saveRate >= 0 && saveRate <= 1)) throw new RangeError("saveRate must be between 0 and 1");
  const losses = accounts.map(expectedLossCents).sort((a, b) => b - a);
  const top = losses.slice(0, k).reduce((s, n) => s + n, 0);
  return Math.round(top * saveRate);
}
