import type { EmbeddingProvider, Queryable } from "@churn/ai/embeddings/types";
import { hybridSearch, RESULT_LIMIT, type SearchMode } from "@churn/ai/retrieval/search";
import type { AblationRow, EvalCase, EvalMetric } from "@churn/shared/eval-results";
import { type QueryStyle, type RetrievalQuery } from "../dataset.js";
import { mean, percentile, recallAtK, reciprocalRank, round } from "../metrics.js";
import { metric } from "../results.js";
import { resolveRelevant } from "../selectors.js";

export const K = 5;
export const MODES: readonly SearchMode[] = ["vector", "fts", "hybrid"];
export const MODE_LABELS: Record<SearchMode | "rerank", string> = {
  vector: "Vector (MiniLM, exact cosine)",
  fts: "Full text (ts_rank_cd)",
  hybrid: "Hybrid (RRF, k = 60)",
  rerank: "Hybrid + rerank (fast tier)",
};
/** PRD targets for hybrid + rerank; the deterministic rows are measured against the same bar. */
export const RECALL_TARGET = 0.85;
export const MRR_TARGET = 0.75;
/** A case passes when at least 4 of the top 5 are relevant (capped recall@5 >= 0.8). */
export const CASE_PASS_RECALL = 0.8;
export const RETRIEVAL_P95_TARGET_MS = 200;

export interface ScoredQuery {
  query: RetrievalQuery;
  ranked: number[];
  recall: number;
  rr: number;
}

export interface LabelledQuery {
  query: RetrievalQuery;
  relevant: Set<number>;
}

export async function labelQueries(
  owner: Queryable,
  queries: readonly RetrievalQuery[],
): Promise<LabelledQuery[]> {
  const out: LabelledQuery[] = [];
  for (const query of queries) {
    const relevant = await resolveRelevant(owner, query.relevant);
    if (relevant.size === 0) throw new Error(`retrieval ${query.id}: selector matches no ticket`);
    out.push({ query, relevant });
  }
  return out;
}

export function score(l: LabelledQuery, ranked: number[]): ScoredQuery {
  return {
    query: l.query,
    ranked,
    recall: recallAtK(ranked, l.relevant, K),
    rr: reciprocalRank(ranked, l.relevant),
  };
}

/** Runs one query in one mode exactly as the product does; a missing query vector is an error. */
export async function search(
  ro: Queryable,
  embeddings: EmbeddingProvider,
  query: RetrievalQuery,
  mode: SearchMode,
) {
  const res = await hybridSearch(ro, embeddings, { query: query.query, mode, limit: RESULT_LIMIT });
  if (res.mode === "fts_only") {
    throw new Error(
      `retrieval ${query.id}: no precomputed embedding for "${query.query}". Run \`pnpm evals --embed\` (writes queries.eval.json) and reseed.`,
    );
  }
  return res;
}

/** Ablation row: overall recall@5 and MRR, plus recall@5 per query style. */
export function ablationRow(label: string, scored: readonly ScoredQuery[]): AblationRow {
  const styles: QueryStyle[] = ["keyword", "paraphrase", "error_code"];
  const metrics: Record<string, number> = {
    recall_at_5: round(mean(scored.map((s) => s.recall))),
    mrr: round(mean(scored.map((s) => s.rr))),
  };
  for (const style of styles) {
    const subset = scored.filter((s) => s.query.style === style);
    metrics[`recall_at_5_${style}`] = round(mean(subset.map((s) => s.recall)));
  }
  return { label, metrics };
}

export function caseOf(s: ScoredQuery): EvalCase {
  const rank = s.rr > 0 ? Math.round(1 / s.rr) : null;
  return {
    id: s.query.id,
    category: s.query.style,
    passed: s.recall >= CASE_PASS_RECALL,
    note: `recall@5 ${s.recall.toFixed(2)}, first relevant at ${rank ?? "none"}`,
  };
}

export interface RetrievalRun {
  byMode: Record<SearchMode, ScoredQuery[]>;
  /** Warm hybrid latencies (ms), one per query, from a second pass. */
  hybridLatencies: number[];
}

export async function runRetrieval(
  ro: Queryable,
  owner: Queryable,
  embeddings: EmbeddingProvider,
  queries: readonly RetrievalQuery[],
): Promise<RetrievalRun> {
  const labelled = await labelQueries(owner, queries);
  const byMode = { vector: [], fts: [], hybrid: [] } as Record<SearchMode, ScoredQuery[]>;
  for (const l of labelled) {
    for (const mode of MODES) {
      const res = await search(ro, embeddings, l.query, mode);
      byMode[mode].push(
        score(
          l,
          res.results.map((r) => r.id),
        ),
      );
    }
  }
  // Warm pass: the first pass loaded the pages; this one measures the product path.
  const hybridLatencies: number[] = [];
  for (const l of labelled) {
    const started = performance.now();
    await search(ro, embeddings, l.query, "hybrid");
    hybridLatencies.push(performance.now() - started);
  }
  return { byMode, hybridLatencies };
}

export function latencyMetric(latencies: readonly number[]): EvalMetric {
  return metric(
    "retrieval_p95_ms",
    "Hybrid retrieval p95 (warm, local, no rerank)",
    Math.round(percentile(latencies, 95)),
    RETRIEVAL_P95_TARGET_MS,
    { direction: "max", unit: "ms" },
  );
}
