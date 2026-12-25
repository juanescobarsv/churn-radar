// Allowlists for the SQL guard (docs/architecture.md section 5.2, ADR-018). Everything not listed
// here is rejected. All names are lower case: the parser lower-cases unquoted identifiers, so a
// quoted `"COUNT"` or `"Analytics"` simply fails to match.
import { ANALYTICS_SCHEMA, ANALYTICS_VIEWS } from "@churn/db/views";

export { ANALYTICS_SCHEMA, ANALYTICS_VIEWS };

/**
 * Aggregates, window functions and pure scalar functions. No schema-qualified calls, ever.
 * Collecting aggregates (`array_agg`, `string_agg`) are left out: they put a whole join in one
 * cell, which neither the row cap nor the cell cap can bound before it reaches this process.
 */
export const ALLOWED_FUNCTIONS = [
  // aggregates
  "count",
  "sum",
  "avg",
  "min",
  "max",
  "stddev",
  "variance",
  "bool_and",
  "bool_or",
  "percentile_cont",
  "percentile_disc",
  // window
  "row_number",
  "rank",
  "dense_rank",
  "percent_rank",
  "cume_dist",
  "ntile",
  "lag",
  "lead",
  "first_value",
  "last_value",
  "nth_value",
  // numeric
  "abs",
  "round",
  "ceil",
  "ceiling",
  "floor",
  "trunc",
  "sqrt",
  "power",
  "ln",
  "log",
  "exp",
  "mod",
  "sign",
  "greatest",
  "least",
  // conditional (`exists` is parsed as a call). ANY/ALL/SOME are not allowed: the serializer
  // would emit them as quoted function calls that Postgres rejects, and IN covers the use case.
  // `replace`, `repeat`, `lpad` and `rpad` are excluded because nesting them grows strings.
  "coalesce",
  "nullif",
  "exists",
  // text
  "lower",
  "upper",
  "length",
  "char_length",
  "trim",
  "ltrim",
  "rtrim",
  "substr",
  "concat",
  "left",
  "right",
  "split_part",
  "initcap",
  // date and time (now() is stable inside the transaction)
  "date_trunc",
  "date_part",
  "age",
  "now",
  "make_date",
  "to_char",
  // arrays
  "array_length",
  "cardinality",
] as const;

/** Casts to anything outside this set (`regclass`, `oid`, `xml`, ...) are rejected. */
export const ALLOWED_CAST_TYPES = [
  "int",
  "integer",
  "int2",
  "int4",
  "int8",
  "smallint",
  "bigint",
  "numeric",
  "decimal",
  "float",
  "float4",
  "float8",
  "real",
  "double precision",
  "text",
  "varchar",
  "character varying",
  "char",
  "character",
  "bool",
  "boolean",
  "date",
  "time",
  "timestamp",
  "timestamptz",
  "timestamp with time zone",
  "timestamp without time zone",
  "interval",
  "uuid",
  "json",
  "jsonb",
] as const;

/** Keyword values that are safe; `current_user`, `session_user`, `current_catalog` etc. are not. */
export const ALLOWED_KEYWORDS = [
  "current_date",
  "current_time",
  "current_timestamp",
  "localtime",
  "localtimestamp",
] as const;

/** Hard cap on the size of model-written SQL. */
export const MAX_SQL_LENGTH = 4000;
/** Postgres keeps this many bytes of an identifier and drops the rest. */
export const MAX_IDENTIFIER_BYTES = 63;
/** Hard cap on AST nesting, so a hostile query cannot exhaust the stack. */
export const MAX_AST_DEPTH = 40;
/** Budget for the pieces that can build a longer string across one statement (sql-guard). */
export const MAX_STRING_PIECES = 16;
/** The wrapper fetches one row more than the cap so the executor can report truncation. */
export const OUTER_LIMIT = 201;

/**
 * Columns of each analytics view (a database test checks this against the real views). Postgres
 * reads `x.fn` as the function call `fn(x)` when `x` has no column `fn` (attribute notation), so
 * the guard only accepts `x.name` when `name` is a column of the relation `x` stands for. Extend
 * this map when a view gains columns.
 */
export const VIEW_COLUMNS: Record<(typeof ANALYTICS_VIEWS)[number], readonly string[]> = {
  accounts: [
    "id",
    "name",
    "segment",
    "plan",
    "industry",
    "region",
    "seats",
    "mrr_cents",
    "signup_date",
    "churned_at",
    "csm",
  ],
  tickets: [
    "id",
    "account_id",
    "created_at",
    "channel",
    "priority",
    "status",
    "subject",
    "body",
    "tsv",
    "embedding",
  ],
  usage_weekly: ["account_id", "week_start", "active_users", "sessions", "key_actions", "exports"],
  payments: ["id", "account_id", "due_date", "amount_cents", "status", "attempts"],
  account_scores: [
    "account_id",
    "model_version_id",
    "snapshot_date",
    "p_churn",
    "risk_band",
    "contributions",
    "mrr_cents",
    "expected_loss_cents",
  ],
  mrr_monthly: [
    "month",
    "segment",
    "plan",
    "mrr_cents",
    "new_mrr_cents",
    "expansion_mrr_cents",
    "contraction_mrr_cents",
    "churned_mrr_cents",
    "accounts",
  ],
  churn_monthly: ["month", "segment", "plan", "accounts_at_start", "churned", "churn_rate"],
};

/** Bare identifiers that Postgres evaluates as session-info functions or keywords. */
export const BLOCKED_REF_NAMES = [
  "system_user",
  "current_user",
  "session_user",
  "user",
  "current_role",
  "current_catalog",
  "current_schema",
  "current_schemas",
  "current_path",
  "current_database",
] as const;

/** Result byte budget for the executor (serialized JSON) and the per-cell cap. */
export const MAX_RESULT_BYTES = 256 * 1024;
export const MAX_CELL_CHARS = 2000;
