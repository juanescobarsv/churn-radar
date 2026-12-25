import { afterEach, describe, expect, it, vi } from "vitest";

const askEvents = vi.hoisted(() =>
  vi.fn(async () =>
    (async function* () {
      yield { type: "error", code: "internal_error", message: "x" };
    })(),
  ),
);
vi.mock("@/features/ask/server", async (load) => ({
  ...(await load<typeof import("@/features/ask/server")>()),
  askEvents,
}));

import { POST } from "../app/api/ask/route";
import { ASK_DEADLINE_MS } from "@/features/ask/server";

const post = (headers: Record<string, string>) =>
  POST(
    new Request("http://app.test/api/ask", {
      method: "POST",
      body: JSON.stringify({ question: "Which accounts are at risk?" }),
      headers: { host: "app.test", ...headers },
    }),
  );

describe("POST /api/ask", () => {
  it("refuses a cross-origin request before any work", async () => {
    const res = await post({ origin: "http://other.test", "content-type": "text/plain" });
    expect(res.status).toBe(403);
    expect(askEvents).not.toHaveBeenCalled();
  });

  it("serves a same-origin request and one without an Origin header", async () => {
    expect((await post({ origin: "http://app.test" })).status).toBe(200);
    expect((await post({})).status).toBe(200);
  });

  describe("at the deadline", () => {
    afterEach(() => vi.useRealTimers());

    const linesAfterDeadline = async (first: object) => {
      vi.useFakeTimers();
      askEvents.mockImplementationOnce(async () =>
        (async function* () {
          yield first as never;
          await new Promise(() => {});
        })(),
      );
      const body = (await post({})).text();
      await vi.advanceTimersByTimeAsync(ASK_DEADLINE_MS + 1);
      return (await body)
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l) as { type: string; code?: string });
    };

    it("ends an unfinished answer with a timeout error", async () => {
      const lines = await linesAfterDeadline({ type: "answer_delta", text: "Growth" });
      expect(lines).toHaveLength(2);
      expect(lines[1]).toMatchObject({ type: "error", code: "timeout" });
    });

    it("adds nothing after an answer that already ended", async () => {
      for (const type of ["done", "error"]) {
        expect(await linesAfterDeadline({ type })).toEqual([{ type }]);
        vi.useRealTimers();
      }
    });
  });
});
