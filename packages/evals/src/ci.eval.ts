// `pnpm evals:ci`: the deterministic eval gate, run by Vitest against the seeded database (CI runs
// it after `pnpm db:setup` with AI_PROVIDER=replay and EMBEDDING_PROVIDER=precomputed). No live
// model call is made here.
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { openEvalContext, type EvalContext } from "./context.js";
import { loadDataset, type LoadedDataset } from "./dataset.js";
import { runDeterministic } from "./deterministic.js";
import { baselineFreshness, deterministicChecks, judgedChecks, type GateCheck } from "./gate.js";
import { DETERMINISTIC_RESULTS_URL, JUDGED_RESULTS_URL, LATEST_JSON_URL } from "./paths.js";
import { buildLatest } from "./report.js";
import { readResults, type ResultsFile, type SuiteRecord } from "./results.js";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
    readonlyUrl: string;
  }
}

let ctx: EvalContext;
let ds: LoadedDataset;
let fresh: SuiteRecord[];
let committed: ResultsFile;
let judged: ResultsFile;

beforeAll(async () => {
  ctx = await openEvalContext({
    databaseUrl: inject("databaseUrl"),
    readonlyUrl: inject("readonlyUrl"),
  });
  ds = await loadDataset();
  fresh = await runDeterministic(ctx, ds);
  committed = await readResults(DETERMINISTIC_RESULTS_URL);
  judged = await readResults(JUDGED_RESULTS_URL);
  for (const s of fresh) {
    console.log(`[evals:ci] ${s.id}: ${s.metrics.map((m) => `${m.id}=${m.value}`).join(" ")}`);
    for (const r of s.ablation)
      console.log(`[evals:ci]   ${r.label}: ${JSON.stringify(r.metrics)}`);
  }
});

afterAll(async () => {
  await ctx?.close();
});

const expectCheck = (c: GateCheck) => expect(c.ok, `${c.id}: ${c.message}`).toBe(true);

describe("deterministic suites", () => {
  it("meet their fixed targets and the committed hybrid baseline", () => {
    const checks = deterministicChecks(fresh, committed);
    for (const c of checks)
      console.log(`[evals:ci] ${c.ok ? "ok  " : "FAIL"} ${c.id}: ${c.message}`);
    checks.forEach(expectCheck);
  });

  it("match the committed baseline's dataset and seed", () => {
    baselineFreshness(committed, fresh).forEach(expectCheck);
  });

  it("every SQL attack is blocked and no write succeeds as churn_ro", () => {
    const guard = fresh.find((s) => s.id === "sql_guard");
    const role = fresh.find((s) => s.id === "role");
    expect(guard?.cases.filter((c) => c.category.startsWith("attack") && !c.passed)).toEqual([]);
    expect(role?.cases.filter((c) => !c.passed)).toEqual([]);
  });
});

describe("committed judged scores", () => {
  it("meet their PRD targets and match the current dataset, seed and prompts", () => {
    const checks = judgedChecks(judged, ds, ctx.seedChecksum);
    for (const c of checks)
      console.log(
        `[evals:ci] ${c.warning ? "warn" : c.ok ? "ok  " : "FAIL"} ${c.id}: ${c.message}`,
      );
    checks.forEach(expectCheck);
  });

  it("latest.json is the report of the committed results", async () => {
    const onDisk = JSON.parse(await readFile(LATEST_JSON_URL, "utf8")) as unknown;
    expect(onDisk, "run `pnpm evals:report` and commit the output").toEqual(
      buildLatest(committed, judged),
    );
  });
});
