import { EmptyState, Panel } from "@/components/ui";

export default function EvalsPage() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-h2 font-semibold">Evals</h1>
      <Panel title="Results">
        <EmptyState
          title="No eval results yet"
          description="Committed eval scores, the ablation table and the per-case heatmap land with the evals task."
        />
      </Panel>
    </div>
  );
}
