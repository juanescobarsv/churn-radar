import { describe, expect, it } from "vitest";
import { buildSnapshots } from "./features.js";
import type { ModelDataset } from "./types.js";

function dataset(status: "failed" | "recovered"): ModelDataset {
  return {
    referenceDate: "2025-12-31",
    accounts: [{ id: 1, signupDate: "2025-01-06", churnedAt: null }],
    subscriptions: [{ accountId: 1, seats: 5, startedAt: "2025-01-06", endedAt: null }],
    payments: [
      { accountId: 1, dueDate: "2025-05-20", status },
      { accountId: 1, dueDate: "2025-06-20", status: "paid" },
      // Due after the snapshot: must not count whatever its status.
      { accountId: 1, dueDate: "2025-07-20", status },
    ],
    usageWeekly: [],
    tickets: [],
  };
}

describe("failed_payments_90d", () => {
  it("counts the first-attempt failure, not the final status (no recovery leakage)", () => {
    const a = buildSnapshots(dataset("failed"), ["2025-06-30"])[0];
    const b = buildSnapshots(dataset("recovered"), ["2025-06-30"])[0];
    expect(a?.features.failed_payments_90d).toBe(1);
    expect(b?.features.failed_payments_90d).toBe(1);
  });
});
