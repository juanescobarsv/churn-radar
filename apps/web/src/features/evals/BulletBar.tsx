import { metricMeetsTarget, type EvalMetric } from "@churn/shared/eval-results";
import { Badge } from "@/components/ui";
import { barFraction, barScale, formatMetric } from "./format";

/** Score against target: a filled bar for the value and a tick at the target. */
export function BulletBar({ metric }: { metric: EvalMetric }) {
  const met = metricMeetsTarget(metric);
  const scale = barScale(metric);
  const value = barFraction(metric.value, scale) * 100;
  const target = barFraction(metric.target, scale) * 100;
  const goal = `${metric.direction === "max" ? "at most" : "at least"} ${formatMetric(metric.target, metric.unit)}`;
  return (
    <li className="grid grid-cols-[minmax(0,12rem)_1fr_auto] items-center gap-3 py-2">
      <span className="truncate text-text">{metric.label}</span>
      <div
        role="meter"
        aria-label={`${metric.label}, target ${goal}`}
        aria-valuemin={0}
        aria-valuemax={Number(scale.toFixed(4))}
        aria-valuenow={metric.value}
        aria-valuetext={`${formatMetric(metric.value, metric.unit)}, target ${goal}`}
        className="relative h-3 rounded-tag bg-raised"
      >
        <div
          data-testid="bullet-value"
          className={`absolute inset-y-0 left-0 rounded-tag ${met ? "bg-good" : "bg-critical"}`}
          style={{ width: `${value}%` }}
        />
        <div
          data-testid="bullet-target"
          className="absolute -inset-y-1 w-0.5 bg-text"
          style={{ left: `${target}%` }}
        />
      </div>
      <span className="flex items-center gap-3">
        <span className="font-mono tabular-nums text-text">
          {formatMetric(metric.value, metric.unit)}
          <span className="text-text-2">
            {" / "}
            {formatMetric(metric.target, metric.unit)}
          </span>
        </span>
        <Badge tone={met ? "good" : "critical"}>{met ? "Meets target" : "Below target"}</Badge>
      </span>
    </li>
  );
}
