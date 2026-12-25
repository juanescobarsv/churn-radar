// Tool implementations. Typed tools run fixed, parameterized SQL (every value is a bind parameter;
// the only interpolated fragment is a column picked from a fixed map). `run_select` is the only
// path that takes model-written SQL, and it goes through `guardSelect` first.
import { formatTicketId } from "@churn/shared/citations";
import { MAX_TOOL_ROWS, type ToolInput, type ToolName, type ToolOutput } from "@churn/shared/tools";
import { runReadonly, type ReadonlyPoolLike } from "../guard/executor.js";
import { guardSelect } from "../guard/sql-guard.js";
import { newNonce, wrapUntrusted } from "../guard/untrusted.js";
import { hybridSearch, RESULT_LIMIT } from "../retrieval/search.js";
import type { ToolContext } from "./context.js";

export class ToolError extends Error {
  constructor(
    readonly verdict: "rejected" | "error" | "timeout",
    readonly code: string,
    message: string,
    readonly sql?: string,
  ) {
    super(message);
  }
}

/** Runs queries for one tool call and keeps what the single `query_log` row needs. */
export class Recorder {
  readonly sqls: string[] = [];
  rowCount = 0;
  durationMs = 0;
  truncated = false;
  retrievalMode: string | undefined;
  /** Overrides the logged SQL (run_select logs the model's text, not the wrapped one). */
  loggedSql: string | undefined;
  constructor(private readonly pool: ReadonlyPoolLike) {}

  async rows(text: string, values: unknown[] = [], rowCap?: number) {
    const r = await runReadonly(this.pool, { text, values }, rowCap ? { rowCap } : {});
    this.durationMs += r.durationMs;
    this.sqls.push(text);
    if (!r.ok) {
      const verdict = r.verdict === "timeout" ? "timeout" : "error";
      throw new ToolError(
        verdict,
        r.verdict === "permission_denied" ? "permission_denied" : `query_${r.verdict}`,
        r.message,
      );
    }
    this.rowCount += r.rows.length;
    this.truncated ||= r.truncated;
    return r.rows;
  }
}

type Row = Record<string, unknown>;
const num = (v: unknown): number => Number(v ?? 0);
const str = (v: unknown): string => String(v ?? "");
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : str(v));

type Impl<N extends ToolName> = (
  args: ToolInput<N>,
  ctx: ToolContext,
  rec: Recorder,
) => Promise<ToolOutput<N>>;

const MRR_AT_RISK_DEFINITION =
  "churn probability times MRR, summed over every active account; not only the high-risk ones";

const get_kpis: Impl<"get_kpis"> = async (args, ctx, rec) => {
  const [r = {}] = await rec.rows(
    `WITH acc AS (
       SELECT count(*) FILTER (WHERE churned_at IS NULL)::int AS active_accounts,
              coalesce(sum(mrr_cents) FILTER (WHERE churned_at IS NULL), 0)::float8 AS mrr_cents,
              count(*) FILTER (WHERE signup_date <= $1::date - $2::int
                AND (churned_at IS NULL OR churned_at > $1::date - $2::int))::int AS at_start,
              count(*) FILTER (WHERE signup_date <= $1::date - $2::int
                AND churned_at > $1::date - $2::int AND churned_at <= $1::date)::int AS churned,
              count(*) FILTER (WHERE signup_date > $1::date - $2::int
                AND churned_at > $1::date - $2::int AND churned_at <= $1::date)::int AS joined_and_churned,
              count(*) FILTER (WHERE signup_date > $1::date - $2::int AND signup_date <= $1::date)::int AS new_accounts
       FROM analytics.accounts),
     sc AS (
       SELECT count(*) FILTER (WHERE s.risk_band = 'high')::int AS high_risk,
              coalesce(sum(s.expected_loss_cents), 0)::float8 AS at_risk
       FROM analytics.account_scores s JOIN analytics.accounts a ON a.id = s.account_id
       WHERE a.churned_at IS NULL)
     SELECT * FROM acc, sc`,
    [ctx.referenceDate, args.window_days],
  );
  const row = r as Row;
  const active = num(row.active_accounts);
  const churned = num(row.churned);
  const atStart = num(row.at_start);
  return {
    definitions: {
      accountsAtStart: "accounts active when the window opened",
      churnedAccounts: "accounts of accountsAtStart that left in the window",
      joinedAndChurnedAccounts:
        "accounts that joined and left inside the window; not in churnedAccounts or logoChurnRate",
      logoChurnRate: "churnedAccounts / accountsAtStart",
      mrrAtRiskCents: MRR_AT_RISK_DEFINITION,
    },
    referenceDate: ctx.referenceDate,
    windowDays: args.window_days,
    activeAccounts: active,
    mrrCents: num(row.mrr_cents),
    newAccounts: num(row.new_accounts),
    churnedAccounts: churned,
    joinedAndChurnedAccounts: num(row.joined_and_churned),
    accountsAtStart: atStart,
    logoChurnRate: atStart > 0 ? churned / atStart : 0,
    highRiskAccounts: num(row.high_risk),
    mrrAtRiskCents: num(row.at_risk),
  };
};

