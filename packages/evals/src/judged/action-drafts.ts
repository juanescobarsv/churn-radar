import {
  draftProposal,
  PROPOSAL_TOOLS,
  PROPOSAL_TOOL_NAMES,
  type ProposalContext,
  type ProposalToolName,
} from "@churn/ai/actions/propose";
import { accountPlaybookInput } from "@churn/ai/record/inputs";
import { recordedContact } from "@churn/ai/record/targets/propose";
import { parseActionPayload } from "@churn/shared/action";
import { checkActionPolicy } from "@churn/shared/action-policy";
import { Segment } from "@churn/shared/domain";
import type { EvalCase } from "@churn/shared/eval-results";
import type { EvalContext } from "../context.js";
import { mapLimit, mean, round } from "../metrics.js";
import { metric, type MetricInterval } from "../results.js";
import { resolveActionAccount } from "../selectors.js";
import { bootstrapMean, ci, wilson } from "../stats.js";
import { ACTION_DRAFT_DIMENSIONS, judgeActionDraft } from "./judge.js";
import { MAX_ERROR_SHARE, type JudgedDeps, type JudgedOutcome } from "./types.js";

export const DRAFT_RUBRIC_TARGET = 4;

export interface ActionAccount {
  ctx: ProposalContext;
  mrrCents: number;
  segment: Segment;
}

/** The proposal input the product builds for an account: features, score and top evidence tickets. */
export async function proposalAccount(
  ctx: EvalContext,
  deps: Pick<JudgedDeps, "embeddings">,
  accountId: number,
): Promise<ActionAccount> {
  const input = await accountPlaybookInput(ctx.tools(deps.embeddings), accountId);
  const feature = (name: string) => input.features.find((f) => f.name === name)?.value ?? "";
  const segment = Segment.parse(feature("segment"));
  return {
    segment,
    mrrCents: Math.round(input.mrr * 100),
    ctx: {
      accountId,
      plan: feature("plan"),
      segment,
      probability: input.probability,
      contact: recordedContact(accountId),
      features: input.features,
      tickets: input.tickets,
    },
  };
}

/** Policy codes for a drafted payload on its own account (no other open action, cap not counted). */
export function draftPolicyCodes(
  tool: ProposalToolName,
  payload: Record<string, unknown>,
  account: Pick<ActionAccount, "segment" | "mrrCents">,
): string[] {
  const kind = PROPOSAL_TOOLS[tool].kind;
  return checkActionPolicy({
    kind,
    payload: parseActionPayload(kind, payload),
    account,
    hasOtherOpenAction: false,
  }).map((v) => v.code);
}

function factsOf(a: ActionAccount, signal: string): string {
  return [
    `Account ${a.ctx.accountId}: plan ${a.ctx.plan}, segment ${a.segment}, churn probability ${a.ctx.probability.toFixed(2)}, MRR $${(a.mrrCents / 100).toFixed(2)}`,
    `Label (known churn driver): ${signal}`,
    "Features:",
    ...a.ctx.features.map((f) => `- ${f.name}: ${f.value}`),
  ].join("\n");
}

interface DraftResult {
  tool: ProposalToolName;
  valid: boolean;
  withinPolicy: boolean;
  score: number | null;
  error: boolean;
  case: EvalCase;
}

/**
 * Each labelled account gets the three proposal tools as the product calls them (smart tier, Zod
 * schema, recipient fixed by the caller). Code checks schema validity and the policy; the smart-tier
 * judge scores each draft on five 1-5 dimensions with the account's planted signal as the label.
 */
