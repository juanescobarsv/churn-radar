import { describe, expect, it } from "vitest";
import { LLM_ERROR_CODES, LlmError } from "./errors.js";
import {
  FIXTURE_FILES,
  type FixtureFile,
  type FixtureMap,
  type FixtureSet,
  bundledFixtures,
} from "./fixtures.js";
import { createFakeProvider } from "./providers/fake.js";
import { chunkText, createReplayProvider } from "./providers/replay.js";
import { type FixtureStore, createRecorder, serializeFixtures } from "./recorder.js";
import { createProvider, parseProviderName, registerProvider } from "./registry.js";
import { normalizeInput, replayKey } from "./replay-key.js";
import { completeStructured, extractFirstJsonObject } from "./structured.js";
import type { LlmRequest } from "./types.js";

const T = { timeout: 10_000 };

function req(overrides: Partial<LlmRequest> = {}): LlmRequest {
  return {
    feature: "ask",
    tier: "smart",
    promptVersion: "v1",
    system: "sys",
    messages: [{ role: "user", content: "hi" }],
    maxOutputTokens: 100,
    replay: { input: "Why did churn rise?", step: 0 },
    requestId: "r1",
    bucket: "app",
    ...overrides,
  };
}

function memoryStore(): FixtureStore & { files: Record<string, string> } {
  const files: Record<string, string> = {};
  return {
    files,
    load: async (f: FixtureFile) => JSON.parse(files[f] ?? "{}") as FixtureMap,
    save: async (f: FixtureFile, m: FixtureMap) => {
      files[f] = serializeFixtures(m);
    },
  };
}

const emptySet = (): FixtureSet => ({ ask: {}, playbook: {}, propose: {}, evidence: {} });

// Hand-rolled schema (structural match for a Zod schema).
const objSchema = {
  safeParse(v: unknown) {
    const o = v as { n?: unknown };
    return typeof o.n === "number"
      ? ({ success: true, data: { n: o.n } } as const)
      : ({ success: false, error: { message: "n must be a number" } } as const);
  },
};

describe("replay key", () => {
  it("is stable and normalizes input", T, async () => {
    const a = await replayKey({
      feature: "ask",
      promptVersion: "v1",
      input: "  Why  CHURN? ",
      step: 0,
    });
    const b = await replayKey({
      feature: "ask",
      promptVersion: "v1",
      input: "why churn?",
      step: 0,
    });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(normalizeInput("A\n\tB")).toBe("a b");
  });
  it("changes with feature, prompt version, input and step", T, async () => {
    const base = { feature: "ask", promptVersion: "v1", input: "q", step: 0 } as const;
    const keys = new Set(
      await Promise.all([
        replayKey(base),
        replayKey({ ...base, feature: "playbook" }),
        replayKey({ ...base, promptVersion: "v2" }),
        replayKey({ ...base, input: "other" }),
        replayKey({ ...base, step: 1 }),
      ]),
    );
    expect(keys.size).toBe(5);
  });
});

describe("fixtures", () => {
  it(
    "bundled fixtures expose one map per fixture file (contents: record/fixtures.test.ts)",
    T,
    () => {
      expect(Object.keys(bundledFixtures).sort()).toEqual([...FIXTURE_FILES].sort());
    },
  );
});

