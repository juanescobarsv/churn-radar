import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StreamError } from "../accounts/StreamStatus";
import { AskClient } from "./AskClient";

const DEMO_COPY =
  "This public demo replays recorded examples; it never calls a model. Pick one of these.";

function missResponse(): Response {
  const line = JSON.stringify({
    type: "error",
    code: "replay_miss",
    message: "m",
    curatedInputs: ["Q1"],
  });
  return new Response(`${line}\n`, { headers: { "content-type": "application/x-ndjson" } });
}

afterEach(() => vi.unstubAllGlobals());

describe("query log rows sent with the answer", () => {
  it("are shown without a second request", async () => {
    const usage = { inputTokens: 0, outputTokens: 0, modelCalls: 1, toolCalls: 1 };
    const row = {
      id: 1,
      tool: "get_kpis",
      verdict: "allowed",
      reason: null,
      rowCount: 1,
      durationMs: 3,
      sql: null,
    };
    const done = { type: "done", requestId: "r", refusal: false, usage, queryLog: [row] };
    const fetchMock = vi.fn(() => Promise.resolve(new Response(`${JSON.stringify(done)}\n`)));
    vi.stubGlobal("fetch", fetchMock);
    render(<AskClient questions={["Q1"]} demo />);
    fireEvent.click(screen.getByRole("button", { name: "Q1" }));
    const log = await waitFor(() => screen.getByTestId("query-log"));
    expect(log.textContent).toContain("get_kpis");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  }, 15_000);
});

describe("demo wording on a replay miss", () => {
  it.each([
    [true, DEMO_COPY],
    [false, "This deployment replays recorded answers"],
  ])(
    "Ask with demo=%s",
    async (demo, copy) => {
      vi.stubGlobal("fetch", () => Promise.resolve(missResponse()));
      render(<AskClient questions={["Q1"]} demo={demo} />);
      fireEvent.change(screen.getByLabelText("Question"), { target: { value: "anything" } });
      fireEvent.click(screen.getByRole("button", { name: "Ask" }));
      const miss = await waitFor(() => screen.getByTestId("replay-miss"));
      expect(miss.textContent).toContain(copy);
      if (demo) expect(miss.textContent).not.toContain("deployment");
    },
    15_000,
  );

  it("playbook and evidence use the same demo wording", () => {
    render(
      <StreamError
        demo
        recordedAccounts={[1]}
        hasRecording={false}
        onUseRecorded={() => undefined}
        error={{ code: "replay_miss", message: "m", curatedInputs: [] }}
      />,
    );
    expect(screen.getByTestId("replay-notice").textContent).toContain(DEMO_COPY);
  });
});
