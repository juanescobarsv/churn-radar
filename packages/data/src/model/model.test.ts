import { describe, expect, it } from "vitest";
import {
  FEATURE_NAMES,
  addDays,
  buildSnapshots,
  imputeEarlyAdoption,
  splitSnapshots,
} from "./features.js";
import { aucPr, expectedCalibrationError, liftAtTopDecile } from "./metrics.js";
import {
  contributions,
  fitHeuristic,
  fitLogistic,
  fitMajority,
  predict,
  type ChurnModel,
  type TrainingRow,
} from "./models.js";
import { tagTicket } from "./tagger.js";
import type { ModelDataset, Snapshot } from "./types.js";

function pick(snaps: Snapshot[], id: number, date: string): Snapshot {
  const s = snaps.find((x) => x.accountId === id && x.snapshotDate === date);
  if (!s) throw new Error(`missing snapshot ${id} ${date}`);
  return s;
}

function dataset(): ModelDataset {
  const weeks = (id: number, from: string, n: number, v: (i: number) => number) =>
    Array.from({ length: n }, (_, i) => ({
      accountId: id,
      weekStart: addDays(from, 7 * i),
      keyActions: v(i),
    }));
  return {
    referenceDate: "2025-12-31",
    accounts: [
      { id: 1, signupDate: "2025-01-06", churnedAt: "2025-07-20" },
      { id: 2, signupDate: "2025-01-06", churnedAt: null },
    ],
    subscriptions: [
      { accountId: 1, seats: 10, startedAt: "2025-01-06", endedAt: "2025-05-01" },
      { accountId: 1, seats: 5, startedAt: "2025-05-01", endedAt: null },
      { accountId: 2, seats: 8, startedAt: "2025-01-06", endedAt: null },
    ],
    payments: [
      { accountId: 1, dueDate: "2025-06-15", status: "failed" },
      { accountId: 1, dueDate: "2025-05-15", status: "paid" },
    ],
    usageWeekly: [
      ...weeks(1, "2025-01-06", 28, (i) => (i < 20 ? 50 : 10)),
      ...weeks(2, "2025-01-06", 50, () => 40),
    ],
    tickets: [
      {
        accountId: 1,
        createdAt: "2025-06-01T10:00:00Z",
        subject: "Export failing",
        body: "CSV export error EXP-4012",
      },
      {
        accountId: 1,
        createdAt: "2025-06-20T10:00:00Z",
        subject: "Question",
        body: "How do I add a user?",
      },
    ],
  };
}

describe("tagTicket", () => {
  it("tags themes from text and defaults to neutral", () => {
    expect(tagTicket("Export failing", "error EXP-4012")).toBe("export_bug");
    expect(tagTicket("Pricing", "your price is too high for our budget")).toBe("pricing_objection");
    expect(tagTicket("Hi", "we are evaluating an alternative")).toBe("competitor_mention");
    expect(tagTicket("FYI", "Dana left the company, new admin is Sam")).toBe("champion_departure");
    expect(tagTicket("Hello", "How do I add a user?")).toBe("neutral");
  });
});

describe("buildSnapshots", () => {
  it("computes named features and the 60-day label", () => {
    const snaps = buildSnapshots(dataset(), ["2025-06-30", "2025-12-01"]);
    const s1 = pick(snaps, 1, "2025-06-30");
    expect(Object.keys(s1.features)).toEqual(FEATURE_NAMES);
    expect(s1.label).toBe(true); // churns 2025-07-20, within 60 days
    expect(s1.features.seat_change).toBeCloseTo(5 / 10 - 1);
    expect(s1.features.failed_payments_90d).toBe(1);
    expect(s1.features.tickets_export_bug_90d).toBe(1);
    expect(s1.features.usage_trend).toBeCloseTo(-0.75);
    expect(s1.features.early_adoption).toBe(5); // 50 key actions a week, 10 seats at signup
    expect(s1.features.has_early_window).toBe(1);
    expect(s1.features.tenure_days).toBe(175);
    expect(pick(snaps, 2, "2025-06-30").label).toBe(false);
    // Account 1 has churned by December; its window for account 2 is incomplete, so unlabelled.
    expect(snaps.some((s) => s.accountId === 1 && s.snapshotDate === "2025-12-01")).toBe(false);
    expect(pick(snaps, 2, "2025-12-01").label).toBeNull();
  });

  it("does not leak: events after the snapshot leave its features unchanged", () => {
    const base = dataset();
    const date = "2025-06-30";
    const before = buildSnapshots(base, [date]);
    const changed: ModelDataset = {
      ...base,
      payments: [...base.payments, { accountId: 2, dueDate: "2025-07-02", status: "failed" }],
      usageWeekly: base.usageWeekly.map((u) =>
        u.weekStart > "2025-06-23" ? { ...u, keyActions: 0 } : u,
      ),
      tickets: [
        ...base.tickets,
        {
          accountId: 2,
          createdAt: "2025-07-01T00:00:00Z",
          subject: "Export",
          body: "export failed EXP-1234",
        },
      ],
      subscriptions: [
        ...base.subscriptions.map((s) => (s.accountId === 2 ? { ...s, endedAt: "2025-07-01" } : s)),
        { accountId: 2, seats: 1, startedAt: "2025-07-01", endedAt: null },
      ],
    };
    const after = buildSnapshots(changed, [date]);
    expect(after.map((s) => s.features)).toEqual(before.map((s) => s.features));
  });
});

