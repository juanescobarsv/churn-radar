import type { EmbeddingProvider, Queryable } from "../embeddings/types.js";
import type { ReadonlyPoolLike } from "../guard/executor.js";
import type { LogPoolLike } from "../guard/query-log.js";

export interface RerankCandidate {
  id: number;
  text: string;
}

/** Returns candidate ids best first (a subset is fine), or null to keep the fused order. */
export type Reranker = (query: string, candidates: RerankCandidate[]) => Promise<number[] | null>;

export interface ToolContext {
  /** The `churn_ro` pool. Every tool query runs on it (read-only transaction, timeout, row cap). */
  ro: ReadonlyPoolLike & Queryable;
  /** Owner pool, used only to write `query_log`. */
  log: LogPoolLike;
  embeddings: EmbeddingProvider;
  /** `dataset_meta.reference_date` (YYYY-MM-DD); time windows are relative to it. */
  referenceDate: string;
  requestId: string;
  /** Per-request nonce for untrusted blocks; a fresh one is made when absent. */
  nonce?: string;
  rerank?: Reranker;
}

export const REFERENCE_DATE = /^\d{4}-\d{2}-\d{2}$/;
