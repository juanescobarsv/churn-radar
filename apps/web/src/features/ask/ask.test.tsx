import type { StreamEvent } from "@churn/shared/stream";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const seen: { signal?: AbortSignal } = {};

vi.mock("@churn/ai/ask/run", () => ({
  runAsk: async function* (deps: { signal?: AbortSignal }) {
    seen.signal = deps.signal;
    yield { type: "notice", code: "replay", message: "x" };
    await new Promise<void>((resolve) => {
      if (deps.signal?.aborted) return resolve();
      deps.signal?.addEventListener("abort", () => resolve());
    });
    yield { type: "error", code: "aborted", message: "The request was cancelled." };
  },
}));
vi.mock("@/server/ai", () => ({
  getLlm: () => ({ name: "replay" }),
  getEmbeddings: () => ({ name: "fake", embed: async () => null }),
}));
vi.mock("@/server/db", () => ({
  getOwnerPool: () => ({
    query: async () => ({ rows: [{ reference_date: "2026-01-01" }] }),
  }),
  getLogPool: () => ({ query: async () => ({}) }),
  getReadonlyPool: () => ({}),
  getReferenceDate: async () => "2026-01-01",
}));

import { AskTranscript, QueryLogPanel } from "./AskView";
import { AskBody, LogQuery, askEvents } from "./server";
import { initialAskState, reduceAsk, toTraces } from "./state";

const fold = (events: StreamEvent[]) => events.reduce(reduceAsk, initialAskState);

describe("reduceAsk", () => {
  const events: StreamEvent[] = [
    { type: "notice", code: "replay", message: "r" },
    { type: "tool_call", index: 1, tool: "search_tickets", args: { query: "billing" } },
    {
      type: "tool_result",
      index: 1,
      tool: "search_tickets",
      ok: true,
      verdict: "allowed",
      rowCount: 3,
      ms: 12,
    },
    { type: "notice", code: "fts_only", message: "f" },
    { type: "notice", code: "rerank_skipped", message: "s" },
    { type: "tool_call", index: 2, tool: "run_select", args: { sql: "select 1" } },
    {
      type: "tool_result",
      index: 2,
      tool: "run_select",
      ok: false,
      verdict: "rejected",
      rowCount: 0,
      ms: 4,
      sql: "SELECT 1",
      message: "nope",
    },
    { type: "answer_delta", text: "Growth " },
    { type: "answer_delta", text: "churn [T-00001]" },
    { type: "citations", valid: ["T-00001"], stripped: ["T-99999"] },
    {
      type: "done",
      requestId: "r1",
      refusal: false,
      usage: { inputTokens: 1, outputTokens: 1, modelCalls: 2, toolCalls: 2 },
    },
  ];

  it("builds the transcript from the stream", () => {
    const s = fold(events);
    expect(s.replay).toBe(true);
    expect(s.answer).toBe("Growth churn [T-00001]");
    expect(s.citations).toEqual({ valid: ["T-00001"], stripped: ["T-99999"] });
    expect(s.done).toEqual({ requestId: "r1", refusal: false });
    expect(s.calls[0]?.labels).toEqual(["fts_only", "rerank_skipped"]);
    expect(s.calls[1]?.result?.sql).toBe("SELECT 1");
  });

  it("lays calls end to end in the waterfall with a status per verdict", () => {
    const traces = toTraces(fold(events).calls);
    expect(traces.map((t) => [t.name, t.startMs, t.durationMs, t.status])).toEqual([
      ["search_tickets", 0, 12, "ok"],
      ["run_select", 12, 4, "rejected"],
    ]);
  });

  it("keeps a replay miss with its curated inputs", () => {
    const s = fold([{ type: "error", code: "replay_miss", message: "m", curatedInputs: ["Q1"] }]);
    expect(s.error).toEqual({ code: "replay_miss", message: "m", curatedInputs: ["Q1"] });
  });
});

describe("views", () => {
  it("shows the label, SQL and notices on a tool result", () => {
    const s = fold([
      { type: "tool_call", index: 1, tool: "run_select", args: {} },
      {
        type: "tool_result",
        index: 1,
        tool: "run_select",
        ok: true,
        verdict: "allowed",
        rowCount: 2,
        ms: 7,
        sql: "SELECT 1 LIMIT 100",
      },
      { type: "notice", code: "fts_only", message: "f" },
    ]);
    render(<AskTranscript calls={s.calls} />);
    expect(screen.getByTestId("executed-sql").textContent).toBe("SELECT 1 LIMIT 100");
    expect(screen.getByText(/Full text only/)).toBeTruthy();
    expect(screen.getByText("2 rows, 7 ms")).toBeTruthy();
  });

  it("marks refused and rejected log rows with icon and label", () => {
    render(
      <QueryLogPanel
        rows={[
          {
            id: 1,
            tool: "ask",
            verdict: "refused",
            reason: "model_refusal",
            rowCount: null,
            durationMs: null,
            sql: null,
          },
          {
            id: 2,
            tool: "run_select",
            verdict: "rejected",
            reason: "ddl",
            rowCount: 0,
            durationMs: 1,
            sql: null,
          },
        ]}
      />,
    );
    const items = within(screen.getByTestId("query-log")).getAllByRole("listitem");
    expect(within(items[0]!).getByText("Refused")).toBeTruthy();
    expect(within(items[1]!).getByText("Rejected")).toBeTruthy();
    expect(items[0]!.querySelector('[aria-hidden="true"]')?.textContent).toBeTruthy();
    expect(items[1]!.querySelector('[aria-hidden="true"]')?.textContent).toBeTruthy();
  });
});

describe("server wiring", () => {
  it("validates the body and caps the question length", () => {
    expect(AskBody.safeParse({ question: "  hi  " }).data?.question).toBe("hi");
    expect(AskBody.safeParse({ question: "" }).success).toBe(false);
    expect(AskBody.safeParse({ question: "x".repeat(501) }).success).toBe(false);
    expect(AskBody.safeParse({}).success).toBe(false);
    expect(LogQuery.safeParse({ requestId: "not-a-uuid" }).success).toBe(false);
    expect(LogQuery.safeParse({ requestId: crypto.randomUUID() }).success).toBe(true);
  });

  it("aborts the provider when the client disconnects", async () => {
    const client = new AbortController();
    const events = await askEvents("q", client.signal);
    const iterator = events![Symbol.asyncIterator]();
    await iterator.next();
    expect(seen.signal?.aborted).toBe(false);
    client.abort();
    expect(seen.signal?.aborted).toBe(true);
    await iterator.return?.(undefined);
  }, 10_000);

  it("aborts the provider at the deadline", async () => {
    const events = await askEvents("q", new AbortController().signal, { deadlineMs: 20 });
    const iterator = events![Symbol.asyncIterator]();
    await iterator.next();
    const last = await iterator.next(); // resolves once the deadline aborts the provider
    expect(seen.signal?.aborted).toBe(true);
    expect(last.value).toMatchObject({ type: "error", code: "timeout" });
  }, 10_000);
});
