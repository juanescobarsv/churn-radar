import { describe, expect, it } from "vitest";
import { runReadonly, type PoolClientLike } from "./executor.js";
import { executionEntry, logQuery, rejectionEntry, type QueryLogEntry } from "./query-log.js";

function fakePool(handler: (text: string) => unknown[] | Error, role = "churn_ro") {
  const log: string[] = [];
  const released: (Error | boolean | undefined)[] = [];
  const client: PoolClientLike = {
    async query(q: string | { text: string }) {
      const text = typeof q === "string" ? q : q.text;
      log.push(text);
      if (text === "SELECT current_user AS u") return { rows: [{ u: role }] };
      const r = handler(text);
      if (r instanceof Error) throw r;
      return { rows: r };
    },
    release(err) {
      released.push(err);
    },
  };
  return { pool: { connect: async () => client }, log, released };
}

const pgError = (code: string, message = "boom") => Object.assign(new Error(message), { code });

describe("runReadonly (fake pool)", () => {
  it("runs BEGIN READ ONLY, SET LOCAL timeout, the query, ROLLBACK in order", async () => {
    const f = fakePool((t) => (t === "SELECT 1" ? [{ a: 1 }] : []));
    const r = await runReadonly(f.pool, "SELECT 1", { timeoutMs: 1234, rowCap: 5 });
    expect(r).toMatchObject({ ok: true, rows: [{ a: 1 }], truncated: false });
    expect(f.log).toEqual([
      "BEGIN TRANSACTION READ ONLY",
      "SET LOCAL statement_timeout = 1234",
      "SELECT current_user AS u",
      "SELECT 1",
      "ROLLBACK",
    ]);
    expect(f.released).toEqual([false]);
  });

  it("caps rows and reports truncation", async () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ i }));
    const f = fakePool((t) => (t === "Q" ? rows : []));
    const r = await runReadonly(f.pool, "Q", { rowCap: 4 });
    expect(r).toMatchObject({ ok: true, truncated: true });
    if (r.ok) expect(r.rows).toHaveLength(4);
  });

  it("maps timeout, permission and other errors to typed verdicts and still rolls back", async () => {
    for (const [code, verdict] of [
      ["57014", "timeout"],
      ["42501", "permission_denied"],
      ["25006", "error"],
      ["42P01", "error"],
    ] as const) {
      const f = fakePool((t) => (t === "Q" ? pgError(code) : []));
      const r = await runReadonly(f.pool, "Q");
      expect(r).toMatchObject({ ok: false, verdict });
      expect(f.log.at(-1)).toBe("ROLLBACK");
    }
  });

  it("destroys the connection if ROLLBACK itself fails", async () => {
    const f = fakePool((t) => (t === "Q" || t === "ROLLBACK" ? pgError("08006") : []));
    const r = await runReadonly(f.pool, "Q");
    expect(r.ok).toBe(false);
    expect(f.released).toEqual([true]);
  });

  it("stops waiting at its own deadline and destroys the connection", async () => {
    const f = fakePool(() => []);
    const client = await f.pool.connect();
    const original = client.query;
    client.query = (q) =>
      typeof q !== "string" && q.text === "Q" ? new Promise(() => {}) : original(q);
    const r = await runReadonly(f.pool, "Q", { timeoutMs: 20, deadlineMs: 40 });
    expect(r).toMatchObject({ ok: false, verdict: "timeout" });
    expect(f.released).toEqual([true]);
    expect(f.log).not.toContain("ROLLBACK");
  }, 5_000);

  it("stops waiting for a connection and returns a late one to the pool", async () => {
    const f = fakePool(() => []);
    const client = await f.pool.connect();
    let arrive: (c: PoolClientLike) => void = () => undefined;
    const pool = { connect: () => new Promise<PoolClientLike>((done) => (arrive = done)) };
    const r = await runReadonly(pool, "Q", { connectTimeoutMs: 20 });
    expect(r).toMatchObject({ ok: false, verdict: "timeout" });
    arrive(client);
    await new Promise((done) => setTimeout(done, 0));
    expect(f.released).toEqual([undefined]);
    expect(f.log).toEqual([]);
  }, 2_000);

  it("cuts an oversized JSON cell and keeps its row", async () => {
    const big = Array.from({ length: 100_000 }, (_, i) => i);
    const f = fakePool((t) => (t === "Q" ? [{ id: 1, big }] : []));
    const r = await runReadonly(f.pool, "Q");
    expect(r).toMatchObject({ ok: true, truncated: true, rows: [{ id: 1 }] });
    if (r.ok) expect(String(r.rows[0]?.big).length).toBeLessThan(2_100);
  });

  it("counts the result budget in bytes", async () => {
    const rows = Array.from({ length: 100 }, () => ({ s: "\u4E2D".repeat(1_500) }));
    const f = fakePool((t) => (t === "Q" ? rows : []));
    const r = await runReadonly(f.pool, "Q");
    if (!r.ok) throw new Error(r.message);
    expect(Buffer.byteLength(JSON.stringify(r.rows))).toBeLessThanOrEqual(257 * 1024);
    expect(r.truncated).toBe(true);
  });

  it("returns an error verdict when no connection can be made", async () => {
    // Built at runtime: no credential-shaped literal in the repo.
    const url = ["postgres", "://", "user", ":", "pw", "@host/db"].join("");
    const r = await runReadonly(
      {
        connect: async () => {
          throw new Error(`ECONNREFUSED ${url}`);
        },
      },
      "SELECT 1",
    );
    expect(r).toMatchObject({ ok: false, verdict: "error" });
    expect(JSON.stringify(r)).not.toContain("pw");
    expect(JSON.stringify(r)).not.toContain("host");
  });

  it("never returns raw server messages", async () => {
    const f = fakePool((t) => (t === "Q" ? pgError("42703", "secret host=db.internal") : []));
    const r = await runReadonly(f.pool, "Q");
    expect(r).toMatchObject({ ok: false, message: "column does not exist (SQLSTATE 42703)" });
  });

  it("refuses to run when the pool is not churn_ro", async () => {
    const f = fakePool(() => [{ x: 1 }], "churn");
    const r = await runReadonly(f.pool, "SELECT 1");
    expect(r).toMatchObject({ ok: false, verdict: "error" });
    expect(f.log).not.toContain("SELECT 1");
    expect(f.log.at(-1)).toBe("ROLLBACK");
  });

  it("truncates oversized cells and stops at the byte budget", async () => {
    const big = "x".repeat(5000);
    const f1 = fakePool((t) => (t === "Q" ? [{ a: big }] : []));
    const r1 = await runReadonly(f1.pool, "Q");
    expect(r1).toMatchObject({ ok: true, truncated: true });
    if (r1.ok) expect((r1.rows[0]?.a as string).length).toBeLessThan(2100);
    const many = Array.from({ length: 200 }, () => ({ a: "y".repeat(1900) }));
    const f2 = fakePool((t) => (t === "Q" ? many : []));
    const r2 = await runReadonly(f2.pool, "Q");
    expect(r2).toMatchObject({ ok: true, truncated: true });
    if (r2.ok) expect(r2.rows.length).toBeLessThan(200);
  });

  it("rejects invalid options", async () => {
    const f = fakePool(() => []);
    await expect(runReadonly(f.pool, "Q", { timeoutMs: 0 })).rejects.toThrow(RangeError);
    await expect(runReadonly(f.pool, "Q", { timeoutMs: 1.5 })).rejects.toThrow(RangeError);
    await expect(runReadonly(f.pool, "Q", { rowCap: 0 })).rejects.toThrow(RangeError);
  });
});

