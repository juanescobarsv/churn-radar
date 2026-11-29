import type { EvalMetric } from "@churn/shared/eval-results";

/** Display value for a metric in its own unit. */
export function formatMetric(value: number, unit: EvalMetric["unit"]): string {
  switch (unit) {
    case "ratio":
      return value.toFixed(2);
    case "percent":
      return `${value.toFixed(1)}%`;
    case "ms":
      return `${Math.round(value)} ms`;
    case "usd":
      return `$${value.toFixed(2)}`;
    case "count":
      return String(Math.round(value));
  }
}

/** Fraction of the bar scale (0 to 1) for a value, with room above the target. */
export function barFraction(value: number, scaleMax: number): number {
  if (!Number.isFinite(value) || scaleMax <= 0) return 0;
  return Math.min(1, Math.max(0, value / scaleMax));
}

/** Bar scale: the larger of value and target, plus 10 percent headroom. */
export function barScale(m: Pick<EvalMetric, "value" | "target">): number {
  return Math.max(m.value, m.target, Number.EPSILON) * 1.1;
}
