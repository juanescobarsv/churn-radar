import { describe, expect, it, vi } from "vitest";
import { checksum } from "./checksum.js";
import { DEFAULT_REFERENCE_DATE, DEFAULT_SEED, generateCore, type CoreDataset } from "./core.js";
import { DECOY, SIGNALS } from "./signals.js";

const OPTIONS = { seed: DEFAULT_SEED, referenceDate: DEFAULT_REFERENCE_DATE };
const T = 60_000;
let cached: CoreDataset | undefined;
const data = (): CoreDataset => (cached ??= generateCore(OPTIONS));

describe("generateCore determinism", () => {
  it("does not touch Date.now or Math.random", { timeout: T }, () => {
    const now = vi.spyOn(Date, "now").mockImplementation(() => {
      throw new Error("Date.now used");
    });
    const random = vi.spyOn(Math, "random").mockImplementation(() => {
      throw new Error("Math.random used");
    });
    try {
      expect(generateCore({ ...OPTIONS, accountCount: 50 }).accounts).toHaveLength(50);
    } finally {
      now.mockRestore();
      random.mockRestore();
    }
  });

  it("same seed deep-equals, different seed changes the checksum", { timeout: T }, () => {
    const a = generateCore({ ...OPTIONS, accountCount: 200 });
    const b = generateCore({ ...OPTIONS, accountCount: 200 });
    expect(b).toEqual(a);
    expect(checksum(a)).toBe(checksum(b));
    expect(checksum(generateCore({ ...OPTIONS, seed: 7, accountCount: 200 }))).not.toBe(
      checksum(a),
    );
  });

  it("pins the default-seed checksum", { timeout: T }, () => {
    expect(checksum(data())).toMatchInlineSnapshot(
      `"8ab961a2ff00b8c7211504c10f696dd804da179a684c3073725b9905778099ca"`,
    );
  });

  it("checksum ignores object key order", () => {
    expect(checksum({ a: 1, b: [{ c: 2, d: 3 }] })).toBe(checksum({ b: [{ d: 3, c: 2 }], a: 1 }));
  });
});

describe("generateCore defaults", () => {
  it("builds ~1,500 accounts over 18 months", { timeout: T }, () => {
    const d = data();
    expect(d.accounts).toHaveLength(1500);
    expect(d.windowStart).toBe("2025-04-01");
    expect(d.mrrMovements.length).toBeGreaterThan(1500);
    expect(d.usageWeekly.length).toBeGreaterThan(20_000);
  });

  it("monthly logo churn averages between 2% and 3%", { timeout: T }, () => {
    const d = data();
    const rates: number[] = [];
    for (let m = 0; m < 18; m++) {
      const start = `${2025 + Math.floor((3 + m) / 12)}-${String(((3 + m) % 12) + 1).padStart(2, "0")}-01`;
      const endMonth = (3 + m + 1) % 12;
      const endYear = 2025 + Math.floor((3 + m + 1) / 12);
      const end = `${endYear}-${String(endMonth + 1).padStart(2, "0")}-01`;
      const active = d.accounts.filter(
        (a) => a.signupDate < start && (a.churnedAt === null || a.churnedAt >= start),
      ).length;
      const churned = d.accounts.filter(
        (a) => a.churnedAt && a.churnedAt >= start && a.churnedAt < end,
      ).length;
      if (active > 0) rates.push(churned / active);
    }
    const mean = rates.reduce((s, r) => s + r, 0) / rates.length;
    expect(mean).toBeGreaterThan(0.02);
    expect(mean).toBeLessThan(0.03);
  });
});