describe("logQuery", () => {
  const entry: QueryLogEntry = {
    requestId: "r1",
    tool: "run_select",
    params: { a: 1 },
    sql: "SELECT 1",
    verdict: "allowed",
    rowCount: 1,
    durationMs: 3,
  };

  it("writes one parameterized row", async () => {
    const calls: unknown[][] = [];
    const ok = await logQuery({ query: async (...a) => void calls.push(a) }, entry);
    expect(ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[0]).toMatch(/INSERT INTO query_log/);
    expect(calls[0]?.[1]).toEqual([
      "r1",
      "run_select",
      '{"a":1}',
      "SELECT 1",
      1,
      3,
      "allowed",
      null,
    ]);
  });

  it("never throws into its caller", async () => {
    const bad = {
      query: async () => {
        throw new Error("db down");
      },
    };
    await expect(logQuery(bad, entry)).resolves.toBe(false);
    await expect(logQuery(bad, { ...entry, params: BigInt(1) as unknown as object })).resolves.toBe(
      false,
    );
  });

  it("sanitizes NUL and unpaired surrogates in every field and in params", async () => {
    const calls: unknown[][] = [];
    const dirty = "a\u0000b\uD800c\uDC00d";
    const ok = await logQuery(
      { query: async (...a) => void calls.push(a) },
      {
        ...entry,
        sql: dirty,
        reason: dirty,
        params: { [dirty]: dirty, nested: [dirty] },
      },
    );
    expect(ok).toBe(true);
    const row = calls[0]?.[1] as string[];
    // eslint-disable-next-line no-control-regex
    for (const v of row) expect(String(v)).not.toMatch(/\u0000|[\uD800-\uDFFF]/);
    expect(JSON.parse(row[2] ?? "{}")).toEqual({
      "a\uFFFDb\uFFFDc\uFFFDd": "a\uFFFDb\uFFFDc\uFFFDd",
      nested: ["a\uFFFDb\uFFFDc\uFFFDd"],
    });
  });

  it("retries once with a minimal row when the full row is refused", async () => {
    const calls: unknown[][] = [];
    let n = 0;
    const flaky = {
      query: async (...a: unknown[]) => {
        calls.push(a);
        if (n++ === 0) throw new Error("invalid input");
      },
    };
    const ok = await logQuery(flaky, { ...entry, params: { big: 1n as unknown as number } });
    expect(ok).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.[1]).toEqual([
      "r1",
      "run_select",
      "{}",
      null,
      null,
      null,
      "allowed",
      "log_fallback",
    ]);
  });

  it("builds entries with the right verdicts", () => {
    const base = { requestId: "r", tool: "run_select", params: {} };
    expect(
      rejectionEntry(base, "DROP", { ok: false, code: "not_select", reason: "nope" }),
    ).toMatchObject({ verdict: "rejected", reason: "not_select: nope" });
    const ok = executionEntry(base, "S", { ok: true, rows: [{}], truncated: true, durationMs: 4 });
    expect(ok).toMatchObject({ verdict: "allowed", rowCount: 1, reason: "truncated" });
    expect(
      executionEntry(base, "S", { ok: false, verdict: "timeout", message: "m", durationMs: 1 }),
    ).toMatchObject({ verdict: "timeout" });
    expect(
      executionEntry(base, "S", {
        ok: false,
        verdict: "permission_denied",
        message: "m",
        durationMs: 1,
      }),
    ).toMatchObject({ verdict: "error", reason: "permission_denied" });
  });
});
