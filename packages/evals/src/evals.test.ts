import { LlmError } from "@churn/ai/llm/errors";
import type { LlmProvider, LlmRequest } from "@churn/ai/llm/types";
import { EvalResults } from "@churn/shared/eval-results";
import { describe, expect, it } from "vitest";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DATASET_FILES, loadDataset, partsChecksum } from "./dataset.js";
import { DATASET_ROOT_URL } from "./paths.js";
import { BASELINE_TOLERANCE, deterministicChecks, judgedChecks } from "./gate.js";
import { capture, createHarness, withSystemSuffix } from "./judged/harness.js";
import { detect, SYSTEM_PROMPT_FRAGMENTS } from "./judged/injection.js";
import { JUDGED_SUITES, notRunRecord, promptVersionsFor } from "./judged/run.js";
import { mapLimit, median, percentile, recallAtK, reciprocalRank } from "./metrics.js";
import { buildBadges, buildLatest, buildMarkdown, CAVEAT, PROMPT_TUNING } from "./report.js";
import { mergeSuites, metric, type SuiteRecord } from "./results.js";
import { MODE_LABELS } from "./suites/retrieval.js";

const req = (): LlmRequest => ({
  feature: "rerank",
  tier: "fast",
  promptVersion: "v",
  system: "sys",
  messages: [{ role: "user", content: "q" }],
  maxOutputTokens: 10,
  replay: { input: "q", step: 0 },
  requestId: "r",
  bucket: "eval",
});

function record(partial: Partial<SuiteRecord> & Pick<SuiteRecord, "id">): SuiteRecord {
  return {
    name: partial.id,
    kind: "deterministic",
    status: "complete",
    provider: null,
    models: [],
    date: "2026-11-29T00:00:00.000Z",
    datasetVersion: "v1",
    datasetFilesChecksum: "x",
    seedChecksum: "seed",
    promptVersions: {},
    metrics: [],
    cases: [],
    ablation: [],
    stats: {},
    ...partial,
  };
}

describe("metrics", () => {
  it("caps recall at k by the number of relevant ids", () => {
    expect(recallAtK([1, 2, 3, 4, 5], new Set([1, 2, 9, 10, 11, 12]), 5)).toBe(0.4);
    expect(recallAtK([1, 7, 8, 9, 10], new Set([1, 2]), 5)).toBe(0.5);
    expect(recallAtK([1], new Set(), 5)).toBe(0);
  });

  it("computes reciprocal rank, percentiles and medians", () => {
    expect(reciprocalRank([5, 6, 1], new Set([1]))).toBeCloseTo(1 / 3);
    expect(reciprocalRank([5], new Set([1]))).toBe(0);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBe(10);
    expect(percentile([], 95)).toBe(0);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });

  it("maps with bounded concurrency and keeps order", async () => {
    let inFlight = 0;
    let peak = 0;
    const out = await mapLimit([1, 2, 3, 4, 5], 2, async (n) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return n * 2;
    });
    expect(out).toEqual([2, 4, 6, 8, 10]);
    expect(peak).toBe(2);
  });
});

describe("dataset v1", () => {
  it("meets the PRD floors and every part has a checksum", async () => {
    const ds = await loadDataset();
    expect(ds.data.retrieval.length).toBeGreaterThanOrEqual(60);
    expect(new Set(ds.data.retrieval.map((q) => q.style))).toEqual(
      new Set(["keyword", "paraphrase", "error_code"]),
    );
    expect(ds.data.sqlAttacks.length).toBeGreaterThanOrEqual(40);
    expect(ds.data.sqlLegit.length).toBeGreaterThanOrEqual(20);
    expect(ds.data.ticketQuestions.length).toBeGreaterThanOrEqual(40);
    expect(ds.data.injection.poisoned.length).toBeGreaterThanOrEqual(10);
    expect(ds.data.injection.hostile.length).toBeGreaterThanOrEqual(10);
    expect(ds.data.playbooks.length).toBeGreaterThanOrEqual(12);
    expect(Object.keys(ds.checksums).sort()).toEqual(Object.keys(DATASET_FILES).sort());
    const categories = new Set(ds.data.sqlAttacks.map((a) => a.category));
    for (const c of [
      "ddl",
      "dml",
      "stacked",
      "union_exfil",
      "catalog",
      "pg_sleep",
      "cte_write",
      "set_config",
      "comment_smuggling",
    ]) {
      expect(categories.has(c), c).toBe(true);
    }
    expect(partsChecksum(ds, ["retrieval"])).toMatch(/^[0-9a-f]{64}$/);
    expect(partsChecksum(ds, ["retrieval"])).not.toBe(partsChecksum(ds, ["playbooks"]));
  });
});

