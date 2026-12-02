import { beforeEach, describe, expect, it, vi } from "vitest";

const { ownerQuery, tools } = vi.hoisted(() => ({
  ownerQuery: vi.fn(),
  tools: { getKpis: vi.fn(), mrrTrend: vi.fn(), churnBySegment: vi.fn(), topAtRisk: vi.fn() },
}));

vi.mock("@churn/ai/tools/dispatch", () => tools);
vi.mock("@/server/db", () => ({
  getOwnerPool: () => ({ query: ownerQuery }),
  getLogPool: () => ({ query: vi.fn() }),
  getReadonlyPool: () => ({}),
  getReferenceDate: async () => {
    const res = (await ownerQuery("reference date")) as { rows: { d: string }[] };
    return res.rows[0]?.d ?? null;
  },
}));

import { loadDashboard } from "./load";

const ok = <T,>(data: T) => ({ ok: true as const, data });

describe("loadDashboard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ownerQuery.mockResolvedValue({ rows: [{ d: "2025-03-15" }] });
    tools.getKpis.mockResolvedValue(ok({ activeAccounts: 10 }));
    tools.mrrTrend.mockResolvedValue(ok({ rows: [] }));
    tools.churnBySegment.mockResolvedValue(ok({ rows: [] }));
    tools.topAtRisk.mockResolvedValue(ok({ rows: [] }));
  });

  it("runs exactly five queries: one reference date lookup and four tools, each once", async () => {
    const load = await loadDashboard();
    expect(load.status).toBe("ok");
    expect(ownerQuery).toHaveBeenCalledTimes(1);
    for (const tool of Object.values(tools)) expect(tool).toHaveBeenCalledTimes(1);
  });

  it("stops after one query when the database is not seeded", async () => {
    ownerQuery.mockResolvedValue({ rows: [] });
    expect(await loadDashboard()).toEqual({ status: "empty" });
    expect(ownerQuery).toHaveBeenCalledTimes(1);
    for (const tool of Object.values(tools)) expect(tool).not.toHaveBeenCalled();
  });
});
