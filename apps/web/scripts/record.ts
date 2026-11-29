// pnpm record --target <name> [--force] [--provider claude-cli]
// Runs a record target through a live provider and writes the committed replay fixtures
// (packages/ai/src/llm/fixtures). Targets live in packages/ai/src/record/targets/<name>.ts.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { FixtureFile, FixtureMap } from "@churn/ai/llm/fixtures";
import {
  type FixtureStore,
  type RecordTarget,
  createRecorder,
  serializeFixtures,
} from "@churn/ai/llm/recorder";
import { registerLiveProviders } from "@churn/ai/llm/factory";
import { buildChildEnv } from "@churn/ai/llm/providers/claude-cli";
import { createProvider } from "@churn/ai/llm/registry";
import type { ProviderName } from "@churn/ai/llm/types";
import { findRepoRoot, loadRootEnv } from "../src/lib/root-env";

loadRootEnv();

/** Reads and writes the committed fixtures (packages/ai/src/llm/fixtures/<file>.json). */
function createFsFixtureStore(dir: string): FixtureStore {
  const path = (file: FixtureFile) => join(dir, `${file}.json`);
  return {
    async load(file) {
      try {
        return JSON.parse(await readFile(path(file), "utf8")) as FixtureMap;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
        throw err;
      }
    },
    async save(file, map) {
      await writeFile(path(file), serializeFixtures(map));
    },
  };
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      target: { type: "string" },
      force: { type: "boolean", default: false },
      provider: { type: "string", default: "claude-cli" },
    },
  });
  const target = values.target;
  if (!target || !/^[a-z][a-z0-9-]*$/.test(target)) {
    throw new Error("Usage: pnpm record --target <name> [--force] [--provider claude-cli]");
  }
  const root = findRepoRoot(process.cwd());
  if (root === null) throw new Error("Run from inside the repository.");

  const aiSrc = join(root, "packages", "ai", "src");
  const mod = (await import(
    pathToFileURL(join(aiSrc, "record", "targets", `${target}.ts`)).href
  )) as { default: RecordTarget };
  const recordTarget = mod.default;

  if (values.provider !== "claude-cli") {
    throw new Error("Recording runs on the subscription: use --provider claude-cli (the default).");
  }
  registerLiveProviders();
  const inner = createProvider(values.provider as ProviderName, {
    ci: Boolean(process.env.CI),
    live: {
      claudeCliPath: process.env.CLAUDE_CLI_PATH,
      // Smart-tier turns with a growing transcript can take longer than the 60 s default.
      claudeCliTimeoutMs: Number(process.env.CLAUDE_CLI_TIMEOUT_MS) || 120_000,
      claudeCliEnv: buildChildEnv(process.env),
      modelFast: process.env.AI_MODEL_FAST,
      modelSmart: process.env.AI_MODEL_SMART,
    },
  });
  const recorder = createRecorder(inner, {
    store: createFsFixtureStore(join(aiSrc, "llm", "fixtures")),
    datasetChecksum: await recordTarget.datasetChecksum(),
    force: values.force,
  });
  await recordTarget.run({ provider: recorder, force: values.force, env: process.env });
  await recorder.flush();
  console.log(
    `record ${target}: ${recorder.stats.recorded} recorded, ${recorder.stats.skipped} skipped`,
  );
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
