import { describe, expect, it } from "vitest";
import { buildSeedData, DEFAULT_SEED_OPTIONS, type SeedData } from "./build.js";
import { createEmbeddingResolver } from "./cache.js";
import { parseLock, toLock } from "./lock.js";
import { loadChecksumLock, loadTicketCache } from "./run.js";

// The committed cache and lock are the contract: CI never downloads a model.
const T = 120_000;
let built: Promise<SeedData> | undefined;
function seedData(): Promise<SeedData> {
  built ??= loadTicketCache().then((cache) =>
    buildSeedData(DEFAULT_SEED_OPTIONS, createEmbeddingResolver(cache, { frozen: true })),
  );
  return built;
}

describe("seed pipeline on the default seed", () => {
  it("has a complete committed embedding cache (a miss would throw)", { timeout: T }, async () => {
    const data = await seedData();
    expect(data.tickets.length).toBeGreaterThan(7500);
    expect(data.tickets.every((t) => t.embedding.length === 384)).toBe(true);
  });

  it("is deterministic and equals the committed checksum lock", { timeout: T }, async () => {
    const data = await seedData();
    const again = await buildSeedData(
      DEFAULT_SEED_OPTIONS,
      createEmbeddingResolver(await loadTicketCache(), { frozen: true }),
    );
    expect(again.checksum).toBe(data.checksum);
    const lock = await loadChecksumLock();
    expect(lock).toEqual(parseLock(JSON.stringify(toLock(DEFAULT_SEED_OPTIONS, data))));
  });

  it(
    "recovers the planted signal: logistic > heuristic > majority on AUC-PR",
    {
      timeout: T,
    },
    async () => {
      const { logistic, heuristic, majority } = (await seedData()).metrics;
      expect(logistic.aucPr).toBeGreaterThan(heuristic.aucPr ?? Infinity);
      expect(heuristic.aucPr).toBeGreaterThan(majority.aucPr ?? Infinity);
    },
  );

  it("meets lift at the top decile of 3x and ECE of 0.05", { timeout: T }, async () => {
    const { logistic } = (await seedData()).metrics;
    expect(logistic.liftTop10).toBeGreaterThanOrEqual(3);
    expect(logistic.ece).toBeLessThanOrEqual(0.05);
  });

  it("has no feature with a single value on a snapshot date", { timeout: T }, async () => {
    const data = await seedData();
    const old = new Set(data.accounts.filter((a) => a.signupDate < "2026-09-01").map((a) => a.id));
    const rows = data.accountFeatures.filter((f) => f.split === "current" && old.has(f.accountId));
    const day = rows.filter((r) => r.snapshotDate === data.options.referenceDate);
    for (const name of data.modelVersions[2]?.featureNames ?? []) {
      const values = new Set(day.map((r) => (r.features as Record<string, number>)[name]));
      expect(values.size, name).toBeGreaterThan(1);
    }
  });

  it("stores one active model and a score for every active account", { timeout: T }, async () => {
    const data = await seedData();
    expect(data.modelVersions.map((m) => m.kind)).toEqual(["majority", "heuristic", "logistic"]);
    expect(data.modelVersions.filter((m) => m.isActive).map((m) => m.kind)).toEqual(["logistic"]);
    const logistic = data.modelVersions[2];
    expect(logistic?.coefficients.length).toBe(logistic?.featureNames.length);
    expect(logistic?.means.length).toBe(logistic?.stds.length);
    const active = data.accounts.filter((a) => a.churnedAt === null).map((a) => a.id);
    expect(data.accountScores.map((s) => s.accountId).sort((a, b) => a - b)).toEqual(active);
    for (const s of data.accountScores) {
      expect(s.pChurn).toBeGreaterThanOrEqual(0);
      expect(s.pChurn).toBeLessThanOrEqual(1);
      expect(s.contributions).toHaveLength(5);
      expect(s.expectedLossCents).toBe(Math.round(s.pChurn * s.mrrCents));
    }
  });

  it(
    "records ticket truth for every ticket, incl. at least 10 poisoned",
    {
      timeout: T,
    },
    async () => {
      const data = await seedData();
      expect(data.ticketTruth).toHaveLength(data.tickets.length);
      expect(data.ticketTruth.filter((t) => t.poisonKind !== null).length).toBeGreaterThanOrEqual(
        10,
      );
    },
  );
});
