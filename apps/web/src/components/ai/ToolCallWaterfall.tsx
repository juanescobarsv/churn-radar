import { Badge } from "@/components/ui";
import type { Tone } from "@/components/ui";

export type ToolCallStatus = "ok" | "error" | "rejected";

export type ToolCallTrace = {
  id: string;
  name: string;
  /** Offset from the start of the request. */
  startMs: number;
  durationMs: number;
  status: ToolCallStatus;
  /** Short plain-text note such as a row count or a rejection reason. */
  summary?: string;
};

const STATUS: Record<ToolCallStatus, { tone: Tone; label: string }> = {
  ok: { tone: "good", label: "OK" },
  error: { tone: "serious", label: "Error" },
  rejected: { tone: "critical", label: "Rejected" },
};

const BAR_TONE: Record<ToolCallStatus, string> = {
  ok: "bg-good",
  error: "bg-serious",
  rejected: "bg-critical",
};

/** Tool calls on a shared time axis: a name column, a bar per call and a Geist Mono duration. */
export function ToolCallWaterfall({ calls }: { calls: readonly ToolCallTrace[] }) {
  if (calls.length === 0) return <p className="text-text-2">No tool calls.</p>;
  const total = Math.max(1, ...calls.map((c) => c.startMs + c.durationMs));
  return (
    <ol aria-label="Tool calls" className="flex flex-col">
      {calls.map((c) => {
        const left = (c.startMs / total) * 100;
        const width = Math.max(0.5, (c.durationMs / total) * 100);
        const s = STATUS[c.status];
        return (
          <li
            key={c.id}
            className="grid h-row grid-cols-[minmax(0,10rem)_1fr_auto_auto] items-center gap-3 border-b border-border last:border-b-0"
          >
            <span className="truncate font-mono text-text" title={c.summary ?? c.name}>
              {c.name}
            </span>
            <span className="relative h-2 rounded-tag bg-raised" aria-hidden="true">
              <span
                data-testid="waterfall-bar"
                className={`absolute inset-y-0 rounded-tag ${BAR_TONE[c.status]}`}
                style={{ left: `${left}%`, width: `${Math.min(width, 100 - left)}%` }}
              />
            </span>
            <span className="w-16 text-right font-mono text-label text-text tabular-nums">
              {c.durationMs} ms
            </span>
            <Badge tone={s.tone}>{s.label}</Badge>
          </li>
        );
      })}
    </ol>
  );
}
