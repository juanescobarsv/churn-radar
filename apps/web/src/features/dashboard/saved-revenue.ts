import { expectedSavedRevenue } from "@churn/shared/business";

/** Expected saved revenue (cents) from the ranked at-risk rows, using the shared money math. */
export function savedRevenueCents(
  rows: readonly { pChurn: number; mrrCents: number }[],
  k: number,
  savePercent: number,
): number {
  return expectedSavedRevenue(rows, k, savePercent / 100);
}
