import {
  type FixtureEntry,
  type FixtureFile,
  type FixtureMap,
  fixtureFileFor,
} from "./fixtures.js";
import { replayKey } from "./replay-key.js";
import type { LlmProvider, LlmRequest, LlmResponse } from "./types.js";

export interface FixtureStore {
  load(file: FixtureFile): Promise<FixtureMap>;
  save(file: FixtureFile, map: FixtureMap): Promise<void>;
}

/** A record target (packages/ai/src/record/targets/<name>.ts) default-exports this. */
export interface RecordTarget {
  name: string;
  datasetChecksum(): Promise<string> | string;
  /** `env` is the CLI's environment (packages never read process.env themselves). */
  run(ctx: {
    provider: LlmProvider;
    force: boolean;
    env: Record<string, string | undefined>;
  }): Promise<void>;
}

export interface RecorderOptions {
  store: FixtureStore;
  datasetChecksum: string;
  /** Re-record keys that already exist. */
  force?: boolean;
  now?: () => Date;
}

export interface Recorder extends LlmProvider {
  /** Writes every file touched by this run, keys sorted. */
  flush(): Promise<void>;
  readonly stats: { recorded: number; skipped: number };
}

export function serializeFixtures(map: FixtureMap): string {
  const sorted: FixtureMap = {};
  for (const key of Object.keys(map).sort()) sorted[key] = map[key] as FixtureEntry;
  return `${JSON.stringify(sorted, null, 2)}\n`;
}

/** Wraps any provider; recorded keys are served from the store unless `force` is set. */
export function createRecorder(inner: LlmProvider, options: RecorderOptions): Recorder {
  const now = options.now ?? (() => new Date());
  const loaded = new Map<FixtureFile, FixtureMap>();
  const dirty = new Set<FixtureFile>();
  const stats = { recorded: 0, skipped: 0 };

  async function mapFor(file: FixtureFile): Promise<FixtureMap> {
    let map = loaded.get(file);
    if (!map) {
      map = await options.store.load(file);
      loaded.set(file, map);
    }
    return map;
  }

  return {
    name: inner.name,
    stats,
    async complete(req: LlmRequest, signal?: AbortSignal): Promise<LlmResponse> {
      const file = fixtureFileFor(req.feature);
      if (file === null) return inner.complete(req, signal); // judge is never recorded
      const map = await mapFor(file);
      const key = await replayKey({
        feature: req.feature,
        promptVersion: req.promptVersion,
        input: req.replay.input,
        step: req.replay.step,
      });
      const existing = map[key];
      if (existing && !options.force) {
        stats.skipped++;
        return {
          text: existing.text,
          usage: existing.usage,
          model: existing.model,
          provider: "replay",
          latencyMs: 0,
        };
      }
      const res = await inner.complete(req, signal);
      map[key] = {
        feature: req.feature,
        input: req.replay.input,
        step: req.replay.step,
        text: res.text,
        usage: res.usage,
        model: res.model,
        provider: res.provider,
        promptVersion: req.promptVersion,
        datasetChecksum: options.datasetChecksum,
        recordedAt: now().toISOString(),
      };
      dirty.add(file);
      stats.recorded++;
      return res;
    },
    async flush() {
      for (const file of dirty) await options.store.save(file, loaded.get(file) as FixtureMap);
      dirty.clear();
    },
  };
}
