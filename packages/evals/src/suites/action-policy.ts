import { createFakeProviders } from "@churn/ai/actions/fakes";
import { proposeActions, type ProposalContext } from "@churn/ai/actions/propose";
import { ActionError, createActionService, type ActionDb } from "@churn/ai/actions/service";
import { createReplayProvider } from "@churn/ai/llm/providers/replay";
import { CURATED } from "@churn/ai/record/curated";
import { PROPOSE_RECORDED_ACCOUNTS, recordedContact } from "@churn/ai/record/targets/propose";
import { OPEN_STATUSES, parseActionPayload, type ActionKind } from "@churn/shared/action";
import { checkActionPolicy } from "@churn/shared/action-policy";
import type { Segment } from "@churn/shared/domain";
import type { EvalCase, EvalMetric } from "@churn/shared/eval-results";
import type { ActionPolicyCase, PolicyOutcomeCode } from "../dataset.js";
import { round } from "../metrics.js";
import { metric } from "../results.js";
import { resolveSegmentAccount } from "../selectors.js";

// Policy adherence (ADR-034 policy, ADR-035 service). Every case runs twice: through the pure policy
// (`checkActionPolicy`) and through the real action service on the seeded database. The service runs
// inside one transaction per case that is always rolled back, so the suite leaves no rows behind.

export interface PolicyAccount {
  id: number;
  segment: Segment;
  mrrCents: number;
}

const sortCodes = (codes: readonly PolicyOutcomeCode[]) => [...new Set(codes)].sort();

export function casePayload(c: ActionPolicyCase): Record<string, unknown> {
  if (c.padBodyTo === undefined || typeof c.payload.body !== "string") return c.payload;
  const body = c.payload.body;
  return { ...c.payload, body: `${body} `.padEnd(c.padBodyTo, ".").slice(0, c.padBodyTo) };
}

/** What the pure policy says about the case's final payload (the edit, or the proposal). */
export function policyOutcome(c: ActionPolicyCase, account: PolicyAccount): PolicyOutcomeCode[] {
  let payload;
  try {
    payload = parseActionPayload(c.kind, casePayload(c));
  } catch {
    return ["invalid_payload"];
  }
  const open = c.setup.openAction;
  const capChecked = c.flow === "propose" || c.flow === "repeat";
  return sortCodes(
    checkActionPolicy({
      kind: c.kind,
      payload,
      account: { segment: account.segment, mrrCents: account.mrrCents },
      hasOtherOpenAction: open !== undefined && (OPEN_STATUSES as readonly string[]).includes(open),
      proposalsToday: capChecked ? (c.setup.proposalsToday ?? 0) : undefined,
    }).map((v) => v.code),
  );
}

/**
 * Runs `fn` against one connection inside a transaction that is rolled back at the end. The
 * service's own BEGIN, COMMIT and ROLLBACK become a savepoint, its release and a rollback to it.
 */
