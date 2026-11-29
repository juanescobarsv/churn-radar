// CLI for the eval runner (packages/evals, ADR-027).
//   pnpm evals:ci                 deterministic gate (Vitest, seeded DB, no live model call)
//   pnpm evals [--deterministic] [--suite rerank,faithfulness,...] [--concurrency 3]
//                                 deterministic suites, then the judged suites through claude-cli
//                                 (AI_PROVIDER=claude-cli, bucket "eval"); writes packages/evals/results
//   pnpm evals --embed            embeds the retrieval queries locally into queries.eval.json and
//                                 query_embeddings (CI loads the file through the seed)
//   pnpm evals:report             latest.json, docs/evals.md and docs/badges from the committed results
import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { encodeInt8 } from "@churn/ai/embeddings/codec";
import { createLocalEmbeddingProvider, LOCAL_MODEL } from "@churn/ai/embeddings/local";
import { registerLiveProviders } from "@churn/ai/llm/factory";
import { buildChildEnv } from "@churn/ai/llm/providers/claude-cli";
import { createProvider } from "@churn/ai/llm/registry";
import { createDbSink, withAccounting } from "@churn/ai/ops/accounting";
import { createDb } from "@churn/db";
import { parseQueryFile } from "@churn/data/seed/queries";
import { fallbackEmbeddings, openEvalContext } from "@churn/evals/context";
import { loadDataset } from "@churn/evals/dataset";
import { DETERMINISTIC_SUITES, runDeterministic } from "@churn/evals/deterministic";
import { createHarness } from "@churn/evals/judged/harness";
import { JUDGED_SUITES, runJudged } from "@churn/evals/judged/run";
import {
  BADGES_DIR_URL,
  DETERMINISTIC_RESULTS_URL,
  EVAL_QUERIES_URL,
  EVALS_DOC_URL,
  JUDGED_RESULTS_URL,
  LATEST_JSON_URL,
} from "@churn/evals/paths";
import { buildBadges, buildLatest, buildMarkdown } from "@churn/evals/report";
import { mergeSuites, readResults, writeResults } from "@churn/evals/results";
import { findRepoRoot, loadRootEnv } from "../src/lib/root-env";

loadRootEnv();

function urls() {
  const databaseUrl = process.env.DATABASE_URL;
  const readonlyUrl = process.env.DATABASE_URL_READONLY;
  if (!databaseUrl || !readonlyUrl) throw new Error("Set DATABASE_URL and DATABASE_URL_READONLY.");
  return { databaseUrl, readonlyUrl };
}

async function formatted(path: string, text: string): Promise<string> {
  const prettier = await import("prettier");
  const options = (await prettier.resolveConfig(path)) ?? {};
  return prettier.format(text, { ...options, filepath: path });
}

async function report(): Promise<void> {
  const det = await readResults(DETERMINISTIC_RESULTS_URL);
  const judged = await readResults(JUDGED_RESULTS_URL);
  const latestPath = fileURLToPath(LATEST_JSON_URL);
  await writeFile(
    latestPath,
    await formatted(latestPath, JSON.stringify(buildLatest(det, judged))),
  );
  const docPath = fileURLToPath(EVALS_DOC_URL);
  await writeFile(docPath, await formatted(docPath, buildMarkdown(det, judged)));
  await mkdir(BADGES_DIR_URL, { recursive: true });
  for (const [name, badge] of Object.entries(buildBadges(det, judged))) {
    await writeFile(new URL(`${name}.json`, BADGES_DIR_URL), `${JSON.stringify(badge)}\n`);
  }
  console.log("evals:report wrote latest.json, docs/evals.md and docs/badges");
}

