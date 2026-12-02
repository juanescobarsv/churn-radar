"use client";

import { StreamEvent } from "@churn/shared/stream";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { SafeMarkdown } from "@/components/ai";
import { Button, ErrorState, Panel } from "@/components/ui";
import { NdjsonParseError, readNdjson } from "@/lib/ndjson";
import { MAX_QUESTION_LENGTH } from "./limits";
import { AskTranscript, QueryLogPanel } from "./AskView";
import type { QueryLogRow } from "./types";
import { initialAskState, reduceAsk, type AskState } from "./state";

const LogResponse = z.object({
  rows: z.array(
    z.object({
      id: z.number(),
      tool: z.string(),
      verdict: z.string(),
      reason: z.string().nullable(),
      rowCount: z.number().nullable(),
      durationMs: z.number().nullable(),
      sql: z.string().nullable(),
    }),
  ),
});

type Phase = "idle" | "running" | "finished";

export function AskClient({
  questions,
  demo = false,
}: {
  questions: readonly string[];
  /** Public demo wording, provided by the server page. */
  demo?: boolean;
}) {
  const [text, setText] = useState("");
  const [asked, setAsked] = useState<string | null>(null);
  const [state, setState] = useState<AskState>(initialAskState);
  const [phase, setPhase] = useState<Phase>("idle");
  const [failure, setFailure] = useState<string | null>(null);
  const [log, setLog] = useState<QueryLogRow[] | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const loadLog = useCallback(async (requestId: string, signal: AbortSignal) => {
    try {
      const res = await fetch(`/api/ask/log?requestId=${encodeURIComponent(requestId)}`, {
        signal,
      });
      if (!res.ok) return;
      setLog(LogResponse.parse(await res.json()).rows);
    } catch {
      // The log panel is secondary; a failure leaves it empty.
    }
  }, []);

  const ask = useCallback(
    async (question: string) => {
      const q = question.trim().slice(0, MAX_QUESTION_LENGTH);
      if (!q) return;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setAsked(q);
      setText(q);
      setState(initialAskState);
      setLog(null);
      setFailure(null);
      setPhase("running");
      try {
        const res = await fetch("/api/ask", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ question: q }),
          signal: controller.signal,
        });
        if (!res.ok) {
          setFailure(
            res.status === 503
              ? "The database is not seeded. Run pnpm db:setup and try again."
              : "The request failed. Try again.",
          );
          setPhase("finished");
          return;
        }
        let requestId: string | null = null;
        for await (const event of readNdjson(res.body, StreamEvent, {
          signal: controller.signal,
        })) {
          setState((s) => reduceAsk(s, event));
          if (event.type === "done") requestId = event.requestId;
        }
        if (controller.signal.aborted) return;
        setPhase("finished");
        if (requestId) await loadLog(requestId, controller.signal);
      } catch (err) {
        if (controller.signal.aborted) return;
        setFailure(
          err instanceof NdjsonParseError
            ? "The stream returned data in an unexpected shape."
            : "The connection was lost. Try again.",
        );
        setPhase("finished");
      }
    },
    [loadLog],
  );

  const running = phase === "running";
  const replayMiss = state.error?.code === "replay_miss";
  const chips = state.error?.curatedInputs?.length ? state.error.curatedInputs : questions;
  const answerVisible = state.answer.length > 0;

  return (
    <div className="flex flex-col gap-4">
      <Panel title="Ask a question" meta={`${text.length}/${MAX_QUESTION_LENGTH}`}>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void ask(text);
          }}
        >
          <label htmlFor="ask-input" className="text-label text-text-2">
            Question
          </label>
          <textarea
            id="ask-input"
            value={text}
            maxLength={MAX_QUESTION_LENGTH}
            rows={2}
            onChange={(e) => setText(e.target.value)}
            placeholder="Ask about churn, MRR, accounts or tickets"
            className="w-full resize-y rounded-control border border-border-strong bg-raised p-2 text-base text-text placeholder:text-text-3"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="primary" disabled={running || text.trim().length === 0}>
              {running ? "Asking..." : "Ask"}
            </Button>
          </div>
          <div className="flex flex-col gap-2">
            <p className="text-label text-text-2">Curated questions</p>
            <ul className="flex flex-wrap gap-2" aria-label="Suggested prompts">
              {questions.map((q) => (
                <li key={q}>
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => void ask(q)}
                    className="min-h-touch rounded-control border border-border-strong bg-raised px-3 py-1 text-left text-label text-text hover:border-accent disabled:opacity-50 md:min-h-7"
                  >
                    {q}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </form>
      </Panel>

      {asked ? (
        <div className="flex flex-col gap-4" aria-live="polite">
          <p className="text-label text-text-2">
            <span className="text-text-3">Question: </span>
            <span className="text-text">{asked}</span>
          </p>
          {state.replay ? (
            <p data-testid="replay-notice" className="text-label text-text-2">
              Replay mode: this is a recorded answer, not a live model call.
            </p>
          ) : null}
          {state.calls.length > 0 ? <AskTranscript calls={state.calls} /> : null}
          {answerVisible ? (
            <Panel title="Answer">
              <div data-testid="answer">
                <SafeMarkdown text={state.answer} citableIds={state.citations?.valid ?? []} />
              </div>
              {state.citations && state.citations.stripped.length > 0 ? (
                <p className="mt-3 text-label text-text-2">
                  {state.citations.stripped.length} citation(s) removed: not returned by any tool.
                </p>
              ) : null}
            </Panel>
          ) : null}
          {replayMiss ? (
            <Panel title="Replay notice">
              <div data-testid="replay-miss" className="flex flex-col gap-3">
                <p className="text-text">
                  {demo
                    ? "This public demo replays recorded examples; it never calls a model. Pick one of these."
                    : "This deployment replays recorded answers, and this question has no recording. Pick one of the curated questions instead."}
                </p>
                <ul className="flex flex-wrap gap-2">
                  {chips.map((q) => (
                    <li key={q}>
                      <button
                        type="button"
                        onClick={() => void ask(q)}
                        className="min-h-touch rounded-control border border-border-strong bg-raised px-3 py-1 text-left text-label text-text hover:border-accent md:min-h-7"
                      >
                        {q}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </Panel>
          ) : state.error ? (
            <Panel>
              <ErrorState
                title="The answer could not be completed"
                description={state.error.message}
              />
            </Panel>
          ) : null}
          {failure ? (
            <Panel>
              <ErrorState title="Request failed" description={failure} />
            </Panel>
          ) : null}
          {log ? <QueryLogPanel rows={log} /> : null}
        </div>
      ) : null}
    </div>
  );
}
