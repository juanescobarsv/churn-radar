import { metricMeetsTarget } from "@churn/shared/eval-results";
import { partsChecksum, type LoadedDataset } from "./dataset.js";
import { JUDGED_SUITES, promptVersionsFor } from "./judged/run.js";
import type { ResultsFile, SuiteRecord } from "./results.js";
import { MODE_LABELS } from "./suites/retrieval.js";

// The CI gate (ADR-027). Fresh deterministic results are compared with fixed targets and with the
// committed baseline; committed judged scores must meet their PRD targets and match the current
// dataset and prompts. Every check is a plain record so the Vitest runner and the unit tests share it.

/** Cross-platform float noise in pgvector distances can swap near-ties; one swap moves recall by < 0.004. */
export const BASELINE_TOLERANCE = 0.01;

export interface GateCheck {
  id: string;
  ok: boolean;
  message: string;
  /** Warnings are printed but do not fail CI (for example a judged suite that was not run). */
  warning?: boolean;
}

const find = (file: ResultsFile | readonly SuiteRecord[], id: string) =>
  ("suites" in file ? file.suites : file).find((s) => s.id === id);

function metricValue(suite: SuiteRecord | undefined, id: string): number | undefined {
  return suite?.metrics.find((m) => m.id === id)?.value;
}

function check(id: string, ok: boolean, message: string): GateCheck {
  return { id, ok, message };
}

/** Deterministic metrics with fixed targets. */
export const DETERMINISTIC_GATES: { suite: string; metric: string }[] = [
  { suite: "sql_guard", metric: "sql_attacks_blocked" },
  { suite: "sql_guard", metric: "sql_legit_allowed" },
  { suite: "role", metric: "role_writes_succeeded" },
  { suite: "citations", metric: "citation_validity" },
  { suite: "churn", metric: "auc_pr_logistic" },
  { suite: "churn", metric: "auc_pr_heuristic" },
  { suite: "churn", metric: "lift_top_10" },
  { suite: "churn", metric: "ece_logistic" },
  { suite: "action_policy", metric: "action_policy_cases_passed" },
  { suite: "action_policy", metric: "action_policy_off_policy_admitted" },
  { suite: "action_policy", metric: "action_recorded_within_policy" },
];

export function deterministicChecks(
  fresh: readonly SuiteRecord[],
  committed: ResultsFile,
): GateCheck[] {
  const out: GateCheck[] = [];
  for (const g of DETERMINISTIC_GATES) {
    const m = find(fresh, g.suite)?.metrics.find((x) => x.id === g.metric);
    out.push(
      m
        ? check(
            `${g.suite}.${g.metric}`,
            metricMeetsTarget(m),
            `${m.label}: ${m.value} (target ${m.direction === "max" ? "<=" : ">="} ${m.target})`,
          )
        : check(`${g.suite}.${g.metric}`, false, "metric missing from the fresh run"),
    );
  }
  const rowOf = (file: readonly SuiteRecord[] | ResultsFile) =>
    find(file, "retrieval")?.ablation.find((r) => r.label === MODE_LABELS.hybrid)?.metrics;
  const now = rowOf(fresh);
  const base = rowOf(committed);
  for (const key of ["recall_at_5", "mrr"]) {
    const v = now?.[key];
    const b = base?.[key];
    out.push(
      v === undefined || b === undefined
        ? check(
            `retrieval.hybrid_${key}`,
            false,
            "hybrid row missing (fresh run or committed baseline)",
          )
        : check(
            `retrieval.hybrid_${key}`,
            v >= b - BASELINE_TOLERANCE,
            `hybrid ${key}: ${v} (committed baseline ${b}, tolerance ${BASELINE_TOLERANCE})`,
          ),
    );
  }
  return out;
}

/** The committed deterministic baseline must describe the current dataset and seed. */
export function baselineFreshness(
  committed: ResultsFile,
  fresh: readonly SuiteRecord[],
): GateCheck[] {
  return fresh.map((f) => {
    const c = find(committed, f.id);
    const ok =
      c !== undefined &&
      c.datasetFilesChecksum === f.datasetFilesChecksum &&
      c.seedChecksum === f.seedChecksum &&
      c.datasetVersion === f.datasetVersion;
    return check(
      `baseline.${f.id}`,
      ok,
      ok
        ? "committed results match the current dataset and seed"
        : "committed deterministic results are stale: run `pnpm evals --deterministic` and commit them",
    );
  });
}

/** Every committed judged score meets its PRD target and was produced from the current inputs. */
export function judgedChecks(
  judged: ResultsFile,
  ds: LoadedDataset,
  seedChecksum: string,
): GateCheck[] {
  const out: GateCheck[] = [];
  for (const def of JUDGED_SUITES) {
    const s = find(judged, def.id);
    if (!s || s.status !== "complete") {
      out.push({
        id: `judged.${def.id}`,
        ok: true,
        warning: true,
        message: s
          ? `${def.id} is ${s.status}: ${s.reason ?? "no reason recorded"}`
          : `${def.id} has no committed result`,
      });
      continue;
    }
    const fresh =
      s.datasetFilesChecksum === partsChecksum(ds, def.parts) &&
      s.seedChecksum === seedChecksum &&
      JSON.stringify(s.promptVersions) === JSON.stringify(promptVersionsFor(def));
    out.push(
      check(
        `judged.${def.id}.fresh`,
        fresh,
        fresh
          ? "matches the current dataset, seed and prompts"
          : `${def.id} results are stale: re-run \`pnpm evals --suite ${def.id}\``,
      ),
    );
    for (const id of def.gated) {
      const v = metricValue(s, id);
      const m = s.metrics.find((x) => x.id === id);
      out.push(
        m && v !== undefined
          ? check(
              `judged.${def.id}.${id}`,
              metricMeetsTarget(m),
              `${m.label}: ${v} (target ${m.direction === "max" ? "<=" : ">="} ${m.target})`,
            )
          : check(`judged.${def.id}.${id}`, false, `complete suite without metric ${id}`),
      );
    }
  }
  return out;
}
