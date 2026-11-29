"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui";
import { CHART_HEIGHT, type ChartProps } from "./types";

// Lazy: recharts stays out of the initial bundle; the skeleton holds the final height.
const MetricChart = dynamic(() => import("./MetricChart"), {
  ssr: false,
  loading: () => (
    <div style={{ height: CHART_HEIGHT }}>
      <Skeleton className="h-full w-full" />
    </div>
  ),
});

type ChartPanelProps = ChartProps & {
  /** Accessible name and caption of the data table. */
  title: string;
  valueHeader: string;
  labelHeader: string;
};

/**
 * A chart plus its text alternative. The chart is aria-hidden; the values live in a real table
 * inside a collapsed `details` (keyboard and screen-reader users can expand it, it is not always
 * announced), so the role="img" label points to it.
 */
export function ChartPanel({ title, valueHeader, labelHeader, ...chart }: ChartPanelProps) {
  return (
    <div className="flex flex-col gap-2">
      <div role="img" aria-label={`${title} chart; the data table below has the same values`}>
        <MetricChart {...chart} />
      </div>
      <details className="text-label text-text-2">
        <summary className="min-h-touch cursor-pointer md:min-h-0">Data table</summary>
        <table className="mt-1 w-full border-collapse">
          <caption className="sr-only">{title}</caption>
          <thead>
            <tr className="h-row border-b border-border">
              <th scope="col" className="px-2 text-left font-medium">
                {labelHeader}
              </th>
              <th scope="col" className="px-2 text-right font-medium">
                {valueHeader}
              </th>
            </tr>
          </thead>
          <tbody>
            {chart.data.map((p) => (
              <tr key={p.label} className="h-row border-b border-border last:border-b-0">
                <td className="px-2 font-mono">{p.label}</td>
                <td className="px-2 text-right font-mono tabular-nums">{p.text}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
