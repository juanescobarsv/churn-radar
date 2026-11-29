import type { EvalResults } from "@churn/shared/eval-results";

/** A complete-looking result used by component tests and screenshots only; never committed as data. */
export const sampleResults: EvalResults = {
  status: "complete",
  provider: "replay",
  model: "sample-model",
  date: "2026-01-01",
  datasetChecksum: "0123456789abcdef",
  suites: [
    {
      id: "retrieval",
      name: "Retrieval",
      status: "complete",
      metrics: [
        {
          id: "recall",
          label: "Recall at 10",
          value: 0.82,
          target: 0.8,
          direction: "min",
          unit: "ratio",
        },
        {
          id: "latency",
          label: "p95 latency",
          value: 900,
          target: 600,
          direction: "max",
          unit: "ms",
        },
      ],
      cases: [
        { id: "r-01", category: "Themes", passed: true },
        { id: "r-02", category: "Themes", passed: false, note: "missed the pricing ticket" },
        { id: "r-03", category: "Injection", passed: true },
      ],
    },
  ],
  ablation: [
    { label: "Hybrid", metrics: { recall: 0.82 } },
    { label: "Vector only", metrics: { recall: 0.7 } },
  ],
};
