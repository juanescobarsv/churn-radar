import { openTestPool, resetDb } from "@churn/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { LlmError } from "../llm/errors.js";
import {
  type BudgetLimits,
  type ReserveContext,
  createPostgresBudget,
  readBudgetUsage,
} from "./budget.js";

let pool: ReturnType<typeof openTestPool>;
const ctx = (bucket: "app" | "eval" = "app", estCostUsd = 0.01): ReserveContext => ({
  bucket,
  estCostUsd,
  provider: "claude-cli",
  feature: "ask",
});
const limits = (over: Partial<BudgetLimits> = {}): BudgetLimits => ({
  callLimit: { app: 5, eval: 2 },
  budgetUsd: 1,
  ...over,
});

beforeAll(() => {
  pool = openTestPool("ai");
});
beforeEach(() => resetDb(pool));
afterAll(() => pool.end());

const outcome = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: unknown) => (e instanceof LlmError ? e.code : "other"),
  );

describe("postgres budget guard", () => {
  it("never exceeds the call limit under parallel reserves", async () => {
    const guard = createPostgresBudget(pool, limits({ callLimit: { app: 7, eval: 1 } }));
    const results = await Promise.all(
      Array.from({ length: 40 }, () => outcome(guard.reserve(ctx()))),
    );
    expect(results.filter((r) => r === "ok")).toHaveLength(7);
    expect(results.filter((r) => r === "budget_exhausted")).toHaveLength(33);
    expect((await readBudgetUsage(pool, limits())).calls).toBe(7);
  }, 30_000);

  it("keeps a separate limit for the eval bucket", async () => {
    const guard = createPostgresBudget(pool, limits());
    for (let i = 0; i < 2; i++) await guard.reserve(ctx("eval"));
    expect(await outcome(guard.reserve(ctx("eval")))).toBe("budget_exhausted");
    await guard.reserve(ctx("app"));
  }, 30_000);

  it("refuses once the estimated cost reaches the budget", async () => {
    const guard = createPostgresBudget(pool, limits({ budgetUsd: 0.5 }));
    await guard.settle?.(await guard.reserve(ctx()), 0.5);
    expect(await outcome(guard.reserve(ctx()))).toBe("budget_exhausted");
    const usage = await readBudgetUsage(pool, limits({ budgetUsd: 0.5 }));
    expect(usage).toMatchObject({ calls: 1, estCostUsd: 0.5, limit: 5 });
  }, 30_000);

  it("never reserves more dollars than the budget under parallel reserves", async () => {
    const l = limits({ callLimit: { app: 100, eval: 1 }, budgetUsd: 1 });
    const guard = createPostgresBudget(pool, l);
    const results = await Promise.all(
      Array.from({ length: 20 }, () => outcome(guard.reserve(ctx("app", 0.3)))),
    );
    expect(results.filter((r) => r === "ok")).toHaveLength(3);
    expect((await readBudgetUsage(pool, l)).estCostUsd).toBeCloseTo(0.9, 4);
  }, 30_000);

  it("replaces the estimate with the actual cost, and frees it when the call cost nothing", async () => {
    const guard = createPostgresBudget(pool, limits());
    await guard.settle?.(await guard.reserve(ctx("app", 0.4)), 0.1);
    await guard.settle?.(await guard.reserve(ctx("app", 0.4)), 0);
    expect(await readBudgetUsage(pool, limits())).toMatchObject({ calls: 2, estCostUsd: 0.1 });
  }, 30_000);

  it("settles on the day of the reservation when the call ends after midnight", async () => {
    const guard = createPostgresBudget(pool, limits());
    const today = await guard.reserve(ctx("app", 0.2));
    // Midnight passes: the reservation and its row now belong to yesterday.
    const { rows } = await pool.query<{ day: string }>(
      "UPDATE daily_budget SET day = day - 1 RETURNING day::text AS day",
    );
    const day = rows[0]?.day ?? "";
    await guard.settle?.({ ...today, day }, 0.35);
    const all = await pool.query(
      "SELECT day::text AS day, est_cost_usd::text AS cost FROM daily_budget",
    );
    expect(all.rows).toEqual([{ day, cost: "0.3500" }]);
  }, 30_000);

  it("refuses everything when a limit is zero", async () => {
    const guard = createPostgresBudget(pool, limits({ callLimit: { app: 0, eval: 0 } }));
    expect(await outcome(guard.reserve(ctx()))).toBe("budget_exhausted");
  }, 30_000);

  it("reads zeros before any call", async () => {
    expect(await readBudgetUsage(pool, limits())).toEqual({
      calls: 0,
      limit: 5,
      estCostUsd: 0,
      budgetUsd: 1,
    });
  }, 30_000);
});