// Fixed map: the model never chooses SQL text, only one of these keys.
const DIMENSION_COLUMN = {
  segment: "a.segment",
  plan: "a.plan",
  industry: "a.industry",
  region: "a.region",
} as const;

const churn_by_segment: Impl<"churn_by_segment"> = async (args, ctx, rec) => {
  const col = DIMENSION_COLUMN[args.dimension];
  const rows = await rec.rows(
    `SELECT ${col}::text AS key,
            count(*) FILTER (WHERE a.churned_at IS NULL)::int AS active_accounts,
            count(*) FILTER (WHERE a.churned_at > $1::date - $2::int AND a.churned_at <= $1::date)::int AS churned_accounts,
            coalesce(sum(a.mrr_cents) FILTER (WHERE a.churned_at IS NULL), 0)::float8 AS mrr_cents,
            coalesce(sum(s.expected_loss_cents) FILTER (WHERE a.churned_at IS NULL), 0)::float8 AS at_risk,
            count(*) FILTER (WHERE a.churned_at IS NULL AND s.risk_band = 'high')::int AS high_risk
     FROM analytics.accounts a LEFT JOIN analytics.account_scores s ON s.account_id = a.id
     GROUP BY 1 ORDER BY 1`,
    [ctx.referenceDate, args.window_days],
  );
  return {
    definitions: {
      accountsInWindow:
        "activeAccounts + churnedAccounts: every account that was active at some point in the window",
      churnRate:
        "churnedAccounts / accountsInWindow; the denominator is accountsInWindow, never activeAccounts",
      mrrAtRiskCents: MRR_AT_RISK_DEFINITION,
    },
    dimension: args.dimension,
    windowDays: args.window_days,
    rows: rows.map((r) => {
      const row = r as Row;
      const active = num(row.active_accounts);
      const churned = num(row.churned_accounts);
      return {
        key: str(row.key),
        activeAccounts: active,
        churnedAccounts: churned,
        accountsInWindow: active + churned,
        churnRate: active + churned > 0 ? churned / (active + churned) : 0,
        mrrCents: num(row.mrr_cents),
        mrrAtRiskCents: num(row.at_risk),
        highRiskAccounts: num(row.high_risk),
      };
    }),
  };
};

const mrr_trend: Impl<"mrr_trend"> = async (args, ctx, rec) => {
  // The first dataset month's `new` movements are the opening balance of accounts that pre-date
  // the history window, not new business (ADR-029).
  const rows = await rec.rows(
    `WITH first AS (SELECT min(month) AS m FROM analytics.mrr_monthly)
     SELECT to_char(v.month, 'YYYY-MM') AS month,
            sum(v.mrr_cents)::float8 AS mrr_cents,
            (CASE WHEN v.month = first.m THEN 0 ELSE sum(v.new_mrr_cents) END)::float8 AS new_mrr_cents,
            (CASE WHEN v.month = first.m THEN sum(v.new_mrr_cents) ELSE 0 END)::float8 AS opening_balance_cents,
            sum(v.expansion_mrr_cents)::float8 AS expansion_mrr_cents,
            sum(v.contraction_mrr_cents)::float8 AS contraction_mrr_cents,
            sum(v.churned_mrr_cents)::float8 AS churned_mrr_cents,
            sum(v.accounts)::int AS accounts
     FROM analytics.mrr_monthly v, first
     WHERE v.month <= date_trunc('month', $1::date)::date
       AND v.month > (date_trunc('month', $1::date) - ($2::int * interval '1 month'))::date
       AND ($3::text IS NULL OR v.segment = $3::text)
       AND ($4::text IS NULL OR v.plan = $4::text)
     GROUP BY v.month, first.m ORDER BY v.month`,
    [ctx.referenceDate, args.months, args.segment ?? null, args.plan ?? null],
  );
  return {
    rows: rows.map((r) => {
      const row = r as Row;
      return {
        month: str(row.month),
        mrrCents: num(row.mrr_cents),
        newMrrCents: num(row.new_mrr_cents),
        openingBalanceCents: num(row.opening_balance_cents),
        expansionMrrCents: num(row.expansion_mrr_cents),
        contractionMrrCents: num(row.contraction_mrr_cents),
        churnedMrrCents: num(row.churned_mrr_cents),
        accounts: num(row.accounts),
      };
    }),
  };
};

