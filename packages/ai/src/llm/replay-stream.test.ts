import { describe, expect, it } from "vitest";
import type { FixtureEntry, FixtureSet } from "./fixtures.js";
import { MAX_REPLAY_CHUNKS, chunkText, createReplayProvider } from "./providers/replay.js";
import { replayKey } from "./replay-key.js";
import type { LlmRequest } from "./types.js";

const REQ: LlmRequest = {
  feature: "playbook",
  tier: "smart",
  promptVersion: "p1",
  system: "sys",
  messages: [{ role: "user", content: "go" }],
  maxOutputTokens: 100,
  replay: { input: "account 7", step: 0 },
  requestId: "r",
  bucket: "app",
};

async function fixturesWith(text: string): Promise<FixtureSet> {
  const key = await replayKey({
    feature: REQ.feature,
    promptVersion: REQ.promptVersion,
    input: REQ.replay.input,
    step: REQ.replay.step,
  });
  const entry: FixtureEntry = {
    feature: REQ.feature,
    input: REQ.replay.input,
    step: 0,
    text,
    usage: { inputTokens: 1, outputTokens: 2 },
    model: "m",
    provider: "claude-cli",
    promptVersion: "p1",
    datasetChecksum: "c",
    recordedAt: "2026-01-01T00:00:00.000Z",
  };
  return { ask: {}, playbook: { [key]: entry }, propose: {}, evidence: {} };
}

async function drain(
  gen: AsyncGenerator<string, unknown>,
): Promise<{ chunks: string[]; done: unknown }> {
  const chunks: string[] = [];
  for (;;) {
    const n = await gen.next();
    if (n.done) return { chunks, done: n.value };
    chunks.push(n.value);
  }
}

describe("replay stream", () => {
  it("emits every chunk in order with a delay between them and returns the full response", async () => {
    const text = "0123456789".repeat(10);
    const provider = createReplayProvider({ fixtures: await fixturesWith(text), chunkDelayMs: 1 });
    const { chunks, done } = await drain(provider.stream(REQ));
    expect(chunks.join("")).toBe(text);
    expect(chunks.length).toBeGreaterThan(1);
    expect(done).toMatchObject({ text, provider: "replay", model: "m" });
  });

  it("stops emitting once the signal is aborted, and an abort during a delay does not wait it out", async () => {
    const text = "x".repeat(240);
    // A 60 s delay would exceed the test timeout if the abort did not cut it short.
    const provider = createReplayProvider({
      fixtures: await fixturesWith(text),
      chunkDelayMs: 60_000,
    });
    const controller = new AbortController();
    const gen = provider.stream(REQ, controller.signal);
    const first = await gen.next();
    expect(first.done).toBe(false);
    const pending = gen.next();
    controller.abort();
    const second = await pending;
    expect(second.done).toBe(true);
    expect(second.value).toMatchObject({ text, provider: "replay" });
  });

  it("emits nothing for an already-aborted signal after the first chunk boundary", async () => {
    const provider = createReplayProvider({
      fixtures: await fixturesWith("y".repeat(100)),
      chunkDelayMs: 5,
    });
    const controller = new AbortController();
    controller.abort();
    const { chunks } = await drain(provider.stream(REQ, controller.signal));
    expect(chunks.length).toBeLessThanOrEqual(1);
  });

  it("streams an empty recording as no chunks", async () => {
    const provider = createReplayProvider({ fixtures: await fixturesWith("") });
    const { chunks, done } = await drain(provider.stream(REQ));
    expect(chunks).toEqual([]);
    expect(done).toMatchObject({ text: "" });
  });

  it("a stream miss fails the same typed way as complete()", async () => {
    const provider = createReplayProvider({ fixtures: await fixturesWith("a") });
    const miss = { ...REQ, replay: { input: "unrecorded", step: 0 } };
    await expect(drain(provider.stream(miss))).rejects.toMatchObject({ code: "replay_miss" });
    await expect(provider.complete(miss)).rejects.toMatchObject({ code: "replay_miss" });
  });

  it("a judge request has no fixture file and always misses", async () => {
    const provider = createReplayProvider({ fixtures: await fixturesWith("a") });
    await expect(provider.complete({ ...REQ, feature: "judge" })).rejects.toMatchObject({
      code: "replay_miss",
      curatedInputs: [],
    });
  });
});

describe("chunkText properties", () => {
  it("round-trips and never exceeds the chunk cap for any length", () => {
    for (let len = 0; len <= 400; len += 7) {
      const text = Array.from({ length: len }, (_, i) => String.fromCharCode(97 + (i % 26))).join(
        "",
      );
      const chunks = chunkText(text);
      expect(chunks.join("")).toBe(text);
      expect(chunks.length).toBeLessThanOrEqual(MAX_REPLAY_CHUNKS);
      expect(chunks.every((c) => c.length > 0)).toBe(true);
    }
    expect(chunkText("abcdef", 3)).toEqual(["ab", "cd", "ef"]);
  });
});
