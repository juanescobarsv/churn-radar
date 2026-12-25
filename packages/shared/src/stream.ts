import { z } from "zod";

// Stream events of the Ask loop (docs/architecture.md section 6.4). Transport is NDJSON over a
// POST route handler (ADR-022); the client validates every line with `StreamEvent`.

export const STREAM_ERROR_CODES = [
  "invalid_output",
  "replay_miss",
  "budget_exhausted",
  "cli_missing",
  "cli_timeout",
  "cli_exit",
  "api_error",
  "live_disabled_in_ci",
  "aborted",
  "timeout",
  "internal_error",
] as const;
export type StreamErrorCode = (typeof STREAM_ERROR_CODES)[number];

export const NOTICE_CODES = ["fts_only", "rerank_skipped", "replay"] as const;

const StreamUsage = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  modelCalls: z.number().int().nonnegative(),
  toolCalls: z.number().int().nonnegative(),
});

/** One `query_log` row as the log panel shows it. */
export const QueryLogRow = z.object({
  id: z.number(),
  tool: z.string(),
  verdict: z.string(),
  reason: z.string().nullable(),
  rowCount: z.number().nullable(),
  durationMs: z.number().nullable(),
  sql: z.string().nullable(),
});
export type QueryLogRow = z.infer<typeof QueryLogRow>;

export const StreamEvent = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("tool_call"),
    /** 1-based position of the call within the request. */
    index: z.number().int().min(1),
    tool: z.string(),
    args: z.unknown(),
  }),
  z.object({
    type: z.literal("tool_result"),
    index: z.number().int().min(1),
    tool: z.string(),
    ok: z.boolean(),
    verdict: z.enum(["allowed", "rejected", "error", "timeout"]),
    rowCount: z.number().int().nonnegative(),
    ms: z.number().nonnegative(),
    /** The SQL a `run_select` call was asked to run (the model's text, never executed as is). */
    sql: z.string().optional(),
    message: z.string().optional(),
  }),
  z.object({ type: z.literal("notice"), code: z.enum(NOTICE_CODES), message: z.string() }),
  z.object({ type: z.literal("answer_delta"), text: z.string() }),
  z.object({
    type: z.literal("citations"),
    valid: z.array(z.string()),
    stripped: z.array(z.string()),
  }),
  z.object({ type: z.literal("section"), name: z.string(), data: z.unknown() }),
  z.object({
    type: z.literal("error"),
    code: z.enum(STREAM_ERROR_CODES),
    message: z.string(),
    /** For `replay_miss`: the curated inputs that do replay. */
    curatedInputs: z.array(z.string()).optional(),
  }),
  z.object({
    type: z.literal("done"),
    requestId: z.string(),
    refusal: z.boolean(),
    usage: StreamUsage,
    /** Public demo only: the log lives in one server instance, so its rows travel with the answer. */
    queryLog: z.array(QueryLogRow).optional(),
  }),
]);

export type StreamEvent = z.infer<typeof StreamEvent>;
export type StreamEventType = StreamEvent["type"];
