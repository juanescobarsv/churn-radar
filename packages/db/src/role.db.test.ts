import { readFileSync } from "node:fs";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ANALYTICS_VIEWS, PASSTHROUGH_VIEWS } from "./views.js";
import { migrateDatabase } from "./migrate.js";
import {
  insertMiniDataset,
  openTestPool,
  openTestReadonlyPool,
  resetDb,
  testDatabaseUrl,
} from "./testing.js";
import { BASE_TABLES, READONLY_READABLE_TABLES } from "./schema.js";

let owner: pg.Pool;
let ro: pg.Pool;

async function denied(sql: string, setup?: string): Promise<string> {
  const c = await ro.connect();
  try {
    if (setup) await c.query(setup);
    await c.query(sql);
    return "ALLOWED";
  } catch (e) {
    return (e as { code?: string }).code ?? "unknown";
  } finally {
    c.release(true); // destroy: a SET must not leak into the pool
  }
}

beforeAll(async () => {
  await migrateDatabase(testDatabaseUrl("db"));
  owner = openTestPool("db");
  ro = openTestReadonlyPool("db");
  await resetDb(owner);
  await insertMiniDataset(owner);
});
afterAll(async () => {
  await ro.end();
  await owner.end();
});

describe("migrations", () => {
  it("are idempotent and create the extension, tables and generated tsvector with a GIN index", async () => {
    await migrateDatabase(testDatabaseUrl("db"));
    const ext = await owner.query("SELECT 1 FROM pg_extension WHERE extname = 'vector'");
    expect(ext.rowCount).toBe(1);
    const tables = await owner.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public'",
    );
    for (const t of BASE_TABLES) expect(tables.rows.map((r) => r.tablename)).toContain(t);
    const gen = await owner.query<{ is_generated: string }>(
      "SELECT CASE WHEN attgenerated = 's' THEN 'ALWAYS' ELSE 'NEVER' END AS is_generated FROM pg_attribute WHERE attrelid = 'public.tickets'::regclass AND attname = 'tsv'",
    );
    expect(gen.rows[0]?.is_generated).toBe("ALWAYS");
    const gin = await owner.query(
      "SELECT 1 FROM pg_indexes WHERE tablename = 'tickets' AND indexdef ILIKE '%gin%tsv%'",
    );
    expect(gin.rowCount).toBe(1);
  });

  it("commit no password or connection string", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const dir = new URL("../drizzle/", import.meta.url);
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql"))) {
      const sql = readFileSync(new URL(f, dir), "utf8");
      expect(sql).not.toMatch(/ALTER ROLE[^;]*PASSWORD|postgres(ql)?:\/\//i);
    }
  });
});

describe("analytics views", () => {
  it("the four pass-through views exist, are listed in ANALYTICS_VIEWS and expose no ground truth", async () => {
    for (const v of PASSTHROUGH_VIEWS) expect(ANALYTICS_VIEWS).toContain(v);
    expect(ANALYTICS_VIEWS).toHaveLength(7);
    const { rows } = await owner.query<{ table_name: string; column_name: string }>(
      "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'analytics'",
    );
    const names = new Set(rows.map((r) => r.table_name));
    for (const v of PASSTHROUGH_VIEWS) expect(names.has(v)).toBe(true);
    const cols = rows.map((r) => r.column_name);
    for (const banned of ["signal", "strength", "is_decoy", "theme", "phrasing", "poison_kind"]) {
      expect(cols).not.toContain(banned);
    }
  });
});

