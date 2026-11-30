import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { migrateDatabase } from "./migrate.js";
import { READONLY_READABLE_TABLES } from "./schema.js";
import {
  insertMiniDataset,
  openTestPool,
  openTestReadonlyPool,
  resetDb,
  testDatabaseUrl,
} from "./testing.js";

let owner: pg.Pool;
let ro: pg.Pool;

async function code(pool: pg.Pool, sql: string, setup?: string): Promise<string> {
  const c = await pool.connect();
  try {
    if (setup) await c.query(setup);
    await c.query(sql);
    return "ALLOWED";
  } catch (e) {
    return (e as { code?: string }).code ?? "unknown";
  } finally {
    c.release(true);
  }
}

const NEW_TABLES = ["actions", "action_log", "email_outbox", "discount_codes", "alert_sink"];
const RESTRICT_VIOLATION = "23001";

beforeAll(async () => {
  await migrateDatabase(testDatabaseUrl("db"));
  owner = openTestPool("db");
  ro = openTestReadonlyPool("db");
});
afterAll(async () => {
  await ro.end();
  await owner.end();
});
beforeEach(async () => {
  await resetDb(owner);
  await insertMiniDataset(owner);
  await owner.query(
    `INSERT INTO actions (account_id, kind, payload, idempotency_key, proposed_by)
     VALUES (1, 'alert', '{"channel":"csm","summary":"s","severity":"low"}', 'k1', 'agent')`,
  );
  await owner.query(
    "INSERT INTO action_log (action_id, event, actor) VALUES (1, 'proposed', 'agent')",
  );
});

describe("action_log is append-only", () => {
  it("rejects UPDATE, DELETE and TRUNCATE even for the owner role", async () => {
    expect(await code(owner, "UPDATE action_log SET reason = 'x'")).toBe(RESTRICT_VIOLATION);
    expect(await code(owner, "DELETE FROM action_log")).toBe(RESTRICT_VIOLATION);
    expect(await code(owner, "TRUNCATE action_log")).toBe(RESTRICT_VIOLATION);
    expect(await code(owner, "TRUNCATE actions CASCADE")).toBe(RESTRICT_VIOLATION);
    const { rows } = await owner.query("SELECT event FROM action_log");
    expect(rows).toEqual([{ event: "proposed" }]);
  });

  it("still accepts inserts", async () => {
    expect(
      await code(
        owner,
        "INSERT INTO action_log (action_id, event, actor) VALUES (1, 'edited', 'system')",
      ),
    ).toBe("ALLOWED");
  });
});

describe("actions table", () => {
  it("allows one open action per account and kind, and a new one once it is closed", async () => {
    const insert = (key: string) =>
      `INSERT INTO actions (account_id, kind, payload, idempotency_key, proposed_by)
       VALUES (1, 'alert', '{}', '${key}', 'agent')`;
    expect(await code(owner, insert("k2"))).toBe("23505");
    await owner.query("UPDATE actions SET status = 'rejected' WHERE id = 1");
    expect(await code(owner, insert("k2"))).toBe("ALLOWED");
  });

  it("rejects an unknown kind or status and a duplicate idempotency key", async () => {
    const ins = (kind: string, status: string, key: string) =>
      `INSERT INTO actions (account_id, kind, status, payload, idempotency_key, proposed_by)
       VALUES (2, '${kind}', '${status}', '{}', '${key}', 'agent')`;
    expect(await code(owner, ins("sms", "proposed", "a"))).toBe("23514");
    expect(await code(owner, ins("email", "done", "b"))).toBe("23514");
    expect(await code(owner, ins("email", "proposed", "k1"))).toBe("23505");
  });
});

describe("churn_ro on the action tables", () => {
  it("can SELECT actions and action_log only", async () => {
    for (const t of READONLY_READABLE_TABLES) {
      expect(await code(ro, `SELECT * FROM public.${t}`), t).toBe("ALLOWED");
    }
    for (const t of NEW_TABLES.filter(
      (n) => !(READONLY_READABLE_TABLES as readonly string[]).includes(n),
    )) {
      expect(await code(ro, `SELECT * FROM public.${t}`), t).toBe("42501");
    }
  });

  it.each(NEW_TABLES)("cannot write %s, also after turning read-only off", async (t) => {
    const off = "SET default_transaction_read_only = off";
    for (const sql of [
      `INSERT INTO public.${t} DEFAULT VALUES`,
      `UPDATE public.${t} SET id = id`,
      `DELETE FROM public.${t}`,
      `TRUNCATE public.${t}`,
    ]) {
      expect(await code(ro, sql, off), sql).toBe("42501");
    }
  });
});
