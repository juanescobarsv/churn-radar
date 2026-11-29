import { describe, expect, it } from "vitest";
import { StreamEvent } from "./stream.js";

describe("StreamEvent", () => {
  it("accepts every event kind and rejects unknown ones", () => {
    const events = [
      { type: "tool_call", index: 1, tool: "get_kpis", args: {} },
      {
        type: "tool_result",
        index: 1,
        tool: "get_kpis",
        ok: true,
        verdict: "allowed",
        rowCount: 1,
        ms: 3,
      },
      { type: "notice", code: "replay", message: "recorded" },
      { type: "answer_delta", text: "hi" },
      { type: "citations", valid: ["T-00001"], stripped: [] },
      { type: "section", name: "playbook", data: { a: 1 } },
      { type: "error", code: "replay_miss", message: "no", curatedInputs: ["q"] },
      {
        type: "done",
        requestId: "r",
        refusal: false,
        usage: { inputTokens: 1, outputTokens: 2, modelCalls: 1, toolCalls: 0 },
      },
    ];
    for (const e of events) expect(StreamEvent.safeParse(e).success).toBe(true);
    expect(StreamEvent.safeParse({ type: "nope" }).success).toBe(false);
    expect(StreamEvent.safeParse({ type: "notice", code: "x", message: "m" }).success).toBe(false);
  });
});
