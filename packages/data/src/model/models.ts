import type { Features } from "./types.js";

export interface Contribution {
  feature: string;
  value: number;
  contribution: number;
}

export interface LogisticModel {
  kind: "logistic";
  featureNames: string[];
  coefficients: number[];
  intercept: number;
  means: number[];
  stds: number[];
  l2: number;
}

export interface MajorityModel {
  kind: "majority";
  rate: number;
}
export interface HeuristicModel {
  kind: "heuristic";
}
export type ChurnModel = MajorityModel | HeuristicModel | LogisticModel;

export interface TrainingRow {
  features: Features;
  label: boolean;
}

const g = (xs: number[], i: number): number => xs[i] ?? 0;
const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export function fitMajority(rows: TrainingRow[]): MajorityModel {
  return { kind: "majority", rate: rows.filter((r) => r.label).length / Math.max(rows.length, 1) };
}

export function fitHeuristic(): HeuristicModel {
  return { kind: "heuristic" };
}

/**
 * L2-regularised logistic regression on standardized features. Deterministic: zero init and a
 * fixed number of full-batch gradient steps. Objective: mean log loss + l2/2 * |w|^2 (no penalty
 * on the intercept).
 */
export function fitLogistic(
  rows: TrainingRow[],
  featureNames: string[],
  opts: { l2?: number; iterations?: number; learningRate?: number } = {},
): LogisticModel {
  const { l2 = 0.01, iterations = 600, learningRate = 0.5 } = opts;
  const n = rows.length;
  if (n === 0) throw new Error("fitLogistic: empty training set");
  const d = featureNames.length;
  const means = featureNames.map((f) => rows.reduce((s, r) => s + (r.features[f] ?? 0), 0) / n);
  const stds = featureNames.map((f, j) => {
    const v = rows.reduce((s, r) => s + ((r.features[f] ?? 0) - g(means, j)) ** 2, 0) / n;
    return Math.sqrt(v) || 1;
  });
  const x = rows.map((r) =>
    featureNames.map((f, j) => ((r.features[f] ?? 0) - g(means, j)) / g(stds, j)),
  );
  const y = rows.map((r) => (r.label ? 1 : 0));
  const w = new Array<number>(d).fill(0);
  let b = 0;
  for (let it = 0; it < iterations; it++) {
    const gw = new Array<number>(d).fill(0);
    let gb = 0;
    for (let i = 0; i < n; i++) {
      const xi = x[i] ?? [];
      let z = b;
      for (let j = 0; j < d; j++) z += g(w, j) * g(xi, j);
      const err = sigmoid(z) - g(y, i);
      gb += err;
      for (let j = 0; j < d; j++) gw[j] = g(gw, j) + err * g(xi, j);
    }
    b -= (learningRate * gb) / n;
    for (let j = 0; j < d; j++) w[j] = g(w, j) - learningRate * (g(gw, j) / n + l2 * g(w, j));
  }
  return { kind: "logistic", featureNames, coefficients: w, intercept: b, means, stds, l2 };
}

function standardized(m: LogisticModel, features: Features): number[] {
  return m.featureNames.map((f, j) => ((features[f] ?? 0) - g(m.means, j)) / g(m.stds, j));
}

export function predict(model: ChurnModel, features: Features): number {
  switch (model.kind) {
    case "majority":
      return model.rate;
    case "heuristic": {
      // Failed payments (three invoices fall due in 90 days) and a usage drop (trend below zero).
      const unpaid = clamp01((features.failed_payments_90d ?? 0) / 3);
      const drop = clamp01(-(features.usage_trend ?? 0));
      return clamp01(0.5 * unpaid + 0.5 * drop);
    }
    case "logistic": {
      const z = standardized(model, features);
      return sigmoid(model.intercept + z.reduce((s, v, j) => s + v * g(model.coefficients, j), 0));
    }
  }
}

/** Top `k` features by |coefficient x standardized value|. */
export function contributions(model: LogisticModel, features: Features, k = 5): Contribution[] {
  const z = standardized(model, features);
  return model.featureNames
    .map((feature, j) => ({
      feature,
      value: features[feature] ?? 0,
      contribution: g(model.coefficients, j) * g(z, j),
    }))
    .sort(
      (a, b) =>
        Math.abs(b.contribution) - Math.abs(a.contribution) || a.feature.localeCompare(b.feature),
    )
    .slice(0, k);
}
