// Read-only executor (architecture 5.3, ADR-014). Runs one query on the `churn_ro` pool inside
// `BEGIN TRANSACTION READ ONLY` with `SET LOCAL statement_timeout`, always rolls back, and maps
// timeout and permission errors to typed verdicts. The pool is structural so this package does not
// need the `pg` types; `pg.Pool` satisfies it.

export interface QueryConfigLike {
  text: string;
  values?: unknown[];
  queryMode?: "extended" | "simple";
}
export interface PoolClientLike {
  query(q: string | QueryConfigLike): Promise<{ rows: unknown[] }>;
  release(err?: Error | boolean): void;
}
export interface ReadonlyPoolLike {
  connect(): Promise<PoolClientLike>;
}

export interface RunOptions {
  /** Server side `statement_timeout`. */
  timeoutMs?: number;
  /** Client side limit for the whole run, default `timeoutMs + DEADLINE_GRACE_MS`. */
  deadlineMs?: number;
  /** Longest wait for a connection, default `CONNECT_TIMEOUT_MS`. */
  connectTimeoutMs?: number;
  rowCap?: number;
}

export type RunResult =
  | { ok: true; rows: Record<string, unknown>[]; truncated: boolean; durationMs: number }
  | {
      ok: false;
      verdict: "timeout" | "permission_denied" | "error";
      message: string;
      durationMs: number;
    };

import { MAX_CELL_CHARS, MAX_RESULT_BYTES } from "./allowlist.js";

/** The only role this executor will run as (ADR-014). */
export const EXPECTED_ROLE = "churn_ro";

export const DEFAULT_TIMEOUT_MS = 2000;
export const DEFAULT_ROW_CAP = 200;
/** Time allowed on top of `timeoutMs` for the round trips and for reading the result. */
export const DEADLINE_GRACE_MS = 1000;
/** Separate from the query deadline: a database that is waking up may take a few seconds. */
export const CONNECT_TIMEOUT_MS = 10_000;

const SQLSTATE_QUERY_CANCELED = "57014"; // statement_timeout (and lock_timeout is 55P03)
const SQLSTATE_INSUFFICIENT_PRIVILEGE = "42501";

class DeadlineError extends Error {}

function sqlState(e: unknown): string | undefined {
  return typeof e === "object" && e !== null && "code" in e
    ? String((e as { code: unknown }).code)
    : undefined;
}

function classify(e: unknown): "timeout" | "permission_denied" | "error" {
  if (e instanceof DeadlineError) return "timeout";
  const code = sqlState(e);
  if (code === SQLSTATE_QUERY_CANCELED || code === "55P03") return "timeout";
  if (code === SQLSTATE_INSUFFICIENT_PRIVILEGE) return "permission_denied";
  return "error";
}

const KNOWN_ERRORS: Record<string, string> = {
  "42601": "syntax error",
  "42703": "column does not exist",
  "42883": "function or operator does not exist for these argument types",
  "42804": "datatype mismatch",
  "42702": "ambiguous column reference",
  "42P01": "relation does not exist",
  "22012": "division by zero",
  "22P02": "invalid input syntax for type",
  "22007": "invalid date or time value",
  "25006": "the transaction is read only",
};

/**
 * Fixed, code-derived text: raw driver or server messages can echo connection strings, hosts or
 * data, so they never reach the model or the log.
 */
function messageOf(e: unknown, verdict: "timeout" | "permission_denied" | "error"): string {
  if (verdict === "timeout") return "the query exceeded the time limit";
  if (verdict === "permission_denied") return "permission denied";
  const code = sqlState(e);
  const known = code ? KNOWN_ERRORS[code] : undefined;
  return known
    ? `${known} (SQLSTATE ${code})`
    : `the query failed${code ? ` (SQLSTATE ${code})` : ""}`;
}

/** Cuts a text or JSON cell that is over the cap; anything else is returned as it is. */
function boundCell(v: unknown): unknown {
  let text: string | undefined;
  if (typeof v === "string") text = v;
  else if (typeof v === "object" && v !== null && !(v instanceof Date)) {
    try {
      text = JSON.stringify(v);
    } catch {
      return v; // the row check below treats it as over budget
    }
  }
  return text !== undefined && text.length > MAX_CELL_CHARS
    ? `${text.slice(0, MAX_CELL_CHARS)}...`
    : v;
}

