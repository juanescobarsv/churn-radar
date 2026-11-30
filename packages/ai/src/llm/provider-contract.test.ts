import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { LLM_ERROR_CODES, LlmError } from "./errors.js";
import type { FixtureEntry, FixtureSet } from "./fixtures.js";
import { type MessagesClient, createAnthropicApiProvider } from "./providers/anthropic-api.js";
import { type SpawnLike, createClaudeCliProvider } from "./providers/claude-cli.js";
import { createFakeProvider } from "./providers/fake.js";
import { createReplayProvider } from "./providers/replay.js";
import { replayKey } from "./replay-key.js";
import type { LlmProvider, LlmRequest, ProviderName } from "./types.js";

// One contract, four implementations. Every LlmProvider must behave the same from the caller's
// side: same response shape, typed failures, a reusable stateless instance, and an untouched request.

const REQUEST: LlmRequest = {
  feature: "ask",
  tier: "fast",
  promptVersion: "contract-v1",
  system: "SYSTEM TEXT",
  messages: [{ role: "user", content: "which accounts are at risk?" }],
  maxOutputTokens: 100,
  replay: { input: "which accounts are at risk?", step: 0 },
  requestId: "req-contract",
  bucket: "app",
};

const ANSWER = "Three accounts are at risk.";

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

/** A child process that writes `stdout` and exits with `code` (no real process is started). */
function spawnReturning(stdout: string, code = 0, stderr = ""): SpawnLike {
  return () => {
    const child = new EventEmitter() as ChildProcess;
    const out = new PassThrough();
    const err = new PassThrough();
    Object.assign(child, { stdin: new PassThrough(), stdout: out, stderr: err, kill: () => true });
    setImmediate(() => {
      if (stdout) out.write(stdout);
      if (stderr) err.write(stderr);
      out.end();
      err.end();
      setImmediate(() => child.emit("close", code));
    });
    return child;
  };
}

const cliJson = JSON.stringify({
  type: "result",
  is_error: false,
  result: ANSWER,
  usage: { input_tokens: 4, output_tokens: 6 },
  modelUsage: { "claude-haiku-5-5": {} },
});

function apiClient(behavior: "ok" | "throw"): { client: MessagesClient; calls: number } {
  const state = { calls: 0 };
  const client: MessagesClient = {
    messages: {
      create: async () => {
        state.calls++;
        if (behavior === "throw") throw Object.assign(new Error("boom"), { status: 529 });
        return {
          id: "msg_1",
          type: "message",
          role: "assistant",
          model: "claude-haiku-5-5",
          content: [{ type: "text", text: ANSWER, citations: null }],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 4, output_tokens: 6 },
        } as unknown as Awaited<ReturnType<MessagesClient["messages"]["create"]>>;
      },
    },
  };
  return {
    client,
    get calls() {
      return state.calls;
    },
  };
}

async function replayFixtures(): Promise<FixtureSet> {
  const key = await replayKey({
    feature: REQUEST.feature,
    promptVersion: REQUEST.promptVersion,
    input: REQUEST.replay.input,
    step: REQUEST.replay.step,
  });
  const entry: FixtureEntry = {
    feature: REQUEST.feature,
    input: REQUEST.replay.input,
    step: REQUEST.replay.step,
    text: ANSWER,
    usage: { inputTokens: 4, outputTokens: 6 },
    model: "recorded-model",
    provider: "claude-cli",
    promptVersion: REQUEST.promptVersion,
    datasetChecksum: "contract",
    recordedAt: "2026-01-01T00:00:00.000Z",
  };
  return { ask: { [key]: entry }, playbook: {}, propose: {}, evidence: {} };
}

interface Impl {
  name: ProviderName;
  /** True for providers that spend money or quota and must refuse to run in CI. */
  live: boolean;
  working(ci?: boolean): Promise<{ provider: LlmProvider; transportCalls: () => number }>;
  failing(): Promise<{ provider: LlmProvider; request: LlmRequest }>;
}

const IMPLS: Impl[] = [
  {
    name: "fake",
    live: false,
    working: async () => {
      const provider = createFakeProvider([ANSWER, ANSWER, ANSWER, ANSWER]);
      return { provider, transportCalls: () => provider.requests.length };
    },
    failing: async () => ({
      provider: createFakeProvider([new LlmError("api_error", "scripted failure")]),
      request: REQUEST,
    }),
  },
  {
    name: "replay",
    live: false,
    working: async () => {
      const provider = createReplayProvider({ fixtures: await replayFixtures() });
      return { provider, transportCalls: () => 0 };
    },
    failing: async () => ({
      provider: createReplayProvider({ fixtures: await replayFixtures() }),
      request: { ...REQUEST, replay: { input: "a question nobody recorded", step: 0 } },
    }),
  },
  {
    name: "claude-cli",
    live: true,
    working: async (ci = false) => {
      let calls = 0;
      const inner = spawnReturning(cliJson);
      const spawn: SpawnLike = (...args) => {
        calls++;
        return inner(...args);
      };
      const provider = createClaudeCliProvider({ ci, spawn, timeoutMs: 5000 });
      return { provider, transportCalls: () => calls };
    },
    failing: async () => ({
      provider: createClaudeCliProvider({
        ci: false,
        spawn: spawnReturning("", 1, "model overloaded"),
        timeoutMs: 5000,
      }),
      request: REQUEST,
    }),
  },
  {
    name: "anthropic-api",
    live: true,
    working: async (ci = false) => {
      const api = apiClient("ok");
      const provider = createAnthropicApiProvider({ ci, client: api.client });
      return { provider, transportCalls: () => api.calls };
    },
    failing: async () => ({
      provider: createAnthropicApiProvider({ ci: false, client: apiClient("throw").client }),
      request: REQUEST,
    }),
  },
];

