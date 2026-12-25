import { migrateDatabase } from "@churn/db/migrate";
import { openTestPool, openTestReadonlyPool, resetDb, testDatabaseUrl } from "@churn/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runReadonly } from "./executor.js";
import { logQuery } from "./query-log.js";
import { EVERY_VIEW, LEGIT } from "./legit-corpus.fixture.js";
import { guardSelect } from "./sql-guard.js";

let owner: ReturnType<typeof openTestPool>;
let ro: ReturnType<typeof openTestReadonlyPool>;

beforeAll(async () => {
  await migrateDatabase(testDatabaseUrl("ai"));
  owner = openTestPool("ai");
  ro = openTestReadonlyPool("ai");
  await resetDb(owner);
});
afterAll(async () => {
  await ro.end();
  await owner.end();
});

describe("runReadonly on the churn_ro pool", () => {
  it("runs a guarded SELECT over an analytics view", async () => {
    const g = guardSelect("select count(*) as n from analytics.accounts");
    if (!g.ok) throw new Error(g.reason);
    const r = await runReadonly(ro, g.sql);
    expect(r).toMatchObject({ ok: true, truncated: false });
    if (r.ok) expect(r.rows).toEqual([{ n: "0" }]);
  });

  it.each([...LEGIT, ...EVERY_VIEW.slice(0, 4)])(
    "executes legitimate query as churn_ro: %s",
    async (_label, sql) => {
      const g = guardSelect(sql);
      if (!g.ok) throw new Error(g.reason);
      const r = await runReadonly(ro, g.sql);
      expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
    },
  );

  it("refuses multi-statement text (extended protocol)", async () => {
    const r = await runReadonly(ro, "SELECT 1; SELECT 2");
    expect(r).toMatchObject({ ok: false, verdict: "error" });
  });

  it("refuses to run on a pool that is not churn_ro", async () => {
    const r = await runReadonly(owner, "SELECT 1");
    expect(r).toMatchObject({ ok: false, verdict: "error" });
  });

  it("truncates at the row cap using the guard's 201-row wrapper", async () => {
    const g = guardSelect("select n from (values (1),(2),(3)) as v(n)");
    if (!g.ok) throw new Error(g.reason);
    const r = await runReadonly(ro, g.sql, { rowCap: 2 });
    expect(r).toMatchObject({ ok: true, truncated: true });
    if (r.ok) expect(r.rows).toHaveLength(2);
  });

  it("maps statement_timeout to the timeout verdict (guard bypassed on purpose)", async () => {
    const r = await runReadonly(ro, "SELECT pg_sleep(5)", { timeoutMs: 100 });
    expect(r).toMatchObject({ ok: false, verdict: "timeout" });
  }, 20_000);

  it("ends a result that streams past the deadline and leaves the pool usable", async () => {
    // The server finishes within its own limit here; the client is what has to give up.
    const slow = "SELECT repeat('x', 1000000) AS x FROM generate_series(1, 2000)";
    await runReadonly(ro, "SELECT 1");
    const open = ro.totalCount;
    const r = await runReadonly(ro, slow, { timeoutMs: 60_000, deadlineMs: 50 });
    expect(r).toMatchObject({ ok: false, verdict: "timeout" });
    // Dropping the connection is what stops the transfer.
    expect(ro.totalCount).toBe(open - 1);
    expect(await runReadonly(ro, "SELECT 1 AS a")).toMatchObject({ ok: true, rows: [{ a: 1 }] });
  }, 20_000);

  it("maps a permission error to permission_denied", async () => {
    const r = await runReadonly(ro, "SELECT * FROM public.tickets");
    expect(r).toMatchObject({ ok: false, verdict: "permission_denied" });
  });

  it("cannot write: the transaction is read only", async () => {
    const r = await runReadonly(ro, "CREATE TEMP TABLE x (a int)");
    expect(r.ok).toBe(false);
  });

  it("does not leak the timeout to the next use of the pool", async () => {
    await runReadonly(ro, "SELECT 1", { timeoutMs: 123 });
    const c = await ro.connect();
    try {
      const { rows } = await c.query<{ statement_timeout: string }>("SHOW statement_timeout");
      expect(rows[0]?.statement_timeout).not.toBe("123ms");
    } finally {
      c.release();
    }
  });
});

describe("logQuery on the owner pool", () => {
  it("writes a row with its verdict", async () => {
    const ok = await logQuery(owner, {
      requestId: "req-1",
      tool: "run_select",
      params: { q: "x" },
      sql: "SELECT 1",
      verdict: "rejected",
      reason: "not_select: nope",
    });
    expect(ok).toBe(true);
    const { rows } = await owner.query(
      "SELECT tool, verdict, reason, params FROM query_log WHERE request_id = 'req-1'",
    );
    expect(rows).toEqual([
      { tool: "run_select", verdict: "rejected", reason: "not_select: nope", params: { q: "x" } },
    ]);
  });

  it("keeps the row when text contains NUL and unpaired surrogates", async () => {
    const dirty = "a\u0000b\uD800c";
    const ok = await logQuery(owner, {
      requestId: "req-nul",
      tool: "run_select",
      params: { q: dirty },
      sql: dirty,
      reason: dirty,
      verdict: "rejected",
    });
    expect(ok).toBe(true);
    const { rows } = await owner.query(
      "SELECT sql, params FROM query_log WHERE request_id = 'req-nul'",
    );
    expect(rows).toEqual([{ sql: "a\uFFFDb\uFFFDc", params: { q: "a\uFFFDb\uFFFDc" } }]);
  });

  it("returns false instead of throwing when the role cannot write", async () => {
    const ok = await logQuery(ro, {
      requestId: "req-2",
      tool: "t",
      params: {},
      verdict: "allowed",
    });
    expect(ok).toBe(false);
  });
});
