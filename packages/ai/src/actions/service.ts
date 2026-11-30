import {
  ActionActor,
  ActionKind,
  canTransition,
  parseActionPayload,
  type ActionEvent,
  type ActionStatus,
} from "@churn/shared/action";
import {
  DEFAULT_ACTION_POLICY,
  checkActionPolicy,
  type ActionPolicyConfig,
  type PolicyViolation,
} from "@churn/shared/action-policy";
import type { Segment } from "@churn/shared/domain";
import type { Queryable } from "../embeddings/types.js";
import type { ActionProviders } from "./providers.js";

/** A `pg.Pool` satisfies this; transactions need a dedicated connection. */
export interface ActionDb extends Queryable {
  connect(): Promise<Queryable & { release(): void }>;
}

export type ActionErrorCode =
  | "invalid_input"
  | "invalid_payload"
  | "unknown_account"
  | "not_found"
  | "policy_violation"
  | "illegal_transition"
  | "reason_required";

export class ActionError extends Error {
  constructor(
    readonly code: ActionErrorCode,
    message: string,
    readonly violations: PolicyViolation[] = [],
  ) {
    super(message);
    this.name = "ActionError";
  }
}

export interface ActionRecord {
  id: number;
  accountId: number;
  kind: ActionKind;
  status: ActionStatus;
  payload: Record<string, unknown>;
  idempotencyKey: string;
  proposedBy: string;
  createdAt: Date;
  decidedAt: Date | null;
  executedAt: Date | null;
}

export interface ActionLogEntry {
  id: number;
  actionId: number;
  event: ActionEvent;
  actor: string;
  reason: string | null;
  detail: Record<string, unknown> | null;
  at: Date;
}

export interface ProposeInput {
  accountId: number;
  kind: ActionKind;
  payload: unknown;
  idempotencyKey: string;
  /** `agent` for model proposals. */
  proposedBy: string;
}

export interface ActionService {
  /** A repeated idempotency key returns the first row with `created: false`. */
  propose(input: ProposeInput): Promise<{ action: ActionRecord; created: boolean }>;
  /** Only a proposed action can be edited. Logs the payload before and after. */
  edit(id: number, payload: unknown, actor: string, reason?: string): Promise<ActionRecord>;
  /** Approves and executes. Repeating it returns the same row and does not execute again. */
  approve(id: number, actor: string): Promise<ActionRecord>;
  reject(id: number, actor: string, reason: string): Promise<ActionRecord>;
  /** Runs an approved action once. A provider failure sets the status to `failed`. */
  execute(id: number): Promise<ActionRecord>;
  get(id: number): Promise<ActionRecord | undefined>;
  log(id: number): Promise<ActionLogEntry[]>;
}

interface ActionRow {
  id: number;
  account_id: number;
  kind: ActionKind;
  status: ActionStatus;
  payload: Record<string, unknown>;
  idempotency_key: string;
  proposed_by: string;
  created_at: Date;
  decided_at: Date | null;
  executed_at: Date | null;
}

const toRecord = (r: ActionRow): ActionRecord => ({
  id: r.id,
  accountId: r.account_id,
  kind: r.kind,
  status: r.status,
  payload: r.payload,
  idempotencyKey: r.idempotency_key,
  proposedBy: r.proposed_by,
  createdAt: r.created_at,
  decidedAt: r.decided_at,
  executedAt: r.executed_at,
});

const PROPOSE_LOCK = 7_101;
const MAX_FAILURE_REASON = 300;

async function tx<T>(db: ActionDb, fn: (c: Queryable) => Promise<T>): Promise<T> {
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}

function actor(raw: string): string {
  const parsed = ActionActor.safeParse(raw);
  if (!parsed.success) throw new ActionError("invalid_input", `Invalid actor: ${raw}`);
  return parsed.data;
}

function payloadFor(kind: ActionKind, raw: unknown): Record<string, unknown> {
  try {
    return parseActionPayload(kind, raw);
  } catch {
    throw new ActionError("invalid_payload", `Payload does not match the ${kind} schema.`);
  }
}

async function appendLog(
  c: Queryable,
  actionId: number,
  event: ActionEvent,
  by: string,
  reason: string | null,
  detail: Record<string, unknown> | null,
): Promise<void> {
  await c.query(
    "INSERT INTO action_log (action_id, event, actor, reason, detail) VALUES ($1, $2, $3, $4, $5)",
    [actionId, event, by, reason, detail === null ? null : JSON.stringify(detail)],
  );
}

