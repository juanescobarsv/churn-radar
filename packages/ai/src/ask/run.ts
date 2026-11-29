import { validateCitations } from "@churn/shared/citations";
import { STREAM_ERROR_CODES, type StreamErrorCode, type StreamEvent } from "@churn/shared/stream";
import { LlmError } from "../llm/errors.js";
import { chunkText } from "../llm/providers/replay.js";
import { completeStructured } from "../llm/structured.js";
import type { LlmMessage, LlmProvider, LlmUsage } from "../llm/types.js";
import { stripMarkup } from "../generation/sanitize.js";
import { logQuery } from "../guard/query-log.js";
import { newNonce } from "../guard/untrusted.js";
import type { ToolContext } from "../tools/context.js";
import { dispatchTool } from "../tools/dispatch.js";
import {
  ASK_PROMPT_VERSION,
  askSystemPrompt,
  FORCED_FINAL_MESSAGE,
  MAX_CALLS_PER_REQUEST,
  MAX_CALLS_PER_TURN,
} from "./prompts.js";
import { AskTurn, citableTicketIds, FinalTurn, renderToolResult } from "./protocol.js";

export const MAX_QUESTION_CHARS = 2000;
const MAX_ANSWER_CHUNKS = 24;

export interface AskDeps {
  llm: LlmProvider;
  /** Pools, embeddings and reference date; `requestId` and `nonce` are made per request. */
  tools: Omit<ToolContext, "requestId" | "nonce">;
  requestId?: string;
  signal?: AbortSignal;
  bucket?: "app" | "eval";
}

function isStreamErrorCode(code: string): code is StreamErrorCode {
  return (STREAM_ERROR_CODES as readonly string[]).includes(code);
}

/** Structural check: the record CLI loads this module from source and providers from dist. */
function asLlmError(err: unknown): LlmError | null {
  if (err instanceof LlmError) return err;
  if (err instanceof Error && err.name === "LlmError" && "code" in err) return err as LlmError;
  return null;
}

function toErrorEvent(err: unknown, signal?: AbortSignal): StreamEvent {
  const llmError = asLlmError(err);
  if (llmError) {
    const err = llmError;
    return {
      type: "error",
      code: isStreamErrorCode(err.code) ? err.code : "internal_error",
      message: err.message,
      ...(err.curatedInputs.length > 0 ? { curatedInputs: err.curatedInputs } : {}),
    };
  }
  if (signal?.aborted || (err instanceof Error && err.name === "AbortError")) {
    return { type: "error", code: "aborted", message: "The request was cancelled." };
  }
  return { type: "error", code: "internal_error", message: "The request failed." };
}

/**
 * The tool loop of ADR-015. One JSON object per model turn: `tool_calls` (at most 3 per turn, 6 per
 * request) or `final`. Unknown tools, invalid arguments and guard rejections go back to the model
 * as error results and count toward the cap. After the cap the model is told to answer.
 */
