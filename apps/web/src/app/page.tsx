import { DashboardView } from "@/features/dashboard/DashboardView";
import { loadDashboard } from "@/features/dashboard/load";
import { parseDashboardParams } from "@/features/dashboard/params";

export const dynamic = "force-dynamic";

export default async function DashboardPage({ searchParams }: PageProps<"/">) {
  const params = parseDashboardParams(await searchParams);
  const load = await loadDashboard();
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-h2 font-semibold">Dashboard</h1>
      <DashboardView load={load} params={params} />
    </div>
  );
}
