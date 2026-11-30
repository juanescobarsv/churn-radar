import type { EmbeddingProvider } from "@churn/ai/embeddings/types";
import type { AblationRow, EvalCase, EvalMetric } from "@churn/shared/eval-results";
import type { EvalContext } from "../context.js";
import type { LoadedDataset } from "../dataset.js";
import type { MetricInterval } from "../results.js";
import type { Harness } from "./harness.js";

export interface JudgedDeps {
  ctx: EvalContext;
  ds: LoadedDataset;
  harness: Harness;
  /** Precomputed first, then the local model (for questions that have no stored vector). */
  embeddings: EmbeddingProvider;
  concurrency: number;
  log: (line: string) => void;
}

export interface JudgedOutcome {
  metrics: EvalMetric[];
  cases: EvalCase[];
  ablation?: AblationRow[];
  /** 95% intervals for the suite's metrics (Wilson for proportions, bootstrap for means). */
  intervals?: MetricInterval[];
  stats?: Record<string, number>;
  /** Set when the suite could not produce trustworthy scores; the scores are then not committed. */
  failure?: string;
}

/** Share of cases whose model calls failed after retry; above this the suite is reported as failed. */
export const MAX_ERROR_SHARE = 0.1;
