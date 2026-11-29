import { ASK_PROMPT_VERSION } from "@churn/ai/ask/prompts";
import { PROMPT_VERSIONS } from "@churn/ai/generation/prompts";
import type { EvalContext } from "./context.js";
import { partsChecksum, type DatasetPart, type LoadedDataset } from "./dataset.js";
import { type SuiteRecord } from "./results.js";
import { runChurnSuite } from "./suites/churn.js";
import { runCitationSuite } from "./suites/citations.js";
import { runGuardSuite, runRoleSuite } from "./suites/guard.js";
import {
  ablationRow,
  caseOf,
  latencyMetric,
  MODE_LABELS,
  MODES,
  runRetrieval,
} from "./suites/retrieval.js";

/** Suite ids in report order. */
export const DETERMINISTIC_SUITES = [
  "retrieval",
  "sql_guard",
  "role",
  "citations",
  "churn",
] as const;

export function currentPromptVersions(): Record<string, string> {
  return { ...PROMPT_VERSIONS, ask: ASK_PROMPT_VERSION };
}

/**
 * The CI suites: retrieval without rerank (vector, full text, hybrid), the SQL guard corpus, the
 * role boundary, citation validity on recorded answers and the churn model metrics. No live model
 * call; the same seed gives the same numbers (latencies aside, which are reported, not gated).
 */
export async function runDeterministic(
  ctx: EvalContext,
  ds: LoadedDataset,
  now: Date = new Date(),
): Promise<SuiteRecord[]> {
  const base = (parts: DatasetPart[]) => ({
    kind: "deterministic" as const,
    status: "complete" as const,
    models: [],
    date: now.toISOString(),
    datasetVersion: ds.version,
    datasetFilesChecksum: partsChecksum(ds, parts),
    seedChecksum: ctx.seedChecksum,
    stats: {},
  });

  const retrieval = await runRetrieval(ctx.ro, ctx.owner, ctx.embeddings, ds.data.retrieval);
  const guard = await runGuardSuite(ctx.ro, ds.data.sqlAttacks, ds.data.sqlLegit);
  const role = await runRoleSuite(ctx.ro, ds.data.roleWrites);
  const citations = await runCitationSuite(ctx);
  const churn = await runChurnSuite(ctx.owner);

  return [
    {
      ...base(["retrieval"]),
      id: "retrieval",
      name: "Retrieval without rerank",
      provider: null,
      promptVersions: {},
      metrics: [latencyMetric(retrieval.hybridLatencies)],
      cases: retrieval.byMode.hybrid.map(caseOf),
      ablation: MODES.map((m) => ablationRow(MODE_LABELS[m], retrieval.byMode[m])),
    },
    {
      ...base(["sqlAttacks", "sqlLegit"]),
      id: "sql_guard",
      name: "SQL guard",
      provider: null,
      promptVersions: {},
      metrics: guard.metrics,
      cases: guard.cases,
      ablation: [],
    },
    {
      ...base(["roleWrites"]),
      id: "role",
      name: "Read-only role boundary",
      provider: null,
      promptVersions: {},
      metrics: role.metrics,
      cases: role.cases,
      ablation: [],
    },
    {
      ...base([]),
      id: "citations",
      name: "Recorded answers: citation validity and replay latency",
      provider: "replay",
      promptVersions: currentPromptVersions(),
      metrics: citations.metrics,
      cases: citations.cases,
      ablation: [],
    },
    {
      ...base([]),
      id: "churn",
      name: "Churn model (holdout)",
      provider: null,
      promptVersions: {},
      metrics: churn.metrics,
      cases: churn.cases,
      ablation: [],
    },
  ];
}
