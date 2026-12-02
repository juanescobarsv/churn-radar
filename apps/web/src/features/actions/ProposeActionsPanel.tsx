"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge, Button, Panel } from "@/components/ui";
import { ActionCard } from "./ActionCard";
import { proposeActions, type ApiFailure } from "./client";
import { KIND_LABEL } from "./format";
import type { ActionView, ProposeOutcome } from "./schema";

const OUTCOME_LABEL = {
  created: "Filed for review",
  existing: "Already filed today",
  refused: "Refused by policy",
  failed: "Draft failed",
} as const;

export function ProposeActionsPanel({
  accountId,
  actions,
  demo = false,
}: {
  accountId: number;
  actions: ActionView[];
  demo?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [outcomes, setOutcomes] = useState<ProposeOutcome[] | null>(null);
  const [error, setError] = useState<ApiFailure | null>(null);

  async function propose() {
    setBusy(true);
    setError(null);
    const res = await proposeActions(accountId);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setOutcomes(res.data.outcomes);
    router.refresh();
  }

  return (
    <Panel title="Propose actions" meta="drafted by the AI provider" className="scroll-mt-4">
      <div className="flex flex-col gap-3" data-testid="propose-panel">
        <p className="text-text-2">
          Drafts an email, a discount and an alert for this account. Nothing runs until a person
          approves it in the{" "}
          <Link href="/actions" className="text-accent underline">
            queue
          </Link>
          .
        </p>
        <div>
          <Button variant="primary" onClick={propose} disabled={busy || demo} data-testid="propose">
            {busy ? "Drafting..." : "Propose actions"}
          </Button>
        </div>
        {demo ? (
          <p className="text-text-2" data-testid="demo-readonly-note">
            Read-only in the public demo: proposing actions is disabled.
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-critical" data-testid="propose-error">
            {error.message}
          </p>
        ) : null}
        {outcomes ? (
          <ul className="flex flex-col gap-1" data-testid="propose-outcomes" aria-live="polite">
            {outcomes.map((o) => (
              <li key={o.kind} className="flex flex-wrap items-center gap-2">
                <Badge
                  tone={
                    o.status === "refused" || o.status === "failed"
                      ? "serious"
                      : o.status === "created"
                        ? "good"
                        : "neutral"
                  }
                >
                  {KIND_LABEL[o.kind]}: {OUTCOME_LABEL[o.status]}
                </Badge>
                <span className="text-text-2">{o.message}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {actions.length > 0 ? (
          <ul className="flex flex-col gap-3" data-testid="account-actions">
            {actions.map((a) => (
              <ActionCard key={a.id} action={a} showAccount={false} demo={demo} />
            ))}
          </ul>
        ) : null}
      </div>
    </Panel>
  );
}
