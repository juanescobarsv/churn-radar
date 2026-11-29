import { formatTicketId } from "@churn/shared/citations";
import Link from "next/link";
import { Panel, Tag } from "@/components/ui";

export type TicketRecord = {
  id: number;
  subject: string;
  body: string;
  channel: string;
  priority: string;
  status: string;
  createdAt: Date;
  accountId: number;
  accountName: string;
};

/** UTC, so the server and the browser agree. */
export function formatDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Ticket text is customer-written and untrusted. It is rendered only as React text children
 * (escaped) inside a pre-wrapped block: never as markdown or HTML.
 */
export function TicketView({ ticket }: { ticket: TicketRecord }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <p className="font-mono text-label text-text-2">{formatTicketId(ticket.id)}</p>
        <h1 className="text-h2 font-semibold">{ticket.subject}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Tag title="Channel">{ticket.channel}</Tag>
          <Tag title="Priority">{ticket.priority}</Tag>
          <Tag title="Status">{ticket.status}</Tag>
        </div>
      </div>
      <Panel
        title="Ticket"
        meta={
          <>
            <span className="sr-only">Created </span>
            <time dateTime={ticket.createdAt.toISOString()}>{formatDate(ticket.createdAt)}</time>
          </>
        }
      >
        <p className="font-sans text-base whitespace-pre-wrap text-text">{ticket.body}</p>
      </Panel>
      <Panel title="Account">
        <Link
          href={`/accounts/${ticket.accountId}`}
          className="text-accent underline underline-offset-2"
        >
          {ticket.accountName}
        </Link>{" "}
        <span className="font-mono text-label text-text-2">#{ticket.accountId}</span>
      </Panel>
      <p className="text-text-2">Synthetic ticket text, generated from a fixed seed.</p>
    </div>
  );
}
