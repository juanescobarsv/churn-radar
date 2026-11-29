import Link from "next/link";
import { ChartPanel } from "@/components/charts/ChartPanel";
import {
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  Panel,
  RiskMeter,
  StatTile,
  type Column,
} from "@/components/ui";
import {
  formatCents,
  formatCentsCompact,
  formatInt,
  formatPercent,
  planLabel,
  segmentLabel,
} from "./format";
import { K_MAX, K_MIN, SAVE_MAX, SAVE_MIN, type DashboardParams } from "./params";
import { savedRevenueCents } from "./saved-revenue";
import type { DashboardData, DashboardLoad } from "./load";

const TABLE_ROWS = 10;
type AtRiskRow = DashboardData["atRisk"][number];

const columns: Column<AtRiskRow>[] = [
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
  {
    key: "segment",
    header: "Segment",
    render: (r) => (
      <Link href={`/segments/${r.segment}`} className="text-text-2 hover:underline">
        {segmentLabel(r.segment)}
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

function Controls({ params }: { params: DashboardParams }) {
  const field =
    "h-7 min-h-touch w-24 rounded-control border border-border-strong bg-raised px-2 font-mono text-base text-text md:min-h-7";
  return (
    <form method="get" className="flex flex-wrap items-end gap-3" aria-label="Outreach assumptions">
      <label className="flex flex-col gap-1 text-label text-text-2">
        Outreach capacity (top k)
        <input
          name="k"
          type="number"
          inputMode="numeric"
          min={K_MIN}
          max={K_MAX}
          step={1}
          defaultValue={params.k}
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1 text-label text-text-2">
        Save rate (%)
        <input
          name="save"
          type="number"
          inputMode="decimal"
          min={SAVE_MIN}
          max={SAVE_MAX}
          step={0.5}
          defaultValue={params.save}
          className={field}
        />
      </label>
      <Button type="submit" variant="primary">
        Recompute
      </Button>
    </form>
  );
}

export function DashboardView({ load, params }: { load: DashboardLoad; params: DashboardParams }) {
  if (load.status === "empty") {
    return (
      <Panel title="Overview">
        <EmptyState
          title="No data yet"
          description={
            <>
              The database is empty. Run <code className="font-mono">pnpm db:setup</code> to migrate
              and seed the synthetic dataset, then reload.
            </>
          }
        />
      </Panel>
    );
  }
  if (load.status === "error") {
    return (
      <Panel title="Overview">
        <ErrorState title="Could not load the dashboard" description={load.message} />
      </Panel>
    );
  }

  const { kpis, trend, segments, atRisk, referenceDate } = load.data;
  const saved = savedRevenueCents(atRisk, params.k, params.save);
  const contacted = Math.min(params.k, atRisk.length);

  const churnTrend = trend.map((r) => ({
    label: r.month,
    value: r.churnedMrrCents / 100,
    text: formatCents(r.churnedMrrCents),
  }));
  const mrrSeries = trend.map((r) => ({
    label: r.month,
    value: r.mrrCents / 100,
    text: formatCents(r.mrrCents),
  }));
  const segmentRisk = segments.map((r) => ({
    label: segmentLabel(r.key),
    value: r.mrrAtRiskCents / 100,
    text: `${formatCents(r.mrrAtRiskCents)} (${formatInt(r.highRiskAccounts)} high-risk)`,
  }));

  return (
    <>
      <Panel
        title="Key metrics"
        meta={`as of ${referenceDate}`}
        bodyClassName="grid grid-cols-2 divide-border md:grid-cols-4 md:divide-x"
      >
        <StatTile
          label="MRR"
          value={<span data-testid="kpi-mrr">{formatCents(kpis.mrrCents)}</span>}
          unit={`${formatInt(kpis.activeAccounts)} accounts`}
        />
        <StatTile
          label="MRR at risk"
          value={<span data-testid="kpi-mrr-at-risk">{formatCents(kpis.mrrAtRiskCents)}</span>}
          unit="expected loss"
        />
        <StatTile
          label="Accounts at risk"
          value={<span data-testid="kpi-accounts-at-risk">{formatInt(kpis.highRiskAccounts)}</span>}
          unit="high or critical"
        />
        <StatTile
          label="Expected saved revenue"
          value={<span data-testid="kpi-saved">{formatCents(saved)}</span>}
          unit="per month"
        />
      </Panel>

      <Panel title="Outreach plan" meta="assumptions">
        <div className="flex flex-col gap-3">
          <Controls params={params} />
          <p className="text-label text-text-2" data-testid="assumptions">
            Assumes the team contacts the top <span className="font-mono">{contacted}</span>{" "}
            accounts by expected loss and saves{" "}
            <span className="font-mono">
              {formatPercent(params.save / 100, Number.isInteger(params.save) ? 0 : 1)}
            </span>{" "}
            of the expected loss from those contacts. Inputs are synthetic, not real customer
            outcomes.
          </p>
        </div>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Churned MRR by month">
          <ChartPanel
            title="Churned MRR by month"
            labelHeader="Month"
            valueHeader="Churned MRR"
            data={churnTrend}
            kind="bar"
            color="output"
          />
        </Panel>
        <Panel title="MRR trend">
          <ChartPanel
            title="MRR by month"
            labelHeader="Month"
            valueHeader="MRR"
            data={mrrSeries}
            kind="area"
            color="input"
          />
        </Panel>
        <Panel title="MRR at risk by segment">
          <ChartPanel
            title="MRR at risk by segment"
            labelHeader="Segment"
            valueHeader="MRR at risk"
            data={segmentRisk}
            kind="bar"
            color="cache"
          />
        </Panel>
      </div>

      <Panel
        title="Top at-risk accounts"
        meta={`top ${TABLE_ROWS} by expected loss, MRR in ${formatCentsCompact(kpis.mrrAtRiskCents)} at risk`}
        bodyClassName="p-0"
      >
        <DataTable
          caption="Top at-risk accounts by expected loss"
          columns={columns}
          rows={atRisk.slice(0, TABLE_ROWS)}
          rowKey={(r) => String(r.accountId)}
        />
      </Panel>
    </>
  );
}
