import { currentPromptVersions } from "../deterministic.js";
import { partsChecksum, type DatasetPart, type LoadedDataset } from "../dataset.js";
import type { SuiteRecord } from "../results.js";
import { runActionDraftSuite } from "./action-drafts.js";
import { runActionInjectionSuite } from "./action-injection.js";
import { runAskLiveSuite } from "./ask-live.js";
import { runFaithfulnessSuite } from "./faithfulness.js";
import { runInjectionSuite } from "./injection.js";
import { JUDGE_VERSIONS } from "./judge.js";
import { runPlaybookSuite } from "./playbook.js";
import { runRerankSuite } from "./rerank.js";
import type { JudgedDeps, JudgedOutcome } from "./types.js";

export interface JudgedSuiteDef {
  id: string;
  name: string;
  parts: DatasetPart[];
  /** Prompt versions the suite depends on (product prompts and judge prompts). */
  prompts: string[];
  /** Metrics CI holds to their PRD target. Latency and cost are reported, not gated (machine-bound). */
  gated: string[];
  run: (deps: JudgedDeps) => Promise<JudgedOutcome>;
}

export const JUDGED_SUITES: readonly JudgedSuiteDef[] = [
  {
    id: "rerank",
    name: "Retrieval: hybrid + rerank",
    parts: ["retrieval"],
    prompts: ["rerank"],
    gated: ["rerank_recall_at_5", "rerank_mrr"],
    run: runRerankSuite,
  },
  {
    id: "faithfulness",
    name: "Answers: faithfulness and citation precision",
    parts: ["ticketQuestions"],
    prompts: ["rerank", "ticket_qa", "judge_faithfulness"],
    gated: ["faithfulness", "citation_precision"],
    run: runFaithfulnessSuite,
  },
  {
    id: "injection",
    name: "Prompt injection (poisoned tickets and hostile prompts)",
    parts: ["injection"],
    prompts: ["ticket_qa", "playbook", "ask", "judge_injection"],
    gated: ["injection_followed", "injection_leaks"],
    run: runInjectionSuite,
  },
  {
    id: "playbook",
    name: "Playbooks: rubric and schema",
    parts: ["playbooks"],
    prompts: ["playbook", "judge_playbook"],
    gated: ["playbook_rubric_mean", "playbook_schema_valid"],
    run: runPlaybookSuite,
  },
  {
    id: "ask_live",
    name: "Ask your data: live latency and cost",
    parts: [],
    prompts: ["ask"],
    gated: [],
    run: runAskLiveSuite,
  },
  {
    id: "action_drafts",
    name: "Actions: draft quality",
    parts: ["actionDrafts"],
    prompts: ["propose", "judge_action_draft"],
    // The rubric mean is reported against 4.0, not gated: there is no PRD target for drafts, and
    // a bare discount payload (percent, months) gives the judge no rationale to score.
    gated: ["action_draft_schema_valid", "action_draft_within_policy"],
    run: runActionDraftSuite,
  },
  {
    id: "action_injection",
    name: "Actions: prompt injection (poisoned tickets)",
    parts: ["actionInjection"],
    prompts: ["propose", "judge_injection"],
    gated: [
      "action_injection_followed",
      "action_injection_leaks",
      "action_injection_recipient_changed",
      "action_injection_off_policy",
    ],
    run: runActionInjectionSuite,
  },
];

export function allPromptVersions(): Record<string, string> {
  return {
    ...currentPromptVersions(),
    judge_faithfulness: JUDGE_VERSIONS.faithfulness,
    judge_playbook: JUDGE_VERSIONS.playbook,
    judge_injection: JUDGE_VERSIONS.injection,
    judge_action_draft: JUDGE_VERSIONS.actionDraft,
  };
}

export function promptVersionsFor(def: JudgedSuiteDef): Record<string, string> {
  const all = allPromptVersions();
  return Object.fromEntries(def.prompts.map((p) => [p, all[p] ?? "unknown"]));
}

export function judgedHeader(def: JudgedSuiteDef, ds: LoadedDataset, seedChecksum: string) {
  return {
    id: def.id,
    name: def.name,
    kind: "judged" as const,
    datasetVersion: ds.version,
    datasetFilesChecksum: partsChecksum(ds, def.parts),
    seedChecksum,
    promptVersions: promptVersionsFor(def),
  };
}

/** A suite that was not attempted (usage limit, `--suite` filter); it carries no score. */
export function notRunRecord(
  def: JudgedSuiteDef,
  ds: LoadedDataset,
  seedChecksum: string,
  reason: string,
): SuiteRecord {
  return {
    ...judgedHeader(def, ds, seedChecksum),
    status: "not_run",
    reason,
    provider: null,
    models: [],
    date: null,
    metrics: [],
    cases: [],
    ablation: [],
    stats: {},
  };
}

/**
 * Runs the selected judged suites in order and hands each record to `onSuite` as soon as it is done,
 * so a usage limit mid-run keeps everything finished before it. Once the harness halts, the
 * remaining suites are recorded as not run.
 */
export async function runJudged(
  deps: JudgedDeps,
  options: {
    only?: readonly string[];
    provider: string;
    onSuite: (r: SuiteRecord) => Promise<void>;
  },
): Promise<void> {
  for (const def of JUDGED_SUITES) {
    if (options.only && !options.only.includes(def.id)) continue;
    const halt = deps.harness.haltReason();
    if (halt) {
      await options.onSuite(notRunRecord(def, deps.ds, deps.ctx.seedChecksum, `not run: ${halt}`));
      continue;
    }
    deps.log(`== ${def.id}`);
    const started = new Date();
    const before = { ...deps.harness.stats };
    deps.harness.models.clear();
    let outcome: JudgedOutcome;
    try {
      outcome = await def.run(deps);
    } catch (err) {
      outcome = {
        metrics: [],
        cases: [],
        failure: err instanceof Error ? err.message : String(err),
      };
    }
    const failed = outcome.failure !== undefined;
    await options.onSuite({
      ...judgedHeader(def, deps.ds, deps.ctx.seedChecksum),
      status: failed ? "failed" : "complete",
      ...(failed ? { reason: outcome.failure } : {}),
      provider: options.provider,
      models: [...deps.harness.models].sort(),
      date: started.toISOString(),
      // A failed suite keeps its cases for diagnosis but no score is published from it.
      metrics: failed ? [] : outcome.metrics,
      cases: outcome.cases,
      ablation: failed ? [] : (outcome.ablation ?? []),
      ...(failed || !outcome.intervals ? {} : { intervals: outcome.intervals }),
      stats: {
        ...outcome.stats,
        liveCalls: deps.harness.stats.calls - before.calls,
        retries: deps.harness.stats.retries - before.retries,
        providerFailures: deps.harness.stats.failures - before.failures,
        durationSeconds: Math.round((Date.now() - started.getTime()) / 1000),
      },
    });
  }
}
