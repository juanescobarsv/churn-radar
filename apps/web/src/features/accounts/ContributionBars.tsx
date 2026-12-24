import { toneBg, toneText } from "@/components/ui/tone";

export type Contribution = { feature: string; value: number; contribution: number };

const TOP = 5;

/** The five largest contributions by magnitude, largest first. */
export function topContributions(all: readonly Contribution[], n = TOP): Contribution[] {
  return [...all]
    .sort(
      (a, b) =>
        Math.abs(b.contribution) - Math.abs(a.contribution) || a.feature.localeCompare(b.feature),
    )
    .slice(0, n);
}

const FEATURE_LABELS: Record<string, string> = {
  plan: "Plan",
  segment: "Segment",
};
export const featureLabel = (name: string) =>
  FEATURE_LABELS[name] ?? name.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

const formatValue = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(2));
const formatSigned = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}`;

/** Signed bars around a center line: right raises churn risk, left lowers it. */
export function ContributionBars({ contributions }: { contributions: readonly Contribution[] }) {
  const rows = topContributions(contributions);
  if (rows.length === 0) return <p className="text-text-2">No contributions are available.</p>;
  const max = Math.max(...rows.map((r) => Math.abs(r.contribution)), 0.0001);
  return (
    <ul className="flex flex-col gap-2" aria-label="Top feature contributions">
      {rows.map((r) => {
        const up = r.contribution >= 0;
        const tone = up ? "serious" : "good";
        const width = Math.max(2, (Math.abs(r.contribution) / max) * 50);
        return (
          <li
            key={r.feature}
            data-testid="contribution"
            className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_5.5rem] items-center gap-3"
          >
            <span className="text-base text-text md:truncate" title={r.feature}>
              {featureLabel(r.feature)}
              <span className="ml-2 font-mono text-label text-text-2">{formatValue(r.value)}</span>
            </span>
            <span className="relative h-3 rounded-code bg-raised" aria-hidden="true">
              <span className="absolute inset-y-0 left-1/2 w-px bg-border-strong" />
              <span
                className={`absolute inset-y-0 rounded-code ${toneBg[tone]}`}
                style={
                  up ? { left: "50%", width: `${width}%` } : { right: "50%", width: `${width}%` }
                }
              />
            </span>
            <span className="flex items-center justify-end gap-1 font-mono text-label text-text">
              <span aria-hidden="true" className={toneText[tone]}>
                {up ? "▲" : "▼"}
              </span>
              {formatSigned(r.contribution)}
              <span className="sr-only">{up ? " raises risk" : " lowers risk"}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
