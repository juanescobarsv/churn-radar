import type { EmbeddingProvider, Queryable } from "../embeddings/types.js";
import { rrfFuse } from "./rrf.js";

/** Below this best cosine (and with no full-text hit) a query is treated as having no relevant ticket. */
export const MIN_COSINE = 0.25;
export const CANDIDATES_PER_RETRIEVER = 50;
export const RESULT_LIMIT = 20;

export type SearchMode = "vector" | "fts" | "hybrid";

export interface SearchOptions {
  query: string;
  mode: SearchMode;
  accountId?: number | null;
  since?: Date | null;
  limit?: number;
}

export interface TicketHit {
  id: number;
  accountId: number;
  createdAt: Date;
  subject: string;
  body: string;
  vectorRank: number | null;
  ftsRank: number | null;
  score: number;
}

export interface SearchResult {
  /** `fts_only` when a vector was needed but not available; the product labels it. */
  mode: SearchMode | "fts_only";
  belowFloor: boolean;
  results: TicketHit[];
}

interface Row {
  id: number;
  account_id: number;
  created_at: Date;
  subject: string;
  body: string;
  cosine?: number;
}

// Every value reaches Postgres as a bind parameter. $2 account id, $3 since; both optional.
const VECTOR_SQL = `
  SELECT id, account_id, created_at, subject, body, 1 - (embedding <=> $1::vector) AS cosine
  FROM analytics.tickets
  WHERE embedding IS NOT NULL
    AND ($2::int IS NULL OR account_id = $2::int)
    AND ($3::timestamptz IS NULL OR created_at >= $3::timestamptz)
  ORDER BY embedding <=> $1::vector, id
  LIMIT ${CANDIDATES_PER_RETRIEVER}`;

const FTS_SQL = `
  SELECT id, account_id, created_at, subject, body
  FROM analytics.tickets
  WHERE tsv @@ websearch_to_tsquery('english', $1)
    AND ($2::int IS NULL OR account_id = $2::int)
    AND ($3::timestamptz IS NULL OR created_at >= $3::timestamptz)
  ORDER BY ts_rank_cd(tsv, websearch_to_tsquery('english', $1)) DESC, id
  LIMIT ${CANDIDATES_PER_RETRIEVER}`;

/**
 * Hybrid ticket search used by the product and the retrieval ablation. `pool` should be the
 * read-only `churn_ro` pool. Vector search is an exact scan (ADR-019).
 */
export async function hybridSearch(
  pool: Queryable,
  embeddings: EmbeddingProvider,
  options: SearchOptions,
): Promise<SearchResult> {
  const { query, mode } = options;
  const filters = [options.accountId ?? null, options.since ?? null];
  const limit = options.limit ?? RESULT_LIMIT;

  const vector = mode === "fts" ? null : await embeddings.embed(query);
  const effective: SearchResult["mode"] = mode !== "fts" && vector === null ? "fts_only" : mode;

  const vectorRows: Row[] = vector
    ? (await pool.query<Row>(VECTOR_SQL, [`[${vector.join(",")}]`, ...filters])).rows
    : [];
  const ftsRows: Row[] =
    mode === "vector" && vector ? [] : (await pool.query<Row>(FTS_SQL, [query, ...filters])).rows;

  const bestCosine = vectorRows[0]?.cosine ?? null;
  // The floor says "nothing in the corpus is relevant". Within one account it would drop every
  // ticket of an account whose tickets are all off-topic for a generic query, so it is skipped.
  const scoped = options.accountId != null;
  if (
    !scoped &&
    ftsRows.length === 0 &&
    vector &&
    (bestCosine === null || bestCosine < MIN_COSINE)
  ) {
    return { mode: effective, belowFloor: true, results: [] };
  }

  const fused = rrfFuse(
    vectorRows.map((r) => r.id),
    ftsRows.map((r) => r.id),
    { limit },
  );
  const rows = new Map([...ftsRows, ...vectorRows].map((r) => [r.id, r]));
  const results: TicketHit[] = [];
  for (const f of fused) {
    const r = rows.get(f.id);
    if (!r) continue;
    results.push({
      id: r.id,
      accountId: r.account_id,
      createdAt: r.created_at,
      subject: r.subject,
      body: r.body,
      vectorRank: f.vectorRank,
      ftsRank: f.ftsRank,
      score: f.score,
    });
  }
  return { mode: effective, belowFloor: results.length === 0, results };
}
