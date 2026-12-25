import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { DashboardView } from "./DashboardView";
import type { DashboardData } from "./load";
import { K_DEFAULT, K_MAX, K_MIN, SAVE_DEFAULT, parseDashboardParams } from "./params";
import { savedRevenueCents } from "./saved-revenue";

describe("parseDashboardParams", () => {
  it("falls back to defaults for missing or invalid values", () => {
    expect(parseDashboardParams({})).toEqual({ k: K_DEFAULT, save: SAVE_DEFAULT });
    expect(parseDashboardParams({ k: "abc", save: "" })).toEqual({
      k: K_DEFAULT,
      save: SAVE_DEFAULT,
    });
  });

  it("clamps out-of-range values and rounds k to an integer", () => {
    expect(parseDashboardParams({ k: "9999", save: "250" })).toEqual({ k: K_MAX, save: 100 });
    expect(parseDashboardParams({ k: "-4", save: "-1" })).toEqual({ k: K_MIN, save: 0 });
    expect(parseDashboardParams({ k: "7.6", save: "25" })).toEqual({ k: 8, save: 25 });
  });

  it("uses the first value of a repeated parameter", () => {
    expect(parseDashboardParams({ k: ["12", "30"] }).k).toBe(12);
  });
});

const rows: DashboardData["atRisk"] = [
  { pChurn: 0.9, mrrCents: 100_000 },
  { pChurn: 0.5, mrrCents: 100_000 },
  { pChurn: 0.1, mrrCents: 100_000 },
].map((r, i) => ({
  ...r,
  accountId: i + 1,
  name: `Acme ${i + 1}`,
  segment: "mid_market",
  plan: "growth",
  riskBand: "high" as const,
  expectedLossCents: Math.round(r.pChurn * r.mrrCents),
  topContributions: [],
}));

describe("savedRevenueCents", () => {
  it("is the top-k expected loss times the save rate", () => {
    expect(savedRevenueCents(rows, 2, 25)).toBe(Math.round((90_000 + 50_000) * 0.25));
    expect(savedRevenueCents(rows, 50, 100)).toBe(150_000);
  });
});

describe("DashboardView", () => {
  it("names pnpm db:setup in the empty state", () => {
    render(<DashboardView load={{ status: "empty" }} params={{ k: 25, save: 20 }} />);
    expect(screen.getByText("pnpm db:setup")).toBeInTheDocument();
  });

  it("renders tiles, assumptions and linked table rows from loaded data", () => {
    const data: DashboardData = {
      referenceDate: "2026-06-30",
      kpis: {
        definitions: {},
        referenceDate: "2026-06-30",
        windowDays: 30,
        activeAccounts: 3,
        mrrCents: 300_000,
        newAccounts: 0,
        churnedAccounts: 0,
        joinedAndChurnedAccounts: 0,
        accountsAtStart: 3,
        logoChurnRate: 0,
        highRiskAccounts: 2,
        mrrAtRiskCents: 150_000,
      },
      trend: [
        {
          month: "2026-06",
          mrrCents: 300_000,
          newMrrCents: 0,
          openingBalanceCents: 0,
          expansionMrrCents: 0,
          contractionMrrCents: 0,
          churnedMrrCents: 1000,
          accounts: 3,
        },
      ],
      segments: [
        {
          key: "mid_market",
          activeAccounts: 3,
          churnedAccounts: 0,
          accountsInWindow: 3,
          churnRate: 0,
          mrrCents: 300_000,
          mrrAtRiskCents: 150_000,
          highRiskAccounts: 2,
        },
      ],
      atRisk: rows,
    };
    render(<DashboardView load={{ status: "ok", data }} params={{ k: 2, save: 25 }} />);
    expect(screen.getByTestId("kpi-mrr")).toHaveTextContent("$3,000");
    expect(screen.getByTestId("kpi-saved")).toHaveTextContent("$350");
    expect(screen.getByTestId("assumptions")).toHaveTextContent(/top 2 .* 25%/);
    const table = screen.getByRole("table", { name: /top at-risk/i });
    expect(within(table).getByRole("link", { name: "Acme 1" })).toHaveAttribute(
      "href",
      "/accounts/1",
    );
    expect(within(table).getAllByRole("link", { name: "Mid-market" })[0]).toHaveAttribute(
      "href",
      "/segments/mid_market",
    );
    // Each chart has a table alternative.
    expect(screen.getAllByText("Data table")).toHaveLength(3);
  });
});