describe("early adoption", () => {
  // Same usage per seat; account 1 signed up before the usage history starts.
  const data = (): ModelDataset => ({
    referenceDate: "2025-12-31",
    accounts: [
      { id: 1, signupDate: "2024-01-01", churnedAt: null },
      { id: 2, signupDate: "2025-01-06", churnedAt: null },
      { id: 3, signupDate: "2025-01-06", churnedAt: null },
    ],
    subscriptions: [10, 10, 200].map((seats, i) => ({
      accountId: i + 1,
      seats,
      startedAt: i === 0 ? "2024-01-01" : "2025-01-06",
      endedAt: null,
    })),
    payments: [],
    usageWeekly: [50, 50, 1000].flatMap((keyActions, i) =>
      Array.from({ length: 45 }, (_, w) => ({
        accountId: i + 1,
        weekStart: addDays("2025-01-06", 7 * w),
        keyActions,
      })),
    ),
    tickets: [],
  });

  it("is per seat, and an account without early weeks is neither lowest nor highest", () => {
    const dates = ["2025-03-01", "2025-07-01", "2025-08-01"];
    const { holdout } = imputeEarlyAdoption(splitSnapshots(buildSnapshots(data(), dates), 2));
    const at = (id: number) => pick(holdout, id, "2025-08-01").features;
    expect(at(2).early_adoption).toBe(5);
    expect(at(3).early_adoption).toBe(5);
    expect(at(1).early_adoption).toBe(5);
    expect([1, 2, 3].map((id) => at(id).has_early_window)).toEqual([0, 1, 1]);
  });
});

describe("splitSnapshots", () => {
  it("keeps a 60-day gap between the last training and first holdout snapshot", () => {
    const dates = [
      "2025-01-31",
      "2025-02-28",
      "2025-03-31",
      "2025-04-30",
      "2025-05-31",
      "2025-06-30",
    ];
    const mk = (d: string): Snapshot => ({
      accountId: 1,
      snapshotDate: d,
      features: {},
      label: false,
    });
    const snaps = [...dates.map(mk), { ...mk("2025-12-01"), label: null }];
    const r = splitSnapshots(snaps, 2);
    expect(r.holdout.map((s) => s.snapshotDate)).toEqual(["2025-05-31", "2025-06-30"]);
    const lastTrain =
      r.train
        .map((s) => s.snapshotDate)
        .sort()
        .at(-1) ?? "";
    expect((Date.parse("2025-05-31") - Date.parse(lastTrain)) / 86_400_000).toBeGreaterThanOrEqual(
      60,
    );
    expect(r.current).toHaveLength(1);
    expect(r.gap.length).toBeGreaterThan(0);
  });
});

