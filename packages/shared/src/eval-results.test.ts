import { describe, expect, it } from "vitest";
import { EvalResults, metricMeetsTarget } from "./eval-results.js";

const pending = {
  status: "pending",
  provider: null,
  model: null,
  date: null,
  datasetChecksum: null,
  suites: [],
  ablation: [],
};

describe("EvalResults", () => {
  it("accepts a pending file", () => {
    expect(EvalResults.parse(pending).status).toBe("pending");
  });

  it("applies metric defaults and rejects a malformed case", () => {
    const ok = EvalResults.parse({
      ...pending,
      status: "complete",
      suites: [
        {
          id: "s",
          name: "S",
          metrics: [{ id: "m", label: "M", value: 0.9, target: 0.8 }],
          cases: [{ id: "c1", category: "a", passed: true }],
        },
      ],
    });
    expect(ok.suites[0]?.metrics[0]).toMatchObject({ direction: "min", unit: "ratio" });
    expect(() =>
      EvalResults.parse({ ...pending, suites: [{ id: "s", name: "S", metrics: [], cases: [{}] }] }),
    ).toThrow();
  });

  it("compares against the target in the metric direction", () => {
    expect(metricMeetsTarget({ value: 0.9, target: 0.8, direction: "min" })).toBe(true);
    expect(metricMeetsTarget({ value: 0.7, target: 0.8, direction: "min" })).toBe(false);
    expect(metricMeetsTarget({ value: 0.02, target: 0.05, direction: "max" })).toBe(true);
    expect(metricMeetsTarget({ value: 0.2, target: 0.05, direction: "max" })).toBe(false);
  });
});
