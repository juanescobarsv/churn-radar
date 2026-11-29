import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrateDatabase, TEST_PACKAGES, testDatabaseName } from "./migrate.js";
import {
  fakeEmbedding,
  insertMiniDataset,
  openTestPool,
  resetDb,
  testDatabaseUrl,
} from "./testing.js";

let pool: pg.Pool;
beforeAll(async () => {
  await migrateDatabase(testDatabaseUrl("db"));
  pool = openTestPool("db");
});
afterAll(() => pool.end());

describe("testing helpers", () => {
  it("testDatabaseUrl targets churn_test_<pkg>", () => {
    for (const pkg of TEST_PACKAGES) {
      expect(new URL(testDatabaseUrl(pkg)).pathname).toBe(`/${testDatabaseName(pkg)}`);
    }
  });

  it("insertMiniDataset inserts 5 accounts with scores, 12 embedded tickets, usage and payments; resetDb empties", async () => {
    await resetDb(pool);
    await insertMiniDataset(pool);
    const count = async (sql: string) => Number((await pool.query(sql)).rows[0].n);
    expect(await count("SELECT count(*) n FROM accounts")).toBe(5);
    expect(await count("SELECT count(*) n FROM account_scores")).toBe(5);
    expect(await count("SELECT count(*) n FROM tickets WHERE embedding IS NOT NULL")).toBe(12);
    expect(await count("SELECT count(*) n FROM tickets WHERE tsv IS NOT NULL")).toBe(12);
    expect(await count("SELECT count(*) n FROM usage_weekly")).toBeGreaterThan(0);
    expect(await count("SELECT count(*) n FROM payments")).toBeGreaterThan(0);
    await resetDb(pool);
    expect(await count("SELECT count(*) n FROM accounts")).toBe(0);
    expect(await count("SELECT count(*) n FROM tickets")).toBe(0);
  });

  it("fakeEmbedding is deterministic, 384-dim and unit length", () => {
    const a = fakeEmbedding(3);
    expect(a).toHaveLength(384);
    expect(fakeEmbedding(3)).toEqual(a);
    expect(fakeEmbedding(4)).not.toEqual(a);
    expect(Math.hypot(...a)).toBeCloseTo(1, 6);
  });
});