/** Truncates oversized cells and stops at the byte budget. */
function bound(rows: Record<string, unknown>[], rowCap: number) {
  const out: Record<string, unknown>[] = [];
  let bytes = 0;
  let truncated = rows.length > rowCap;
  for (const row of rows.slice(0, rowCap)) {
    const copy: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      copy[k] = boundCell(v);
      if (copy[k] !== v) truncated = true;
    }
    let size: number;
    try {
      size = Buffer.byteLength(JSON.stringify(copy));
    } catch {
      size = MAX_RESULT_BYTES; // not serializable (for example a BigInt): treat as over budget
    }
    if (bytes + size > MAX_RESULT_BYTES) {
      truncated = true;
      break;
    }
    bytes += size;
    out.push(copy);
  }
  return { rows: out, truncated };
}

/** `pool.connect()` with a limit. A connection that arrives too late goes back to the pool. */
async function connect(pool: ReadonlyPoolLike, timeoutMs: number): Promise<PoolClientLike> {
  const pending = pool.connect();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, rejectLate) => {
    timer = setTimeout(() => {
      pending.then(
        (c) => c.release(),
        () => undefined,
      );
      rejectLate(new DeadlineError("connect"));
    }, timeoutMs);
  });
  try {
    return await Promise.race([pending, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * `query` is either SQL text (already passed through `guardSelect` for model-written SQL) or a
 * typed tool's parameterized statement. At most `rowCap` rows come back; `truncated` is true when
 * the query returned more (the guard's wrapper fetches `rowCap + 1`).
 */
export async function runReadonly(
  pool: ReadonlyPoolLike,
  query: string | { text: string; values?: unknown[] },
  options: RunOptions = {},
): Promise<RunResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const rowCap = options.rowCap ?? DEFAULT_ROW_CAP;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) {
    throw new RangeError("timeoutMs must be an integer between 1 and 60000");
  }
  if (!Number.isInteger(rowCap) || rowCap < 1) throw new RangeError("rowCap must be >= 1");
  const { text, values } = typeof query === "string" ? { text: query, values: undefined } : query;

  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  let client: PoolClientLike;
  try {
    client = await connect(pool, options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS);
  } catch (e) {
    const verdict = e instanceof DeadlineError ? "timeout" : "error";
    return { ok: false, verdict, message: messageOf(e, verdict), durationMs: elapsed() };
  }
  // `statement_timeout` does not cover a result that is still being read, so the client has its own
  // limit. Destroying the connection is what stops the transfer.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, rejectLate) => {
    timer = setTimeout(
      () => rejectLate(new DeadlineError("deadline")),
      options.deadlineMs ?? timeoutMs + DEADLINE_GRACE_MS,
    );
  });
  const send = (q: string | QueryConfigLike) => Promise.race([client.query(q), deadline]);
  let destroy = false;
  try {
    await send("BEGIN TRANSACTION READ ONLY");
    // SET cannot take parameters; the value is a validated integer.
    await send(`SET LOCAL statement_timeout = ${timeoutMs}`);
    const who = await send("SELECT current_user AS u");
    if ((who.rows[0] as { u?: unknown } | undefined)?.u !== EXPECTED_ROLE) {
      await send("ROLLBACK");
      return {
        ok: false,
        verdict: "error",
        message: `the pool is not connected as ${EXPECTED_ROLE}; refusing to run`,
        durationMs: elapsed(),
      };
    }
    // Extended protocol: the server refuses multi-statement text outright.
    const res = await send({ text, values: values ?? [], queryMode: "extended" });
    await send("ROLLBACK");
    const { rows, truncated } = bound(res.rows as Record<string, unknown>[], rowCap);
    return { ok: true, rows, truncated, durationMs: elapsed() };
  } catch (e) {
    destroy = e instanceof DeadlineError;
    if (!destroy) {
      try {
        await send("ROLLBACK");
      } catch {
        destroy = true; // the connection state is unknown: do not return it to the pool
      }
    }
    const verdict = classify(e);
    return { ok: false, verdict, message: messageOf(e, verdict), durationMs: elapsed() };
  } finally {
    clearTimeout(timer);
    client.release(destroy);
  }
}
