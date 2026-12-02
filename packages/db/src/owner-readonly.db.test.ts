import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createOwnerPool } from "./client.js";
import { migrateDatabase } from "./migrate.js";
import { testDatabaseUrl } from "./testing.js";

let pool: pg.Pool;
beforeAll(async () => {
  await migrateDatabase(testDatabaseUrl("db"));
  pool = createOwnerPool(testDatabaseUrl("db"), 2, { readOnly: true });
});
afterAll(() => pool.end());

describe("createOwnerPool readOnly", () => {
  it("refuses writes with 25006 and still reads", async () => {
    expect((await pool.query("select 1 as n")).rows[0].n).toBe(1);
    await expect(pool.query("create temp table t_ro (x int)")).rejects.toMatchObject({
      code: "25006",
    });
    await expect(
      pool.query(
        "insert into query_log (request_id, tool, params, verdict) values ('r', 't', '{}', 'allowed')",
      ),
    ).rejects.toMatchObject({ code: "25006" });
  });

  it("applies to every client of the pool", async () => {
    const a = await pool.connect();
    const b = await pool.connect();
    try {
      for (const c of [a, b]) {
        await expect(c.query("create temp table t_ro2 (x int)")).rejects.toMatchObject({
          code: "25006",
        });
      }
    } finally {
      a.release();
      b.release();
    }
  });

  it("a default pool is unchanged and can write", async () => {
    const open = createOwnerPool(testDatabaseUrl("db"), 1);
    try {
      await open.query("create temp table t_rw (x int)");
    } finally {
      await open.end();
    }
  });
});
