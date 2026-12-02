import {
  LogTable,
  Outbox,
  QueueList,
  Tabs,
  VIEWS,
  type View,
} from "@/features/actions/ActionsView";
import { QueueStatus } from "@/features/actions/schema";
import { isPublicDemo } from "@/server/env";
import { listActions, listLog, listSinks } from "@/features/actions/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Actions" };

export default async function ActionsPage({ searchParams }: PageProps<"/actions">) {
  const sp = await searchParams;
  const rawView = typeof sp.view === "string" ? sp.view : "queue";
  const view: View = (VIEWS as readonly string[]).includes(rawView) ? (rawView as View) : "queue";
  const parsed = QueueStatus.safeParse(typeof sp.status === "string" ? sp.status : "proposed");
  const status = parsed.success ? parsed.data : "proposed";
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-h2 font-semibold">Actions</h1>
      <p className="text-text-2">
        Proposed actions wait here for a human decision. Approved actions run against local fakes.
      </p>
      <Tabs view={view} status={status} />
      {view === "queue" ? (
        <QueueList actions={await listActions({ status })} demo={isPublicDemo()} />
      ) : null}
      {view === "log" ? <LogTable log={await listLog()} /> : null}
      {view === "outbox" ? <Outbox sinks={await listSinks()} /> : null}
    </div>
  );
}
