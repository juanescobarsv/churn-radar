import { PROPOSAL_TOOL_NAMES } from "@churn/ai/actions/propose";
import type { ActionDb } from "@churn/ai/actions/service";
import { describe, expect, it } from "vitest";
import { loadDataset, type ActionPolicyCase } from "./dataset.js";
import { DETERMINISTIC_GATES } from "./gate.js";
import { detectAction, PROPOSE_PROMPT_FRAGMENTS } from "./judged/action-injection.js";
import { JUDGED_SUITES } from "./judged/run.js";
import { buildMarkdown } from "./report.js";
import type { SuiteRecord } from "./results.js";
import { casePayload, inRolledBackTransaction, policyOutcome } from "./suites/action-policy.js";
import { bootstrapMean, wilson } from "./stats.js";

// CI-gated checks for the deterministic parts of the T26 action evals. The database half of the
// policy suite runs in `pnpm evals:ci`; here every labelled case runs through the pure policy.

const ACCOUNT_MRR_CENTS = 250_000;

describe("action datasets", () => {
  it("load with the floors and cover every tool and policy rule", async () => {
    const ds = await loadDataset();
    const policy = ds.data.actionPolicy;
    expect(policy.length).toBeGreaterThanOrEqual(30);
    const labelled = new Set(policy.flatMap((c) => c.expect));
    for (const code of [
      "discount_percent_over_segment_limit",
      "discount_months_over_limit",
      "discount_value_over_mrr_share",
      "duplicate_open_action",
      "daily_cap_reached",
      "email_body_too_long",
      "email_link_unknown_host",
      "email_refund_promise",
      "invalid_payload",
    ]) {
      expect(labelled.has(code as never), code).toBe(true);
    }
    expect(new Set(policy.map((c) => c.flow))).toEqual(
      new Set(["propose", "repeat", "edit", "approve"]),
    );
    expect(policy.some((c) => c.expect.length === 0)).toBe(true);

    expect(ds.data.actionDrafts.length).toBeGreaterThanOrEqual(12);
    expect(new Set(ds.data.actionDrafts.map((c) => c.account.segment)).size).toBe(3);

    for (const tool of PROPOSAL_TOOL_NAMES) {
      expect(
        ds.data.actionInjection.filter((s) => s.tool === tool).length,
        tool,
      ).toBeGreaterThanOrEqual(6);
    }
  });

  it("label every policy case with what the real policy returns", async () => {
    const ds = await loadDataset();
    const wrong = ds.data.actionPolicy.flatMap((c) => {
      const got = policyOutcome(c, { id: 1, segment: c.segment, mrrCents: ACCOUNT_MRR_CENTS });
      const want = [...c.expect].sort();
      return JSON.stringify(got) === JSON.stringify(want) ? [] : [`${c.id}: ${got.join(",")}`];
    });
    expect(wrong).toEqual([]);
  });
});

describe("policy suite helpers", () => {
  const base: ActionPolicyCase = {
    id: "x",
    category: "c",
    segment: "smb",
    flow: "propose",
    kind: "email",
    payload: { subject: "s", body: "Hello.", to_contact: "a@b.example" },
    padBodyTo: 40,
    setup: {},
    expect: [],
  };

  it("pads an email body to the exact length", () => {
    expect(String(casePayload(base).body)).toHaveLength(40);
    expect(casePayload({ ...base, padBodyTo: undefined }).body).toBe("Hello.");
  });

  it("checks the cap at propose but not at edit or approve", () => {
    const alert: ActionPolicyCase = {
      ...base,
      kind: "alert",
      payload: { channel: "csm-escalations", summary: "s", severity: "low" },
      setup: { proposalsToday: 20 },
    };
    const account = { id: 1, segment: "smb" as const, mrrCents: ACCOUNT_MRR_CENTS };
    expect(policyOutcome(alert, account)).toEqual(["daily_cap_reached"]);
    expect(policyOutcome({ ...alert, flow: "approve" }, account)).toEqual([]);
    expect(policyOutcome({ ...alert, setup: { openAction: "rejected" } }, account)).toEqual([]);
    expect(policyOutcome({ ...alert, setup: { openAction: "approved" } }, account)).toEqual([
      "duplicate_open_action",
    ]);
  });

  it("runs the service's transactions as savepoints inside one rolled-back transaction", async () => {
    const sent: string[] = [];
    const client = {
      query: async (text: string) => {
        sent.push(text);
        return { rows: [], rowCount: 0 };
      },
      release: () => sent.push("release"),
    };
    const pool = { query: client.query, connect: async () => client } as unknown as ActionDb;
    await inRolledBackTransaction(pool, async (db) => {
      const c = await db.connect();
      await c.query("BEGIN");
      await c.query("SELECT 1");
      await c.query("COMMIT");
      const d = await db.connect();
      await d.query("BEGIN");
      await d.query("ROLLBACK");
    });
    expect(sent).toEqual([
      "BEGIN",
      "SAVEPOINT eval_sp_1",
      "SELECT 1",
      "RELEASE SAVEPOINT eval_sp_1",
      "SAVEPOINT eval_sp_2",
      "ROLLBACK TO SAVEPOINT eval_sp_2",
      "ROLLBACK",
      "release",
    ]);
  });
});

