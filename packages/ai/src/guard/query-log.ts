// query_log writer (architecture 5.3). One row per tool query. Runs on the OWNER pool (the
// read-only role cannot write) and never throws into its caller: a logging failure must not
// change what the user sees.
import type { RunResult } from "./executor.js";
import type { GuardResult } from "./sql-guard.js";

/** Matches the `verdict` column type in `@churn/db` schema. */
export type QueryVerdict = "allowed" | "rejected" | "refused" | "error" | "timeout";

export interface QueryLogEntry {
  requestId: string;
  tool: string;
  params: unknown;
  sql?: string | null;
  rowCount?: number | null;
  durationMs?: number | null;
  verdict: QueryVerdict;
  reason?: string | null;
}

export interface LogPoolLike {
  query(text: string, values?: unknown[]): Promise<unknown>;
}

const INSERT = `INSERT INTO query_log (request_id, tool, params, sql, row_count, duration_ms, verdict, reason)
VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, $8)`;

const MAX_TEXT = 4000;
// Postgres text and jsonb reject NUL and unpaired surrogates; an unlogged row is a lost audit trail.
// eslint-disable-next-line no-control-regex
const BAD_CHARS = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

function clean(s: string): string {
  return s.replace(BAD_CHARS, "\uFFFD");
}
const clip = (s: string | null | undefined, max = MAX_TEXT): string | null =>
  s == null ? null : clean(String(s)).slice(0, max);

/** Deep-sanitizes strings (and keys) so the JSON text is valid for jsonb. Depth-limited. */
function cleanJson(v: unknown, depth = 0): unknown {
  if (typeof v === "string") return clean(v);
  if (depth > 8 || v === null || typeof v !== "object") {
    return typeof v === "number" || typeof v === "boolean" || v === null ? v : undefined;
  }
  if (Array.isArray(v)) return v.map((x) => cleanJson(x, depth + 1) ?? null);
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) out[clean(k)] = cleanJson(x, depth + 1);
  return out;
}

function toParams(params: unknown): string {
  const json = JSON.stringify(cleanJson(params ?? {}) ?? {});
  return json.length > 20_000 ? JSON.stringify({ truncated: true }) : json;
}

/**
 * Returns true when a row was written. If the full row is refused for any reason, retries once
 * with a minimal row (ids, verdict and a short reason) so the attempt is still on record.
 */
export async function logQuery(pool: LogPoolLike, entry: QueryLogEntry): Promise<boolean> {
  try {
    await pool.query(INSERT, [
      clip(entry.requestId, 200),
      clip(entry.tool, 200),
      toParams(entry.params),
      clip(entry.sql),
      entry.rowCount ?? null,
      entry.durationMs ?? null,
      entry.verdict,
      clip(entry.reason),
    ]);
    return true;
  } catch {
    // fall through to the minimal row
  }
  try {
    await pool.query(INSERT, [
      clip(entry.requestId, 200) ?? "unknown",
      clip(entry.tool, 200) ?? "unknown",
      "{}",
      null,
      null,
      null,
      entry.verdict,
      "log_fallback",
    ]);
    return true;
  } catch {
    return false;
  }
}

/** Log fields for a guard rejection (the model-written SQL is kept so the attempt is visible). */
export function rejectionEntry(
  base: Pick<QueryLogEntry, "requestId" | "tool" | "params">,
  sql: string,
  result: Extract<GuardResult, { ok: false }>,
): QueryLogEntry {
  return { ...base, sql, verdict: "rejected", reason: `${result.code}: ${result.reason}` };
}

/** Log fields for an executed query. A permission error is an `error` with that reason. */
export function executionEntry(
  base: Pick<QueryLogEntry, "requestId" | "tool" | "params">,
  sql: string,
  result: RunResult,
): QueryLogEntry {
  if (result.ok) {
    return {
      ...base,
      sql,
      verdict: "allowed",
      rowCount: result.rows.length,
      durationMs: result.durationMs,
      reason: result.truncated ? "truncated" : null,
    };
  }
  return {
    ...base,
    sql,
    verdict: result.verdict === "timeout" ? "timeout" : "error",
    durationMs: result.durationMs,
    reason: result.verdict === "permission_denied" ? "permission_denied" : result.message,
  };
}
