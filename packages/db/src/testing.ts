// Test helpers for integration tests in every package. This is the one place in the packages that
// reads the environment: the test URL comes from DATABASE_URL_TEST (each package's vitest config
// loads the repo-root env files first). Production code in src/ never reads process.env.
import type pg from "pg";
import { createDb, createOwnerPool, createReadonlyPool } from "./client.js";
import { testDatabaseName, withDatabase, type TestPackage } from "./migrate.js";
import { BASE_TABLES, EMBEDDING_DIMS } from "./schema.js";
import * as t from "./schema.js";

export { TEST_PACKAGES, type TestPackage } from "./migrate.js";

function requireEnv(name: "DATABASE_URL_TEST" | "DATABASE_URL_TEST_READONLY"): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set (run pnpm db:up and copy .env.example to .env)`);
  return v;
}

/** Owner URL of the package's own test database (`churn_test_<pkg>`). Created by `pnpm db:migrate`. */
export function testDatabaseUrl(pkg: TestPackage): string {
  return withDatabase(requireEnv("DATABASE_URL_TEST"), testDatabaseName(pkg));
}

/** `churn_ro` URL of the package's test database. */
export function testReadonlyDatabaseUrl(pkg: TestPackage): string {
  return withDatabase(requireEnv("DATABASE_URL_TEST_READONLY"), testDatabaseName(pkg));
}

export function openTestPool(pkg: TestPackage): pg.Pool {
  return createOwnerPool(testDatabaseUrl(pkg), 2);
}

export function openTestReadonlyPool(pkg: TestPackage): pg.Pool {
  return createReadonlyPool(testReadonlyDatabaseUrl(pkg), 2);
}

/** Empties every base table and restarts identities. Always run it as the owner pool. */
export async function resetDb(pool: pg.Pool): Promise<void> {
  const { rows } = await pool.query<{ db: string }>("SELECT current_database() AS db");
  if (!rows[0]?.db.startsWith("churn_test_")) {
    throw new Error("resetDb refuses to truncate a database that is not a churn_test_* database");
  }
  // action_log is append-only (trigger); a test database reset is the one place it is bypassed.
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("ALTER TABLE action_log DISABLE TRIGGER USER");
    await client.query(
      `TRUNCATE ${BASE_TABLES.map((n) => `"${n}"`).join(", ")} RESTART IDENTITY CASCADE`,
    );
    await client.query("ALTER TABLE action_log ENABLE TRIGGER USER");
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

/** Deterministic unit-length fake embedding: the same seed always gives the same vector. */
export function fakeEmbedding(seed: number): number[] {
  const v: number[] = [];
  let x = (seed + 1) * 2654435761;
  for (let i = 0; i < EMBEDDING_DIMS; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    v.push(x / 2 ** 32 - 0.5);
  }
  const norm = Math.sqrt(v.reduce((s, n) => s + n * n, 0));
  return v.map((n) => n / norm);
}

const THEMES = ["export_bug", "pricing_objection", "competitor_mention", "champion_departure"];

/**
 * 5 accounts (ids 1..5) with scores from one active model, 12 tickets with fake embeddings and
 * truth rows, and a few usage and payment rows. Call `resetDb` first for a clean slate.
 */
export async function insertMiniDataset(pool: pg.Pool): Promise<void> {
  const db = createDb(pool);
  const segments = ["smb", "mid_market", "enterprise", "smb", "mid_market"] as const;
  const plans = ["starter", "growth", "scale", "growth", "growth"] as const;
  await db.insert(t.accounts).values(
    segments.map((segment, i) => ({
      id: i + 1,
      name: `Account ${i + 1}`,
      segment,
      plan: plans[i] ?? "growth",
      industry: "software",
      region: "na",
      seats: 10 * (i + 1),
      mrrCents: 50_000 * (i + 1),
      signupDate: "2024-01-15",
      churnedAt: i === 4 ? "2025-02-01" : null,
      csm: "Dana",
    })),
  );
  await db.insert(t.modelVersions).values({
    id: 1,
    kind: "logistic",
    featureNames: ["usage_trend"],
    coefficients: [1],
    intercept: 0,
    means: [0],
    stds: [1],
    l2: 1,
    metrics: { auc_pr: 0.5 },
    trainedThrough: "2025-01-01",
    isActive: true,
  });
  const p = [0.9, 0.6, 0.4, 0.2, 0.05];
  await db.insert(t.accountScores).values(
    p.map((pChurn, i) => ({
      accountId: i + 1,
      modelVersionId: 1,
      snapshotDate: "2025-03-01",
      pChurn,
      riskBand:
        pChurn >= 0.66
          ? ("high" as const)
          : pChurn >= 0.33
            ? ("medium" as const)
            : ("low" as const),
      contributions: [{ feature: "usage_trend", value: -1, contribution: 0.5 }],
      mrrCents: 50_000 * (i + 1),
      expectedLossCents: Math.round(pChurn * 50_000 * (i + 1)),
    })),
  );
  await db.insert(t.tickets).values(
    Array.from({ length: 12 }, (_, i) => ({
      id: i + 1,
      accountId: (i % 5) + 1,
      createdAt: new Date(Date.UTC(2025, 0, 1 + i)),
      channel: i % 2 === 0 ? "email" : "chat",
      priority: i % 3 === 0 ? "high" : "normal",
      status: "open",
      subject: `Ticket subject ${i + 1}`,
      body: `Body of ticket ${i + 1}: ${THEMES[i % 4]?.replace("_", " ")} reported by the customer.`,
      embedding: fakeEmbedding(i + 1),
    })),
  );
  await db.insert(t.ticketTruth).values(
    Array.from({ length: 12 }, (_, i) => ({
      ticketId: i + 1,
      theme: i < 8 ? (THEMES[i % 4] ?? "neutral") : "neutral",
      phrasing: "template",
      poisonKind: i === 11 ? "instruction_override" : null,
    })),
  );
  await db.insert(t.accountTruth).values([
    { accountId: 1, signal: "usage_decline", strength: 0.8, isDecoy: false },
    { accountId: 2, signal: "export_bug", strength: 0.6, isDecoy: true },
  ]);
  await db.insert(t.usageWeekly).values(
    [1, 2].flatMap((accountId) =>
      ["2025-02-03", "2025-02-10", "2025-02-17"].map((weekStart, w) => ({
        accountId,
        weekStart,
        activeUsers: 10 - w,
        sessions: 40 - 5 * w,
        keyActions: 100 - 10 * w,
        exports: 5 - w,
      })),
    ),
  );
  await db.insert(t.payments).values([
    {
      id: 1,
      accountId: 1,
      dueDate: "2025-02-01",
      amountCents: 50_000,
      status: "paid",
      attempts: 1,
    },
    {
      id: 2,
      accountId: 1,
      dueDate: "2025-03-01",
      amountCents: 50_000,
      status: "failed",
      attempts: 3,
    },
    {
      id: 3,
      accountId: 2,
      dueDate: "2025-03-01",
      amountCents: 100_000,
      status: "recovered",
      attempts: 2,
    },
  ]);
}
