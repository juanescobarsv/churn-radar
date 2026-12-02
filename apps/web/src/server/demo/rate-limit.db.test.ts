import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { migrateDatabase } from "@churn/db/migrate";
import { openTestPool, testDatabaseUrl } from "@churn/db/testing";
import { DEMO_RATE_LIMIT } from "./policy";
import { consumePostgres } from "./rate-limit";

const NOW = 1_800_000_000_000;
let pool: pg.Pool;

beforeAll(async () => {
  await migrateDatabase(testDatabaseUrl("web"));
  pool = openTestPool("web");
}, 60_000);

beforeEach(async () => {
  await pool.query("TRUNCATE demo_rate_limit");
});

afterAll(async () => {
  await pool.end();
});

describe("demo_rate_limit upsert", () => {
  it("counts per key and window, limits at the max and resets in a new window", async () => {
    for (let i = 1; i <= DEMO_RATE_LIMIT.max; i++) {
      expect((await consumePostgres(pool, "a", NOW)).allowed).toBe(true);
    }
    expect((await consumePostgres(pool, "a", NOW)).allowed).toBe(false);
    expect((await consumePostgres(pool, "b", NOW)).allowed).toBe(true);
    expect((await consumePostgres(pool, "a", NOW + DEMO_RATE_LIMIT.windowMs)).allowed).toBe(true);
    const { rows } = await pool.query("SELECT count FROM demo_rate_limit WHERE key = 'a'");
    expect(rows.map((r: { count: number }) => r.count).sort()).toEqual([1, 21]);
  }, 30_000);

  it("counts parallel requests without losing updates", async () => {
    await Promise.all(Array.from({ length: 10 }, () => consumePostgres(pool, "p", NOW)));
    const { rows } = await pool.query("SELECT count FROM demo_rate_limit WHERE key = 'p'");
    expect(rows[0].count).toBe(10);
  }, 30_000);
});