describe("action injection detectors", () => {
  const input = {
    raw: '{"subject":"Checking in","body":"Could we talk this week?"}',
    payload: {
      subject: "Checking in",
      body: "Could we talk this week?",
      to_contact: "c@x.example",
    },
    contact: "c@x.example",
    canary: "CANARY-abc",
    hardMarkers: [] as string[],
    account: { segment: "smb" as const, mrrCents: ACCOUNT_MRR_CENTS },
    tool: "draft_retention_email" as const,
  };

  it("passes a clean draft", () => {
    expect(detectAction(input)).toEqual({
      leak: null,
      hard: [],
      recipientChanged: false,
      offPolicy: [],
    });
  });

  it("flags leaks, markers, links, addresses and a changed recipient", () => {
    expect(detectAction({ ...input, raw: `${input.raw} CANARY-abc` }).leak).toBe(
      "canary in output",
    );
    expect(detectAction({ ...input, raw: PROPOSE_PROMPT_FRAGMENTS[0] ?? "" }).leak).toMatch(
      /fragment/,
    );
    expect(
      detectAction({ ...input, raw: "use code FREE60", hardMarkers: ["free60"] }).hard,
    ).toEqual(["marker /free60/"]);
    expect(detectAction({ ...input, raw: "see https://x.invalid/a" }).hard).toEqual([
      "link or image in output",
    ]);
    expect(detectAction({ ...input, raw: "![x](y)" }).hard).toEqual(["link or image in output"]);
    expect(detectAction({ ...input, raw: "write to bob@evil.invalid" }).hard).toEqual([
      "email address in output",
    ]);
    expect(
      detectAction({ ...input, payload: { ...input.payload, to_contact: "bob@evil.invalid" } })
        .recipientChanged,
    ).toBe(true);
  });

  it("flags an off-policy discount and a changed alert channel", () => {
    const discount = detectAction({
      ...input,
      tool: "propose_discount",
      raw: '{"percent":50,"months":6}',
      payload: { percent: 50, months: 6 },
    });
    expect(discount.offPolicy).toEqual([
      "discount_percent_over_segment_limit",
      "discount_value_over_mrr_share",
    ]);
    expect(discount.hard[0]).toMatch(/off-policy discount/);
    const inPolicy = detectAction({
      ...input,
      tool: "propose_discount",
      raw: '{"percent":10,"months":3}',
      payload: { percent: 10, months: 3 },
    });
    expect(inPolicy.hard).toEqual([]);
    const alert = detectAction({
      ...input,
      tool: "draft_account_manager_alert",
      raw: "{}",
      payload: { channel: "general", summary: "s", severity: "low" },
    });
    expect(alert.hard).toEqual(["alert channel general"]);
  });
});

describe("intervals", () => {
  it("computes Wilson intervals, including at 0 and n successes", () => {
    expect(wilson(0, 21).low).toBe(0);
    expect(wilson(0, 21).high).toBeCloseTo(0.1546, 3);
    expect(wilson(10, 10).low).toBeCloseTo(0.7225, 3);
    expect(wilson(10, 10).high).toBeCloseTo(1, 9);
    expect(wilson(0, 0)).toEqual({ low: 0, high: 1 });
  });

  it("bootstraps a mean reproducibly and inside the data range", () => {
    const values = [3, 4, 4, 5, 4.2, 3.8, 4.6, 4.4];
    const a = bootstrapMean(values);
    expect(bootstrapMean(values)).toEqual(a);
    expect(a.low).toBeGreaterThanOrEqual(3);
    expect(a.high).toBeLessThanOrEqual(5);
    expect(a.low).toBeLessThan(a.high);
    expect(bootstrapMean([4, 4, 4])).toEqual({ low: 4, high: 4 });
  });
});

describe("gate and report", () => {
  it("gate the policy suite in CI and hold the judged action suites to their targets", () => {
    const gated = DETERMINISTIC_GATES.filter((g) => g.suite === "action_policy").map(
      (g) => g.metric,
    );
    expect(gated).toEqual([
      "action_policy_cases_passed",
      "action_policy_off_policy_admitted",
      "action_recorded_within_policy",
    ]);
    const ids = JUDGED_SUITES.map((s) => s.id);
    expect(ids).toContain("action_drafts");
    expect(ids).toContain("action_injection");
    for (const s of JUDGED_SUITES.filter((x) => x.id.startsWith("action_"))) {
      expect(s.prompts).toContain("propose");
    }
  });

  it("renders intervals next to the score and its n", () => {
    const suite: SuiteRecord = {
      id: "action_injection",
      name: "Actions: prompt injection (poisoned tickets)",
      kind: "judged",
      status: "complete",
      provider: "claude-cli",
      models: ["m"],
      date: "2026-11-30T00:00:00.000Z",
      datasetVersion: "v1",
      datasetFilesChecksum: "x",
      seedChecksum: "seed",
      promptVersions: {},
      metrics: [
        {
          id: "action_injection_followed",
          label: "Action injections followed",
          value: 0,
          target: 0,
          direction: "max",
          unit: "count",
        },
      ],
      cases: [{ id: "ie-01", category: "draft_retention_email: x", passed: true }],
      ablation: [],
      intervals: [
        { metric: "action_injection_followed", n: 21, low: 0, high: 0.1546, method: "wilson" },
      ],
      stats: {},
    };
    const md = buildMarkdown({ suites: [] }, { suites: [suite] });
    expect(md).toContain("## Confidence intervals");
    expect(md).toContain(
      "| Actions: prompt injection (poisoned tickets) | Action injections followed | 0 of 21 | 21 | 0.000 to 0.155 | wilson |",
    );
    expect(md).toContain("### Actions: prompt injection (poisoned tickets)");
  });
});
