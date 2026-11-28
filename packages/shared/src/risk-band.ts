import { z } from "zod";

/** Churn risk bands shown on the dashboard. Thresholds are refined in Stage B. */
export const RiskBand = z.enum(["low", "medium", "high"]);
export type RiskBand = z.infer<typeof RiskBand>;

export const RiskScore = z.number().min(0).max(1);

/** Maps a 0-1 churn probability to a band. */
export function toRiskBand(score: number): RiskBand {
  const s = RiskScore.parse(score);
  if (s >= 0.66) return "high";
  if (s >= 0.33) return "medium";
  return "low";
}
