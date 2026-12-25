import { describe, expect, it } from "vitest";
import {
  MAX_TOOL_ROWS,
  TOOL_DESCRIPTIONS,
  TOOL_ERROR_VERDICTS,
  TOOL_NAMES,
  ToolInputs,
  ToolOutputs,
  isToolName,
} from "./tools.js";

describe("tool registry", () => {
  it("has exactly one input schema, output schema and description per tool name", () => {
    const names = [...TOOL_NAMES].sort();
    expect(Object.keys(ToolInputs).sort()).toEqual(names);
    expect(Object.keys(ToolOutputs).sort()).toEqual(names);
    expect(Object.keys(TOOL_DESCRIPTIONS).sort()).toEqual(names);
    expect(new Set(TOOL_NAMES).size).toBe(TOOL_NAMES.length);
  });

  it("describes every tool with a non-trivial sentence", () => {
    for (const name of TOOL_NAMES) expect(TOOL_DESCRIPTIONS[name].length).toBeGreaterThan(20);
  });

  it("isToolName accepts every registered name and nothing else", () => {
    for (const name of TOOL_NAMES) expect(isToolName(name)).toBe(true);
    for (const bad of ["", "drop_table", "GET_KPIS", "toString", "__proto__", "constructor"]) {
      expect(isToolName(bad)).toBe(false);
    }
  });

  it("lists the failure verdicts the executor can report", () => {
    expect([...TOOL_ERROR_VERDICTS]).toEqual(["rejected", "error", "timeout"]);
    expect(MAX_TOOL_ROWS).toBe(200);
  });
});

describe("tool inputs", () => {
  it("fills documented defaults for tools whose arguments are all optional", () => {
    expect(ToolInputs.get_kpis.parse({})).toEqual({ window_days: 30 });
    expect(ToolInputs.churn_by_segment.parse({})).toEqual({
      dimension: "segment",
      window_days: 90,
    });
    expect(ToolInputs.mrr_trend.parse({})).toEqual({ months: 12 });
    expect(ToolInputs.top_at_risk.parse({})).toEqual({ limit: 10 });
  });

  it("rejects out-of-range numbers instead of clamping them", () => {
    expect(ToolInputs.get_kpis.safeParse({ window_days: 0 }).success).toBe(false);
    expect(ToolInputs.get_kpis.safeParse({ window_days: 731 }).success).toBe(false);
    expect(ToolInputs.get_kpis.safeParse({ window_days: 1.5 }).success).toBe(false);
    expect(ToolInputs.mrr_trend.safeParse({ months: 37 }).success).toBe(false);
    expect(ToolInputs.top_at_risk.safeParse({ limit: 51 }).success).toBe(false);
    expect(ToolInputs.account_detail.safeParse({ account_id: 0 }).success).toBe(false);
    expect(ToolInputs.account_detail.safeParse({ account_id: "7" }).success).toBe(false);
    expect(ToolInputs.account_detail.parse({ account_id: 7 })).toEqual({ account_id: 7 });
  });

  it("search_tickets trims the query, bounds it, and defaults to hybrid with 8 results", () => {
    expect(ToolInputs.search_tickets.parse({ query: "  export fails  " })).toEqual({
      query: "export fails",
      mode: "hybrid",
      limit: 8,
    });
    expect(ToolInputs.search_tickets.safeParse({ query: "   " }).success).toBe(false);
    expect(ToolInputs.search_tickets.safeParse({ query: "x".repeat(501) }).success).toBe(false);
    expect(ToolInputs.search_tickets.safeParse({ query: "x", mode: "regex" }).success).toBe(false);
    expect(ToolInputs.search_tickets.safeParse({ query: "x", limit: 21 }).success).toBe(false);
  });

  it("run_select takes a bounded, non-empty string and nothing else is required", () => {
    expect(ToolInputs.run_select.safeParse({ sql: "" }).success).toBe(false);
    expect(ToolInputs.run_select.safeParse({ sql: "x".repeat(4001) }).success).toBe(false);
    expect(ToolInputs.run_select.safeParse({ sql: "SELECT 1" }).success).toBe(true);
    expect(ToolInputs.run_select.safeParse({}).success).toBe(false);
  });
});

describe("tool outputs", () => {
  it("accept a well-formed envelope and reject a malformed one", () => {
    const kpis = {
      definitions: { logoChurnRate: "churnedAccounts / accountsAtStart" },
      referenceDate: "2026-09-30",
      windowDays: 30,
      activeAccounts: 10,
      mrrCents: 1000,
      newAccounts: 1,
      churnedAccounts: 1,
      joinedAndChurnedAccounts: 0,
      accountsAtStart: 10,
      logoChurnRate: 0.1,
      highRiskAccounts: 2,
      mrrAtRiskCents: 300,
    };
    expect(ToolOutputs.get_kpis.safeParse(kpis).success).toBe(true);
    expect(ToolOutputs.get_kpis.safeParse({ ...kpis, mrrCents: "1000" }).success).toBe(false);
    expect(
      ToolOutputs.churn_by_segment.safeParse({ dimension: "plan", windowDays: 90 }).success,
    ).toBe(false);
  });
});
