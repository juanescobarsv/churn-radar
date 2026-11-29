import { describe, expect, it } from "vitest";
import { generateTickets } from "../tickets/generate.js";
import { checksum } from "./checksum.js";
import { DEFAULT_REFERENCE_DATE, generateCore } from "./core.js";

// Three independent seeds: the contract is "a function of the options only", not "of one seed".
const SEEDS = [1, 20260930, 987654321] as const;
const T = 60_000;
const options = (seed: number) => ({
  seed,
  referenceDate: DEFAULT_REFERENCE_DATE,
  accountCount: 120,
});

describe("generator determinism across seeds", () => {
  const runs = SEEDS.map((seed) => ({
    seed,
    first: generateCore(options(seed)),
    second: generateCore(options(seed)),
  }));

  it.each(runs)("seed $seed reproduces byte-for-byte", { timeout: T }, ({ first, second }) => {
    expect(second).toEqual(first);
    expect(checksum(second)).toBe(checksum(first));
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });

  it("different seeds give different datasets", { timeout: T }, () => {
    const sums = runs.map((r) => checksum(r.first));
    expect(new Set(sums).size).toBe(SEEDS.length);
  });

  it.each(runs)("seed $seed keeps the structural invariants", { timeout: T }, ({ first }) => {
    expect(first.accounts).toHaveLength(120);
    const ids = first.accounts.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const a of first.accounts) {
      if (a.churnedAt !== null) expect(a.churnedAt >= a.signupDate).toBe(true);
      expect(a.signupDate <= first.referenceDate).toBe(true);
    }
    const known = new Set(ids);
    for (const rows of [first.subscriptions, first.payments, first.usageWeekly]) {
      expect(rows.every((r) => known.has(r.accountId))).toBe(true);
    }
    expect(first.subscriptions.every((s) => Number.isInteger(s.seats) && s.seats >= 1)).toBe(true);
    expect(
      first.usageWeekly.every((u) => Number.isInteger(u.keyActions) && u.keyActions >= 0),
    ).toBe(true);
  });

  it.each(runs)("seed $seed generates the same tickets twice", { timeout: T }, ({ first }) => {
    const a = generateTickets(first);
    const b = generateTickets(first);
    expect(b).toEqual(a);
    expect(a.length).toBeGreaterThan(0);
    const ids = a.map((t) => t.id);
    expect(ids).toEqual([...ids].sort((x, y) => x - y));
    expect(new Set(ids).size).toBe(ids.length);
  });
});
