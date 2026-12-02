import { Panel, StatTile, Tag } from "@/components/ui";
import { formatCents, formatInt, planLabel, segmentLabel } from "@/features/dashboard/format";
import Link from "next/link";
import { ProposeActionsPanel } from "@/features/actions/ProposeActionsPanel";
import type { ActionView } from "@/features/actions/schema";
import { ContributionBars } from "./ContributionBars";
import { EvidencePanel } from "./EvidencePanel";
import { PlaybookPanel } from "./PlaybookPanel";
import { RiskDial } from "./RiskDial";
import type { AccountPageData } from "./server";

type Props = {
  data: AccountPageData;
  /** Account ids with a recorded answer (the curated set). */
  recordedAccounts: readonly number[];
  /** This account's actions; omit to hide the Propose actions panel. */
  actions?: ActionView[];
  demo?: boolean;
};

export function AccountView({ data, recordedAccounts, actions, demo }: Props) {
  const { detail, evidence, belowFloor } = data;
  const { account, score } = detail;
  const hasRecording = recordedAccounts.includes(account.id);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <p className="font-mono text-label text-text-2">Account #{account.id}</p>
        <h1 className="text-h2 font-semibold">{account.name}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/segments/${account.segment}`} prefetch={false} className="inline-flex">
            <Tag title="Segment">{segmentLabel(account.segment)}</Tag>
          </Link>
          <Tag title="Plan">{planLabel(account.plan)}</Tag>
          <Tag title="Monthly recurring revenue">{formatCents(account.mrrCents)} MRR</Tag>
          {account.churnedAt ? <Tag tone="critical">Churned {account.churnedAt}</Tag> : null}
        </div>
      </div>

      <Panel title="Account" bodyClassName="grid grid-cols-2 md:grid-cols-4">
        <StatTile label="MRR" value={formatCents(account.mrrCents)} unit="per month" />
        <StatTile label="Seats" value={formatInt(account.seats)} />
        <StatTile label="Industry" value={account.industry} />
        <StatTile label="CSM" value={account.csm} />
      </Panel>

      <div className="grid gap-4 md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
        <Panel title="Churn risk">
          {score ? (
            <div className="flex flex-col items-center gap-2">
              <RiskDial probability={score.pChurn} />
              <p className="font-mono text-label text-text-2">
                Expected loss {formatCents(score.expectedLossCents)}
              </p>
            </div>
          ) : (
            <p className="text-text-2">This account has no score.</p>
          )}
        </Panel>
        <Panel title="Top 5 contributions" meta="signed, model units">
          <ContributionBars contributions={score?.contributions ?? []} />
        </Panel>
      </div>

      <EvidencePanel
        accountId={account.id}
        tickets={evidence}
        belowFloor={belowFloor}
        recordedAccounts={recordedAccounts}
        hasRecording={hasRecording}
        demo={demo}
      />
      <PlaybookPanel
        scope={{ type: "account", id: account.id }}
        recordedAccounts={recordedAccounts}
        hasRecording={hasRecording}
        demo={demo}
      />
      {actions ? (
        <ProposeActionsPanel accountId={account.id} actions={actions} demo={demo} />
      ) : null}
      <p className="text-text-2">Synthetic data, generated from a fixed seed.</p>
    </div>
  );
}
