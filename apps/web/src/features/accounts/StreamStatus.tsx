"use client";

import { ticketHref } from "@/components/ai";
import { Button, EmptyState, ErrorState } from "@/components/ui";
import Link from "next/link";
import type { PlaybookError } from "./playbook-state";
import { RECORDED_FALLBACK_CODES } from "./schema";

const SEGMENTS = [
  { key: "smb", label: "SMB" },
  { key: "mid_market", label: "Mid-market" },
  { key: "enterprise", label: "Enterprise" },
] as const;

const fallbackCodes = new Set<string>(RECORDED_FALLBACK_CODES);
const SHOWN_RECORDED = 5;

/** Ticket citations as links; ids are canonical `T-01234` and come from validated sections. */
export function TicketLinks({ ids }: { ids: readonly string[] }) {
  return (
    <>
      {ids.map((id) => {
        const href = ticketHref(id);
        return href ? (
          <Link key={id} href={href} prefetch={false} className="font-mono text-accent underline">
            {id}
          </Link>
        ) : null;
      })}
    </>
  );
}

type Props = {
  error: PlaybookError;
  /** Account ids that have a recorded answer. */
  recordedAccounts: readonly number[];
  /** A recording exists for the thing that was requested. */
  hasRecording: boolean;
  onUseRecorded: () => void;
  /** Public demo: replace the replay-mode wording (server-provided, never read from the client env). */
  demo?: boolean;
};

/** A replay miss shows the replay notice; every other typed error is an ErrorState. */
export function StreamError({ error, recordedAccounts, hasRecording, onUseRecorded, demo }: Props) {
  if (error.code === "replay_miss") {
    return (
      <div data-testid="replay-notice">
        <EmptyState
          title={
            demo ? "No recording for this input" : "Replay mode: no recorded answer for this input"
          }
          description={
            demo
              ? "This public demo replays recorded examples; it never calls a model. Pick one of these."
              : "The deployed demo replays recorded model output and never calls a model. Open one of the recorded accounts or segments instead."
          }
          action={
            <div className="flex flex-wrap justify-center gap-2 text-label">
              {recordedAccounts.slice(0, SHOWN_RECORDED).map((id) => (
                <Link
                  key={id}
                  href={`/accounts/${id}`}
                  prefetch={false}
                  className="font-mono text-accent underline"
                >
                  Account {id}
                </Link>
              ))}
              {SEGMENTS.map((s) => (
                <Link
                  key={s.key}
                  href={`/segments/${s.key}`}
                  prefetch={false}
                  className="text-accent underline"
                >
                  {s.label}
                </Link>
              ))}
            </div>
          }
        />
      </div>
    );
  }
  const titles: Record<string, string> = {
    cli_missing: "The model CLI is not installed",
    cli_timeout: "The model took too long",
    cli_exit: "The model CLI failed",
    invalid_output: "The model returned an unusable answer",
    budget_exhausted: "The daily model budget is used up",
    timeout: "The request took too long",
  };
  return (
    <ErrorState
      title={titles[error.code] ?? "Something went wrong"}
      description={error.message}
      action={
        hasRecording && (fallbackCodes.has(error.code) || error.code === "timeout") ? (
          <Button variant="primary" onClick={onUseRecorded}>
            Use recorded answer
          </Button>
        ) : undefined
      }
    />
  );
}
