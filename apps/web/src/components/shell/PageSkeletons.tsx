import type { ReactNode } from "react";
import { Panel, Skeleton } from "@/components/ui";

// Loading states mirror the final layouts (same grids, same panel heights) so nothing jumps when
// the data arrives. The visually hidden status line is the only thing assistive tech announces.

function Loading({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-4">
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

function Heading() {
  return <Skeleton className="h-6 w-48" />;
}

function TilesPanel() {
  return (
    <Panel
      title="Key metrics"
      bodyClassName="grid grid-cols-2 divide-border md:grid-cols-4 md:divide-x"
    >
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex flex-col gap-2 px-4 py-3">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-6 w-24" />
        </div>
      ))}
    </Panel>
  );
}

function TablePanel({ title, rows = 6 }: { title: string; rows?: number }) {
  return (
    <Panel title={title}>
      <div className="flex flex-col gap-2">
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} className="h-row w-full" />
        ))}
      </div>
    </Panel>
  );
}

export function DashboardSkeleton() {
  return (
    <Loading label="Loading the dashboard">
      <Heading />
      <TilesPanel />
      <div className="grid gap-4 lg:grid-cols-3">
        {["Churned MRR by month", "MRR trend", "MRR at risk by segment"].map((t) => (
          <Panel key={t} title={t}>
            <Skeleton className="h-56 w-full" />
          </Panel>
        ))}
      </div>
      <TablePanel title="Top at-risk accounts" rows={10} />
    </Loading>
  );
}

export function DetailSkeleton({ label }: { label: string }) {
  return (
    <Loading label={label}>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-6 w-56" />
      </div>
      <div className="grid gap-4 md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
        <Panel title="Risk">
          <Skeleton className="h-40 w-full" />
        </Panel>
        <TablePanel title="Details" rows={5} />
      </div>
      <TablePanel title="Evidence" rows={4} />
    </Loading>
  );
}

export function AskSkeleton() {
  return (
    <Loading label="Loading the question box">
      <Heading />
      <Skeleton className="h-4 w-full max-w-prose" />
      <Panel>
        <Skeleton className="h-24 w-full" />
      </Panel>
    </Loading>
  );
}

export function EvalsSkeleton() {
  return (
    <Loading label="Loading eval results">
      <Heading />
      <TilesPanel />
      <TablePanel title="Cases" rows={8} />
    </Loading>
  );
}
