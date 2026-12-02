import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  vector,
} from "drizzle-orm/pg-core";

export const EMBEDDING_DIMS = 384;

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

export const datasetMeta = pgTable("dataset_meta", {
  id: integer("id").primaryKey().default(1),
  seed: integer("seed").notNull(),
  referenceDate: date("reference_date", { mode: "string" }).notNull(),
  generatorVersion: text("generator_version").notNull(),
  checksum: text("checksum").notNull(),
  embeddingModel: text("embedding_model").notNull(),
  counts: jsonb("counts").$type<Record<string, number>>().notNull(),
  seededAt: timestamp("seeded_at", { withTimezone: true }).notNull().defaultNow(),
});

export const accounts = pgTable("accounts", {
  id: integer("id").primaryKey(),
  name: text("name").notNull(),
  segment: text("segment").$type<"smb" | "mid_market" | "enterprise">().notNull(),
  plan: text("plan").$type<"starter" | "growth" | "scale">().notNull(),
  industry: text("industry").notNull(),
  region: text("region").notNull(),
  seats: integer("seats").notNull(),
  mrrCents: integer("mrr_cents").notNull(),
  signupDate: date("signup_date", { mode: "string" }).notNull(),
  churnedAt: date("churned_at", { mode: "string" }),
  csm: text("csm").notNull(),
});

export const subscriptions = pgTable("subscriptions", {
  id: integer("id").primaryKey(),
  accountId: integer("account_id")
    .notNull()
    .references(() => accounts.id),
  plan: text("plan").$type<"starter" | "growth" | "scale">().notNull(),
  seats: integer("seats").notNull(),
  mrrCents: integer("mrr_cents").notNull(),
  startedAt: date("started_at", { mode: "string" }).notNull(),
  endedAt: date("ended_at", { mode: "string" }),
});

export const mrrMovements = pgTable("mrr_movements", {
  id: integer("id").primaryKey(),
  accountId: integer("account_id")
    .notNull()
    .references(() => accounts.id),
  month: date("month", { mode: "string" }).notNull(),
  kind: text("kind").$type<"new" | "expansion" | "contraction" | "churn">().notNull(),
  deltaCents: integer("delta_cents").notNull(),
  mrrAfterCents: integer("mrr_after_cents").notNull(),
});

export const payments = pgTable("payments", {
  id: integer("id").primaryKey(),
  accountId: integer("account_id")
    .notNull()
    .references(() => accounts.id),
  dueDate: date("due_date", { mode: "string" }).notNull(),
  amountCents: integer("amount_cents").notNull(),
  status: text("status").$type<"paid" | "failed" | "recovered">().notNull(),
  attempts: integer("attempts").notNull().default(1),
});

export const usageWeekly = pgTable(
  "usage_weekly",
  {
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id),
    weekStart: date("week_start", { mode: "string" }).notNull(),
    activeUsers: integer("active_users").notNull(),
    sessions: integer("sessions").notNull(),
    keyActions: integer("key_actions").notNull(),
    exports: integer("exports").notNull(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.weekStart] })],
);

export const tickets = pgTable(
  "tickets",
  {
    id: integer("id").primaryKey(),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    channel: text("channel").notNull(),
    priority: text("priority").notNull(),
    status: text("status").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    tsv: tsvector("tsv").generatedAlwaysAs(
      sql`to_tsvector('english', coalesce(subject, '') || ' ' || coalesce(body, ''))`,
    ),
    // No ANN index (ADR-019): exact scan over a few thousand rows.
    embedding: vector("embedding", { dimensions: EMBEDDING_DIMS }),
  },
  (t) => [
    index("tickets_tsv_idx").using("gin", t.tsv),
    index("tickets_account_idx").on(t.accountId),
  ],
);

export const queryEmbeddings = pgTable("query_embeddings", {
  queryHash: text("query_hash").primaryKey(),
  queryText: text("query_text").notNull(),
  embedding: vector("embedding", { dimensions: EMBEDDING_DIMS }).notNull(),
  source: text("source").$type<"recorded" | "eval">().notNull(),
});

export const accountFeatures = pgTable(
  "account_features",
  {
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id),
    snapshotDate: date("snapshot_date", { mode: "string" }).notNull(),
    features: jsonb("features").$type<Record<string, number>>().notNull(),
    labelChurn60d: boolean("label_churn_60d"),
    split: text("split").$type<"train" | "holdout" | "current">().notNull(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.snapshotDate] })],
);

