import { round } from "./metrics.js";

// 95% intervals for judged scores. Proportions use the Wilson score interval (sound at 0 and n
// successes, where the normal approximation collapses to a point); means use a percentile bootstrap
// with a fixed seed, so a re-render of the same cases gives the same interval.

const Z95 = 1.959964;

export interface Interval {
  low: number;
  high: number;
}

/** Rounded for storage, like every committed score. */
export const ci = (i: Interval): Interval => ({ low: round(i.low), high: round(i.high) });

export function wilson(successes: number, n: number, z: number = Z95): Interval {
  if (n === 0) return { low: 0, high: 1 };
  const p = successes / n;
  const z2 = z * z;
  const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (z / (1 + z2 / n)) * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

/** mulberry32: a small seeded PRNG, enough for resampling indices. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Percentile bootstrap of the mean (2.5th and 97.5th percentiles of `resamples` resampled means). */
export function bootstrapMean(
  values: readonly number[],
  options: { resamples?: number; seed?: number } = {},
): Interval {
  if (values.length === 0) return { low: 0, high: 0 };
  const resamples = options.resamples ?? 5000;
  const rand = prng(options.seed ?? 26);
  const means: number[] = [];
  for (let r = 0; r < resamples; r++) {
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
      sum += values[Math.floor(rand() * values.length)] ?? 0;
    }
    means.push(sum / values.length);
  }
  means.sort((a, b) => a - b);
  const at = (q: number) => means[Math.min(means.length - 1, Math.floor(q * means.length))] ?? 0;
  return { low: at(0.025), high: at(0.975) };
}
