import type { LogPoolLike } from "@churn/ai/guard/query-log";
import type { QueryLogRow } from "@/features/ask/types";

interface Stored extends QueryLogRow {
  requestId: string;
  at: number;
}

export interface MemoryLog extends LogPoolLike {
  rows(requestId: string): QueryLogRow[];
}

const nullable = <T>(v: unknown, type: "string" | "number"): T | null =>
  typeof v === type ? (v as T) : null;

/**
 * A `query_log` stand-in for the read-only demo: a ring buffer that drops rows past `max` or older
 * than `ttlMs`. It parses the INSERT parameter order of `logQuery` (request_id, tool, params, sql,
 * row_count, duration_ms, verdict, reason).
 */
export function createMemoryLog(
  opts: { max?: number; ttlMs?: number; now?: () => number } = {},
): MemoryLog {
  const { max = 500, ttlMs = 10 * 60_000, now = Date.now } = opts;
  let nextId = 1;
  let buffer: Stored[] = [];

  const prune = () => {
    const cutoff = now() - ttlMs;
    buffer = buffer.filter((r) => r.at >= cutoff).slice(-max);
  };

  return {
    query(_text, values = []) {
      const [requestId, tool, , sql, rowCount, durationMs, verdict, reason] = values;
      buffer.push({
        id: nextId++,
        at: now(),
        requestId: String(requestId),
        tool: String(tool),
        verdict: String(verdict),
        reason: nullable<string>(reason, "string"),
        rowCount: nullable<number>(rowCount, "number"),
        durationMs: nullable<number>(durationMs, "number"),
        sql: nullable<string>(sql, "string"),
      });
      prune();
      return Promise.resolve({ rows: [], rowCount: 1 });
    },
    rows(requestId) {
      prune();
      return buffer
        .filter((r) => r.requestId === requestId)
        .slice(0, 50)
        .map((r) => ({
          id: r.id,
          tool: r.tool,
          verdict: r.verdict,
          reason: r.reason,
          rowCount: r.rowCount,
          durationMs: r.durationMs,
          sql: r.sql,
        }));
    },
  };
}

let shared: MemoryLog | undefined;
/** One buffer per server instance; another instance has its own, so a log can be empty there. */
export function getMemoryLog(): MemoryLog {
  shared ??= createMemoryLog();
  return shared;
}
