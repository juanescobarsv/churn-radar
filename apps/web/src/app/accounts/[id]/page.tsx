import { EmptyState, Panel } from "@/components/ui";

export default async function AccountPage({ params }: PageProps<"/accounts/[id]">) {
  const { id } = await params;
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-h2 font-semibold">
        Account <span className="font-mono">{id}</span>
      </h1>
      <Panel title="Churn risk">
        <EmptyState
          title="The account view is not built yet"
          description="Score, feature contributions, ticket evidence and the playbook land with the account task."
        />
      </Panel>
    </div>
  );
}