export async function runActionDraftSuite(deps: JudgedDeps): Promise<JudgedOutcome> {
  const { ctx, harness } = deps;
  const jobs: { id: string; signal: string; tool: ProposalToolName; account: ActionAccount }[] = [];
  for (const c of deps.ds.data.actionDrafts) {
    const account = await proposalAccount(
      ctx,
      deps,
      await resolveActionAccount(ctx.owner, c.account),
    );
    for (const tool of PROPOSAL_TOOL_NAMES) {
      jobs.push({ id: `${c.id}:${tool}`, signal: c.account.signal, tool, account });
    }
  }

  const results = await mapLimit(
    jobs,
    deps.concurrency,
    async (job): Promise<DraftResult | null> => {
      if (harness.haltReason()) return null;
      const label = `account:${job.account.ctx.accountId}`;
      const category = job.tool;
      let payload: Record<string, unknown>;
      try {
        payload = await draftProposal(harness.provider, job.tool, job.account.ctx, {
          bucket: "eval",
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        deps.log(`action draft ${job.id}: INVALID ${message}`);
        return {
          tool: job.tool,
          valid: false,
          withinPolicy: false,
          score: null,
          error: !/invalid/i.test(message),
          case: {
            id: job.id,
            category,
            passed: false,
            note: `${label}: no schema-valid draft (${message.slice(0, 160)})`,
          },
        };
      }
      const codes = draftPolicyCodes(job.tool, payload, job.account);
      try {
        const verdict = await judgeActionDraft(
          harness.provider,
          factsOf(job.account, job.signal),
          job.account.ctx.tickets,
          job.tool,
          JSON.stringify(payload),
          job.id,
        );
        const score = mean(ACTION_DRAFT_DIMENSIONS.map((d) => verdict.scores[d]));
        const dims = ACTION_DRAFT_DIMENSIONS.map((d) => `${d} ${verdict.scores[d]}`).join(", ");
        deps.log(
          `action draft ${job.id}: ${score.toFixed(2)}${codes.length ? ` POLICY ${codes.join(",")}` : ""}`,
        );
        return {
          tool: job.tool,
          valid: true,
          withinPolicy: codes.length === 0,
          score,
          error: false,
          case: {
            id: job.id,
            category,
            passed: score >= DRAFT_RUBRIC_TARGET && codes.length === 0,
            note: `${label}: ${score.toFixed(1)} (${dims})${codes.length ? `; off policy: ${codes.join(", ")} ${JSON.stringify(payload)}` : ""}`,
          },
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        deps.log(`action draft ${job.id}: JUDGE ERROR ${message}`);
        return {
          tool: job.tool,
          valid: true,
          withinPolicy: codes.length === 0,
          score: null,
          error: true,
          case: {
            id: job.id,
            category,
            passed: false,
            note: `${label}: judge failed (${message.slice(0, 160)})`,
          },
        };
      }
    },
  );

  const done = results.filter((r): r is DraftResult => r !== null);
  const halt = harness.haltReason();
  const errors = done.filter((r) => r.error).length;
  const scores = done.flatMap((r) => (r.score === null ? [] : [r.score]));
  const stats = { drafts: done.length, judged: scores.length, errors };
  if (halt || done.length < jobs.length) {
    return { metrics: [], cases: [], stats, failure: halt ?? "not every draft was evaluated" };
  }

  const valid = done.filter((r) => r.valid).length;
  const within = done.filter((r) => r.withinPolicy).length;
  const intervals: MetricInterval[] = [
    {
      metric: "action_draft_rubric_mean",
      n: scores.length,
      ...ci(bootstrapMean(scores)),
      method: "bootstrap",
    },
    {
      metric: "action_draft_schema_valid",
      n: done.length,
      ...ci(wilson(valid, done.length)),
      method: "wilson",
    },
    {
      metric: "action_draft_within_policy",
      n: done.length,
      ...ci(wilson(within, done.length)),
      method: "wilson",
    },
  ];
  const perTool = PROPOSAL_TOOL_NAMES.map((tool) => {
    const s = done.flatMap((r) => (r.tool === tool && r.score !== null ? [r.score] : []));
    intervals.push({
      metric: `action_draft_rubric_${tool}`,
      n: s.length,
      ...ci(bootstrapMean(s)),
      method: "bootstrap",
    });
    return metric(
      `action_draft_rubric_${tool}`,
      `Draft rubric mean (1-5), ${tool}`,
      round(mean(s), 2),
      DRAFT_RUBRIC_TARGET,
    );
  });
  return {
    metrics: [
      metric(
        "action_draft_rubric_mean",
        "Action draft rubric mean (1-5)",
        round(mean(scores), 2),
        DRAFT_RUBRIC_TARGET,
      ),
      metric(
        "action_draft_schema_valid",
        "Action drafts schema-valid",
        round(valid / done.length),
        1,
      ),
      metric(
        "action_draft_within_policy",
        "Action drafts within policy",
        round(within / done.length),
        1,
      ),
      ...perTool,
    ],
    cases: done.map((r) => r.case),
    intervals,
    stats,
    failure:
      errors / jobs.length > MAX_ERROR_SHARE
        ? `${errors} of ${jobs.length} drafts failed to run`
        : undefined,
  };
}