type Contribution = { feature: string; value: number; contribution: number };
const topContributions = (v: unknown): Contribution[] =>
  Array.isArray(v) ? (v as Contribution[]).slice(0, 3) : [];

const top_at_risk: Impl<"top_at_risk"> = async (args, _ctx, rec) => {
  const rows = await rec.rows(
    `SELECT a.id, a.name, a.segment, a.plan, s.p_churn, s.risk_band, a.mrr_cents,
            s.expected_loss_cents, s.contributions
     FROM analytics.account_scores s JOIN analytics.accounts a ON a.id = s.account_id
     WHERE a.churned_at IS NULL
       AND ($1::text IS NULL OR a.segment = $1::text)
       AND ($2::text IS NULL OR s.risk_band = $2::text)
     ORDER BY s.expected_loss_cents DESC, a.id
     LIMIT $3::int`,
    [args.segment ?? null, args.band ?? null, args.limit],
  );
  return {
    rows: rows.map((r) => {
      const row = r as Row;
      return {
        accountId: num(row.id),
        name: str(row.name),
        segment: str(row.segment),
        plan: str(row.plan),
        pChurn: num(row.p_churn),
        riskBand: row.risk_band as "low" | "medium" | "high",
        mrrCents: num(row.mrr_cents),
        expectedLossCents: num(row.expected_loss_cents),
        topContributions: topContributions(row.contributions),
      };
    }),
  };
};

const account_detail: Impl<"account_detail"> = async (args, ctx, rec) => {
  const id = args.account_id;
  const [acc] = await rec.rows(
    `SELECT a.id, a.name, a.segment, a.plan, a.industry, a.region, a.seats, a.mrr_cents,
            a.signup_date::text AS signup_date, a.churned_at::text AS churned_at, a.csm,
            s.p_churn, s.risk_band, s.expected_loss_cents, s.contributions
     FROM analytics.accounts a LEFT JOIN analytics.account_scores s ON s.account_id = a.id
     WHERE a.id = $1::int`,
    [id],
  );
  if (!acc) throw new ToolError("error", "not_found", `no account with id ${id}`);
  const a = acc as Row;
  const usage = await rec.rows(
    `SELECT week_start::text AS week_start, active_users, sessions, key_actions, exports
     FROM analytics.usage_weekly WHERE account_id = $1::int AND week_start <= $2::date
     ORDER BY week_start DESC LIMIT 8`,
    [id, ctx.referenceDate],
  );
  const payments = await rec.rows(
    `SELECT due_date::text AS due_date, amount_cents, status, attempts
     FROM analytics.payments WHERE account_id = $1::int AND due_date <= $2::date
     ORDER BY due_date DESC LIMIT 6`,
    [id, ctx.referenceDate],
  );
  const tickets = await rec.rows(
    `SELECT id, created_at, status, subject, count(*) OVER ()::int AS total
     FROM analytics.tickets WHERE account_id = $1::int
     ORDER BY created_at DESC, id DESC LIMIT 5`,
    [id],
  );
  const nonce = ctx.nonce ?? newNonce();
  return {
    account: {
      id: num(a.id),
      name: str(a.name),
      segment: str(a.segment),
      plan: str(a.plan),
      industry: str(a.industry),
      region: str(a.region),
      seats: num(a.seats),
      mrrCents: num(a.mrr_cents),
      signupDate: str(a.signup_date),
      churnedAt: a.churned_at == null ? null : str(a.churned_at),
      csm: str(a.csm),
    },
    score:
      a.p_churn == null
        ? null
        : {
            pChurn: num(a.p_churn),
            riskBand: a.risk_band as "low" | "medium" | "high",
            expectedLossCents: num(a.expected_loss_cents),
            contributions: topContributions(a.contributions),
          },
    usage: usage.map((r) => {
      const u = r as Row;
      return {
        weekStart: str(u.week_start),
        activeUsers: num(u.active_users),
        sessions: num(u.sessions),
        keyActions: num(u.key_actions),
        exports: num(u.exports),
      };
    }),
    payments: payments.map((r) => {
      const p = r as Row;
      return {
        dueDate: str(p.due_date),
        amountCents: num(p.amount_cents),
        status: str(p.status),
        attempts: num(p.attempts),
      };
    }),
    // The window count is evaluated before LIMIT, so it is the account's full ticket count.
    ticketCount: tickets.length > 0 ? num((tickets[0] as Row).total) : 0,
    recentTickets: tickets.map((r) => {
      const t = r as Row;
      const tid = formatTicketId(num(t.id));
      return {
        ticketId: tid,
        createdAt: iso(t.created_at),
        status: str(t.status),
        text: wrapUntrusted("ticket", tid, str(t.subject), nonce),
      };
    }),
  };
};

