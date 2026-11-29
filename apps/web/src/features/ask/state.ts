import type { StreamEvent } from "@churn/shared/stream";
import type { ToolCallTrace } from "@/components/ai";

export type NoticeCode = "fts_only" | "rerank_skipped" | "replay";

export type AskCall = {
  index: number;
  tool: string;
  args: unknown;
  /** Set once the matching `tool_result` arrived. */
  result?: {
    ok: boolean;
    verdict: "allowed" | "rejected" | "error" | "timeout";
    rowCount: number;
    ms: number;
    sql?: string;
    message?: string;
  };
  /** `fts_only` and `rerank_skipped` notices attach to the result they follow. */
  labels: NoticeCode[];
};

export type AskError = {
  code: string;
  message: string;
  curatedInputs?: string[];
};

export type AskState = {
  calls: AskCall[];
  answer: string;
  citations: { valid: string[]; stripped: string[] } | null;
  replay: boolean;
  error: AskError | null;
  done: { requestId: string; refusal: boolean } | null;
};

export const initialAskState: AskState = {
  calls: [],
  answer: "",
  citations: null,
  replay: false,
  error: null,
  done: null,
};

/** Folds one validated stream event into the transcript state. */
export function reduceAsk(state: AskState, event: StreamEvent): AskState {
  switch (event.type) {
    case "tool_call":
      return {
        ...state,
        calls: [
          ...state.calls,
          { index: event.index, tool: event.tool, args: event.args, labels: [] },
        ],
      };
    case "tool_result":
      return {
        ...state,
        calls: state.calls.map((c) =>
          c.index === event.index
            ? {
                ...c,
                result: {
                  ok: event.ok,
                  verdict: event.verdict,
                  rowCount: event.rowCount,
                  ms: event.ms,
                  ...(event.sql === undefined ? {} : { sql: event.sql }),
                  ...(event.message === undefined ? {} : { message: event.message }),
                },
              }
            : c,
        ),
      };
    case "notice": {
      if (event.code === "replay") return { ...state, replay: true };
      const last = state.calls.length - 1;
      if (last < 0) return state;
      const code = event.code;
      return {
        ...state,
        calls: state.calls.map((c, i) =>
          i === last && !c.labels.includes(code) ? { ...c, labels: [...c.labels, code] } : c,
        ),
      };
    }
    case "answer_delta":
      return { ...state, answer: state.answer + event.text };
    case "citations":
      return { ...state, citations: { valid: event.valid, stripped: event.stripped } };
    case "error":
      return {
        ...state,
        error: {
          code: event.code,
          message: event.message,
          ...(event.curatedInputs ? { curatedInputs: event.curatedInputs } : {}),
        },
      };
    case "done":
      return { ...state, done: { requestId: event.requestId, refusal: event.refusal } };
    case "section":
      return state;
  }
}

/** Waterfall rows: calls laid end to end on a shared axis, since the stream carries durations only. */
export function toTraces(calls: readonly AskCall[]): ToolCallTrace[] {
  let offset = 0;
  const traces: ToolCallTrace[] = [];
  for (const c of calls) {
    const r = c.result;
    if (!r) continue;
    const durationMs = Math.round(r.ms);
    traces.push({
      id: String(c.index),
      name: c.tool,
      startMs: offset,
      durationMs,
      status: r.verdict === "allowed" ? "ok" : r.verdict === "rejected" ? "rejected" : "error",
      summary: r.ok ? `${r.rowCount} rows` : (r.message ?? r.verdict),
    });
    offset += durationMs;
  }
  return traces;
}
