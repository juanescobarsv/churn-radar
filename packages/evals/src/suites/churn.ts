import type { Queryable } from "@churn/ai/embeddings/types";
import type { EvalCase, EvalMetric } from "@churn/shared/eval-results";
import { round } from "../metrics.js";
import { metric } from "../results.js";

// Churn model metrics on the time-based holdout, as computed at seed time (T05, ADR-021) and stored
// in model_versions. Targets from the PRD: logistic > heuristic > majority on AUC-PR, lift at the
// top decile >= 3x the base rate, ECE <= 0.05 for the active (logistic) model.

interface StoredMetrics {
  aucPr: number;
  liftTop10: number;
  ece: number;
  baseRate: number;
}

export async function runChurnSuite(owner: Queryable): Promise<{
  metrics: EvalMetric[];
  cases: EvalCase[];
}> {
  const { rows } = await owner.query<{ kind: string; metrics: StoredMetrics; is_active: boolean }>(
    "SELECT kind, metrics, is_active FROM model_versions ORDER BY id",
  );
  const by = new Map(rows.map((r) => [r.kind, r.metrics]));
  const logistic = by.get("logistic");
  const heuristic = by.get("heuristic");
  const majority = by.get("majority");
  if (!logistic || !heuristic || !majority) {
    throw new Error("model_versions must hold majority, heuristic and logistic models");
  }
  const metrics = [
    metric(
      "auc_pr_logistic",
      "AUC-PR, logistic (target: above heuristic)",
      round(logistic.aucPr),
      round(heuristic.aucPr),
    ),
    metric(
      "auc_pr_heuristic",
      "AUC-PR, heuristic (target: above majority)",
      round(heuristic.aucPr),
      round(majority.aucPr),
    ),
    metric(
      "lift_top_10",
      "Lift at top 10%, logistic (x base rate)",
      round(logistic.liftTop10, 2),
      3,
    ),
    metric("ece_logistic", "Calibration error (ECE), logistic", round(logistic.ece), 0.05, {
      direction: "max",
    }),
  ];
  const cases: EvalCase[] = [
    {
      id: "logistic-beats-heuristic",
      category: "ordering",
      passed: logistic.aucPr > heuristic.aucPr,
      note: `${logistic.aucPr.toFixed(4)} vs ${heuristic.aucPr.toFixed(4)}`,
    },
    {
      id: "heuristic-beats-majority",
      category: "ordering",
      passed: heuristic.aucPr > majority.aucPr,
      note: `${heuristic.aucPr.toFixed(4)} vs ${majority.aucPr.toFixed(4)}`,
    },
    {
      id: "lift-at-least-3x",
      category: "targets",
      passed: logistic.liftTop10 >= 3,
      note: `${logistic.liftTop10.toFixed(2)}x (base rate ${(logistic.baseRate * 100).toFixed(1)}%)`,
    },
    {
      id: "ece-at-most-0-05",
      category: "targets",
      passed: logistic.ece <= 0.05,
      note: logistic.ece.toFixed(4),
    },
  ];
  return { metrics, cases };
}
