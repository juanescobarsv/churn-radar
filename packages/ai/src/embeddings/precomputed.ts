import { queryHash } from "./normalize.js";
import { EMBEDDING_DIMS, type EmbeddingProvider, type Queryable } from "./types.js";

/** Parses pgvector's text form, "[0.1,0.2,...]". */
export function parseVector(text: string): number[] {
  const v = text.slice(1, -1).split(",").map(Number);
  if (v.length !== EMBEDDING_DIMS || !v.every(Number.isFinite)) {
    throw new Error(`invalid stored embedding: expected ${EMBEDDING_DIMS} finite numbers`);
  }
  return v;
}

/**
 * Looks the query up in `query_embeddings` by normalized-text hash; null on a miss. That table is a
 * base table that `churn_ro` cannot read, so pass an owner (app) pool, not the read-only one.
 */
export function createPrecomputedEmbeddingProvider(pool: Queryable): EmbeddingProvider {
  return {
    name: "precomputed",
    async embed(text) {
      const { rows } = await pool.query<{ embedding: string }>(
        "SELECT embedding::text AS embedding FROM query_embeddings WHERE query_hash = $1",
        [queryHash(text)],
      );
      const row = rows[0];
      return row ? parseVector(row.embedding) : null;
    },
  };
}