describe("planted signals", () => {
  it("documents every signal with a prevalence and hazard", () => {
    for (const spec of Object.values(SIGNALS)) {
      expect(spec.prevalence).toBeGreaterThan(0);
      expect(spec.hazardMultiplier).toBeGreaterThan(1);
    }
  });

  it("has at least 5% decoys, all healthy", { timeout: T }, () => {
    const d = data();
    const decoys = d.accountTruth.filter((t) => t.isDecoy);
    expect(decoys.length / d.accounts.length).toBeGreaterThanOrEqual(0.05);
    const churned = new Set(d.accounts.filter((a) => a.churnedAt).map((a) => a.id));
    const decoyChurn = decoys.filter((t) => churned.has(t.accountId)).length / decoys.length;
    expect(decoyChurn).toBeLessThan(0.1);
    expect(DECOY.hazardMultiplier).toBeLessThan(1);
  });

  it("signal accounts churn more often than plain accounts", { timeout: T }, () => {
    const d = data();
    const churned = new Set(d.accounts.filter((a) => a.churnedAt).map((a) => a.id));
    const rate = (pred: (s: string, decoy: boolean) => boolean): number => {
      const rows = d.accountTruth.filter((t) => pred(t.signal, t.isDecoy));
      return rows.filter((t) => churned.has(t.accountId)).length / rows.length;
    };
    const plain = rate((s, decoy) => s === "none" && !decoy);
    for (const key of Object.keys(SIGNALS)) {
      expect(rate((s) => s === key)).toBeGreaterThan(plain);
    }
  });

  it("exposes the four ticket-theme flags per account", { timeout: T }, () => {
    const d = data();
    const truthById = new Map(d.accountTruth.map((t) => [t.accountId, t.signal]));
    for (const f of d.accountFlags) {
      const flagged = Object.entries(f.themes).filter(([, on]) => on);
      expect(flagged.length).toBeLessThanOrEqual(1);
      if (flagged[0]) expect(truthById.get(f.accountId)).toBe(flagged[0][0]);
    }
    for (const theme of [
      "export_bug",
      "pricing_objection",
      "competitor_mention",
      "champion_departure",
    ] as const) {
      expect(d.accountFlags.some((f) => f.themes[theme])).toBe(true);
    }
  });

  it("usage decline accounts end far below where they started", { timeout: T }, () => {
    const d = data();
    const ids = new Set(
      d.accountTruth.filter((t) => t.signal === "usage_decline").map((t) => t.accountId),
    );
    const byAccount = new Map<number, number[]>();
    for (const u of d.usageWeekly) {
      if (ids.has(u.accountId))
        byAccount.set(u.accountId, [...(byAccount.get(u.accountId) ?? []), u.sessions]);
    }
    const ratios = [...byAccount.values()]
      .filter((s) => s.length >= 24)
      .map(
        (s) =>
          (s.slice(-4).reduce((a, b) => a + b, 0) / s.slice(0, 8).reduce((a, b) => a + b, 0)) * 2,
      );
    expect(ratios.length).toBeGreaterThan(10);
    const mean = ratios.reduce((a, b) => a + b, 0) / ratios.length;
    expect(mean).toBeLessThan(0.6);
  });
});

describe("signal effects", () => {
  it("seat contraction accounts contract more often than plain accounts", { timeout: T }, () => {
    const d = data();
    const share = (pred: (signal: string) => boolean): number => {
      const ids = new Set(d.accountTruth.filter((t) => pred(t.signal)).map((t) => t.accountId));
      const hit = new Set(
        d.mrrMovements
          .filter((m) => m.kind === "contraction" && ids.has(m.accountId))
          .map((m) => m.accountId),
      );
      return hit.size / ids.size;
    };
    expect(share((s) => s === "seat_contraction")).toBeGreaterThan(0.5);
    expect(share((s) => s === "none")).toBeLessThan(0.2);
  });

  it("failed payment accounts fail more invoices than plain accounts", { timeout: T }, () => {
    const d = data();
    const failRate = (signal: string): number => {
      const ids = new Set(
        d.accountTruth.filter((t) => t.signal === signal).map((t) => t.accountId),
      );
      const rows = d.payments.filter((p) => ids.has(p.accountId));
      return rows.filter((p) => p.status !== "paid").length / rows.length;
    };
    expect(failRate("failed_payments")).toBeGreaterThan(failRate("none") * 2);
  });
});

