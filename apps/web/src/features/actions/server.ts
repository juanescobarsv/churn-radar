import "server-only";
import {
  ActionError,
  createActionService,
  createFakeProviders,
  proposeActions,
  PROPOSAL_TOOLS,
} from "@churn/ai";
import type { ActionRecord, ActionService, ProposalContext } from "@churn/ai";
import type { LlmProvider } from "@churn/ai/llm/types";
import type { ActionKind } from "@churn/shared/action";
import { DEFAULT_ACTION_POLICY } from "@churn/shared/action-policy";
import { getOwnerPool } from "@/server/db";
import { getLlm } from "@/server/ai";
import { getEnv } from "@/server/env";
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

const slug = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** What the drafting tools see for one account. Ticket text is data; the prompt wraps it as such. */
export async function loadProposalContext(accountId: number): Promise<ProposalContext | undefined> {
  const pool = getOwnerPool();
  const { rows } = await pool.query<{
    id: number;
    name: string;
    segment: string;
    plan: string;
    p_churn: number | null;
    contributions: { feature: string; value: number; contribution: number }[] | null;
  }>(
    `SELECT a.id, a.name, a.segment, a.plan, s.p_churn, s.contributions
       FROM accounts a
       LEFT JOIN LATERAL (
         SELECT p_churn, contributions FROM account_scores
          WHERE account_id = a.id ORDER BY snapshot_date DESC, model_version_id DESC LIMIT 1
       ) s ON true
      WHERE a.id = $1`,
    [accountId],
  );
  const r = rows[0];
  if (!r) return undefined;
  const tickets = await pool.query<{ id: number; subject: string; body: string }>(
    "SELECT id, subject, body FROM tickets WHERE account_id = $1 ORDER BY created_at DESC, id DESC LIMIT 3",
    [accountId],
  );
  const top = [...(r.contributions ?? [])]
    .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution))
    .slice(0, 5);
  return {
    accountId: r.id,
    segment: r.segment,
    plan: r.plan,
    probability: r.p_churn ?? 0,
    contact: `ops@${slug(r.name)}.example`,
    features: top.map((f) => ({ name: f.feature, value: String(f.value) })),
    tickets: tickets.rows,
  };
}

/**
 * Drafts one action per tool with the model and files each as an `agent` proposal. The run id is
 * the UTC day, so pressing the button twice returns the first rows. A policy refusal or a failed
 * draft is reported per tool and does not stop the others.
 */
export async function proposeForAccount(
  accountId: number,
  deps: {
    svc: ActionService;
    llm: LlmProvider;
    load: (id: number) => Promise<ProposalContext | undefined>;
    today: string;
  },
): Promise<ProposeOutcome[]> {
  const ctx = await deps.load(accountId);
  if (!ctx) throw new ActionError("unknown_account", `Account ${accountId} does not exist.`);
  const results = await proposeActions(deps.llm, deps.svc, ctx, { runId: `ui:${deps.today}` });
  return results.map((o): ProposeOutcome => {
    const kind = PROPOSAL_TOOLS[o.tool].kind;
    if (o.status === "proposed") {
      return { kind, status: o.created ? "created" : "existing", actionId: o.action.id };
    }
    if (o.status === "refused") {
      return { kind, status: "refused", message: `Policy: ${o.reasons.join(", ")}` };
    }
    return { kind, status: "failed", message: o.message };
  });
}

export const utcDay = (d = new Date()): string => d.toISOString().slice(0, 10);

export const getProposalLlm = (): LlmProvider => getLlm();
