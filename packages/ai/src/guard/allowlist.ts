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
/** Hard cap on AST nesting, so a hostile query cannot exhaust the stack. */
export const MAX_AST_DEPTH = 40;
/** Budget for pieces joined by `concat`, `||` and `overlay` across one statement (sql-guard). */
export const MAX_STRING_PIECES = 16;
/** The wrapper fetches one row more than the cap so the executor can report truncation. */
export const OUTER_LIMIT = 201;

/**
 * Columns of the analytics views (migrations 0001 and 0002; a database test checks this list equals the real view columns). A *qualified* reference `x.name` is only allowed when `name` is
 * here or is declared in the query itself (alias, CTE or derived column), because Postgres reads
 * `x.fn` as the function call `fn(x)` (attribute notation) and that would bypass the function
 * allowlist. Extend this list when a view gains columns.
 */
export const ANALYTICS_COLUMNS = [
  // accounts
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
  // tickets
  "account_id",
  "created_at",
  "channel",
  "priority",
  "status",
  "subject",
  "body",
  "tsv",
  "embedding",
  // usage_weekly
  "week_start",
  "active_users",
  "sessions",
  "key_actions",
  "exports",
  // payments
  "due_date",
  "amount_cents",
  "attempts",
  // account_scores (migration 0002)
  "model_version_id",
  "snapshot_date",
  "p_churn",
  "risk_band",
  "contributions",
  "expected_loss_cents",
  // mrr_monthly
  "month",
  "new_mrr_cents",
  "expansion_mrr_cents",
  "contraction_mrr_cents",
  "churned_mrr_cents",
  "accounts",
  // churn_monthly
  "accounts_at_start",
  "churned",
  "churn_rate",
] as const;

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
