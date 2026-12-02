"use client";

import { SafeMarkdown } from "@/components/ai";
import { Badge, Button, Panel, Skeleton } from "@/components/ui";
import { formatCents, formatPercent } from "@/features/dashboard/format";
import type { PlaybookState } from "./playbook-state";
import type { PlaybookRequestInput } from "./schema";
import { StreamError, TicketLinks } from "./StreamStatus";
import { usePlaybookStream } from "./usePlaybookStream";

export type PlaybookScope =
  { type: "account"; id: number } | { type: "segment"; key: "smb" | "mid_market" | "enterprise" };

type Props = {
  scope: PlaybookScope;
  recordedAccounts: readonly number[];
  hasRecording: boolean;
  demo?: boolean;
};

const OWNER_LABEL: Record<string, string> = {
  csm: "CSM",
  support: "Support",
  product: "Product",
  billing: "Billing",
  sales: "Sales",
  exec: "Exec",
};

const dollars = (v: number) => formatCents(Math.round(v * 100));

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <h3 className="text-label font-medium text-text-2">{title}</h3>
      {children}
    </section>
  );
}

export function PlaybookResult({ state }: { state: PlaybookState }) {
  const citable = state.tickets.map((t) => t.id);
  return (
    <div className="flex flex-col gap-4" data-testid="playbook">
      {state.tickets.length > 0 ? (
        <Section title="Evidence tickets">
          <p className="flex flex-wrap gap-x-3 gap-y-1">
            <TicketLinks ids={state.tickets.map((t) => t.id)} />
          </p>
        </Section>
      ) : null}
      {state.diagnosis !== undefined ? (
        <Section title="Diagnosis">
          <SafeMarkdown text={state.diagnosis} citableIds={citable} />
        </Section>
      ) : null}
      {state.evidence && state.evidence.length > 0 ? (
        <Section title="Evidence">
          <ul className="flex flex-col gap-2">
            {state.evidence.map((e, i) => (
              <li key={i} className="flex flex-col gap-1">
                <SafeMarkdown text={e.note} citableIds={citable} />
                {e.ticketIds.length > 0 ? (
                  <span className="flex flex-wrap gap-x-3 text-label">
                    <TicketLinks ids={e.ticketIds} />
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {state.actions ? (
        <Section title="Actions">
          <ol className="flex list-decimal flex-col gap-2 pl-5">
            {state.actions.map((a, i) => (
              <li key={i}>
                <SafeMarkdown text={a.action} citableIds={citable} />
                <span className="font-mono text-label text-text-2">
                  {OWNER_LABEL[a.owner] ?? a.owner} · {a.timing}
                </span>
              </li>
            ))}
          </ol>
        </Section>
      ) : null}
      {state.risks && state.risks.length > 0 ? (
        <Section title="Risks">
          <ul className="list-disc pl-5">
            {state.risks.map((r, i) => (
              <li key={i}>
                <SafeMarkdown text={r} citableIds={citable} />
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {state.assumptions && state.assumptions.length > 0 ? (
        <Section title="Assumptions">
          <ul className="list-disc pl-5">
            {state.assumptions.map((r, i) => (
              <li key={i}>
                <SafeMarkdown text={r} citableIds={citable} />
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {state.impact ? (
        <Section title="Expected impact">
          <p data-testid="impact" className="font-mono text-base text-text">
            {dollars(state.impact.expectedSavedMrr)} saved per month of{" "}
            {dollars(state.impact.mrrAtRisk)} at risk
          </p>
          <p className="text-label text-text-2" data-testid="save-rate">
            Assumes a save rate of {formatPercent(state.impact.saveRate, 0)}; the dollar figures are
            computed from the churn probability and MRR, not written by the model.
          </p>
        </Section>
      ) : null}
    </div>
  );
}

/** Explicit "Generate playbook" action; renders the NDJSON stream section by section. */
export function PlaybookPanel({ scope, recordedAccounts, hasRecording, demo }: Props) {
  const { state, run } = usePlaybookStream();
  const label = scope.type === "account" ? "account" : "segment";
  const start = (useRecorded = false) => {
    const body: PlaybookRequestInput = { kind: "playbook", scope, useRecorded };
    void run(body);
  };
  return (
    <Panel title="Retention playbook" meta={state.status === "running" ? "streaming" : undefined}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" disabled={state.status === "running"} onClick={() => start()}>
            Generate playbook
          </Button>
          <span className="text-label text-text-2">
            Drafts actions for this {label} from its churn drivers and ticket evidence.
          </span>
        </div>
        <div aria-live="polite" className="flex flex-col gap-4">
          {state.notices.map((n) => (
            <Badge key={n} tone="neutral">
              {n}
            </Badge>
          ))}
          {state.status === "running" && state.tickets.length === 0 ? (
            <Skeleton className="h-16 w-full" />
          ) : null}
          {state.tickets.length > 0 || state.diagnosis !== undefined ? (
            <PlaybookResult state={state} />
          ) : null}
          {state.status === "error" && state.error ? (
            <StreamError
              error={state.error}
              recordedAccounts={recordedAccounts}
              hasRecording={hasRecording}
              demo={demo}
              onUseRecorded={() => start(true)}
            />
          ) : null}
        </div>
      </div>
    </Panel>
  );
}
