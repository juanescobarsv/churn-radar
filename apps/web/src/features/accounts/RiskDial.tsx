import { riskBand } from "@/components/ui";
import { toneIcon, toneText } from "@/components/ui/tone";

const R = 52;
const ARC = Math.PI * R; // half circle length

/** Half-circle dial: arc in the band color, probability in Geist Mono, band as icon plus label. */
export function RiskDial({ probability }: { probability: number }) {
  const pct = Math.min(100, Math.max(0, Math.round(probability * 100)));
  const band = riskBand(pct);
  return (
    <div
      role="meter"
      aria-label="Churn probability"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      aria-valuetext={`${pct} percent, ${band.label}`}
      className="flex flex-col items-center gap-1"
      data-testid="risk-dial"
    >
      <svg viewBox="0 0 120 68" width="160" height="91" aria-hidden="true">
        <path
          d={`M 8 62 A ${R} ${R} 0 0 1 112 62`}
          fill="none"
          strokeWidth="9"
          className="stroke-border-strong"
        />
        <path
          d={`M 8 62 A ${R} ${R} 0 0 1 112 62`}
          fill="none"
          strokeWidth="9"
          strokeDasharray={`${(ARC * pct) / 100} ${ARC}`}
          className={`stroke-current ${toneText[band.tone]}`}
        />
      </svg>
      <span className="-mt-8 font-mono text-stat font-medium text-text" data-testid="risk-value">
        {pct}%
      </span>
      <span className="inline-flex items-center gap-1 text-label text-text">
        <span aria-hidden="true" className={toneText[band.tone]}>
          {toneIcon[band.tone]}
        </span>
        {band.label}
      </span>
    </div>
  );
}