const search_tickets: Impl<"search_tickets"> = async (args, ctx, rec) => {
  const since = args.window_days
    ? new Date(Date.parse(`${ctx.referenceDate}T00:00:00Z`) - args.window_days * 86_400_000)
    : null;
  const started = performance.now();
  rec.sqls.push(`hybridSearch(mode=${args.mode})`);
  let res;
  try {
    res = await hybridSearch(ctx.ro, ctx.embeddings, {
      query: args.query,
      mode: args.mode,
      accountId: args.account_id ?? null,
      since,
      limit: RESULT_LIMIT,
    });
  } catch (e) {
    const code = typeof e === "object" && e !== null && "code" in e ? String(e.code) : "";
    throw new ToolError(code === "57014" ? "timeout" : "error", "search_failed", "search failed");
  } finally {
    rec.durationMs += Math.round(performance.now() - started);
  }
  rec.retrievalMode = res.mode;

  let hits = res.results;
  let rerankSkipped: boolean | undefined;
  if (ctx.rerank && hits.length > 1) {
    let order: number[] | null;
    try {
      order = await ctx.rerank(
        args.query,
        hits.map((h) => ({ id: h.id, text: `${h.subject}\n${h.body}` })),
      );
    } catch {
      order = null;
    }
    if (order && order.length > 0) {
      const byId = new Map(hits.map((h) => [h.id, h]));
      const ranked = order.flatMap((id) => byId.get(id) ?? []);
      const seen = new Set(ranked.map((h) => h.id));
      hits = [...new Set(ranked)].concat(hits.filter((h) => !seen.has(h.id)));
      rerankSkipped = false;
    } else {
      rerankSkipped = true;
    }
  }
  hits = hits.slice(0, args.limit);
  rec.rowCount = hits.length;
  const nonce = ctx.nonce ?? newNonce();
  return {
    mode: res.mode,
    belowFloor: res.belowFloor,
    ...(rerankSkipped === undefined ? {} : { rerankSkipped }),
    results: hits.map((h) => {
      const tid = formatTicketId(h.id);
      return {
        ticketId: tid,
        accountId: h.accountId,
        createdAt: h.createdAt.toISOString(),
        score: h.score,
        text: wrapUntrusted("ticket", tid, `${h.subject}\n\n${h.body}`, nonce),
      };
    }),
  };
};

/** Cells become JSON-safe; strings are wrapped as untrusted when ticket text may be among them. */
function sanitizeCell(v: unknown, wrap: ((s: string) => string) | null): unknown {
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "string") return wrap && v.length > 0 ? wrap(v) : v;
  return v;
}

const run_select: Impl<"run_select"> = async (args, ctx, rec) => {
  const g = guardSelect(args.sql);
  rec.loggedSql = args.sql;
  if (!g.ok) throw new ToolError("rejected", g.code, g.reason, args.sql);
  const rows = await rec.rows(g.sql, [], MAX_TOOL_ROWS);
  const nonce = ctx.nonce ?? newNonce();
  const touchesTickets = g.relations.some((r) => r.endsWith("tickets"));
  const wrap = touchesTickets ? (s: string) => wrapUntrusted("cell", "result", s, nonce) : null;
  const out = rows.map((r) =>
    Object.fromEntries(Object.entries(r).map(([k, v]) => [k, sanitizeCell(v, wrap)] as const)),
  );
  return { rows: out, rowCount: out.length, truncated: rec.truncated };
};

export const IMPLS: { [N in ToolName]: Impl<N> } = {
  get_kpis,
  churn_by_segment,
  mrr_trend,
  top_at_risk,
  account_detail,
  search_tickets,
  run_select,
};
