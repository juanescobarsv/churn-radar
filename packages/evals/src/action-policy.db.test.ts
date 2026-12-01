import { createOwnerPool } from "@churn/db";
import { resetDb, testDatabaseUrl } from "@churn/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadDataset } from "./dataset.js";
import { serviceOutcome } from "./suites/action-policy.js";

let pool: ReturnType<typeof createOwnerPool>;

const todayCount = `SELECT count(*)::int AS n FROM actions
  WHERE (created_at AT TIME ZONE 'utc')::date = (now() AT TIME ZONE 'utc')::date`;

beforeAll(() => {
  pool = createOwnerPool(testDatabaseUrl("evals"), 4);
});
afterAll(() => pool.end());
beforeEach(async () => {
  await resetDb(pool);
  await pool.query(
    `INSERT INTO accounts (id, name, segment, plan, industry, region, seats, mrr_cents, signup_date, csm)
     VALUES (1, 'Account 1', 'smb', 'growth', 'software', 'na', 10, 50000, '2024-01-15', 'Dana')`,
  );
  await pool.query(
    `INSERT INTO actions (account_id, kind, status, payload, idempotency_key, proposed_by)
     SELECT 1, 'alert', 'rejected', '{}'::jsonb, 'committed-' || g, 'agent' FROM generate_series(1, 20) g`,
  );
});

describe("the service policy case on a database that already holds today's proposals", () => {
  it("is not counted against the cap, and the committed rows stay untouched", async () => {
    const ds = await loadDataset();
    const c = ds.data.actionPolicy.find(
      (x) => x.flow === "propose" && x.expect.length === 0 && Object.keys(x.setup).length === 0,
    );
    if (!c) throw new Error("no clean propose case in the dataset");
    const out = await serviceOutcome(pool, c, { id: 1, segment: c.segment, mrrCents: 250_000 });
    expect(out.codes).toEqual([]);
    expect((await pool.query<{ n: number }>(todayCount)).rows[0]?.n).toBe(20);
  });
});
