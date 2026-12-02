import { Badge, DataTable, Panel, RiskMeter, StatTile, type Column } from "@/components/ui";
import {
  formatCents,
  formatInt,
  formatPercent,
  planLabel,
  segmentLabel,
} from "@/features/dashboard/format";
import Link from "next/link";
import { PlaybookPanel } from "./PlaybookPanel";
import type { SegmentPageData } from "./server";

type Row = SegmentPageData["top"][number];

const columns: Column<Row>[] = [
  {
    key: "account",
    header: "Account",
    render: (r) => (
      <Link
        href={`/accounts/${r.accountId}`}
        prefetch={false}
        className="text-accent hover:underline"
      >
        {r.name}
      </Link>
    ),
  },
  { key: "plan", header: "Plan", render: (r) => planLabel(r.plan) },
  { key: "mrr", header: "MRR", numeric: true, render: (r) => formatCents(r.mrrCents) },
  { key: "risk", header: "Risk", render: (r) => <RiskMeter value={r.pChurn * 100} /> },
  {
    key: "loss",
    header: "Expected loss",
    numeric: true,
    render: (r) => formatCents(r.expectedLossCents),
  },
];

type Props = {
  data: SegmentPageData;
  recordedAccounts: readonly number[];
  hasRecording: boolean;
  demo?: boolean;
};

export function SegmentView({ data, hasRecording, recordedAccounts, demo }: Props) {
  const { summary, top, key } = data;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <p className="font-mono text-label text-text-2">Segment</p>
        <h1 className="text-h2 font-semibold">{segmentLabel(key)}</h1>
      </div>
      {summary ? (
        <Panel
          title="Segment KPIs"
          meta="90-day window"
          bodyClassName="grid grid-cols-2 divide-border md:grid-cols-4 md:divide-x"
        >
          <StatTile label="Active accounts" value={formatInt(summary.activeAccounts)} />
          <StatTile label="MRR" value={formatCents(summary.mrrCents)} />
          <StatTile label="MRR at risk" value={formatCents(summary.mrrAtRiskCents)} />
          <StatTile
            label="Logo churn"
            value={formatPercent(summary.churnRate)}
            unit={`${formatInt(summary.highRiskAccounts)} high-risk`}
          />
        </Panel>
      ) : (
        <Badge tone="neutral">No KPIs for this segment</Badge>
      )}
      <Panel title="Top at-risk accounts" meta={`top ${top.length}`} bodyClassName="p-0">
        <DataTable
          columns={columns}
          rows={top}
          rowKey={(r) => String(r.accountId)}
          caption={`Top at-risk accounts in ${segmentLabel(key)}`}
        />
      </Panel>
      <PlaybookPanel
        scope={{ type: "segment", key }}
        recordedAccounts={recordedAccounts}
        hasRecording={hasRecording}
        demo={demo}
      />
      <p className="text-text-2">Synthetic data, generated from a fixed seed.</p>
    </div>
  );
}
