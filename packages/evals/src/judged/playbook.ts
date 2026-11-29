import { generatePlaybook, type PlaybookInput } from "@churn/ai/generation/playbook";
import { accountPlaybookInput, segmentPlaybookInput } from "@churn/ai/record/inputs";
import { computeImpact, Playbook } from "@churn/shared/playbook";
import type { EvalCase } from "@churn/shared/eval-results";
import { mapLimit, mean, round } from "../metrics.js";
import { metric } from "../results.js";
import { resolvePlaybookAccount } from "../selectors.js";
import { judgePlaybook, RUBRIC_DIMENSIONS } from "./judge.js";
import { MAX_ERROR_SHARE, type JudgedDeps, type JudgedOutcome } from "./types.js";

export const RUBRIC_TARGET = 4;

function factsOf(input: PlaybookInput): string {
  const impact = computeImpact(input.probability, input.mrr, input.saveRate);
  return [
    `Scope: ${input.scope.kind === "account" ? `account ${input.scope.accountId}` : `segment ${input.scope.key}`}`,
    `Churn probability: ${input.probability.toFixed(2)}`,
    `MRR: $${input.mrr.toFixed(2)} per month`,
    `MRR at risk: $${impact.mrrAtRisk.toFixed(2)}; expected saved MRR at a ${Math.round(impact.saveRate * 100)}% save rate: $${impact.expectedSavedMrr.toFixed(2)}`,
    "Features:",
    ...input.features.map((f) => `- ${f.name}: ${f.value}`),
  ].join("\n");
}

/**
 * Playbooks as the product generates them (smart tier, Zod schema, server-computed money), graded
 * by the smart-tier judge on five 1-5 dimensions. Accounts are picked by selectors over
 * account_truth (the top account by expected loss for each planted signal) plus the top accounts
 * overall; segments are the three segments.
 */
export async function runPlaybookSuite(deps: JudgedDeps): Promise<JudgedOutcome> {
  const { ctx, harness } = deps;
  const base = ctx.tools(deps.embeddings);
  const chosen = new Set<number>();
  const jobs: { id: string; label: string; input: () => Promise<PlaybookInput> }[] = [];
  for (const c of deps.ds.data.playbooks) {
    if (c.scope.kind === "account") {
      const accountId = await resolvePlaybookAccount(ctx.owner, c.scope, chosen);
      chosen.add(accountId);
      jobs.push({
        id: c.id,
        label: `account:${accountId}`,
        input: () => accountPlaybookInput(base, accountId),
      });
    } else {
      const key = c.scope.key;
      jobs.push({
        id: c.id,
        label: `segment:${key}`,
        input: () => segmentPlaybookInput(base, key),
      });
    }
  }

  const results = await mapLimit(jobs, deps.concurrency, async (job) => {
    if (harness.haltReason()) return null;
    const input = await job.input();
    const category = input.scope.kind;
    let playbook: Playbook;
    try {
      playbook = Playbook.parse(
        await generatePlaybook(harness.provider, input, { bucket: "eval" }),
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      deps.log(`playbook ${job.id}: INVALID ${message}`);
      return {
        valid: false,
        score: null,
        error: !/invalid/i.test(message),
        case: {
          id: job.id,
          category,
          passed: false,
          note: `${job.label}: no schema-valid playbook (${message.slice(0, 160)})`,
        } satisfies EvalCase,
      };
    }
    try {
      const verdict = await judgePlaybook(
        harness.provider,
        factsOf(input),
        input.tickets,
        JSON.stringify(playbook),
        job.label,
      );
      const score = mean(RUBRIC_DIMENSIONS.map((d) => verdict.scores[d]));
      deps.log(`playbook ${job.id}: ${score.toFixed(2)}`);
      const dims = RUBRIC_DIMENSIONS.map((d) => `${d} ${verdict.scores[d]}`).join(", ");
      return {
        valid: true,
        score,
        error: false,
        case: {
          id: job.id,
          category,
          passed: score >= RUBRIC_TARGET,
          note: `${job.label}: ${score.toFixed(1)} (${dims})`,
        } satisfies EvalCase,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      deps.log(`playbook ${job.id}: JUDGE ERROR ${message}`);
      return {
        valid: true,
        score: null,
        error: true,
        case: {
          id: job.id,
          category,
          passed: false,
          note: `${job.label}: judge failed (${message.slice(0, 160)})`,
        } satisfies EvalCase,
      };
    }
  });

  const done = results.filter((r) => r !== null);
  const halt = harness.haltReason();
  const errors = done.filter((r) => r.error).length;
  const scores = done.flatMap((r) => (r.score === null ? [] : [r.score]));
  const stats = { cases: done.length, judged: scores.length, errors };
  if (halt || done.length < jobs.length) {
    return { metrics: [], cases: [], stats, failure: halt ?? "not every case was evaluated" };
  }
  return {
    metrics: [
      metric(
        "playbook_rubric_mean",
        "Playbook rubric mean (1-5)",
        round(mean(scores), 2),
        RUBRIC_TARGET,
      ),
      metric(
        "playbook_schema_valid",
        "Playbooks schema-valid",
        round(done.filter((r) => r.valid).length / done.length),
        1,
      ),
    ],
    cases: done.map((r) => r.case),
    stats,
    failure:
      errors / jobs.length > MAX_ERROR_SHARE
        ? `${errors} of ${jobs.length} cases failed to run`
        : undefined,
  };
}
