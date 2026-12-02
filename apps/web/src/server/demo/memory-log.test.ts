import { logQuery } from "@churn/ai/guard/query-log";
import { describe, expect, it } from "vitest";
import { createMemoryLog } from "./memory-log";

const entry = (requestId: string, tool = "get_kpis") => ({
  requestId,
  tool,
  params: { a: 1 },
  sql: "select 1",
  rowCount: 3,
  durationMs: 7,
  verdict: "allowed" as const,
  reason: null,
});

describe("memory log", () => {
  it("stores what logQuery writes and returns it per request", async () => {
    const log = createMemoryLog();
    expect(await logQuery(log, entry("r1"))).toBe(true);
    await logQuery(log, entry("r2", "other"));
    await logQuery(log, {
      requestId: "r1",
      tool: "t2",
      params: {},
      verdict: "rejected",
      reason: "x",
    });
    const rows = log.rows("r1");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      id: 1,
      tool: "get_kpis",
      verdict: "allowed",
      reason: null,
      rowCount: 3,
      durationMs: 7,
      sql: "select 1",
    });
    expect(rows[1]).toMatchObject({ tool: "t2", verdict: "rejected", reason: "x", sql: null });
    expect(log.rows("nope")).toEqual([]);
  });

  it("keeps only the newest max rows", async () => {
    const log = createMemoryLog({ max: 3 });
    for (let i = 0; i < 5; i++) await logQuery(log, entry("r", `t${i}`));
    expect(log.rows("r").map((r) => r.tool)).toEqual(["t2", "t3", "t4"]);
  });

  it("drops rows older than the ttl", async () => {
    let t = 0;
    const log = createMemoryLog({ ttlMs: 1000, now: () => t });
    await logQuery(log, entry("r"));
    t = 500;
    expect(log.rows("r")).toHaveLength(1);
    t = 1501;
    expect(log.rows("r")).toEqual([]);
  });
});
