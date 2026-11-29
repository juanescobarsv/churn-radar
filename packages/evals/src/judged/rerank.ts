import { rerank } from "@churn/ai/generation/rerank";
import { mapLimit, mean, round } from "../metrics.js";
import { metric } from "../results.js";
import {
  ablationRow,
  caseOf,
  labelQueries,
  MODE_LABELS,
  MRR_TARGET,
  RECALL_TARGET,
  score,
  search,
  type ScoredQuery,
} from "../suites/retrieval.js";
import { capture } from "./harness.js";
import { MAX_ERROR_SHARE, type JudgedDeps, type JudgedOutcome } from "./types.js";

/**
 * The hybrid + rerank row of the ablation: the same 20 fused candidates the deterministic hybrid
 * row ranks (precomputed query vectors), reordered by the fast tier through the product's `rerank`.
 * The reranked top 5 come first, then the remaining candidates in fused order, so MRR is computed
 * over the same 20-candidate list as the other rows.
 */
export async function runRerankSuite(deps: JudgedDeps): Promise<JudgedOutcome> {
  const { ctx, harness } = deps;
  const labelled = await labelQueries(ctx.owner, deps.ds.data.retrieval);
  let errors = 0;
  let skipped = 0;
  const scored = await mapLimit(labelled, deps.concurrency, async (l) => {
    if (harness.haltReason()) return null;
    const hits = (await search(ctx.ro, ctx.embeddings, l.query, "hybrid")).results;
    const cap = capture(harness.provider);
    const ranked = await rerank(cap.provider, l.query.query, hits, { bucket: "eval" });
    if (cap.errors.length > 0) errors++;
    if (ranked.rerankSkipped) skipped++;
    const top = ranked.results.map((r) => r.ticket.id);
    const rest = hits.map((h) => h.id).filter((id) => !top.includes(id));
    const s = score(l, [...top, ...rest]);
    deps.log(
      `rerank ${l.query.id}: recall@5 ${s.recall.toFixed(2)}${ranked.rerankSkipped ? " (skipped)" : ""}`,
    );
    return {
      s,
      skippedNote: ranked.rerankSkipped ? (cap.errors.at(-1) ?? "invalid output") : null,
    };
  });

  const done = scored.filter(
    (x): x is { s: ScoredQuery; skippedNote: string | null } => x !== null,
  );
  const halt = harness.haltReason();
  const stats = { cases: done.length, providerErrors: errors, rerankSkipped: skipped };
  if (halt || done.length < labelled.length) {
    return { metrics: [], cases: [], stats, failure: halt ?? "not every query was evaluated" };
  }
  const recall = round(mean(done.map((d) => d.s.recall)));
  const mrr = round(mean(done.map((d) => d.s.rr)));
  return {
    metrics: [
      metric("rerank_recall_at_5", "Hybrid + rerank: recall@5", recall, RECALL_TARGET),
      metric("rerank_mrr", "Hybrid + rerank: MRR", mrr, MRR_TARGET),
    ],
    cases: done.map((d) => {
      const c = caseOf(d.s);
      return d.skippedNote ? { ...c, note: `${c.note}; rerank skipped (${d.skippedNote})` } : c;
    }),
    ablation: [
      ablationRow(
        MODE_LABELS.rerank,
        done.map((d) => d.s),
      ),
    ],
    stats,
    failure:
      errors / labelled.length > MAX_ERROR_SHARE
        ? `${errors} of ${labelled.length} rerank calls failed after retry`
        : undefined,
  };
}