describe.each(IMPLS)("LlmProvider contract: $name", (impl) => {
  it("reports its own name", async () => {
    expect((await impl.working()).provider.name).toBe(impl.name);
  });

  it("returns a well-formed response", async () => {
    const { provider } = await impl.working();
    const res = await provider.complete(deepFreeze(structuredClone(REQUEST)));
    expect(res.text).toBe(ANSWER);
    expect(res.provider).toBe(impl.name);
    expect(res.model.length).toBeGreaterThan(0);
    for (const n of [res.usage.inputTokens, res.usage.outputTokens]) {
      expect(Number.isInteger(n)).toBe(true);
      expect(n).toBeGreaterThanOrEqual(0);
    }
    if (res.usage.cacheReadTokens !== undefined) {
      expect(res.usage.cacheReadTokens).toBeGreaterThanOrEqual(0);
    }
    expect(Number.isFinite(res.latencyMs)).toBe(true);
    expect(res.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("never mutates the request it is given", async () => {
    const { provider } = await impl.working();
    const frozen = deepFreeze(structuredClone(REQUEST));
    await expect(provider.complete(frozen)).resolves.toBeDefined();
    expect(frozen).toEqual(REQUEST);
  });

  it("is reusable: sequential and concurrent calls all succeed with the same text", async () => {
    const { provider } = await impl.working();
    const first = await provider.complete(REQUEST);
    const second = await provider.complete(REQUEST);
    expect(second.text).toBe(first.text);
    const many = await Promise.all([1, 2].map(() => provider.complete(REQUEST)));
    expect(many.map((r) => r.text)).toEqual([ANSWER, ANSWER]);
  });

  it("fails with a typed LlmError whose code is documented", async () => {
    const { provider, request } = await impl.failing();
    const err = await provider.complete(request).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(LlmError);
    expect(LLM_ERROR_CODES).toContain((err as LlmError).code);
    expect((err as LlmError).message.length).toBeGreaterThan(0);
  });

  it("does not stay broken after a failure", async () => {
    const failing = await impl.failing();
    await failing.provider.complete(failing.request).catch(() => undefined);
    const { provider } = await impl.working();
    await expect(provider.complete(REQUEST)).resolves.toMatchObject({ text: ANSWER });
  });

  if (impl.live) {
    it("refuses to run when CI is set, before touching its transport", async () => {
      const { provider, transportCalls } = await impl.working(true);
      await expect(provider.complete(REQUEST)).rejects.toMatchObject({
        name: "LlmError",
        code: "live_disabled_in_ci",
      });
      expect(transportCalls()).toBe(0);
    });
  } else {
    it("is allowed in CI because it makes no live call", async () => {
      const { provider } = await impl.working();
      await expect(provider.complete(REQUEST)).resolves.toMatchObject({ text: ANSWER });
    });
  }
});

describe("provider-specific failure mapping", () => {
  it("replay_miss lists the curated inputs that do replay", async () => {
    const { provider, request } = await (IMPLS[1] as Impl).failing();
    await expect(provider.complete(request)).rejects.toMatchObject({
      code: "replay_miss",
      curatedInputs: [REQUEST.replay.input],
    });
  });

  it("claude-cli maps a non-zero exit to cli_exit without echoing more than the first stderr line", async () => {
    const provider = createClaudeCliProvider({
      ci: false,
      spawn: spawnReturning("", 2, "first line\nsecond line with the prompt text"),
      timeoutMs: 5000,
    });
    const err = (await provider.complete(REQUEST).catch((e: unknown) => e)) as LlmError;
    expect(err.code).toBe("cli_exit");
    expect(err.message).toContain("first line");
    expect(err.message).not.toContain("second line");
  });

  it("claude-cli maps unparseable output to invalid_output", async () => {
    const provider = createClaudeCliProvider({
      ci: false,
      spawn: spawnReturning("not json at all"),
      timeoutMs: 5000,
    });
    await expect(provider.complete(REQUEST)).rejects.toMatchObject({ code: "invalid_output" });
  });

  it("anthropic-api maps a transport failure to api_error and keeps the cause", async () => {
    const provider = createAnthropicApiProvider({ ci: false, client: apiClient("throw").client });
    const err = (await provider.complete(REQUEST).catch((e: unknown) => e)) as LlmError;
    expect(err.code).toBe("api_error");
    expect(err.message).toContain("529");
    expect((err.cause as Error).message).toBe("boom");
  });

  it("anthropic-api without a client or key fails with api_error, not a crash", async () => {
    const provider = createAnthropicApiProvider({ ci: false });
    await expect(provider.complete(REQUEST)).rejects.toMatchObject({ code: "api_error" });
  });
});
