import { describe, expect, it } from "vitest";
import { DEFAULT_REFERENCE_DATE, generateCore } from "../generator/core.js";
import { generateTickets } from "../tickets/generate.js";
import { addDays, buildSnapshots, dayNum } from "./features.js";
import type { ModelDataset } from "./types.js";

const SEEDS = [3, 20260930, 4242424] as const;
const T = 60_000;

function modelDataset(seed: number): ModelDataset {
  const core = generateCore({ seed, referenceDate: DEFAULT_REFERENCE_DATE, accountCount: 150 });
  return {
    referenceDate: core.referenceDate,
    accounts: core.accounts,
    subscriptions: core.subscriptions,
    payments: core.payments,
    usageWeekly: core.usageWeekly,
    tickets: generateTickets(core).map((t) => ({
      accountId: t.accountId,
      createdAt: t.createdAt,
      subject: t.subject,
      body: t.body,
    })),
  };
}

/** Drops everything the world learns after `date`, as if the dataset had been cut at that day. */
function knownAt(data: ModelDataset, date: string): ModelDataset {
  const day = dayNum(date);
  return {
    ...data,
    subscriptions: data.subscriptions
      .filter((s) => dayNum(s.startedAt) <= day)
      .map((s) => (s.endedAt !== null && dayNum(s.endedAt) > day ? { ...s, endedAt: null } : s)),
    payments: data.payments.filter((p) => dayNum(p.dueDate) <= day),
    usageWeekly: data.usageWeekly.filter((u) => dayNum(u.weekStart) + 7 <= day),
    tickets: data.tickets.filter((t) => dayNum(t.createdAt) <= day),
  };
}

describe("feature leakage (property over three seeds)", () => {
  it.each(SEEDS)(
    "seed %i: features at a snapshot depend only on data known by that day",
    { timeout: T },
    (seed) => {
      const data = modelDataset(seed);
      const start = data.accounts[0]?.signupDate ?? DEFAULT_REFERENCE_DATE;
      const dates = [90, 180, 270, 360].map((n) => addDays(start, n));
      for (const date of dates) {
        const full = buildSnapshots(data, [date]);
        const cut = buildSnapshots(knownAt(data, date), [date]);
        expect(full.length).toBeGreaterThan(0);
        expect(cut.map((s) => [s.accountId, s.features])).toEqual(
          full.map((s) => [s.accountId, s.features]),
        );
      }
    },
  );

  it.each(SEEDS)("seed %i: the label never changes a feature", { timeout: T }, (seed) => {
    const data = modelDataset(seed);
    const date = addDays(DEFAULT_REFERENCE_DATE, -200);
    const base = buildSnapshots(data, [date]);
    // Pretend nobody ever churns: only the label (and who is active) may differ, never features.
    const nobodyLeft = buildSnapshots(
      { ...data, accounts: data.accounts.map((a) => ({ ...a, churnedAt: null })) },
      [date],
    );
    const byId = new Map(nobodyLeft.map((s) => [s.accountId, s]));
    for (const s of base) expect(byId.get(s.accountId)?.features).toEqual(s.features);
  });
});
