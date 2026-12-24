import { createDb, type Db } from "@churn/db";
import { fakeEmbedding, openTestPool, resetDb } from "@churn/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSeedData, type SeedData } from "./build.js";
import { encodeInt8 } from "./cache.js";
import { EMBEDDING_MODEL } from "./cache.js";
import { parseQueryFile } from "./queries.js";
import { writeSeed } from "./write.js";

// A small dataset with fake vectors: this tests the writer, not the committed cache.
const OPTIONS = { seed: 11, referenceDate: "2026-09-30", accountCount: 150 };
let pool: ReturnType<typeof openTestPool>;
let db: Db;
let data: SeedData;

beforeAll(async () => {
  pool = openTestPool("data");
  db = createDb(pool);
  await resetDb(pool);
  data = await buildSeedData(OPTIONS, async (text) => encodeInt8(fakeEmbedding(text.length)));
}, 60_000);
afterAll(async () => {
  await pool.end();
});

const count = async (table: string): Promise<number> =>
  Number((await pool.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);

describe("writeSeed", () => {
  it("writes every table, dataset_meta and query embeddings", { timeout: 60_000 }, async () => {
    const v = fakeEmbedding(1);
    const queries = parseQueryFile(
      JSON.stringify({
        model: EMBEDDING_MODEL,
        queries: [{ text: "export errors", embedding: v }],
      }),
      "recorded",
    );
    await writeSeed(db, data, queries);
    expect(await count("accounts")).toBe(data.accounts.length);
    expect(await count("tickets")).toBe(data.tickets.length);
    expect(await count("ticket_truth")).toBe(data.ticketTruth.length);
    expect(await count("usage_weekly")).toBe(data.usageWeekly.length);
    expect(await count("account_scores")).toBe(data.accountScores.length);
    expect(await count("query_embeddings")).toBe(1);
    const meta = (await pool.query("SELECT * FROM dataset_meta")).rows[0];
    expect(meta.checksum).toBe(data.checksum);
    expect(meta.seed).toBe(OPTIONS.seed);
    expect(meta.embedding_model).toBe(EMBEDDING_MODEL);
    const active = await pool.query("SELECT kind FROM model_versions WHERE is_active");
    expect(active.rows).toEqual([{ kind: "logistic" }]);
    const fts = await pool.query(
      "SELECT count(*) AS n FROM tickets WHERE tsv @@ plainto_tsquery('english', 'export')",
    );
    expect(Number(fts.rows[0].n)).toBeGreaterThan(0);
  });

  it(
    "is idempotent: a second run replaces rather than duplicates",
    { timeout: 60_000 },
    async () => {
      await writeSeed(db, data);
      await writeSeed(db, data);
      expect(await count("accounts")).toBe(data.accounts.length);
      expect(await count("dataset_meta")).toBe(1);
      expect(await count("query_embeddings")).toBe(0);
    },
  );

  it("rolls back as one transaction when a write fails", { timeout: 60_000 }, async () => {
    await writeSeed(db, data);
    const broken: SeedData = {
      ...data,
      accountScores: [...data.accountScores, ...data.accountScores.slice(0, 1)],
    };
    await expect(writeSeed(db, broken)).rejects.toThrow();
    expect(await count("accounts")).toBe(data.accounts.length);
    expect(await count("tickets")).toBe(data.tickets.length);
    expect(await count("account_scores")).toBe(data.accountScores.length);
    expect(await count("dataset_meta")).toBe(1);
  });

  it(
    "with actions: refreshes query embeddings on the same dataset, refuses another one",
    { timeout: 60_000 },
    async () => {
      await writeSeed(db, data);
      await pool.query(
        `INSERT INTO actions (account_id, kind, payload, idempotency_key, proposed_by)
         SELECT min(id), 'discount', '{}', 'seed-test', 'agent' FROM accounts`,
      );
      const queries = parseQueryFile(
        JSON.stringify({
          model: EMBEDDING_MODEL,
          queries: [{ text: "export errors", embedding: fakeEmbedding(1) }],
        }),
        "recorded",
      );
      expect(await writeSeed(db, data, queries)).toBe("queries_only");
      expect(await count("query_embeddings")).toBe(1);
      expect(await count("actions")).toBe(1);
      await expect(writeSeed(db, { ...data, checksum: "other" })).rejects.toThrow(
        /another dataset/,
      );
      await pool.query("DELETE FROM actions");
    },
  );
});
