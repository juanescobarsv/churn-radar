import type { ReactNode } from "react";
import { cn } from "./cn";

type StatTileProps = { label: string; value: ReactNode; unit?: ReactNode; className?: string };

export function StatTile({ label, value, unit, className }: StatTileProps) {
  return (
    <div className={cn("flex flex-col gap-1 px-4 py-3", className)}>
      <span className="text-label text-text-2">{label}</span>
      <span className="flex items-baseline gap-2">
        <span className="font-mono text-stat font-medium text-text">{value}</span>
        {unit ? <span className="font-mono text-micro text-text-3">{unit}</span> : null}
      </span>
    </div>
  );
}
