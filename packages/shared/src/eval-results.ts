import { z } from "zod";

// Committed eval output rendered by /evals (apps/web/src/features/evals/latest.json). The eval
// runner writes it; the page never computes a score itself.

export const EvalMetric = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  value: z.number(),
  target: z.number(),
  /** `min` means the value must reach the target; `max` means it must stay at or below it. */
  direction: z.enum(["min", "max"]).default("min"),
  unit: z.enum(["ratio", "percent", "count", "ms", "usd"]).default("ratio"),
});
export type EvalMetric = z.infer<typeof EvalMetric>;

export const EvalCase = z.object({
  id: z.string().min(1),
  category: z.string().min(1),
  passed: z.boolean(),
  note: z.string().optional(),
});
export type EvalCase = z.infer<typeof EvalCase>;

export const EvalSuite = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  /** `failed` and `not_run` suites carry no metrics: a missing score is reported, never invented. */
  status: z.enum(["complete", "failed", "not_run"]).default("complete"),
  /** Why a suite failed or did not run. */
  reason: z.string().optional(),
  /** `deterministic` suites gate CI; `judged` suites run locally through claude-cli. */
  kind: z.enum(["deterministic", "judged"]).optional(),
  provider: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  date: z.string().nullable().optional(),
  metrics: z.array(EvalMetric),
  cases: z.array(EvalCase),
});
export type EvalSuite = z.infer<typeof EvalSuite>;

export const AblationRow = z.object({
  label: z.string().min(1),
  /** Metric id to value; the table columns are the union of the keys. */
  metrics: z.record(z.string(), z.number()),
});
export type AblationRow = z.infer<typeof AblationRow>;

export const EvalResults = z.object({
  status: z.enum(["pending", "complete"]),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  /** ISO date of the run. */
  date: z.string().nullable(),
  datasetChecksum: z.string().nullable(),
  /** Eval dataset version (packages/evals/dataset/vN) and the prompt versions the run used. */
  datasetVersion: z.string().nullable().optional(),
  promptVersions: z.record(z.string(), z.string()).optional(),
  /** Disclosures shown with the scores (for example prompt tuning on the eval set). */
  notes: z.array(z.string()).optional(),
  suites: z.array(EvalSuite),
  ablation: z.array(AblationRow),
});
export type EvalResults = z.infer<typeof EvalResults>;

/** True when the metric meets its target in the direction it is measured. */
export function metricMeetsTarget(m: Pick<EvalMetric, "value" | "target" | "direction">): boolean {
  return m.direction === "max" ? m.value <= m.target : m.value >= m.target;
}