describe("metrics", () => {
  it("aucPr matches hand-computed average precision", () => {
    // ranks: +, -, +, -  => (1/1 + 2/3) / 2
    expect(aucPr([0.9, 0.8, 0.7, 0.6], [true, false, true, false])).toBeCloseTo(5 / 6, 10);
    // constant scores collapse to the base rate
    expect(aucPr([0.5, 0.5, 0.5, 0.5], [true, false, false, false])).toBeCloseTo(0.25, 10);
  });
  it("liftAtTopDecile matches hand-computed lift", () => {
    const scores = Array.from({ length: 10 }, (_, i) => 1 - i / 10);
    const labels = scores.map((_, i) => i === 0 || i === 4);
    expect(liftAtTopDecile(scores, labels)).toBeCloseTo(1 / 0.2, 10);
  });
  it("liftAtTopDecile does not depend on the row order of equal scores", () => {
    const labels = Array.from({ length: 100 }, (_, i) => i < 5);
    expect(liftAtTopDecile(Array(100).fill(0.5) as number[], labels)).toBeCloseTo(1, 10);
    const someTied = labels.map((_, i) => (i < 5 ? 0.9 : 0.1));
    expect(liftAtTopDecile(someTied, labels)).toBeCloseTo(10, 10);
  });
  it("expectedCalibrationError matches hand-computed ECE", () => {
    // bin 0.1: |0 - 0.1| * 0.5 = 0.05; bin 0.9: |0.5 - 0.9| * 0.5 = 0.2
    expect(expectedCalibrationError([0.1, 0.1, 0.9, 0.9], [false, false, true, false])).toBeCloseTo(
      0.25,
      10,
    );
  });
});

describe("models", () => {
  const names = ["usage_trend", "failed_payments_90d", "tenure_days", "seat_change"];
  const rows = (): TrainingRow[] => {
    let s = 12345;
    const rnd = () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
    return Array.from({ length: 1500 }, () => {
      const usage = rnd() * 2 - 1;
      const failed = Math.floor(rnd() * 4);
      const idle = rnd() * 60;
      const seat = rnd() * -0.6;
      const logit = -2.2 - 1.5 * usage + 1.2 * failed - 5 * seat + 0.01 * idle;
      return {
        features: {
          usage_trend: usage,
          failed_payments_90d: failed,
          tenure_days: idle,
          seat_change: seat,
        },
        label: rnd() < 1 / (1 + Math.exp(-logit)),
      };
    });
  };

  it("logistic beats heuristic beats majority on AUC-PR, deterministically", () => {
    const all = rows();
    const train = all.slice(0, 1000);
    const test = all.slice(1000);
    const labels = test.map((r) => r.label);
    const score = (m: ChurnModel) =>
      aucPr(
        test.map((r) => predict(m, r.features)),
        labels,
      );
    const logistic = fitLogistic(train, names);
    expect(fitLogistic(train, names)).toEqual(logistic);
    const l = score(logistic);
    const h = score(fitHeuristic());
    const m = score(fitMajority(train));
    expect(l).toBeGreaterThan(h);
    expect(h).toBeGreaterThan(m);
  }, 15_000);

  it("contributions returns the top 5 by |coefficient x standardized value|", () => {
    const model = fitLogistic(rows(), names);
    const c = contributions(model, {
      usage_trend: -1,
      failed_payments_90d: 3,
      tenure_days: 50,
      seat_change: -0.5,
    });
    expect(c).toHaveLength(names.length);
    const x = {
      usage_trend: -1,
      failed_payments_90d: 3,
      tenure_days: 50,
      seat_change: -0.5,
    };
    const trainRows = rows();
    names.forEach((n, j) => {
      const avg = trainRows.reduce((s, r) => s + (r.features[n] ?? 0), 0) / trainRows.length;
      expect(model.means[j]).toBeCloseTo(avg, 10);
      const got = c.find((k) => k.feature === n);
      const expected =
        ((model.coefficients[j] ?? 0) * ((x[n as keyof typeof x] ?? 0) - (model.means[j] ?? 0))) /
        (model.stds[j] ?? 1);
      expect(got?.contribution).toBeCloseTo(expected, 10);
    });
    expect(() => fitLogistic([], names)).toThrow(/empty/);
    expect(() => splitSnapshots([], 2)).toThrow(/empty/);
    const abs = c.map((x) => Math.abs(x.contribution));
    expect(abs).toEqual([...abs].sort((a, b) => b - a));
    const wide = {
      ...model,
      featureNames: [...names, "a", "b"],
      coefficients: [...model.coefficients, 0, 0],
      means: [...model.means, 0, 0],
      stds: [...model.stds, 1, 1],
    };
    expect(contributions(wide, {})).toHaveLength(5);
  });
});