export async function* runAsk(deps: AskDeps, question: string): AsyncGenerator<StreamEvent> {
  const requestId = deps.requestId ?? crypto.randomUUID();
  const nonce = newNonce();
  const ctx: ToolContext = { ...deps.tools, requestId, nonce };
  const text = question.trim().slice(0, MAX_QUESTION_CHARS);
  const usage: LlmUsage & { modelCalls: number } = {
    inputTokens: 0,
    outputTokens: 0,
    modelCalls: 0,
  };
  const allowedIds = new Set<string>();
  let toolCalls = 0;
  let step = 0;
  let forced = false;
  const messages: LlmMessage[] = [{ role: "user", content: `Question: ${text}` }];
  const system = askSystemPrompt(ctx.referenceDate);

  try {
    if (deps.llm.name === "replay") {
      yield { type: "notice", code: "replay", message: "Replaying a recorded answer." };
    }
    for (;;) {
      const { data, response } = await completeStructured(
        deps.llm,
        {
          feature: "ask",
          tier: "smart",
          promptVersion: ASK_PROMPT_VERSION,
          system,
          messages: [...messages],
          maxOutputTokens: 1500,
          replay: { input: text, step },
          requestId,
          bucket: deps.bucket ?? "app",
        },
        forced ? FinalTurn : AskTurn,
        deps.signal,
      );
      step++;
      usage.modelCalls++;
      usage.inputTokens += response.usage.inputTokens;
      usage.outputTokens += response.usage.outputTokens;
      messages.push({ role: "assistant", content: response.text });

      if (data.type === "final") {
        if (data.refusal) {
          await logQuery(ctx.log, {
            requestId,
            tool: "ask",
            params: { question: text },
            verdict: "refused",
            reason: "model_refusal",
          });
        }
        const checked = validateCitations(data.answer, allowedIds);
        const answer = stripMarkup(checked.text);
        for (const chunk of chunkText(answer, MAX_ANSWER_CHUNKS)) {
          yield { type: "answer_delta", text: chunk };
        }
        yield { type: "citations", valid: checked.valid, stripped: checked.stripped };
        yield {
          type: "done",
          requestId,
          refusal: data.refusal,
          usage: {
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
            modelCalls: usage.modelCalls,
            toolCalls,
          },
        };
        return;
      }

      const room = Math.min(MAX_CALLS_PER_TURN, MAX_CALLS_PER_REQUEST - toolCalls);
      const results: string[] = [];
      for (const [i, call] of data.calls.entries()) {
        const index = toolCalls + 1;
        if (i >= room) {
          results.push(
            renderToolResult(
              index,
              call.tool,
              {
                ok: false,
                tool: call.tool,
                verdict: "rejected",
                code: "cap_exceeded",
                message: `at most ${MAX_CALLS_PER_TURN} calls per reply and ${MAX_CALLS_PER_REQUEST} per request; this call was not run`,
              },
              nonce,
            ).text,
          );
          continue;
        }
        toolCalls++;
        yield { type: "tool_call", index, tool: call.tool, args: call.args ?? {} };
        const started = performance.now();
        const result = await dispatchTool(call.tool, call.args ?? {}, ctx);
        const ms = result.ok
          ? result.meta.durationMs
          : Math.max(0, Math.round(performance.now() - started));
        // The SQL that ran (guarded and re-serialized), never the model's own text.
        const sql = result.ok ? result.meta.sql : undefined;
        yield {
          type: "tool_result",
          index,
          tool: call.tool,
          ok: result.ok,
          verdict: result.ok ? "allowed" : result.verdict,
          rowCount: result.ok ? result.meta.rowCount : 0,
          ms,
          ...(sql === undefined ? {} : { sql }),
          ...(result.ok ? {} : { message: result.message }),
        };
        if (result.ok && result.tool === "search_tickets") {
          const d = result.data as { mode: string; rerankSkipped?: boolean };
          if (d.mode === "fts_only") {
            yield {
              type: "notice",
              code: "fts_only",
              message: "No query vector was available; this search used full text only.",
            };
          }
          if (d.rerankSkipped) {
            yield { type: "notice", code: "rerank_skipped", message: "Reranking was skipped." };
          }
        }
        const rendered = renderToolResult(
          index,
          call.tool,
          result.ok ? result.data : result,
          nonce,
        );
        if (result.ok)
          for (const id of citableTicketIds(result.tool, result.data)) allowedIds.add(id);
        results.push(rendered.text);
      }
      forced = toolCalls >= MAX_CALLS_PER_REQUEST;
      messages.push({
        role: "user",
        content: [...results, ...(forced ? [FORCED_FINAL_MESSAGE] : [])].join("\n\n"),
      });
    }
  } catch (err) {
    yield toErrorEvent(err, deps.signal);
  }
}

/** Runs the loop to the end and returns every event (tests, record targets). */
export async function collectAsk(deps: AskDeps, question: string): Promise<StreamEvent[]> {
  const events: StreamEvent[] = [];
  for await (const e of runAsk(deps, question)) events.push(e);
  return events;
}