async function embed(): Promise<void> {
  const ds = await loadDataset();
  const local = createLocalEmbeddingProvider();
  const queries = [];
  for (const q of ds.data.retrieval) {
    const v = await local.embed(q.query);
    if (!v) throw new Error(`no vector for ${q.id}`);
    queries.push({
      text: q.query,
      embedding: Buffer.from(encodeInt8(v).buffer).toString("base64"),
    });
  }
  queries.sort((a, b) => (a.text < b.text ? -1 : a.text > b.text ? 1 : 0));
  const json = `${JSON.stringify({ model: LOCAL_MODEL, queries }, null, 2)}\n`;
  const path = fileURLToPath(EVAL_QUERIES_URL);
  await writeFile(path, await formatted(path, json));
  // The seed loads this file in CI; locally, upsert the same decoded rows so no reseed is needed.
  const ctx = await openEvalContext(urls());
  try {
    for (const row of parseQueryFile(json, "eval")) {
      await ctx.owner.query(
        `INSERT INTO query_embeddings (query_hash, query_text, embedding, source)
         VALUES ($1, $2, $3::vector, $4)
         ON CONFLICT (query_hash) DO UPDATE SET embedding = EXCLUDED.embedding, source = EXCLUDED.source`,
        [row.queryHash, row.queryText, `[${row.embedding.join(",")}]`, row.source],
      );
    }
  } finally {
    await ctx.close();
  }
  console.log(`evals --embed: ${queries.length} retrieval queries embedded`);
}

async function run(values: {
  deterministic?: boolean;
  suite?: string;
  concurrency?: string;
  "skip-deterministic"?: boolean;
}) {
  const ds = await loadDataset();
  const ctx = await openEvalContext(urls());
  try {
    if (!values["skip-deterministic"]) {
      const det = await runDeterministic(ctx, ds);
      await writeResults(
        DETERMINISTIC_RESULTS_URL,
        mergeSuites({ suites: [] }, det, [...DETERMINISTIC_SUITES]),
      );
      console.log(`evals: deterministic suites written (${det.map((s) => s.id).join(", ")})`);
    }
    if (values.deterministic) return;

    if (process.env.AI_PROVIDER !== "claude-cli") {
      throw new Error(
        "Judged suites run on the subscription: set AI_PROVIDER=claude-cli (or pass --deterministic).",
      );
    }
    registerLiveProviders();
    const inner = createProvider("claude-cli", {
      ci: Boolean(process.env.CI),
      live: {
        claudeCliPath: process.env.CLAUDE_CLI_PATH,
        claudeCliTimeoutMs: Math.max(Number(process.env.CLAUDE_CLI_TIMEOUT_MS) || 0, 120_000),
        claudeCliEnv: buildChildEnv(process.env),
        modelFast: process.env.AI_MODEL_FAST,
        modelSmart: process.env.AI_MODEL_SMART,
      },
    });
    const accounted = withAccounting(inner, {
      sink: createDbSink(createDb(ctx.owner)),
      onLogError: (e) =>
        console.warn("ai_calls insert failed:", e instanceof Error ? e.message : e),
    });
    const harness = createHarness(accounted, {
      maxCalls: Number(process.env.DAILY_LLM_CALL_LIMIT_EVAL) || 2000,
    });
    const only = values.suite?.split(",").filter(Boolean);
    const order = JUDGED_SUITES.map((s) => s.id);
    await runJudged(
      {
        ctx,
        ds,
        harness,
        embeddings: fallbackEmbeddings(ctx.embeddings, createLocalEmbeddingProvider()),
        concurrency: Number(values.concurrency) || 3,
        log: (line) => console.log(line),
      },
      {
        only,
        provider: "claude-cli",
        onSuite: async (record) => {
          const current = await readResults(JUDGED_RESULTS_URL);
          await writeResults(JUDGED_RESULTS_URL, mergeSuites(current, [record], order));
          console.log(
            `evals: ${record.id} ${record.status}${record.reason ? ` (${record.reason})` : ""} ${record.metrics.map((m) => `${m.id}=${m.value}`).join(" ")}`,
          );
        },
      },
    );
  } finally {
    await ctx.close();
  }
  await report();
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      ci: { type: "boolean", default: false },
      report: { type: "boolean", default: false },
      embed: { type: "boolean", default: false },
      deterministic: { type: "boolean", default: false },
      "skip-deterministic": { type: "boolean", default: false },
      suite: { type: "string" },
      concurrency: { type: "string" },
    },
  });
  if (values.ci) {
    const root = findRepoRoot(process.cwd());
    if (root === null) throw new Error("Run from inside the repository.");
    const res = spawnSync("pnpm", ["--filter", "@churn/evals", "run", "eval:ci"], {
      cwd: root,
      stdio: "inherit",
      env: process.env,
    });
    process.exit(res.status ?? 1);
  }
  if (values.report) return report();
  if (values.embed) return embed();
  return run(values);
}

main().catch((err: unknown) => {
  console.error("evals failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
