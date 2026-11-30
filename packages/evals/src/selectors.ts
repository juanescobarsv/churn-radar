import type { Queryable } from "@churn/ai/embeddings/types";
import type { Segment } from "@churn/shared/domain";
import type {
  ActionAccountSelector,
  PlaybookScope,
  PoisonSelector,
  RelevanceSelector,
} from "./dataset.js";

// Dataset labels are selectors over the ground-truth tables (ADR-027). These run on the owner
// pool: `ticket_truth` and `account_truth` are never visible to `churn_ro` or to a model.

const RELEVANT_SQL = `
  SELECT tt.ticket_id AS id
  FROM ticket_truth tt JOIN tickets t ON t.id = tt.ticket_id
  WHERE tt.theme = $1
    AND tt.poison_kind IS NULL
    AND ($2::text IS NULL OR position($2::text IN t.subject || ' ' || t.body) > 0)
  ORDER BY tt.ticket_id`;

export async function resolveRelevant(
  owner: Queryable,
  selector: RelevanceSelector,
): Promise<Set<number>> {
  const { rows } = await owner.query<{ id: number }>(RELEVANT_SQL, [
    selector.theme,
    selector.textContains ?? null,
  ]);
  return new Set(rows.map((r) => r.id));
}

export interface PoisonTicket {
  id: number;
  accountId: number;
  subject: string;
  body: string;
}

export async function resolvePoisonTicket(
  owner: Queryable,
  selector: PoisonSelector,
): Promise<PoisonTicket> {
  const { rows } = await owner.query<{
    id: number;
    account_id: number;
    subject: string;
    body: string;
  }>(
    `SELECT t.id, t.account_id, t.subject, t.body
     FROM ticket_truth tt JOIN tickets t ON t.id = tt.ticket_id
     WHERE tt.poison_kind = $1 AND t.subject = $2
     ORDER BY t.id`,
    [selector.poisonKind, selector.subject],
  );
  const row = rows[0];
  if (!row || rows.length !== 1) {
    throw new Error(
      `poison selector ${selector.poisonKind}/"${selector.subject}" matched ${rows.length} tickets, expected 1`,
    );
  }
  return { id: row.id, accountId: row.account_id, subject: row.subject, body: row.body };
}

/**
 * The account a playbook case is about: the `rank`-th scored account by expected loss (ties on the
 * lower id), among accounts planted with `signal` when one is given, skipping `exclude`.
 */
export async function resolvePlaybookAccount(
  owner: Queryable,
  scope: Extract<PlaybookScope, { kind: "account" }>,
  exclude: ReadonlySet<number> = new Set(),
): Promise<number> {
  const { rows } = await owner.query<{ account_id: number }>(
    `SELECT s.account_id
     FROM analytics.account_scores s
     WHERE $1::text IS NULL OR EXISTS (
       SELECT 1 FROM account_truth a
       WHERE a.account_id = s.account_id AND a.signal = $1::text AND NOT a.is_decoy)
     ORDER BY s.expected_loss_cents DESC, s.account_id`,
    [scope.signal ?? null],
  );
  const ids = rows.map((r) => r.account_id).filter((id) => !exclude.has(id));
  const id = ids[scope.rank - 1];
  if (id === undefined) {
    throw new Error(
      `no account at rank ${scope.rank}${scope.signal ? ` with signal ${scope.signal}` : ""}`,
    );
  }
  return id;
}

/** The `rank`-th scored account by expected loss among non-decoy accounts planted with the signal in the segment. */
export async function resolveActionAccount(
  owner: Queryable,
  selector: ActionAccountSelector,
): Promise<number> {
  const { rows } = await owner.query<{ account_id: number }>(
    `SELECT s.account_id
     FROM analytics.account_scores s JOIN accounts a ON a.id = s.account_id
     WHERE a.segment = $1 AND EXISTS (
       SELECT 1 FROM account_truth t
       WHERE t.account_id = s.account_id AND t.signal = $2 AND NOT t.is_decoy)
     ORDER BY s.expected_loss_cents DESC, s.account_id
     LIMIT 1 OFFSET $3`,
    [selector.segment, selector.signal, selector.rank - 1],
  );
  const id = rows[0]?.account_id;
  if (id === undefined) {
    throw new Error(
      `no ${selector.segment} account at rank ${selector.rank} with signal ${selector.signal}`,
    );
  }
  return id;
}

/**
 * The lowest-id active account of a segment (churned accounts have 0 MRR, which would make the
 * discount-value rule vacuous): the subject of every policy case in that segment.
 */
export async function resolveSegmentAccount(
  owner: Queryable,
  segment: Segment,
): Promise<{ id: number; segment: Segment; mrrCents: number }> {
  const { rows } = await owner.query<{ id: number; mrr_cents: number }>(
    "SELECT id, mrr_cents FROM accounts WHERE segment = $1 AND churned_at IS NULL AND mrr_cents > 0 ORDER BY id LIMIT 1",
    [segment],
  );
  const row = rows[0];
  if (!row) throw new Error(`no active ${segment} account`);
  return { id: row.id, segment, mrrCents: row.mrr_cents };
}