async function loadAccount(
  c: Queryable,
  accountId: number,
): Promise<{ segment: Segment; mrrCents: number }> {
  const { rows } = await c.query<{ segment: Segment; mrr_cents: number }>(
    "SELECT segment, mrr_cents FROM accounts WHERE id = $1",
    [accountId],
  );
  const row = rows[0];
  if (!row) throw new ActionError("unknown_account", `Account ${accountId} does not exist.`);
  return { segment: row.segment, mrrCents: row.mrr_cents };
}

async function hasOtherOpen(
  c: Queryable,
  accountId: number,
  kind: ActionKind,
  exceptId: number | null,
): Promise<boolean> {
  const { rows } = await c.query(
    `SELECT 1 FROM actions WHERE account_id = $1 AND kind = $2
       AND status IN ('proposed', 'approved') AND id IS DISTINCT FROM $3 LIMIT 1`,
    [accountId, kind, exceptId],
  );
  return rows.length > 0;
}

async function lockRow(c: Queryable, id: number): Promise<ActionRow> {
  const { rows } = await c.query<ActionRow>(
    "SELECT * FROM actions WHERE id = $1 FOR NO KEY UPDATE",
    [id],
  );
  const row = rows[0];
  if (!row) throw new ActionError("not_found", `Action ${id} does not exist.`);
  return row;
}

