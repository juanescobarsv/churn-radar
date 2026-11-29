import { EmptyState, Panel } from "@/components/ui";

export default function AskPage() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-h2 font-semibold">Ask your data</h1>
      <Panel title="Questions">
        <EmptyState
          title="Ask your data is not built yet"
          description="Curated questions, the tool-call waterfall and cited answers land with the ask task."
        />
      </Panel>
    </div>
  );
}
