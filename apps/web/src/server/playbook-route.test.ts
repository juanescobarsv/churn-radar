import { LlmError } from "@churn/ai/llm/errors";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/features/accounts/server", () => ({
  playbookEvents: async function* () {
    yield { type: "error", code: "internal_error", message: "x" };
  },
}));

import { POST } from "../app/api/playbook/route";

const URL_ = "http://app.test/api/playbook";
const post = (body: string, headers: Record<string, string> = {}) =>
  POST(
    new Request(URL_, {
      method: "POST",
      body,
      headers: { host: "app.test", ...headers },
    }),
  );
const valid = JSON.stringify({ kind: "evidence_summary", accountId: 1 });

describe("POST /api/playbook", () => {
  it("rejects a cross-origin request with 403", async () => {
    expect((await post(valid, { origin: "http://evil.test" })).status).toBe(403);
  });

  it("rejects an oversized body with 413", async () => {
    expect((await post(" ".repeat(5_000) + valid)).status).toBe(413);
  });

  it("rejects non-JSON and schema-invalid bodies with 400", async () => {
    expect((await post("{nope")).status).toBe(400);
    expect((await post(JSON.stringify({ kind: "playbook" }))).status).toBe(400);
  });

  it("streams NDJSON for a valid same-origin body", async () => {
    const res = await post(valid, { origin: "http://app.test" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    expect(await res.text()).toContain('"type":"error"');
  });
});

describe("toErrorEvent", () => {
  it("keeps curatedInputs of a replay miss, maps unknown codes, and reports aborts", async () => {
    const { toErrorEvent } = await vi.importActual<typeof import("@/features/accounts/server")>(
      "@/features/accounts/server",
    );
    const live = new AbortController().signal;
    expect(
      toErrorEvent(new LlmError("replay_miss", "m", { curatedInputs: ["account:1"] }), live),
    ).toMatchObject({ code: "replay_miss", curatedInputs: ["account:1"] });
    const unknown = new LlmError("replay_miss", "m");
    (unknown as { code: string }).code = "weird";
    expect(toErrorEvent(unknown, live)).toMatchObject({ code: "internal_error" });
    const c = new AbortController();
    c.abort();
    expect(toErrorEvent(new Error("x"), c.signal)).toMatchObject({ code: "aborted" });
  });
});
