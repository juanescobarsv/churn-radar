import "server-only";
import { runAsk } from "@churn/ai/ask/run";
import type { LlmProvider } from "@churn/ai/llm/types";
import type { StreamEvent } from "@churn/shared/stream";
import { z } from "zod";
import { getEmbeddings, getLlm } from "@/server/ai";
import { getLogPool, getOwnerPool, getReadonlyPool, getReferenceDate } from "@/server/db";
import { isPublicDemo } from "@/server/env";
import { getMemoryLog } from "@/server/demo/memory-log";
import { MAX_QUESTION_LENGTH } from "./limits";
import type { QueryLogRow } from "./types";

/** Whole-request deadline; the route's `maxDuration` is a little higher. */
export const ASK_DEADLINE_MS = 55_000;

export const ASK_TIMEOUT_EVENT: StreamEvent = {
  type: "error",
  code: "timeout",
  message: "The answer took too long and was stopped. Try again or ask a narrower question.",
};

export const AskBody = z.object({
  question: z.string().trim().min(1).max(MAX_QUESTION_LENGTH),
});

export const LogQuery = z.object({ requestId: z.uuid() });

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
  const referenceDate = await getReferenceDate();
  if (!referenceDate) return null;
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  signal.addEventListener("abort", abort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    abort();
  }, opts.deadlineMs ?? ASK_DEADLINE_MS);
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
          log: getLogPool(),
          embeddings: getEmbeddings(),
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
      for await (const e of events) {
        // The abort at the deadline reaches the provider as a cancelled or failed call.
        if (e.type === "error" && timedOut) {
          yield ASK_TIMEOUT_EVENT;
          continue;
        }
        // Another serverless instance may answer `/api/ask/log`, and it would have no rows.
        yield e.type === "done" && isPublicDemo()
          ? { ...e, queryLog: getMemoryLog().rows(e.requestId) }
          : e;
      }
    } finally {
      cleanup();
    }
  })();
}

/** The `query_log` rows of one request, oldest first. */
export async function readQueryLog(requestId: string): Promise<QueryLogRow[]> {
  if (isPublicDemo()) return getMemoryLog().rows(requestId);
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