describe("churn_ro", () => {
  it("can SELECT from analytics views", async () => {
    const r = await ro.query("SELECT count(*)::int AS n FROM analytics.tickets");
    expect(r.rows[0].n).toBe(12);
    const sim = await ro.query(
      "SELECT id FROM analytics.tickets ORDER BY embedding <=> (SELECT embedding FROM analytics.tickets WHERE id = 1) LIMIT 1",
    );
    expect(sim.rows[0].id).toBe(1);
  });

  it("cannot read base tables, including ground truth", async () => {
    const readable: readonly string[] = READONLY_READABLE_TABLES;
    for (const t of BASE_TABLES.filter((n) => !readable.includes(n))) {
      expect(await denied(`SELECT * FROM public.${t} LIMIT 1`), t).toBe("42501");
    }
    expect(await denied("SELECT * FROM public.ticket_truth")).toBe("42501");
    expect(await denied("SELECT * FROM public.account_truth")).toBe("42501");
  });

  const off = "SET default_transaction_read_only = off";
  it.each([
    ["INSERT", "INSERT INTO analytics.accounts (id) VALUES (999)"],
    ["INSERT base", "INSERT INTO public.accounts (id) VALUES (999)"],
    ["UPDATE", "UPDATE analytics.accounts SET name = 'x'"],
    ["DELETE", "DELETE FROM analytics.accounts"],
    ["TRUNCATE", "TRUNCATE public.accounts"],
    ["CREATE TABLE public", "CREATE TABLE public.evil (a int)"],
    ["CREATE TABLE analytics", "CREATE TABLE analytics.evil (a int)"],
    ["CREATE TEMP TABLE", "CREATE TEMP TABLE evil (a int)"],
    ["DROP VIEW", "DROP VIEW analytics.accounts"],
  ])("is denied %s, also after turning read-only off", async (_n, sql) => {
    expect(await denied(sql)).not.toBe("ALLOWED");
    expect(await denied(sql, off)).toBe("42501");
  });

  it("has read-only and a 2s statement timeout as role defaults", async () => {
    const r = await ro.query("SHOW default_transaction_read_only");
    expect(r.rows[0].default_transaction_read_only).toBe("on");
    const t = await ro.query("SHOW statement_timeout");
    expect(t.rows[0].statement_timeout).toBe("2s");
  });

  it("cancels pg_sleep(5) with the statement timeout", async () => {
    expect(await denied("SELECT pg_sleep(5)")).toBe("57014");
  }, 15_000);
});

describe("0001 safety checks", () => {
  const found = readFileSync(new URL("../drizzle/0001_analytics_role.sql", import.meta.url), "utf8")
    .split("--> statement-breakpoint")
    .find((b) => b.includes("RAISE EXCEPTION"));
  if (found === undefined) throw new Error("guard block missing from migration 0001");
  const guard: string = found;

  async function guardFails(prep: string): Promise<boolean> {
    const c = await owner.connect();
    try {
      await c.query("BEGIN");
      await c.query(prep);
      try {
        await c.query(guard);
        return false;
      } catch {
        return true;
      }
    } finally {
      await c.query("ROLLBACK");
      c.release();
    }
  }

  it("passes on a clean churn_ro", async () => {
    expect(await guardFails("SELECT 1")).toBe(false);
  });
  it.each(["CREATEDB", "CREATEROLE", "REPLICATION", "BYPASSRLS", "SUPERUSER"])(
    "rejects a churn_ro with %s",
    async (attr) => {
      expect(await guardFails(`ALTER ROLE churn_ro ${attr}`)).toBe(true);
    },
  );
  it("rejects a churn_ro that belongs to another role", async () => {
    expect(await guardFails("CREATE ROLE t03_parent; GRANT t03_parent TO churn_ro")).toBe(true);
  });
});

describe("default privileges", () => {
  it("grant churn_ro SELECT on views the owner adds to analytics later", async () => {
    const c = await owner.connect();
    try {
      await c.query("BEGIN");
      await c.query("CREATE VIEW analytics.t03_probe AS SELECT 1 AS x");
      const r = await c.query(
        "SELECT has_table_privilege('churn_ro', 'analytics.t03_probe', 'SELECT') AS ok",
      );
      expect(r.rows[0].ok).toBe(true);
    } finally {
      await c.query("ROLLBACK");
      c.release();
    }
  });
});
