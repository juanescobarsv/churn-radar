import "server-only";
import { ActionError, createActionService, createFakeProviders } from "@churn/ai";
import type { ActionRecord, ActionService } from "@churn/ai";
import { ACTION_KINDS, type ActionKind } from "@churn/shared/action";
import { DEFAULT_ACTION_POLICY } from "@churn/shared/action-policy";
import { getOwnerPool } from "@/server/db";
import { getEnv } from "@/server/env";
import type { AccountFacts, ProposalSource } from "./proposals";
import { stubProposalSource } from "./proposals";
import type { ActionView, LogView, ProposeOutcome, QueueStatus } from "./schema";

let service: ActionService | undefined;

/** The action service on the owner pool with the fake providers and the env daily cap. */
export function getActionService(): ActionService {
  service ??= createActionService({
    db: getOwnerPool(),
    providers: createFakeProviders(getOwnerPool()),
    policy: { ...DEFAULT_ACTION_POLICY, dailyCap: getEnv().DAILY_ACTION_CAP },
  });
  return service;
}

/** Swap point for T23's model-backed source. */
export function getProposalSource(): ProposalSource {
  return stubProposalSource;
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

function fromRecord(r: ActionRecord, accountName: string): ActionView {
  return {
    id: r.id,
    accountId: r.accountId,
    accountName,
    kind: r.kind,
    status: r.status,
    payload: r.payload,
    proposedBy: r.proposedBy,
    createdAt: r.createdAt.toISOString(),
    decidedAt: iso(r.decidedAt),
    executedAt: iso(r.executedAt),
  };
}

interface QueueRow {
  id: number;
  account_id: number;
  account_name: string;
  kind: ActionKind;
  status: string;
  payload: Record<string, unknown>;
  proposed_by: string;
  created_at: Date;
  decided_at: Date | null;
  executed_at: Date | null;
}

const toView = (r: QueueRow): ActionView => ({
  id: r.id,
  accountId: r.account_id,
  accountName: r.account_name,
  kind: r.kind,
  status: r.status,
  payload: r.payload,
  proposedBy: r.proposed_by,
  createdAt: r.created_at.toISOString(),
  decidedAt: iso(r.decided_at),
  executedAt: iso(r.executed_at),
});

/** Newest first. Proposed actions come before decided ones when no filter is set. */
export async function listActions(
  opts: { status?: QueueStatus; accountId?: number } = {},
): Promise<ActionView[]> {
  const { rows } = await getOwnerPool().query<QueueRow>(
    `SELECT a.id, a.account_id, c.name AS account_name, a.kind, a.status, a.payload,
            a.proposed_by, a.created_at, a.decided_at, a.executed_at
       FROM actions a JOIN accounts c ON c.id = a.account_id
      WHERE ($1::text IS NULL OR a.status = $1) AND ($2::int IS NULL OR a.account_id = $2)
      ORDER BY (a.status = 'proposed') DESC, a.created_at DESC, a.id DESC
      LIMIT 200`,
    [opts.status && opts.status !== "all" ? opts.status : null, opts.accountId ?? null],
  );
  return rows.map(toView);
}

export async function getActionDetail(
  id: number,
): Promise<{ action: ActionView; log: LogView[] } | undefined> {
  const svc = getActionService();
  const record = await svc.get(id);
  if (!record) return undefined;
  const name = await accountName(record.accountId);
  const log = await svc.log(id);
  return {
    action: fromRecord(record, name),
    log: log.map((l) => ({ ...l, at: l.at.toISOString() })),
  };
}

async function accountName(id: number): Promise<string> {
  const { rows } = await getOwnerPool().query<{ name: string }>(
    "SELECT name FROM accounts WHERE id = $1",
    [id],
  );
  return rows[0]?.name ?? `Account #${id}`;
}

/** Latest log entries across all actions, newest first. */
export async function listLog(limit = 100): Promise<LogView[]> {
  const { rows } = await getOwnerPool().query<{
    id: number;
    action_id: number;
    event: string;
    actor: string;
    reason: string | null;
    detail: Record<string, unknown> | null;
    at: Date;
  }>("SELECT * FROM action_log ORDER BY id DESC LIMIT $1", [limit]);
  return rows.map((r) => ({
    id: r.id,
    actionId: r.action_id,
    event: r.event,
    actor: r.actor,
    reason: r.reason,
    detail: r.detail,
    at: r.at.toISOString(),
  }));
}

export interface SinkRows {
  emails: { actionId: number; accountId: number; to: string; subject: string; at: string }[];
  discounts: {
    actionId: number;
    accountId: number;
    code: string;
    percent: number;
    months: number;
    at: string;
  }[];
  alerts: {
    actionId: number;
    accountId: number;
    channel: string;
    severity: string;
    summary: string;
    at: string;
  }[];
}

/** What the fake providers wrote: nothing in here was sent to anyone. */
export async function listSinks(limit = 50): Promise<SinkRows> {
  const pool = getOwnerPool();
  const [emails, discounts, alerts] = await Promise.all([
    pool.query(
      "SELECT action_id, account_id, to_contact, subject, created_at FROM email_outbox ORDER BY id DESC LIMIT $1",
      [limit],
    ),
    pool.query(
      "SELECT action_id, account_id, code, percent, months, created_at FROM discount_codes ORDER BY id DESC LIMIT $1",
      [limit],
    ),
    pool.query(
      "SELECT action_id, account_id, channel, severity, summary, created_at FROM alert_sink ORDER BY id DESC LIMIT $1",
      [limit],
    ),
  ]);
  return {
    emails: emails.rows.map((r) => ({
      actionId: r.action_id,
      accountId: r.account_id,
      to: r.to_contact,
      subject: r.subject,
      at: r.created_at.toISOString(),
    })),
    discounts: discounts.rows.map((r) => ({
      actionId: r.action_id,
      accountId: r.account_id,
      code: r.code,
      percent: r.percent,
      months: r.months,
      at: r.created_at.toISOString(),
    })),
    alerts: alerts.rows.map((r) => ({
      actionId: r.action_id,
      accountId: r.account_id,
      channel: r.channel,
      severity: r.severity,
      summary: r.summary,
      at: r.created_at.toISOString(),
    })),
  };
}

export async function loadAccountFacts(accountId: number): Promise<AccountFacts | undefined> {
  const { rows } = await getOwnerPool().query<{
    id: number;
    name: string;
    segment: AccountFacts["segment"];
    mrr_cents: number;
    csm: string;
    risk_band: AccountFacts["riskBand"];
  }>(
    `SELECT a.id, a.name, a.segment, a.mrr_cents, a.csm,
            (SELECT s.risk_band FROM account_scores s WHERE s.account_id = a.id
              ORDER BY s.snapshot_date DESC, s.model_version_id DESC LIMIT 1) AS risk_band
       FROM accounts a WHERE a.id = $1`,
    [accountId],
  );
  const r = rows[0];
  return r
    ? {
        id: r.id,
        name: r.name,
        segment: r.segment,
        mrrCents: r.mrr_cents,
        csm: r.csm,
        riskBand: r.risk_band,
      }
    : undefined;
}

/**
 * Asks the source for drafts and proposes each as `agent`. The idempotency key is per account,
 * kind and UTC day, so pressing the button twice returns the first rows. A policy refusal or a
 * duplicate open action is reported per draft and does not stop the others.
 */
export async function proposeForAccount(
  accountId: number,
  deps: {
    svc: ActionService;
    source: ProposalSource;
    load: (id: number) => Promise<AccountFacts | undefined>;
    today: string;
  },
): Promise<ProposeOutcome[]> {
  const facts = await deps.load(accountId);
  if (!facts) throw new ActionError("unknown_account", `Account ${accountId} does not exist.`);
  const drafts = await deps.source.propose(facts);
  const out: ProposeOutcome[] = [];
  for (const d of drafts) {
    if (!ACTION_KINDS.includes(d.kind)) continue;
    try {
      const { action, created } = await deps.svc.propose({
        accountId,
        kind: d.kind,
        payload: d.payload,
        idempotencyKey: `ui:${accountId}:${d.kind}:${deps.today}`,
        proposedBy: "agent",
      });
      out.push({
        kind: d.kind,
        rationale: d.rationale,
        status: created ? "created" : "existing",
        actionId: action.id,
      });
    } catch (e) {
      if (!(e instanceof ActionError)) throw e;
      out.push({ kind: d.kind, rationale: d.rationale, status: "refused", message: e.message });
    }
  }
  return out;
}

export const utcDay = (d = new Date()): string => d.toISOString().slice(0, 10);