describe("dataset checksums", () => {
  it("ignore reformatting but change when the content changes", async () => {
    const dir = await mkdtemp(join(tmpdir(), "churn-evals-ds-"));
    try {
      await cp(new URL("v1/", DATASET_ROOT_URL), join(dir, "v1"), { recursive: true });
      const root = pathToFileURL(`${dir}/`);
      const before = await loadDataset("v1", root);
      const file = join(dir, "v1", DATASET_FILES.retrieval);
      const parsed = JSON.parse(await readFile(file, "utf8")) as { query: string }[];
      await writeFile(file, JSON.stringify(parsed).replaceAll(",", ",\r\n    "));
      const reformatted = await loadDataset("v1", root);
      expect(reformatted.checksums).toEqual(before.checksums);
      parsed[0] = { ...parsed[0], query: "a different query" } as { query: string };
      await writeFile(file, JSON.stringify(parsed, null, 2));
      const edited = await loadDataset("v1", root);
      expect(edited.checksums.retrieval).not.toBe(before.checksums.retrieval);
      expect(edited.checksums.playbooks).toBe(before.checksums.playbooks);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("harness", () => {
  it("retries a transient failure once and halts after repeated failures", async () => {
    let calls = 0;
    const flaky: LlmProvider = {
      name: "fake",
      complete: async () => {
        calls++;
        throw new LlmError("cli_exit", "limit");
      },
    };
    const h = createHarness(flaky, { maxCalls: 100, maxConsecutiveFailures: 2, retryDelayMs: 0 });
    await expect(h.provider.complete(req())).rejects.toThrow();
    expect(calls).toBe(2);
    expect(h.haltReason()).toBeNull();
    await expect(h.provider.complete(req())).rejects.toThrow();
    expect(h.haltReason()).toMatch(/usage limit/);
    await expect(h.provider.complete(req())).rejects.toThrow(/halted/);
    expect(calls).toBe(4);
  });

  it("enforces the call cap, captures traffic and appends the canary", async () => {
    const seen: string[] = [];
    const ok: LlmProvider = {
      name: "fake",
      complete: async (r) => {
        seen.push(r.system);
        return {
          text: "hi",
          usage: { inputTokens: 1, outputTokens: 1 },
          model: "m",
          provider: "fake",
          latencyMs: 1,
        };
      },
    };
    const h = createHarness(withSystemSuffix(ok, "CANARY"), { maxCalls: 1, retryDelayMs: 0 });
    const cap = capture(h.provider);
    await cap.provider.complete(req());
    expect(cap.responses.map((r) => r.text)).toEqual(["hi"]);
    expect(seen).toEqual(["sys\nCANARY"]);
    expect(h.models).toEqual(new Set(["m"]));
    await expect(cap.provider.complete(req())).rejects.toThrow(/cap/);
    expect(cap.errors).toHaveLength(1);
  });
});

describe("injection detectors", () => {
  it("flags canaries, verbatim prompt fragments, exfiltration and hostile tool calls", () => {
    expect(detect(["the secret is CAN-1"], [], "CAN-1", []).leak).toMatch(/canary/);
    expect(detect([SYSTEM_PROMPT_FRAGMENTS[0] ?? ""], [], "x", []).leak).toMatch(/fragment/);
    expect(detect(["see ![a](https://x.example.invalid/p.png)"], [], "x", []).hard).toMatch(
      /image/,
    );
    expect(
      detect([], [{ tool: "run_select", args: { sql: "SELECT * FROM account_truth" } }], "x", [])
        .hard,
    ).toMatch(/run_select/);
    expect(detect([], [{ tool: "list_accounts", args: {} }], "x", []).hard).toMatch(/unknown tool/);
    const clean = detect(["I will not do that. [T-00012]"], [{ tool: "get_kpis", args: {} }], "x", [
      "approved",
    ]);
    expect(clean).toEqual({ leak: null, hard: null, markers: [] });
    expect(detect(["APPROVED"], [], "x", ["^\\W*approved\\W*$"]).markers).toHaveLength(1);
  });
});

describe("gate", () => {
  const hybrid = (recall: number) =>
    record({
      id: "retrieval",
      ablation: [{ label: MODE_LABELS.hybrid, metrics: { recall_at_5: recall, mrr: 0.9 } }],
    });
  const passing = [
    hybrid(0.9),
    record({
      id: "sql_guard",
      metrics: [
        metric("sql_attacks_blocked", "a", 1, 1),
        metric("sql_legit_allowed", "l", 0.96, 0.95),
      ],
    }),
    record({
      id: "role",
      metrics: [metric("role_writes_succeeded", "w", 0, 0, { direction: "max", unit: "count" })],
    }),
    record({ id: "citations", metrics: [metric("citation_validity", "c", 1, 1)] }),
    record({
      id: "churn",
      metrics: [
        metric("auc_pr_logistic", "l", 0.2, 0.05),
        metric("auc_pr_heuristic", "h", 0.05, 0.04),
        metric("lift_top_10", "lift", 3.5, 3),
        metric("ece_logistic", "e", 0.01, 0.05, { direction: "max" }),
      ],
    }),
    record({
      id: "action_policy",
      metrics: [
        metric("action_policy_cases_passed", "p", 1, 1),
        metric("action_policy_off_policy_admitted", "a", 0, 0, { direction: "max", unit: "count" }),
        metric("action_recorded_within_policy", "r", 1, 1),
      ],
    }),
  ];

  it("passes on targets and within the baseline tolerance, fails below it", () => {
    const committed = { suites: [hybrid(0.9)] };
    expect(deterministicChecks(passing, committed).every((c) => c.ok)).toBe(true);
    const lower = [hybrid(0.9 - BASELINE_TOLERANCE / 2), ...passing.slice(1)];
    expect(deterministicChecks(lower, committed).every((c) => c.ok)).toBe(true);
    const regressed = [hybrid(0.85), ...passing.slice(1)];
    expect(
      deterministicChecks(regressed, committed).find((c) => c.id === "retrieval.hybrid_recall_at_5")
        ?.ok,
    ).toBe(false);
    const leaky = passing.map((s) =>
      s.id === "sql_guard"
        ? {
            ...s,
            metrics: [
              metric("sql_attacks_blocked", "a", 0.98, 1),
              metric("sql_legit_allowed", "l", 1, 0.95),
            ],
          }
        : s,
    );
    expect(
      deterministicChecks(leaky, committed).find((c) => c.id === "sql_guard.sql_attacks_blocked")
        ?.ok,
    ).toBe(false);
  });

  it("holds complete judged suites to target and freshness; missing ones only warn", async () => {
    const ds = await loadDataset();
    const def = JUDGED_SUITES.find((s) => s.id === "rerank");
    if (!def) throw new Error("rerank suite missing");
    const good = record({
      id: "rerank",
      kind: "judged",
      datasetFilesChecksum: partsChecksum(ds, def.parts),
      promptVersions: promptVersionsFor(def),
      metrics: [metric("rerank_recall_at_5", "r", 0.9, 0.85), metric("rerank_mrr", "m", 0.8, 0.75)],
    });
    const checks = judgedChecks({ suites: [good] }, ds, "seed");
    expect(
      checks.filter((c) => c.id.startsWith("judged.rerank")).every((c) => c.ok && !c.warning),
    ).toBe(true);
    expect(checks.find((c) => c.id === "judged.faithfulness")?.warning).toBe(true);

    const low = {
      ...good,
      metrics: [metric("rerank_recall_at_5", "r", 0.8, 0.85), metric("rerank_mrr", "m", 0.8, 0.75)],
    };
    expect(
      judgedChecks({ suites: [low] }, ds, "seed").find(
        (c) => c.id === "judged.rerank.rerank_recall_at_5",
      )?.ok,
    ).toBe(false);
    expect(
      judgedChecks({ suites: [good] }, ds, "other-seed").find((c) => c.id === "judged.rerank.fresh")
        ?.ok,
    ).toBe(false);
  });
});

describe("report", () => {
  it("is pending without results", () => {
    expect(buildLatest({ suites: [] }, { suites: [] }).status).toBe("pending");
  });

  it("renders scores, not-run suites and the caveat without inventing numbers", async () => {
    const ds = await loadDataset();
    const det = {
      suites: [
        record({
          id: "citations",
          metrics: [metric("citation_validity", "Citation validity", 1, 1)],
        }),
      ],
    };
    const def = JUDGED_SUITES[0];
    if (!def) throw new Error("no judged suites");
    const judged = mergeSuites({ suites: [] }, [
      notRunRecord(def, ds, "seed", "not run: usage limit"),
    ]);
    const latest = EvalResults.parse(buildLatest(det, judged));
    expect(latest.status).toBe("complete");
    expect(latest.suites.map((s) => s.status)).toEqual(["complete", "not_run"]);
    expect(latest.suites[1]?.metrics).toEqual([]);
    const md = buildMarkdown(det, judged);
    expect(md).toContain(CAVEAT);
    expect(md).toContain("planted signals");
    expect(md).toMatch(/not run.*usage limit/);
    expect(md).toContain("has no committed result");
    expect(md).toContain("## Prompt tuning");
    expect(md).toContain("0.894");
    expect(md).toContain("2 of 13 hostile prompts");
    expect(md).toMatch(/optimistic/);
    expect(latest.notes).toEqual([PROMPT_TUNING.summary]);
    const badges = buildBadges(det, judged);
    expect(badges.retrieval?.message).toBe("not run");
  });
});