describe("invariants", () => {
  it("movements are month-ordered, inside the window, and chain mrrAfter", { timeout: T }, () => {
    const d = data();
    let prev: (typeof d.mrrMovements)[number] | undefined;
    for (const m of d.mrrMovements) {
      expect(m.month >= d.windowStart).toBe(true);
      if (prev && prev.accountId === m.accountId) {
        expect(m.month >= prev.month).toBe(true);
        expect(m.mrrAfterCents).toBe(prev.mrrAfterCents + m.deltaCents);
      }
      prev = m;
    }
  });

  it("movements per account sum to current MRR", { timeout: T }, () => {
    const d = data();
    const sums = new Map<number, number>();
    const lastAfter = new Map<number, number>();
    for (const m of d.mrrMovements) {
      sums.set(m.accountId, (sums.get(m.accountId) ?? 0) + m.deltaCents);
      lastAfter.set(m.accountId, m.mrrAfterCents);
    }
    for (const a of d.accounts) {
      expect(sums.get(a.id)).toBe(a.mrrCents);
      expect(lastAfter.get(a.id)).toBe(a.mrrCents);
    }
  });

  it(
    "churned accounts have one churn movement and no later usage or payments",
    { timeout: T },
    () => {
      const d = data();
      const churnMoves = new Map<number, number>();
      for (const m of d.mrrMovements) {
        if (m.kind === "churn") churnMoves.set(m.accountId, (churnMoves.get(m.accountId) ?? 0) + 1);
      }
      const churnedAt = new Map(d.accounts.map((a) => [a.id, a.churnedAt]));
      for (const a of d.accounts) {
        expect(churnMoves.get(a.id) ?? 0).toBe(a.churnedAt ? 1 : 0);
      }
      for (const u of d.usageWeekly) {
        const c = churnedAt.get(u.accountId);
        if (c) expect(u.weekStart <= c).toBe(true);
      }
      for (const p of d.payments) {
        const c = churnedAt.get(p.accountId);
        if (c) expect(p.dueDate <= c).toBe(true);
        expect(p.dueDate <= DEFAULT_REFERENCE_DATE).toBe(true);
      }
    },
  );

  it("ids are stable, ordered and unique; usage keys are unique", { timeout: T }, () => {
    const d = data();
    d.accounts.forEach((a, i) => expect(a.id).toBe(i + 1));
    const dates = d.accounts.map((a) => a.signupDate);
    expect(dates).toEqual([...dates].sort());
    d.mrrMovements.forEach((m, i) => expect(m.id).toBe(i + 1));
    d.payments.forEach((p, i) => expect(p.id).toBe(i + 1));
    d.subscriptions.forEach((s, i) => expect(s.id).toBe(i + 1));
    expect(new Set(d.accounts.map((a) => a.name)).size).toBe(d.accounts.length);
    expect(new Set(d.usageWeekly.map((u) => `${u.accountId}:${u.weekStart}`)).size).toBe(
      d.usageWeekly.length,
    );
    expect(d.accountTruth).toHaveLength(d.accounts.length);
  });

  it("subscriptions chain without gaps and match the account", { timeout: T }, () => {
    const d = data();
    const byAccount = new Map<number, typeof d.subscriptions>();
    for (const s of d.subscriptions) {
      byAccount.set(s.accountId, [...(byAccount.get(s.accountId) ?? []), s]);
    }
    for (const a of d.accounts) {
      const subs = byAccount.get(a.id) ?? [];
      for (let i = 1; i < subs.length; i++) expect(subs[i - 1]?.endedAt).toBe(subs[i]?.startedAt);
      const last = subs.at(-1);
      expect(last).toBeDefined();
      if (!last) continue;
      expect(last.endedAt).toBe(a.churnedAt);
      expect(last.seats).toBe(a.seats);
      expect(last.plan).toBe(a.plan);
    }
  });

  it("a custom reference date and size are respected", { timeout: T }, () => {
    const d = generateCore({ seed: 3, referenceDate: "2027-02-15", accountCount: 120, months: 6 });
    expect(d.accounts).toHaveLength(120);
    expect(d.windowStart).toBe("2026-09-01");
    expect(d.usageWeekly.every((u) => u.weekStart <= "2027-02-15")).toBe(true);
  });
});
