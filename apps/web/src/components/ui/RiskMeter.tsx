import { cn } from "./cn";
import { toneBg, toneIcon, toneText, type Tone } from "./tone";

export type RiskBand = { label: "Low" | "Moderate" | "High" | "Critical"; tone: Tone };

export function riskBand(value: number): RiskBand {
  if (value >= 75) return { label: "Critical", tone: "critical" };
  if (value >= 60) return { label: "High", tone: "serious" };
  if (value >= 30) return { label: "Moderate", tone: "warning" };
  return { label: "Low", tone: "good" };
}

type RiskMeterProps = { value: number; className?: string };

/** Inline 0 to 100 meter. The band label is always rendered next to the color. */
export function RiskMeter({ value, className }: RiskMeterProps) {
  const clamped = Math.min(100, Math.max(0, Math.round(value)));
  const band = riskBand(clamped);
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <span className="w-6 text-right font-mono tabular-nums">{clamped}</span>
      <span
        role="meter"
        aria-label="Risk score"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clamped}
        aria-valuetext={`${clamped} of 100, ${band.label}`}
        className="h-1 w-11 overflow-hidden rounded-code bg-border-strong"
      >
        <span className={cn("block h-full", toneBg[band.tone])} style={{ width: `${clamped}%` }} />
      </span>
      <span className="inline-flex items-center gap-1 text-label text-text">
        <span aria-hidden="true" className={toneText[band.tone]}>
          {toneIcon[band.tone]}
        </span>
        {band.label}
      </span>
    </span>
  );
}
