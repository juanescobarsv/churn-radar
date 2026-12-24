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

/**
 * Evidence query per ticket-theme risk driver. "or" is a websearch_to_tsquery operator, so full
 * text can match any of the phrases. `pnpm record --target evidence` precomputes the embeddings.
 */
export const DRIVER_EVIDENCE_QUERIES: Readonly<Record<string, string>> = {
  tickets_export_bug_90d: "export error or export fails or csv export",
  tickets_pricing_objection_90d: "pricing too expensive or discount or budget or renewal quote",
  tickets_competitor_mention_90d: "competitor or evaluating alternative or switching",
  tickets_champion_departure_90d: "left the company or new admin or handover or last day",
};

/** The query of the ticket driver that raises the score most; the general query without one. */
export function evidenceQueryFor(
  contributions: readonly { feature: string; contribution: number }[],
): string {
  const [top] = contributions
    .filter((c) => c.contribution > 0 && c.feature in DRIVER_EVIDENCE_QUERIES)
    .sort((a, b) => b.contribution - a.contribution);
  return (top && DRIVER_EVIDENCE_QUERIES[top.feature]) ?? DEFAULT_EVIDENCE_QUERY;
}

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
  const search = deps.search ?? hybridSearch;
  let query = options.query ?? DEFAULT_EVIDENCE_QUERY;
  let found = await search(deps.pool, deps.embeddings, { query, mode: "hybrid", accountId });
  // A database seeded before this query was recorded has no vector for it.
  if (found.mode === "fts_only" && query !== DEFAULT_EVIDENCE_QUERY) {
    query = DEFAULT_EVIDENCE_QUERY;
    found = await search(deps.pool, deps.embeddings, { query, mode: "hybrid", accountId });
  }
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
