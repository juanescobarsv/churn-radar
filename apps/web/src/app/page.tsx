import { EmptyState, Panel } from "@/components/ui";

export default function DashboardPage() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-h2 font-semibold">Dashboard</h1>
      <Panel title="Overview">
        <EmptyState
          title="The executive dashboard is not built yet"
          description="KPI tiles, the at-risk table and outreach planning land with the dashboard task."
        />
      </Panel>
    </div>
  );
}
