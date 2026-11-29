import type { EmbeddingProvider, Queryable } from "../embeddings/types.js";
import type { LlmProvider } from "../llm/types.js";
import {
  hybridSearch,
  type SearchOptions,
  type SearchResult,
  type TicketHit,
} from "../retrieval/search.js";
import { rerank } from "./rerank.js";
import { answerFromTickets, type TicketAnswer } from "./ticket-qa.js";

export const DEFAULT_EVIDENCE_QUERY = "problems, complaints and cancellation risk";

export interface EvidenceDeps {
  pool: Queryable;
  embeddings: EmbeddingProvider;
  llm: LlmProvider;
  /** Test seam; defaults to `hybridSearch`. */
  search?: (
    pool: Queryable,
    embeddings: EmbeddingProvider,
    options: SearchOptions,
  ) => Promise<SearchResult>;
}

export interface AccountEvidence {
  tickets: TicketHit[];
  belowFloor: boolean;
  rerankSkipped?: boolean;
  summary?: TicketAnswer;
}

/** Without `summarize` no model is called: just the account's hybrid-search hits. */
export async function getAccountEvidence(
  deps: EvidenceDeps,
  accountId: number,
  options: { summarize?: boolean; query?: string; signal?: AbortSignal } = {},
): Promise<AccountEvidence> {
  const query = options.query ?? DEFAULT_EVIDENCE_QUERY;
  const search = deps.search ?? hybridSearch;
  const found = await search(deps.pool, deps.embeddings, { query, mode: "hybrid", accountId });
  if (!options.summarize) return { tickets: found.results, belowFloor: found.belowFloor };

  const replayInput = `account:${accountId}|${query}`;
  const ranked = await rerank(deps.llm, query, found.results, {
    replayInput,
    signal: options.signal,
  });
  const tickets = ranked.results.map((r) => r.ticket);
  const summary = await answerFromTickets(deps.llm, query, tickets, {
    replayInput,
    signal: options.signal,
  });
  return { tickets, belowFloor: found.belowFloor, rerankSkipped: ranked.rerankSkipped, summary };
}