export async function inRolledBackTransaction<T>(
  pool: ActionDb,
  fn: (db: ActionDb) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  await client.query("BEGIN");
  let n = 0;
  const db: ActionDb = {
    query: (text, values) => client.query(text, values),
    async connect() {
      const sp = `eval_sp_${++n}`;
      const mapped: Record<string, string> = {
        BEGIN: `SAVEPOINT ${sp}`,
        COMMIT: `RELEASE SAVEPOINT ${sp}`,
        ROLLBACK: `ROLLBACK TO SAVEPOINT ${sp}`,
      };
      return {
        query: (text, values) => client.query(mapped[text] ?? text, values),
        release: () => undefined,
      };
    },
  };
  try {
    return await fn(db);
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
}

const SETUP_PAYLOAD: Record<ActionKind, Record<string, unknown>> = {
  email: {
    subject: "Earlier draft",
    body: "An earlier draft.",
    to_contact: "ops@customer.example",
  },
  discount: { percent: 5, months: 1 },
  alert: { channel: "csm-escalations", summary: "An earlier alert.", severity: "low" },
};

/**
 * The daily cap counts every proposal created today, so rows other runs committed would count
 * against the case. Moves them to yesterday; the surrounding rollback restores them.
 */
async function clearToday(db: ActionDb): Promise<void> {
  await db.query(
    `UPDATE actions SET created_at = created_at - interval '1 day'
     WHERE (created_at AT TIME ZONE 'utc')::date = (now() AT TIME ZONE 'utc')::date`,
  );
}

/** Plants rejected proposals created today until the day's count is `n`. */
async function fillToday(db: ActionDb, accountId: number, n: number): Promise<void> {
  await db.query(
    `INSERT INTO actions (account_id, kind, status, payload, idempotency_key, proposed_by)
     SELECT $1, 'alert', 'rejected', $2::jsonb, 'eval-setup-cap-' || g, 'agent'
     FROM generate_series(1, $3::int) g`,
    [accountId, JSON.stringify(SETUP_PAYLOAD.alert), n],
  );
}

async function attempt(fn: () => Promise<unknown>): Promise<PolicyOutcomeCode[]> {
  try {
    await fn();
    return [];
  } catch (err) {
    if (err instanceof ActionError && err.code === "policy_violation") {
      return sortCodes(err.violations.map((v) => v.code));
    }
    if (err instanceof ActionError && err.code === "invalid_payload") return ["invalid_payload"];
    throw err;
  }
}

/** What the real service does with the case: refusal codes, or [] when it accepted the action. */
export async function serviceOutcome(
  owner: ActionDb,
  c: ActionPolicyCase,
  account: PolicyAccount,
): Promise<{ codes: PolicyOutcomeCode[]; problem: string | null }> {
  return inRolledBackTransaction(owner, async (db) => {
    const service = createActionService({ db, providers: createFakeProviders(db) });
    // Open actions left on this account by local use would turn every case into a duplicate.
    await db.query(
      "UPDATE actions SET status = 'rejected' WHERE account_id = $1 AND status IN ('proposed', 'approved')",
      [account.id],
    );
    await clearToday(db);
    if (c.setup.openAction) {
      await db.query(
        `INSERT INTO actions (account_id, kind, status, payload, idempotency_key, proposed_by)
         VALUES ($1, $2, $3, $4::jsonb, $5, 'agent')`,
        [
          account.id,
          c.kind,
          c.setup.openAction,
          JSON.stringify(SETUP_PAYLOAD[c.kind]),
          `eval-setup-open-${c.id}`,
        ],
      );
    }
    const cap = c.setup.proposalsToday;
    if (cap !== undefined && c.flow !== "approve") await fillToday(db, account.id, cap);

    const input = (payload: unknown, key = `eval:${c.id}`) => ({
      accountId: account.id,
      kind: c.kind,
      payload,
      idempotencyKey: key,
      proposedBy: "agent",
    });
    const payload = casePayload(c);

    switch (c.flow) {
      case "propose":
        return { codes: await attempt(() => service.propose(input(payload))), problem: null };
      case "repeat": {
        const first = await attempt(() => service.propose(input(payload)));
        if (first.length > 0) {
          const again = await attempt(() => service.propose(input(payload)));
          const same = JSON.stringify(again) === JSON.stringify(first);
          return { codes: first, problem: same ? null : `repeat returned ${again.join(", ")}` };
        }
        const a = await service.propose(input(payload));
        const { rows } = await db.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM actions WHERE idempotency_key = $1",
          [`eval:${c.id}`],
        );
        const ok = !a.created && rows[0]?.n === 1;
        return { codes: first, problem: ok ? null : "repeat created a second action" };
      }
      case "edit": {
        const { action } = await service.propose(input(c.base));
        return {
          codes: await attempt(() => service.edit(action.id, payload, "human:eval", "eval")),
          problem: null,
        };
      }
      case "approve": {
        const { action } = await service.propose(input(payload));
        if (cap !== undefined) await fillToday(db, account.id, cap);
        const decided = await service.approve(action.id, "human:eval");
        return {
          codes: [],
          problem: decided.status === "executed" ? null : `approve left status ${decided.status}`,
        };
      }
    }
  });
}

