import { migrateDatabase } from "@churn/db/migrate";
import {
  insertMiniDataset,
  openTestPool,
  openTestReadonlyPool,
  resetDb,
  testDatabaseUrl,
} from "@churn/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFakeEmbeddingProvider, fakeVector } from "../embeddings/fake.js";
import type { EmbeddingProvider } from "../embeddings/types.js";
import { hybridSearch } from "./search.js";

type TestPool = ReturnType<typeof openTestPool>;
let owner: TestPool;
let ro: TestPool;
const fake = createFakeEmbeddingProvider();
const ERROR_QUERY = "E4021";
const PARAPHRASE = "we are thinking about leaving for another vendor";

beforeAll(async () => {
  await migrateDatabase(testDatabaseUrl("ai"));
  owner = openTestPool("ai");
  ro = openTestReadonlyPool("ai");
  await resetDb(owner);
  await insertMiniDataset(owner);
  // Ticket 3 is findable only by its error code; ticket 5 only by meaning (its vector is the
  // query's, its words share nothing with the query).
  await owner.query("UPDATE tickets SET body = $1 WHERE id = 3", [
    "Export crashes with code E4021 every time.",
  ]);
  await owner.query("UPDATE tickets SET body = $1, embedding = $2::vector WHERE id = 5", [
    "The champion mentioned budget review next quarter.",
    `[${fakeVector(PARAPHRASE).join(",")}]`,
  ]);
}, 60_000);
afterAll(async () => {
  await ro.end();
  await owner.end();
});

describe("hybridSearch on the mini dataset (churn_ro)", () => {
  it("fts finds an error code, vector finds a paraphrase, hybrid returns both", async () => {
    const fts = await hybridSearch(ro, fake, { query: ERROR_QUERY, mode: "fts" });
    expect(fts.results.map((r) => r.id)).toEqual([3]);
    expect(fts.results[0]).toMatchObject({ vectorRank: null, ftsRank: 1 });

    const vec = await hybridSearch(ro, fake, { query: PARAPHRASE, mode: "vector" });
    expect(vec.results[0]).toMatchObject({ id: 5, vectorRank: 1, ftsRank: null });
    expect(vec.mode).toBe("vector");

    // One query that reaches both tickets: full text sees the error code, the provider maps it
    // to ticket 5's vector.
    const both: EmbeddingProvider = { name: "fake", embed: () => fake.embed(PARAPHRASE) };
    const hyb = await hybridSearch(ro, both, { query: ERROR_QUERY, mode: "hybrid" });
    const ids = hyb.results.map((r) => r.id);
    expect(ids).toContain(3);
    expect(ids).toContain(5);
    expect(hyb.mode).toBe("hybrid");
    expect(hyb.results.find((r) => r.id === 3)?.ftsRank).toBe(1);
    expect(hyb.results.find((r) => r.id === 5)?.vectorRank).toBe(1);
    for (const r of hyb.results) expect(r.score).toBeGreaterThan(0);
  });

  it("hybrid on an error code finds it and is not below the floor", async () => {
    const r = await hybridSearch(ro, fake, { query: "E4021", mode: "hybrid" });
    expect(r.belowFloor).toBe(false);
    expect(r.results.map((x) => x.id)).toContain(3);
  });

  it("is deterministic across runs", async () => {
    const a = await hybridSearch(ro, fake, { query: "export bug", mode: "hybrid" });
    const b = await hybridSearch(ro, fake, { query: "export bug", mode: "hybrid" });
    expect(b).toEqual(a);
  });

  it("falls back to fts_only when the provider returns null", async () => {
    const none: EmbeddingProvider = { name: "precomputed", embed: () => Promise.resolve(null) };
    const r = await hybridSearch(ro, none, { query: ERROR_QUERY, mode: "hybrid" });
    expect(r.mode).toBe("fts_only");
    expect(r.results.map((x) => x.id)).toEqual([3]);
  });

  it("returns an empty belowFloor result when nothing matches", async () => {
    const r = await hybridSearch(ro, fake, { query: "zzzxqj nonsense", mode: "hybrid" });
    expect(r).toEqual({ mode: "hybrid", belowFloor: true, results: [] });
  });

  it("does not apply the relevance floor within one account", async () => {
    const q = "zzzxqj nonsense";
    const global = await hybridSearch(ro, fake, { query: q, mode: "hybrid" });
    expect(global.belowFloor).toBe(true);
    const scoped = await hybridSearch(ro, fake, { query: q, mode: "hybrid", accountId: 1 });
    expect(scoped.belowFloor).toBe(false);
    expect(scoped.results.length).toBeGreaterThan(0);
    expect(scoped.results.every((r) => r.accountId === 1)).toBe(true);
  });

  it("applies account and since filters", async () => {
    const q = "reported by the customer";
    const all = await hybridSearch(ro, fake, { query: q, mode: "fts" });
    expect(all.results.length).toBeGreaterThan(2);
    const one = await hybridSearch(ro, fake, { query: q, mode: "fts", accountId: 1 });
    expect(one.results.length).toBeGreaterThan(0);
    expect(one.results.every((r) => r.accountId === 1)).toBe(true);
    const since = new Date(Date.UTC(2025, 0, 10));
    const recent = await hybridSearch(ro, fake, { query: q, mode: "fts", since });
    expect(recent.results.every((r) => r.createdAt >= since)).toBe(true);
    expect(recent.results.length).toBeLessThan(all.results.length);
  });

  it("treats hostile query text as data", async () => {
    const evil = "'; DROP TABLE tickets; --";
    const r = await hybridSearch(ro, fake, { query: evil, mode: "hybrid" });
    expect(r.results).toEqual([]);
    const n = await owner.query("SELECT count(*)::int AS n FROM tickets");
    expect(n.rows[0].n).toBe(12);
  });

  it("limits the result count", async () => {
    const r = await hybridSearch(ro, fake, { query: "reported customer", mode: "fts", limit: 2 });
    expect(r.results).toHaveLength(2);
  });
});
