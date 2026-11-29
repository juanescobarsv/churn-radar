import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  TEST_PACKAGES,
  migrateDatabase,
  migrateTestDatabases,
  testDatabaseName,
  withDatabase,
} from "./migrate.js";
import { openTestPool, openTestReadonlyPool, testDatabaseUrl } from "./testing.js";
import type pg from "pg";

let pool: pg.Pool;
beforeAll(() => {
  pool = openTestPool("db");
});
afterAll(() => pool.end());

describe("migrations", () => {
  it("are idempotent: running them again changes nothing", async () => {
    await migrateDatabase(testDatabaseUrl("db"));
    const before = await pool.query("SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations");
    await migrateDatabase(testDatabaseUrl("db"));
    const after = await pool.query("SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations");
    expect(after.rows[0].n).toBe(before.rows[0].n);
    expect(after.rows[0].n).toBeGreaterThan(0);
  });

  it("re-sync the read-only role password when given its URL, and still work", async () => {
    const roUrl = process.env.DATABASE_URL_TEST_READONLY;
    expect(roUrl).toBeTruthy();
    await migrateDatabase(testDatabaseUrl("db"), withDatabase(roUrl as string, "postgres"));
    const ro = openTestReadonlyPool("db");
    try {
      const { rows } = await ro.query("SELECT count(*)::int AS n FROM analytics.accounts");
      expect(rows[0].n).toBeGreaterThanOrEqual(0);
    } finally {
      await ro.end();
    }
  });

  it("create the analytics schema and every analytics view", async () => {
    const { rows } = await pool.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.views WHERE table_schema = 'analytics'",
    );
    const { ANALYTICS_VIEWS } = await import("./views.js");
    expect(rows.map((r) => r.table_name).sort()).toEqual([...ANALYTICS_VIEWS].sort());
  });

  it("migrateTestDatabases creates and migrates one database per package, repeatably", async () => {
    const server = withDatabase(testDatabaseUrl("db"), "postgres");
    await migrateTestDatabases(server);
    await migrateTestDatabases(server);
    const { rows } = await pool.query<{ datname: string }>(
      "SELECT datname FROM pg_database WHERE datname LIKE 'churn_test_%'",
    );
    for (const pkg of TEST_PACKAGES) {
      expect(rows.map((r) => r.datname)).toContain(testDatabaseName(pkg));
    }
  });
});
