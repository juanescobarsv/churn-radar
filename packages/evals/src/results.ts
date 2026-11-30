import { readFile, writeFile } from "node:fs/promises";
import { AblationRow, EvalCase, EvalMetric } from "@churn/shared/eval-results";
import { z } from "zod";

// What a run writes to packages/evals/results/*.json. The report (`pnpm evals:report`) renders
// these into latest.json, docs/evals.md and the badges; nothing else produces a score.

export const SuiteStatus = z.enum(["complete", "failed", "not_run"]);
export type SuiteStatus = z.infer<typeof SuiteStatus>;

/** A 95% interval for one metric, over the `n` cases it was computed from. */
export const MetricInterval = z.object({
  metric: z.string().min(1),
  n: z.number().int().min(0),
  low: z.number(),
  high: z.number(),
  method: z.enum(["wilson", "bootstrap"]),
});
export type MetricInterval = z.infer<typeof MetricInterval>;

export const SuiteRecord = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: z.enum(["deterministic", "judged"]),
  status: SuiteStatus,
  /** Why a suite failed or did not run; never replaced by a made-up score. */
  reason: z.string().optional(),
  provider: z.string().nullable(),
  /** Model ids reported by the provider, e.g. the CLI's resolved haiku and sonnet ids. */
  models: z.array(z.string()),
  /** ISO timestamp of the run. */
  date: z.string().nullable(),
  datasetVersion: z.string(),
  /** sha256 over the dataset files this suite reads. */
  datasetFilesChecksum: z.string(),
  /** The seeded dataset (packages/data/checksum.lock.json) the run used. */
  seedChecksum: z.string(),
  promptVersions: z.record(z.string(), z.string()),
  metrics: z.array(EvalMetric),
  cases: z.array(EvalCase),
  ablation: z.array(AblationRow).default([]),
  intervals: z.array(MetricInterval).optional(),
  /** Informational counters (live calls, retries, provider errors, ...). */
  stats: z.record(z.string(), z.number()).default({}),
});
export type SuiteRecord = z.infer<typeof SuiteRecord>;
export type SuiteRecordInput = z.input<typeof SuiteRecord>;

export const ResultsFile = z.object({ suites: z.array(SuiteRecord) });
export type ResultsFile = z.infer<typeof ResultsFile>;

export async function readResults(url: URL): Promise<ResultsFile> {
  try {
    return ResultsFile.parse(JSON.parse(await readFile(url, "utf8")));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { suites: [] };
    throw err;
  }
}

/** Replaces suites by id and keeps the others, in a stable order (`order`, then the rest). */
export function mergeSuites(
  current: ResultsFile,
  updates: readonly SuiteRecord[],
  order: readonly string[] = [],
): ResultsFile {
  const byId = new Map(current.suites.map((s) => [s.id, s]));
  for (const u of updates) byId.set(u.id, u);
  const rank = (id: string) => {
    const i = order.indexOf(id);
    return i === -1 ? order.length : i;
  };
  return {
    suites: [...byId.values()].sort((a, b) => rank(a.id) - rank(b.id) || (a.id < b.id ? -1 : 1)),
  };
}

export async function writeResults(url: URL, file: ResultsFile): Promise<void> {
  await writeFile(url, `${JSON.stringify(ResultsFile.parse(file), null, 2)}\n`);
}

/** A metric with its PRD target; `direction: max` means lower is better. */
export function metric(
  id: string,
  label: string,
  value: number,
  target: number,
  options: { direction?: "min" | "max"; unit?: EvalMetric["unit"] } = {},
): EvalMetric {
  return {
    id,
    label,
    value,
    target,
    direction: options.direction ?? "min",
    unit: options.unit ?? "ratio",
  };
}
