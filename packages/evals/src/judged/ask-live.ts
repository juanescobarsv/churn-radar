import { collectAsk } from "@churn/ai/ask/run";
import { CURATED } from "@churn/ai/record/curated";
import { mapLimit, median, percentile, round } from "../metrics.js";
import { metric } from "../results.js";
import type { JudgedDeps, JudgedOutcome } from "./types.js";

export const LIVE_P95_TARGET_MS = 25_000;
export const COST_TARGET_USD = 0.05;

/**
 * The curated ask questions that expect an answer (not the refusal ones), run live end to end
 * through the tool loop. Reports p95 wall time and the median API-equivalent cost per answer, summed
 * per request from the ai_calls rows the accounting wrapper wrote. Actual spend is $0 (subscription).
 */
export async function runAskLiveSuite(deps: JudgedDeps): Promise<JudgedOutcome> {
  const { ctx, harness } = deps;
  const questions = CURATED.ask.filter((q) => q.kind !== "refusal");
  const runs = await mapLimit(questions, deps.concurrency, async (q) => {
    if (harness.haltReason()) return null;
    const requestId = crypto.randomUUID();
    const started = performance.now();
    const events = await collectAsk(
      { llm: harness.provider, tools: ctx.tools(deps.embeddings), requestId, bucket: "eval" },
      q.question,
    );
    const ms = performance.now() - started;
    const done = events.find((e) => e.type === "done");
    const error = events.find((e) => e.type === "error");
    deps.log(
      `ask-live ${q.id}: ${Math.round(ms / 1000)}s ${error?.type === "error" ? error.code : "ok"}`,
    );
    return {
      q,
      requestId,
      ms,
      ok: done !== undefined,
      error: error?.type === "error" ? error.code : null,
    };
  });
  const done = runs.filter((r) => r !== null);
  const halt = harness.haltReason();
  if (halt || done.length < questions.length) {
    return {
      metrics: [],
      cases: [],
      stats: { answers: done.length },
      failure: halt ?? "not every question ran",
    };
  }
  const { rows } = await ctx.owner.query<{ request_id: string; cost: string }>(
    "SELECT request_id, sum(est_cost_usd)::text AS cost FROM ai_calls WHERE request_id = ANY($1) GROUP BY request_id",
    [done.map((r) => r.requestId)],
  );
  const costs = rows.map((r) => Number(r.cost));
  const ok = done.filter((r) => r.ok);
  return {
    metrics: [
      metric(
        "live_p95_ms",
        "Live claude-cli answer p95 (end to end)",
        Math.round(
          percentile(
            ok.map((r) => r.ms),
            95,
          ),
        ),
        LIVE_P95_TARGET_MS,
        { direction: "max", unit: "ms" },
      ),
      metric(
        "cost_per_answer_usd",
        "API-equivalent cost per chat answer (median)",
        round(median(costs), 4),
        COST_TARGET_USD,
        { direction: "max", unit: "usd" },
      ),
    ],
    cases: done.map((r) => ({
      id: r.q.id,
      category: r.q.kind,
      passed: r.ok && r.ms <= LIVE_P95_TARGET_MS,
      note: r.ok ? `${(r.ms / 1000).toFixed(1)} s` : `error ${r.error ?? "no done event"}`,
    })),
    stats: { answers: done.length, completed: ok.length, costRows: rows.length },
    failure:
      ok.length < done.length ? `${done.length - ok.length} answers did not complete` : undefined,
  };
}