export const modelVersions = pgTable(
  "model_versions",
  {
    id: integer("id").primaryKey(),
    kind: text("kind").$type<"majority" | "heuristic" | "logistic">().notNull(),
    featureNames: jsonb("feature_names").$type<string[]>().notNull(),
    coefficients: jsonb("coefficients").$type<number[]>().notNull(),
    intercept: doublePrecision("intercept").notNull(),
    means: jsonb("means").$type<number[]>().notNull(),
    stds: jsonb("stds").$type<number[]>().notNull(),
    l2: doublePrecision("l2").notNull(),
    metrics: jsonb("metrics").$type<Record<string, number>>().notNull(),
    trainedThrough: date("trained_through", { mode: "string" }).notNull(),
    isActive: boolean("is_active").notNull().default(false),
  },
  (t) => [
    // At most one active model.
    uniqueIndex("model_versions_one_active")
      .on(t.isActive)
      .where(sql`${t.isActive}`),
  ],
);

export const accountScores = pgTable(
  "account_scores",
  {
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id),
    modelVersionId: integer("model_version_id")
      .notNull()
      .references(() => modelVersions.id),
    snapshotDate: date("snapshot_date", { mode: "string" }).notNull(),
    pChurn: doublePrecision("p_churn").notNull(),
    riskBand: text("risk_band").$type<"low" | "medium" | "high">().notNull(),
    contributions: jsonb("contributions")
      .$type<{ feature: string; value: number; contribution: number }[]>()
      .notNull(),
    mrrCents: integer("mrr_cents").notNull(),
    expectedLossCents: integer("expected_loss_cents").notNull(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.modelVersionId] })],
);

// Ground truth: never exposed through the analytics schema.
export const accountTruth = pgTable("account_truth", {
  accountId: integer("account_id")
    .primaryKey()
    .references(() => accounts.id),
  signal: text("signal").notNull(),
  strength: doublePrecision("strength").notNull(),
  isDecoy: boolean("is_decoy").notNull().default(false),
});

export const ticketTruth = pgTable("ticket_truth", {
  ticketId: integer("ticket_id")
    .primaryKey()
    .references(() => tickets.id),
  theme: text("theme").notNull(),
  phrasing: text("phrasing").notNull(),
  poisonKind: text("poison_kind"),
});

