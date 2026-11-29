import "server-only";
import { runAsk } from "@churn/ai/ask/run";
import { createPrecomputedEmbeddingProvider } from "@churn/ai/embeddings/precomputed";
import type { EmbeddingProvider } from "@churn/ai/embeddings/types";
import type { LlmProvider } from "@churn/ai/llm/types";
import type { StreamEvent } from "@churn/shared/stream";
import { z } from "zod";
import { getEmbeddings, getLlm } from "@/server/ai";
import { getOwnerPool, getReadonlyPool } from "@/server/db";
import { getEnv } from "@/server/env";
import { MAX_QUESTION_LENGTH } from "./limits";

/** Whole-request deadline; the route's `maxDuration` is a little higher. */
export const ASK_DEADLINE_MS = 55_000;

export const AskBody = z.object({
  question: z.string().trim().min(1).max(MAX_QUESTION_LENGTH),
});

export const LogQuery = z.object({ requestId: z.uuid() });

export type QueryLogRow = {
  id: number;
  tool: string;
  verdict: string;
  reason: string | null;
  rowCount: number | null;
  durationMs: number | null;
  sql: string | null;
};

/**
 * `query_embeddings` is not an analytics view, so `churn_ro` has no grant on it and the shared
 * `getEmbeddings()` (which reads it through the read-only pool) fails every search. The lookup holds
 * only public query vectors, so the precomputed provider reads it through the owner pool here.
 */
function embeddings(): EmbeddingProvider {
  return getEnv().EMBEDDING_PROVIDER === "precomputed"
    ? createPrecomputedEmbeddingProvider(getOwnerPool())
    : getEmbeddings();
}

async function readReferenceDate(): Promise<string | null> {
  try {
    const res = await getOwnerPool().query<{ reference_date: string }>(
      "select to_char(reference_date, 'YYYY-MM-DD') as reference_date from dataset_meta where id = 1",
    );
    return res.rows[0]?.reference_date ?? null;
  } catch (e) {
    if ((e as { code?: string }).code === "42P01") return null;
    throw e;
  }
}

/**
 * The Ask event stream for one question, or null when the database is not seeded. The provider is
 * aborted when `signal` fires (client disconnect), when the deadline passes, or when the consumer
 * stops reading.
 */
export async function askEvents(
  question: string,
  signal: AbortSignal,
  opts: { llm?: LlmProvider; deadlineMs?: number } = {},
): Promise<AsyncGenerator<StreamEvent> | null> {
  const referenceDate = await readReferenceDate();
  if (!referenceDate) return null;
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, opts.deadlineMs ?? ASK_DEADLINE_MS);
  const cleanup = () => {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    controller.abort();
  };
  let events: AsyncGenerator<StreamEvent>;
  try {
    events = runAsk(
      {
        llm: opts.llm ?? getLlm(),
        signal: controller.signal,
        tools: {
          ro: getReadonlyPool(),
          log: getOwnerPool(),
          embeddings: embeddings(),
          referenceDate,
        },
      },
      question,
    );
  } catch (err) {
    cleanup();
    throw err;
  }
  return (async function* () {
    try {
      yield* events;
    } finally {
      cleanup();
    }
  })();
}

/** The `query_log` rows of one request, oldest first. */
export async function readQueryLog(requestId: string): Promise<QueryLogRow[]> {
  const res = await getOwnerPool().query<{
    id: string | number;
    tool: string;
    verdict: string;
    reason: string | null;
    row_count: number | null;
    duration_ms: number | null;
    sql: string | null;
  }>(
    "select id, tool, verdict, reason, row_count, duration_ms, sql from query_log where request_id = $1 order by id limit 50",
    [requestId],
  );
  return res.rows.map((r) => ({
    id: Number(r.id),
    tool: r.tool,
    verdict: r.verdict,
    reason: r.reason,
    rowCount: r.row_count,
    durationMs: r.duration_ms,
    sql: r.sql,
  }));
}