describe("replay provider", () => {
  it("throws a typed replay_miss with curated inputs, never hangs", T, async () => {
    const fixtures = emptySet();
    const recorder = createRecorder(createFakeProvider(["a"]), {
      store: { load: async () => fixtures.ask, save: async () => undefined },
      datasetChecksum: "c",
    });
    await recorder.complete(req({ replay: { input: "Known question", step: 0 } }));
    const replay = createReplayProvider({ fixtures });
    const err = await replay
      .complete(req({ replay: { input: "unknown", step: 0 } }))
      .catch((e) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect(err.code).toBe("replay_miss");
    expect(err.curatedInputs).toEqual(["Known question"]);
  });

  it("never replays judge", T, async () => {
    const replay = createReplayProvider({ fixtures: emptySet() });
    await expect(replay.complete(req({ feature: "judge" }))).rejects.toMatchObject({
      code: "replay_miss",
    });
  });

  it("returns recorded text, and streams in at most 24 chunks", T, async () => {
    const fixtures = emptySet();
    const text = "x".repeat(1000);
    const recorder = createRecorder(
      createFakeProvider([{ text, model: "m", usage: { inputTokens: 3, outputTokens: 4 } }]),
      {
        store: { load: async () => fixtures.ask, save: async () => undefined },
        datasetChecksum: "c",
      },
    );
    await recorder.complete(req());
    const replay = createReplayProvider({ fixtures, chunkDelayMs: 0 });
    const res = await replay.complete(req({ replay: { input: " WHY did churn rise?", step: 0 } }));
    expect(res).toMatchObject({ text, provider: "replay", model: "m" });
    const chunks: string[] = [];
    const gen = replay.stream(req());
    for (let n = await gen.next(); !n.done; n = await gen.next()) chunks.push(n.value);
    expect(chunks.length).toBeLessThanOrEqual(24);
    expect(chunks.join("")).toBe(text);
  });

  it("chunkText bounds the chunk count", T, () => {
    expect(chunkText("")).toEqual([]);
    expect(chunkText("abc").join("")).toBe("abc");
    expect(chunkText("y".repeat(5000)).length).toBeLessThanOrEqual(24);
  });
});

describe("recorder", () => {
  it("writes sorted fixtures with metadata, skips existing keys unless force", T, async () => {
    const store = memoryStore();
    const inner = createFakeProvider(["one", "two", "three", "forced"]);
    const opts = { store, datasetChecksum: "sum1", now: () => new Date("2026-01-02T03:04:05Z") };

    const r1 = createRecorder(inner, opts);
    await r1.complete(req({ replay: { input: "b", step: 0 } }));
    await r1.complete(req({ replay: { input: "a", step: 0 } }));
    await r1.flush();
    const saved = JSON.parse(store.files.ask ?? "{}");
    const keys = Object.keys(saved);
    expect(keys).toEqual([...keys].sort());
    expect(Object.values(saved)[0]).toMatchObject({
      recordedAt: "2026-01-02T03:04:05.000Z",
      promptVersion: "v1",
      datasetChecksum: "sum1",
      provider: "fake",
      model: "fake-model",
    });

    const r2 = createRecorder(inner, opts);
    const again = await r2.complete(req({ replay: { input: "a", step: 0 } }));
    expect(again.text).toBe("two");
    expect(r2.stats).toEqual({ recorded: 0, skipped: 1 });
    expect(inner.requests).toHaveLength(2);

    const r3 = createRecorder(inner, { ...opts, force: true });
    const forced = await r3.complete(req({ replay: { input: "a", step: 0 } }));
    expect(forced.text).toBe("three");
    expect(inner.requests).toHaveLength(3);
  });

  it("routes ticket_qa to the evidence file and passes judge through", T, async () => {
    const store = memoryStore();
    const r = createRecorder(createFakeProvider(["e", "j"]), {
      store,
      datasetChecksum: "c",
    });
    await r.complete(req({ feature: "ticket_qa" }));
    await r.complete(req({ feature: "judge" }));
    await r.flush();
    expect(Object.keys(JSON.parse(store.files.evidence ?? "{}"))).toHaveLength(1);
    expect(r.stats.recorded).toBe(1);
  });
});

describe("completeStructured", () => {
  it("extracts the first JSON object from surrounding text", T, async () => {
    expect(extractFirstJsonObject('noise {"a":"}"} {"b":2}')).toBe('{"a":"}"}');
    expect(extractFirstJsonObject("none")).toBeNull();
    // Stray braces are skipped, but only so many: each one costs a scan of the whole reply.
    expect(extractFirstJsonObject(`${"{".repeat(100)} {"a":1}`)).toBe('{"a":1}');
    expect(extractFirstJsonObject(`${"{".repeat(300)} {"a":1}`)).toBeNull();
    const p = createFakeProvider(['Sure!\n```json\n{"n": 4}\n```']);
    const { data } = await completeStructured(p, req(), objSchema);
    expect(data).toEqual({ n: 4 });
  });

  it("retries once with the validation error, then succeeds", T, async () => {
    const p = createFakeProvider(['{"n":"x"}', '{"n":1}']);
    const { data } = await completeStructured(p, req(), objSchema);
    expect(data).toEqual({ n: 1 });
    expect(p.requests).toHaveLength(2);
    const last = p.requests[1]?.messages.at(-1)?.content ?? "";
    expect(last).toContain("n must be a number");
    expect(p.requests[1]?.replay.step).not.toBe(p.requests[0]?.replay.step);
  });

  it("throws invalid_output after the retry fails", T, async () => {
    const p = createFakeProvider(["nope", '{"n":"x"}']);
    await expect(completeStructured(p, req(), objSchema)).rejects.toMatchObject({
      code: "invalid_output",
    });
    expect(p.requests).toHaveLength(2);
  });
});

describe("fake provider", () => {
  it("plays the script, records requests, can throw LlmError", T, async () => {
    const p = createFakeProvider([
      "a",
      (r) => `echo:${r.messages[0]?.content}`,
      new LlmError("cli_timeout", "slow"),
    ]);
    expect((await p.complete(req())).text).toBe("a");
    expect((await p.complete(req())).text).toBe("echo:hi");
    await expect(p.complete(req())).rejects.toMatchObject({ code: "cli_timeout" });
    expect(p.requests).toHaveLength(3);
    expect(p.remaining()).toBe(0);
    await expect(p.complete(req())).rejects.toThrow(/exhausted/);
  });
});

describe("registry and errors", () => {
  it("creates replay and fake, refuses live in CI, and accepts registrations", T, () => {
    expect(createProvider("replay").name).toBe("replay");
    expect(createProvider("fake").name).toBe("fake");
    expect(() => createProvider("claude-cli", { ci: true })).toThrowError(
      expect.objectContaining({ code: "live_disabled_in_ci" }),
    );
    expect(() => createProvider("anthropic-api", { ci: false })).toThrow(/not registered/);
    registerProvider("anthropic-api", () => createFakeProvider());
    expect(createProvider("anthropic-api", { ci: false }).name).toBe("fake");
  });
  it("refuses live providers when CI is set even if the flag is omitted", T, () => {
    const prev = process.env.CI;
    process.env.CI = "true";
    try {
      expect(() => createProvider("claude-cli")).toThrowError(
        expect.objectContaining({ code: "live_disabled_in_ci" }),
      );
      expect(() => createProvider("api")).toThrowError(
        expect.objectContaining({ code: "live_disabled_in_ci" }),
      );
    } finally {
      if (prev === undefined) delete process.env.CI;
      else process.env.CI = prev;
    }
  });
  it("maps api to anthropic-api", T, () => {
    expect(parseProviderName("api")).toBe("anthropic-api");
    expect(parseProviderName("replay")).toBe("replay");
    expect(() => parseProviderName("x")).toThrow();
  });
  it("exposes every documented error code", T, () => {
    expect(LLM_ERROR_CODES).toContain("replay_miss");
    expect(new LlmError("api_error", "x").curatedInputs).toEqual([]);
  });
});