export function createActionService(deps: {
  db: ActionDb;
  providers: ActionProviders;
  policy?: ActionPolicyConfig;
}): ActionService {
  const { db, providers } = deps;
  const config = deps.policy ?? DEFAULT_ACTION_POLICY;

  async function enforce(
    c: Queryable,
    row: Pick<ActionRow, "account_id" | "kind">,
    payload: Record<string, unknown>,
    exceptId: number | null,
    proposalsToday?: number,
  ): Promise<void> {
    const account = await loadAccount(c, row.account_id);
    const violations = checkActionPolicy({
      kind: row.kind,
      payload: payload as never,
      account,
      hasOtherOpenAction: await hasOtherOpen(c, row.account_id, row.kind, exceptId),
      proposalsToday,
      config,
    });
    if (violations.length > 0) {
      throw new ActionError(
        "policy_violation",
        violations.map((v) => v.message).join(" "),
        violations,
      );
    }
  }

  async function runProvider(row: ActionRow): Promise<string> {
    const p = row.payload;
    const base = { actionId: row.id, accountId: row.account_id };
    switch (row.kind) {
      case "email": {
        const e = parseActionPayload("email", p);
        return (
          await providers.email.send({
            ...base,
            to: e.to_contact,
            subject: e.subject,
            body: e.body,
          })
        ).ref;
      }
      case "discount": {
        const d = parseActionPayload("discount", p);
        return (
          await providers.discount.createCode({
            ...base,
            percent: d.percent,
            months: d.months,
            ...(d.code_prefix === undefined ? {} : { codePrefix: d.code_prefix }),
          })
        ).code;
      }
      case "alert": {
        const a = parseActionPayload("alert", p);
        return (
          await providers.alert.notify({
            ...base,
            channel: a.channel,
            summary: a.summary,
            severity: a.severity,
          })
        ).ref;
      }
    }
  }

  async function execute(id: number): Promise<ActionRecord> {
    return tx(db, async (c) => {
      const row = await lockRow(c, id);
      if (row.status === "executed" || row.status === "failed") return toRecord(row);
      if (!canTransition(row.status, "executed")) {
        throw new ActionError("illegal_transition", `Action ${id} is ${row.status}, not approved.`);
      }
      try {
        const ref = await runProvider(row);
        const { rows } = await c.query<ActionRow>(
          "UPDATE actions SET status = 'executed', executed_at = now() WHERE id = $1 RETURNING *",
          [id],
        );
        await appendLog(c, id, "executed", "system", null, { ref });
        return toRecord(rows[0] as ActionRow);
      } catch (e) {
        const reason = (e instanceof Error ? e.message : String(e)).slice(0, MAX_FAILURE_REASON);
        const { rows } = await c.query<ActionRow>(
          "UPDATE actions SET status = 'failed', executed_at = now() WHERE id = $1 RETURNING *",
          [id],
        );
        await appendLog(c, id, "failed", "system", reason, null);
        return toRecord(rows[0] as ActionRow);
      }
    });
  }

  return {
    async propose(input) {
      const by = actor(input.proposedBy);
      if (!ActionKind.safeParse(input.kind).success || input.idempotencyKey.trim() === "") {
        throw new ActionError("invalid_input", "Kind or idempotency key is invalid.");
      }
      return tx(db, async (c) => {
        await c.query("SELECT pg_advisory_xact_lock($1)", [PROPOSE_LOCK]);
        const existing = await c.query<ActionRow>(
          "SELECT * FROM actions WHERE idempotency_key = $1",
          [input.idempotencyKey],
        );
        if (existing.rows[0]) return { action: toRecord(existing.rows[0]), created: false };
        const payload = payloadFor(input.kind, input.payload);
        const today = await c.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM actions
           WHERE (created_at AT TIME ZONE 'utc')::date = (now() AT TIME ZONE 'utc')::date`,
        );
        await enforce(
          c,
          { account_id: input.accountId, kind: input.kind },
          payload,
          null,
          today.rows[0]?.n ?? 0,
        );
        const { rows } = await c.query<ActionRow>(
          `INSERT INTO actions (account_id, kind, payload, idempotency_key, proposed_by)
           VALUES ($1, $2, $3, $4, $5) RETURNING *`,
          [input.accountId, input.kind, JSON.stringify(payload), input.idempotencyKey, by],
        );
        const row = rows[0] as ActionRow;
        await appendLog(c, row.id, "proposed", by, null, { payload });
        return { action: toRecord(row), created: true };
      });
    },

    async edit(id, raw, who, reason) {
      const by = actor(who);
      return tx(db, async (c) => {
        const row = await lockRow(c, id);
        if (row.status !== "proposed") {
          throw new ActionError(
            "illegal_transition",
            `Action ${id} is ${row.status}; only proposed actions can be edited.`,
          );
        }
        const payload = payloadFor(row.kind, raw);
        await enforce(c, row, payload, id);
        const { rows } = await c.query<ActionRow>(
          "UPDATE actions SET payload = $2 WHERE id = $1 RETURNING *",
          [id, JSON.stringify(payload)],
        );
        await appendLog(c, id, "edited", by, reason ?? null, {
          before: row.payload,
          after: payload,
        });
        return toRecord(rows[0] as ActionRow);
      });
    },

    async approve(id, who) {
      const by = actor(who);
      const approved = await tx(db, async (c) => {
        const row = await lockRow(c, id);
        if (["approved", "executed", "failed"].includes(row.status)) return toRecord(row);
        if (!canTransition(row.status, "approved")) {
          throw new ActionError("illegal_transition", `Action ${id} is ${row.status}.`);
        }
        await enforce(c, row, payloadFor(row.kind, row.payload), id);
        const { rows } = await c.query<ActionRow>(
          "UPDATE actions SET status = 'approved', decided_at = now() WHERE id = $1 RETURNING *",
          [id],
        );
        await appendLog(c, id, "approved", by, null, null);
        return toRecord(rows[0] as ActionRow);
      });
      return approved.status === "approved" ? execute(id) : approved;
    },

    async reject(id, who, reason) {
      const by = actor(who);
      if (reason.trim() === "")
        throw new ActionError("reason_required", "A reason is required to reject.");
      return tx(db, async (c) => {
        const row = await lockRow(c, id);
        if (row.status === "rejected") return toRecord(row);
        if (!canTransition(row.status, "rejected")) {
          throw new ActionError("illegal_transition", `Action ${id} is ${row.status}.`);
        }
        const { rows } = await c.query<ActionRow>(
          "UPDATE actions SET status = 'rejected', decided_at = now() WHERE id = $1 RETURNING *",
          [id],
        );
        await appendLog(c, id, "rejected", by, reason.trim(), null);
        return toRecord(rows[0] as ActionRow);
      });
    },

    execute,

    async get(id) {
      const { rows } = await db.query<ActionRow>("SELECT * FROM actions WHERE id = $1", [id]);
      return rows[0] ? toRecord(rows[0]) : undefined;
    },

    async log(id) {
      const { rows } = await db.query<{
        id: number;
        action_id: number;
        event: ActionEvent;
        actor: string;
        reason: string | null;
        detail: Record<string, unknown> | null;
        at: Date;
      }>("SELECT * FROM action_log WHERE action_id = $1 ORDER BY id", [id]);
      return rows.map((r) => ({
        id: r.id,
        actionId: r.action_id,
        event: r.event,
        actor: r.actor,
        reason: r.reason,
        detail: r.detail,
        at: r.at,
      }));
    },
  };
}