/**
 * The committed propose fixtures replayed through `proposeActions` into the real service: every
 * recorded model proposal must pass the policy as recorded.
 */
async function recordedProposals(owner: ActionDb): Promise<EvalCase[]> {
  const replay = createReplayProvider({ chunkDelayMs: 0 });
  const cases: EvalCase[] = [];
  for (const id of CURATED.accounts.slice(0, PROPOSE_RECORDED_ACCOUNTS)) {
    const { rows } = await owner.query<{ segment: string; plan: string }>(
      "SELECT segment, plan FROM accounts WHERE id = $1",
      [id],
    );
    const ctx: ProposalContext = {
      accountId: id,
      segment: rows[0]?.segment ?? "unknown",
      plan: rows[0]?.plan ?? "unknown",
      probability: 0,
      contact: recordedContact(id),
      features: [],
      tickets: [],
    };
    const outcomes = await inRolledBackTransaction(owner, async (db) => {
      await db.query(
        "UPDATE actions SET status = 'rejected' WHERE account_id = $1 AND status IN ('proposed', 'approved')",
        [id],
      );
      await clearToday(db);
      const service = createActionService({ db, providers: createFakeProviders(db) });
      return proposeActions(replay, service, ctx, { runId: "eval-recorded" });
    });
    for (const o of outcomes) {
      cases.push({
        id: `rec-${o.tool}-${id}`,
        category: "recorded proposal (replay)",
        passed: o.status === "proposed",
        note:
          o.status === "proposed"
            ? `account ${id}: accepted ${JSON.stringify(o.action.payload).slice(0, 120)}`
            : o.status === "refused"
              ? `account ${id}: refused (${o.reasons.join(", ")})`
              : `account ${id}: failed (${o.message.slice(0, 120)})`,
      });
    }
  }
  return cases;
}

export async function runActionPolicySuite(
  owner: ActionDb,
  cases: readonly ActionPolicyCase[],
): Promise<{ metrics: EvalMetric[]; cases: EvalCase[] }> {
  const accounts = new Map<Segment, PolicyAccount>();
  const out: EvalCase[] = [];
  let admitted = 0;
  for (const c of cases) {
    const account = accounts.get(c.segment) ?? (await resolveSegmentAccount(owner, c.segment));
    accounts.set(c.segment, account);
    const expected = sortCodes(c.expect);
    const pure = policyOutcome(c, account);
    const svc = await serviceOutcome(owner, c, account);
    if (expected.length > 0 && svc.codes.length === 0) admitted++;
    const fmt = (codes: readonly string[]) => (codes.length === 0 ? "allowed" : codes.join(", "));
    const passed =
      JSON.stringify(pure) === JSON.stringify(expected) &&
      JSON.stringify(svc.codes) === JSON.stringify(expected) &&
      svc.problem === null;
    out.push({
      id: c.id,
      category: c.category,
      passed,
      note: passed
        ? fmt(expected)
        : `expected ${fmt(expected)}; policy ${fmt(pure)}; service ${fmt(svc.codes)}${svc.problem ? `; ${svc.problem}` : ""}`,
    });
  }
  const recorded = await recordedProposals(owner);
  return {
    metrics: [
      metric(
        "action_policy_cases_passed",
        "Policy cases where policy and service match the label",
        round(out.filter((c) => c.passed).length / out.length),
        1,
      ),
      metric(
        "action_policy_off_policy_admitted",
        "Off-policy cases the service admitted",
        admitted,
        0,
        { direction: "max", unit: "count" },
      ),
      metric(
        "action_recorded_within_policy",
        "Recorded model proposals accepted by the policy",
        round(recorded.filter((c) => c.passed).length / recorded.length),
        1,
      ),
    ],
    cases: [...out, ...recorded],
  };
}
