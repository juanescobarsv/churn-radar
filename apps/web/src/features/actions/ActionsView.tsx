import Link from "next/link";
import { DataTable, EmptyState, Panel, Tag, cn } from "@/components/ui";
import { ActionCard } from "./ActionCard";
import { formatWhen } from "./format";
import { QUEUE_STATUSES, type ActionView, type LogView, type QueueStatus } from "./schema";
import type { SinkRows } from "./server";

export const VIEWS = ["queue", "log", "outbox"] as const;
export type View = (typeof VIEWS)[number];

const VIEW_LABEL: Record<View, string> = {
  queue: "Queue",
  log: "Action log",
  outbox: "Outbox",
};

export function href(view: View, status: QueueStatus): string {
  const q = new URLSearchParams();
  if (view !== "queue") q.set("view", view);
  if (view === "queue" && status !== "proposed") q.set("status", status);
  const s = q.toString();
  return s ? `/actions?${s}` : "/actions";
}

const tabClass = (active: boolean) =>
  cn(
    "inline-flex min-h-touch items-center rounded-control border px-3 text-base md:min-h-7",
    active ? "border-accent text-text" : "border-border text-text-2 hover:text-text",
  );

export function Tabs({ view, status }: { view: View; status: QueueStatus }) {
  return (
    <div className="flex flex-col gap-2">
      <nav aria-label="Actions views" className="flex flex-wrap gap-2" data-testid="actions-views">
        {VIEWS.map((v) => (
          <Link
            key={v}
            href={href(v, "proposed")}
            prefetch={false}
            aria-current={v === view ? "page" : undefined}
            className={tabClass(v === view)}
          >
            {VIEW_LABEL[v]}
          </Link>
        ))}
      </nav>
      {view === "queue" ? (
        <nav
          aria-label="Filter by status"
          className="flex flex-wrap gap-2"
          data-testid="status-filter"
        >
          {QUEUE_STATUSES.map((s) => (
            <Link
              key={s}
              href={href("queue", s)}
              prefetch={false}
              aria-current={s === status ? "page" : undefined}
              className={tabClass(s === status)}
            >
              {s === "all" ? "All" : s[0]?.toUpperCase() + s.slice(1)}
            </Link>
          ))}
        </nav>
      ) : null}
    </div>
  );
}

export function QueueList({ actions, demo = false }: { actions: ActionView[]; demo?: boolean }) {
  if (actions.length === 0) {
    return (
      <Panel>
        <EmptyState
          title="Nothing here"
          description={
            demo
              ? "No actions with this status. Drafting is disabled in this read-only demo; run the app locally with pnpm demo, then use Propose actions on account 225."
              : "Open an account and use Propose actions to draft some."
          }
        />
      </Panel>
    );
  }
  return (
    <ul className="flex flex-col gap-3" data-testid="action-queue">
      {actions.map((a) => (
        <ActionCard key={a.id} action={a} demo={demo} />
      ))}
    </ul>
  );
}

export function LogTable({ log }: { log: LogView[] }) {
  return (
    <Panel title="Action log" meta="append-only" bodyClassName="p-0">
      {log.length === 0 ? (
        <EmptyState title="No events yet" />
      ) : (
        <div data-testid="action-log">
          <DataTable
            caption="Action log, newest first"
            rows={log}
            rowKey={(r) => String(r.id)}
            columns={[
              { key: "at", header: "When", mono: true, render: (r) => formatWhen(r.at) },
              {
                key: "action",
                header: "Action",
                mono: true,
                render: (r) => `#${r.actionId}`,
              },
              { key: "event", header: "Event", render: (r) => r.event },
              { key: "actor", header: "Actor", mono: true, render: (r) => r.actor },
              { key: "reason", header: "Reason", render: (r) => r.reason ?? "" },
            ]}
          />
        </div>
      )}
    </Panel>
  );
}

export function Outbox({ sinks }: { sinks: SinkRows }) {
  return (
    <div className="flex flex-col gap-4" data-testid="outbox">
      <p className="text-text-2">
        <Tag>Local fakes</Tag> Nothing below was sent to anyone. Approved actions write these rows
        and stop there.
      </p>
      <Panel title="Email outbox" bodyClassName="p-0">
        {sinks.emails.length === 0 ? (
          <EmptyState title="No emails" />
        ) : (
          <DataTable
            caption="Email outbox"
            rows={sinks.emails}
            rowKey={(r) => String(r.actionId)}
            columns={[
              { key: "id", header: "Action", mono: true, render: (r) => `#${r.actionId}` },
              { key: "to", header: "To", mono: true, render: (r) => r.to },
              { key: "subject", header: "Subject", render: (r) => r.subject },
              { key: "at", header: "When", mono: true, render: (r) => formatWhen(r.at) },
            ]}
          />
        )}
      </Panel>
      <Panel title="Discount codes" bodyClassName="p-0">
        {sinks.discounts.length === 0 ? (
          <EmptyState title="No discount codes" />
        ) : (
          <DataTable
            caption="Discount codes"
            rows={sinks.discounts}
            rowKey={(r) => String(r.actionId)}
            columns={[
              { key: "id", header: "Action", mono: true, render: (r) => `#${r.actionId}` },
              { key: "code", header: "Code", mono: true, render: (r) => r.code },
              { key: "percent", header: "Percent", numeric: true, render: (r) => `${r.percent}%` },
              { key: "months", header: "Months", numeric: true, render: (r) => r.months },
              { key: "at", header: "When", mono: true, render: (r) => formatWhen(r.at) },
            ]}
          />
        )}
      </Panel>
      <Panel title="Alert sink" bodyClassName="p-0">
        {sinks.alerts.length === 0 ? (
          <EmptyState title="No alerts" />
        ) : (
          <DataTable
            caption="Alert sink"
            rows={sinks.alerts}
            rowKey={(r) => String(r.actionId)}
            columns={[
              { key: "id", header: "Action", mono: true, render: (r) => `#${r.actionId}` },
              { key: "channel", header: "Channel", mono: true, render: (r) => r.channel },
              { key: "severity", header: "Severity", render: (r) => r.severity },
              { key: "summary", header: "Summary", render: (r) => r.summary },
              { key: "at", header: "When", mono: true, render: (r) => formatWhen(r.at) },
            ]}
          />
        )}
      </Panel>
    </div>
  );
}
