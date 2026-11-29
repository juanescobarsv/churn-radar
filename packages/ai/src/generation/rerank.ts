import { z } from "zod";
import { formatTicketId } from "@churn/shared/citations";
import { completeStructured } from "../llm/structured.js";
import type { LlmProvider } from "../llm/types.js";
import { PROMPT_VERSIONS, RERANK_SYSTEM, ticketBlocks, type PromptTicket } from "./prompts.js";

export const RERANK_TOP_K = 5;
export const RERANK_TIMEOUT_MS = 20_000;

const RerankOutput = z.object({
  ranking: z.array(z.object({ id: z.string(), score: z.number().min(0).max(1) })).max(50),
});

export interface RerankOptions {
  bucket?: "app" | "eval";
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Replay-key input; defaults to the query. */
  replayInput?: string;
}

export interface RerankResult<T extends PromptTicket> {
  results: { ticket: T; score: number | null }[];
  /** True when the model step failed and the fused order was kept. */
  rerankSkipped: boolean;
}

/** Fast tier. Any failure (invalid output, timeout, replay miss, budget) falls back to fused order. */
export async function rerank<T extends PromptTicket>(
  llm: LlmProvider,
  query: string,
  candidates: readonly T[],
  options: RerankOptions = {},
): Promise<RerankResult<T>> {
  const fallback = (): RerankResult<T> => ({
    results: candidates.slice(0, RERANK_TOP_K).map((ticket) => ({ ticket, score: null })),
    rerankSkipped: true,
  });
  if (candidates.length === 0) return { results: [], rerankSkipped: false };

  const byId = new Map(candidates.map((c) => [formatTicketId(c.id), c]));
  const signal = AbortSignal.any([
    AbortSignal.timeout(options.timeoutMs ?? RERANK_TIMEOUT_MS),
    ...(options.signal ? [options.signal] : []),
  ]);
  try {
    const { data } = await completeStructured(
      llm,
      {
        feature: "rerank",
        tier: "fast",
        promptVersion: PROMPT_VERSIONS.rerank,
        system: RERANK_SYSTEM,
        messages: [
          {
            role: "user",
            content: `Query: ${query}\n\nCandidate tickets:\n\n${ticketBlocks(candidates)}`,
          },
        ],
        maxOutputTokens: 600,
        replay: { input: options.replayInput ?? query, step: 0 },
        requestId: crypto.randomUUID(),
        bucket: options.bucket ?? "app",
      },
      RerankOutput,
      signal,
    );
    const seen = new Set<string>();
    const results: RerankResult<T>["results"] = [];
    for (const r of data.ranking) {
      const ticket = byId.get(r.id);
      if (!ticket || seen.has(r.id)) continue;
      seen.add(r.id);
      results.push({ ticket, score: r.score });
      if (results.length === RERANK_TOP_K) break;
    }
    return results.length > 0 ? { results, rerankSkipped: false } : fallback();
  } catch {
    return fallback();
  }
}
