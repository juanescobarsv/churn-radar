import type { AblationRow, EvalResults } from "@churn/shared/eval-results";
import { DataTable, EmptyState, Panel, Tag, type Column } from "@/components/ui";
import { BulletBar } from "./BulletBar";
import { CaseHeatmap } from "./CaseHeatmap";
import { formatMetric } from "./format";

function ablationColumns(
  rows: readonly AblationRow[],
  results: EvalResults,
): Column<AblationRow>[] {
  const units = new Map(
    results.suites.flatMap((s) => s.metrics.map((m) => [m.id, m.unit] as const)),
  );
  const ids = [...new Set(rows.flatMap((r) => Object.keys(r.metrics)))];
  return [
    { key: "label", header: "Variant", render: (r) => r.label },
    ...ids.map((id): Column<AblationRow> => ({
      key: id,
      header: id,
      numeric: true,
      render: (r) => {
        const v = r.metrics[id];
        return v === undefined ? "n/a" : formatMetric(v, units.get(id) ?? "ratio");
      },
    })),
  ];
}

const CAVEAT =
  "All data is synthetic and generated from a fixed seed. These scores describe this demo dataset, not real customer outcomes.";

export function EvalsView({ results }: { results: EvalResults }) {
  if (results.status === "pending") {
    return (
      <div className="flex flex-col gap-4">
        <Panel title="Results">
          <EmptyState
            title="No eval results yet"
            description="The eval run has not been committed. Scores, the ablation table and the per-case heatmap appear here once it is."
          />
        </Panel>
        <p className="text-text-2">{CAVEAT}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Run details">
        <Tag title="Provider">{results.provider ?? "unknown provider"}</Tag>
        <Tag title="Model">{results.model ?? "unknown model"}</Tag>
        <Tag title="Run date">{results.date ?? "undated"}</Tag>
        {results.datasetChecksum ? (
          <Tag title="Dataset checksum">{results.datasetChecksum.slice(0, 12)}</Tag>
        ) : null}
      </div>

      {results.suites.map((suite) => (
        <Panel key={suite.id} title={suite.name} meta={`${suite.cases.length} cases`}>
          <div className="flex flex-col gap-4">
            {suite.metrics.length > 0 ? (
              <ul aria-label={`${suite.name} scores`} className="flex flex-col">
                {suite.metrics.map((m) => (
                  <BulletBar key={m.id} metric={m} />
                ))}
              </ul>
            ) : null}
            {suite.cases.length > 0 ? <CaseHeatmap cases={suite.cases} /> : null}
          </div>
        </Panel>
      ))}

      {results.ablation.length > 0 ? (
        <Panel title="Ablation" bodyClassName="p-0">
          <DataTable
            caption="Ablation"
            columns={ablationColumns(results.ablation, results)}
            rows={results.ablation}
            rowKey={(r) => r.label}
          />
        </Panel>
      ) : null}

      <p className="text-text-2">{CAVEAT}</p>
    </div>
  );
}
