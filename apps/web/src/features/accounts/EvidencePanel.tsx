"use client";

import { SafeMarkdown } from "@/components/ai";
import { Button, DataTable, EmptyState, Panel, Skeleton, Tag, type Column } from "@/components/ui";
import Link from "next/link";
import type { EvidenceTicket } from "./schema";
import { StreamError } from "./StreamStatus";
import { usePlaybookStream } from "./usePlaybookStream";

type Props = {
  accountId: number;
  tickets: EvidenceTicket[];
  belowFloor: boolean;
  recordedAccounts: readonly number[];
  hasRecording: boolean;
  demo?: boolean;
};

/** Adjacent citations (`T-01T-02`) would run together; put a space between them. */
export const separateCitations = (text: string) => text.replace(/(T-\d+\]?)(?=\[?T-\d)/g, "$1 ");

const columns: Column<EvidenceTicket>[] = [
  {
    key: "id",
    header: "Ticket",
    mono: true,
    render: (t) => (
      <Link
        href={`/tickets/${Number(t.id.slice(2))}`}
        prefetch={false}
        className="text-accent hover:underline"
      >
        {t.id}
      </Link>
    ),
  },
  { key: "subject", header: "Subject", render: (t) => t.subject },
  {
    key: "found",
    header: "Found by",
    render: (t) => (
      <span className="flex gap-1">
        {t.vector ? <Tag title="Matched by vector similarity">Vector</Tag> : null}
        {t.fts ? <Tag title="Matched by full-text search">Full-text</Tag> : null}
      </span>
    ),
  },
];

/** Tickets from retrieval alone (no model call on load) plus the explicit cited summary action. */
export function EvidencePanel({
  accountId,
  tickets,
  belowFloor,
  recordedAccounts,
  hasRecording,
  demo,
}: Props) {
  const { state, run } = usePlaybookStream();
  const summarize = (useRecorded = false) =>
    void run({ kind: "evidence_summary", accountId, useRecorded });
  const citable = (state.tickets.length > 0 ? state.tickets : tickets).map((t) => t.id);
  return (
    <Panel title="Ticket evidence" meta={`${tickets.length} tickets`}>
      <div className="flex flex-col gap-4">
        {tickets.length === 0 ? (
          <EmptyState
            title="No relevant tickets"
            description={
              belowFloor
                ? "Nothing in this account's tickets is close enough to the risk query."
                : "This account has no tickets."
            }
          />
        ) : (
          <DataTable
            columns={columns}
            rows={tickets}
            rowKey={(t) => t.id}
            caption="Evidence tickets"
          />
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="secondary"
            disabled={state.status === "running" || tickets.length === 0}
            onClick={() => summarize()}
          >
            Summarize evidence
          </Button>
          <span className="text-label text-text-2">
            Writes a short summary that cites the tickets above.
          </span>
        </div>
        <div aria-live="polite">
          {state.status === "running" && state.summary === undefined ? (
            <Skeleton className="h-12 w-full" />
          ) : null}
          {state.summary ? (
            <div data-testid="evidence-summary">
              <SafeMarkdown text={separateCitations(state.summary.answer)} citableIds={citable} />
            </div>
          ) : null}
          {state.status === "error" && state.error ? (
            <StreamError
              error={state.error}
              recordedAccounts={recordedAccounts}
              hasRecording={hasRecording}
              demo={demo}
              onUseRecorded={() => summarize(true)}
            />
          ) : null}
        </div>
      </div>
    </Panel>
  );
}
