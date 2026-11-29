import { collectAsk } from "@churn/ai/ask/run";
import { getAccountEvidence } from "@churn/ai/generation/evidence";
import { createReplayProvider } from "@churn/ai/llm/providers/replay";
import { CURATED } from "@churn/ai/record/curated";
import type { EvalCase, EvalMetric } from "@churn/shared/eval-results";
import type { EvalContext } from "../context.js";
import { percentile, round } from "../metrics.js";
import { metric } from "../results.js";

export const REPLAY_P95_TARGET_MS = 500;

/**
 * Citation validity on the recorded answers: every curated ask question and every curated account
 * summary is replayed (generation from the committed fixtures, tools and retrieval live), and every
 * ticket id in the answer must survive the validator against what retrieval returned in that same
 * request. Also times the replayed ask answers (server side, no chunk delay).
 */
export async function runCitationSuite(ctx: EvalContext): Promise<{
  metrics: EvalMetric[];
  cases: EvalCase[];
  replayLatencies: number[];
}> {
  const replay = createReplayProvider({ chunkDelayMs: 0 });
  const cases: EvalCase[] = [];
  let valid = 0;
  let stripped = 0;
  const replayLatencies: number[] = [];

  for (const q of CURATED.ask) {
    const started = performance.now();
    const events = await collectAsk({ llm: replay, tools: ctx.tools() }, q.question);
    replayLatencies.push(performance.now() - started);
    const error = events.find((e) => e.type === "error");
    const cites = events.find((e) => e.type === "citations");
    const v = cites?.type === "citations" ? cites.valid.length : 0;
    const s = cites?.type === "citations" ? cites.stripped.length : 0;
    valid += v;
    stripped += s;
    const done = events.some((e) => e.type === "done");
    cases.push({
      id: `ask-${q.id}`,
      category: "ask (replayed)",
      passed: done && !error && s === 0,
      note: error?.type === "error" ? `error ${error.code}` : `${v} valid, ${s} stripped`,
    });
  }

  for (const id of CURATED.accounts) {
    const ev = await getAccountEvidence(
      { pool: ctx.ro, embeddings: ctx.embeddings, llm: replay },
      id,
      { summarize: true },
    );
    const v = ev.summary?.citations.length ?? 0;
    const s = ev.summary?.strippedCitations.length ?? 0;
    valid += v;
    stripped += s;
    cases.push({
      id: `evidence-account-${id}`,
      category: "account summary (replayed)",
      passed: ev.summary !== undefined && !ev.rerankSkipped && s === 0,
      note: `${v} valid, ${s} stripped${ev.rerankSkipped ? ", rerank skipped" : ""}`,
    });
  }

  const total = valid + stripped;
  return {
    metrics: [
      metric(
        "citation_validity",
        "Citation validity on recorded answers",
        total === 0 ? 0 : round(valid / total),
        1,
      ),
      metric(
        "replay_p95_ms",
        "Replayed ask answer p95 (server, tools live)",
        Math.round(percentile(replayLatencies, 95)),
        REPLAY_P95_TARGET_MS,
        { direction: "max", unit: "ms" },
      ),
    ],
    cases,
    replayLatencies,
  };
}