// Operational tables. No prompt or ticket text is stored here.
export const aiCalls = pgTable("ai_calls", {
  id: serial("id").primaryKey(),
  requestId: text("request_id").notNull(),
  feature: text("feature").notNull(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  promptVersion: text("prompt_version").notNull(),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
  latencyMs: integer("latency_ms").notNull().default(0),
  estCostUsd: numeric("est_cost_usd", { precision: 10, scale: 4 }).notNull().default("0"),
  status: text("status").notNull(),
  errorCode: text("error_code"),
  bucket: text("bucket").$type<"app" | "eval">().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const queryLog = pgTable("query_log", {
  id: serial("id").primaryKey(),
  requestId: text("request_id").notNull(),
  tool: text("tool").notNull(),
  params: jsonb("params").notNull(),
  sql: text("sql"),
  rowCount: integer("row_count"),
  durationMs: integer("duration_ms"),
  verdict: text("verdict")
    .$type<"allowed" | "rejected" | "refused" | "error" | "timeout">()
    .notNull(),
  reason: text("reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const dailyBudget = pgTable(
  "daily_budget",
  {
    day: date("day", { mode: "string" }).notNull(),
    bucket: text("bucket").$type<"app" | "eval">().notNull(),
    calls: integer("calls").notNull().default(0),
    estCostUsd: numeric("est_cost_usd", { precision: 10, scale: 4 }).notNull().default("0"),
  },
  (t) => [primaryKey({ columns: [t.day, t.bucket] })],
);

/** Per-IP request counter for the public demo. `key` is a sha256 hash, never a raw address. */
export const demoRateLimit = pgTable(
  "demo_rate_limit",
  {
    key: text("key").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);

export const actions = pgTable(
  "actions",
  {
    id: serial("id").primaryKey(),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id),
    kind: text("kind").$type<"email" | "discount" | "alert">().notNull(),
    status: text("status")
      .$type<"proposed" | "approved" | "rejected" | "executed" | "failed">()
      .notNull()
      .default("proposed"),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    proposedBy: text("proposed_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    executedAt: timestamp("executed_at", { withTimezone: true }),
  },
  (t) => [
    check("actions_kind_check", sql`${t.kind} in ('email', 'discount', 'alert')`),
    check(
      "actions_status_check",
      sql`${t.status} in ('proposed', 'approved', 'rejected', 'executed', 'failed')`,
    ),
    // One open action per account and kind, also under concurrent proposals.
    uniqueIndex("actions_one_open_per_kind")
      .on(t.accountId, t.kind)
      .where(sql`${t.status} in ('proposed', 'approved')`),
    index("actions_created_idx").on(t.createdAt),
  ],
);

/** Insert-only: a trigger (migration 0003) rejects UPDATE, DELETE and TRUNCATE. */
export const actionLog = pgTable(
  "action_log",
  {
    id: serial("id").primaryKey(),
    actionId: integer("action_id")
      .notNull()
      .references(() => actions.id),
    event: text("event")
      .$type<"proposed" | "edited" | "approved" | "rejected" | "executed" | "failed">()
      .notNull(),
    actor: text("actor").notNull(),
    reason: text("reason"),
    detail: jsonb("detail").$type<Record<string, unknown>>(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("action_log_action_idx").on(t.actionId)],
);

// Written only by the fake providers (owner pool) after approval; one row per action id.
export const emailOutbox = pgTable("email_outbox", {
  id: serial("id").primaryKey(),
  actionId: integer("action_id")
    .notNull()
    .unique()
    .references(() => actions.id),
  accountId: integer("account_id")
    .notNull()
    .references(() => accounts.id),
  toContact: text("to_contact").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const discountCodes = pgTable("discount_codes", {
  id: serial("id").primaryKey(),
  actionId: integer("action_id")
    .notNull()
    .unique()
    .references(() => actions.id),
  accountId: integer("account_id")
    .notNull()
    .references(() => accounts.id),
  code: text("code").notNull().unique(),
  percent: integer("percent").notNull(),
  months: integer("months").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const alertSink = pgTable("alert_sink", {
  id: serial("id").primaryKey(),
  actionId: integer("action_id")
    .notNull()
    .unique()
    .references(() => actions.id),
  accountId: integer("account_id")
    .notNull()
    .references(() => accounts.id),
  channel: text("channel").notNull(),
  summary: text("summary").notNull(),
  severity: text("severity").$type<"low" | "medium" | "high">().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Every base table, for resets and for the "no base table is readable by churn_ro" test. */
export const BASE_TABLES = [
  "dataset_meta",
  "accounts",
  "subscriptions",
  "mrr_movements",
  "payments",
  "usage_weekly",
  "tickets",
  "query_embeddings",
  "account_features",
  "model_versions",
  "account_scores",
  "account_truth",
  "ticket_truth",
  "ai_calls",
  "query_log",
  "daily_budget",
  "actions",
  "action_log",
  "email_outbox",
  "discount_codes",
  "alert_sink",
  "demo_rate_limit",
] as const;

/** Base tables the read-only role may SELECT (migration 0003). It has no write grant anywhere. */
export const READONLY_READABLE_TABLES = ["actions", "action_log"] as const;

export type Account = typeof accounts.$inferSelect;
export type NewAccount = typeof accounts.$inferInsert;
export type Subscription = typeof subscriptions.$inferSelect;
export type MrrMovement = typeof mrrMovements.$inferSelect;
export type Payment = typeof payments.$inferSelect;
export type UsageWeekly = typeof usageWeekly.$inferSelect;
export type Ticket = typeof tickets.$inferSelect;
export type NewTicket = typeof tickets.$inferInsert;
export type AccountFeatures = typeof accountFeatures.$inferSelect;
export type ModelVersion = typeof modelVersions.$inferSelect;
export type AccountScore = typeof accountScores.$inferSelect;
export type AccountTruth = typeof accountTruth.$inferSelect;
export type TicketTruth = typeof ticketTruth.$inferSelect;
export type AiCall = typeof aiCalls.$inferSelect;
export type QueryLogRow = typeof queryLog.$inferSelect;
export type DailyBudgetRow = typeof dailyBudget.$inferSelect;
export type ActionRow = typeof actions.$inferSelect;
export type ActionLogRow = typeof actionLog.$inferSelect;
export type DatasetMeta = typeof datasetMeta.$inferSelect;
