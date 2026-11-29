import { LlmError } from "../errors.js";
import {
  type FixtureEntry,
  type FixtureSet,
  bundledFixtures,
  fixtureFileFor,
} from "../fixtures.js";
import { replayKey } from "../replay-key.js";
import type { LlmProvider, LlmRequest, LlmResponse } from "../types.js";

export const MAX_REPLAY_CHUNKS = 24;

export interface ReplayConfig {
  fixtures?: FixtureSet;
  /** REPLAY_CHUNK_DELAY_MS; 0 in tests. */
  chunkDelayMs?: number;
}

/** Splits text into at most `maxChunks` pieces that concatenate back to the original. */
export function chunkText(text: string, maxChunks = MAX_REPLAY_CHUNKS): string[] {
  if (text.length === 0) return [];
  const size = Math.max(1, Math.ceil(text.length / maxChunks));
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += size) chunks.push(text.slice(i, i + size));
  return chunks;
}

export interface ReplayProvider extends LlmProvider {
  readonly name: "replay";
  /** Emits the recorded text in at most 24 chunks, `chunkDelayMs` apart. */
  stream(req: LlmRequest, signal?: AbortSignal): AsyncGenerator<string, LlmResponse>;
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function createReplayProvider(config: ReplayConfig = {}): ReplayProvider {
  const fixtures = config.fixtures ?? bundledFixtures;
  const chunkDelayMs = config.chunkDelayMs ?? 0;

  async function lookup(req: LlmRequest): Promise<FixtureEntry> {
    const file = fixtureFileFor(req.feature);
    const map = file === null ? {} : fixtures[file];
    const key = await replayKey({
      feature: req.feature,
      promptVersion: req.promptVersion,
      input: req.replay.input,
      step: req.replay.step,
    });
    const hit = map[key];
    if (hit) return hit;
    const curated = [
      ...new Set(
        Object.values(map)
          .filter((e) => e.feature === req.feature)
          .map((e) => e.input),
      ),
    ].sort();
    throw new LlmError(
      "replay_miss",
      `No recorded response for ${req.feature} (prompt ${req.promptVersion}, step ${req.replay.step}).`,
      { curatedInputs: curated },
    );
  }

  function toResponse(entry: FixtureEntry, started: number): LlmResponse {
    return {
      text: entry.text,
      usage: entry.usage,
      model: entry.model,
      provider: "replay",
      latencyMs: Date.now() - started,
    };
  }

  return {
    name: "replay",
    async complete(req) {
      const started = Date.now();
      return toResponse(await lookup(req), started);
    },
    async *stream(req, signal) {
      const started = Date.now();
      const entry = await lookup(req);
      const chunks = chunkText(entry.text);
      for (const [i, chunk] of chunks.entries()) {
        if (i > 0) await delay(chunkDelayMs, signal);
        if (signal?.aborted) break;
        yield chunk;
      }
      return toResponse(entry, started);
    },
  };
}
