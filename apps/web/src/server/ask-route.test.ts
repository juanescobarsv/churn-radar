import { describe, expect, it, vi } from "vitest";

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
});
