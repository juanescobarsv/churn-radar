import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiUsage } from "./AiUsage";
import { type AiUsageData, usageExhausted, usageLabel } from "./ai-usage";

const base: AiUsageData = {
  mode: "claude-cli",
  calls: 12,
  limit: 300,
  estCostUsd: 0.4,
  budgetUsd: 2,
};

describe("usage helpers", () => {
  it("labels calls, limit and cost", () => {
    expect(usageLabel(base)).toBe("Live calls 12/300 \u00b7 $0.40 of $2.00");
  });
  it("is exhausted at the call limit or the cost budget", () => {
    expect(usageExhausted(base)).toBe(false);
    expect(usageExhausted({ ...base, calls: 300 })).toBe(true);
    expect(usageExhausted({ ...base, estCostUsd: 2 })).toBe(true);
  });
});

describe("AiUsage", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows the fetched usage and mode", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(base)));
    render(<AiUsage initialMode="Replay mode" />);
    expect(screen.getByText("Replay mode")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(/Live calls 12\/300/)).toBeInTheDocument());
    expect(screen.getByText("Claude CLI mode")).toBeInTheDocument();
  });

  it("flags an exhausted budget", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ...base, calls: 300 })));
    render(<AiUsage initialMode="Replay mode" />);
    await waitFor(() =>
      expect(screen.getByText(/daily live budget is used up/)).toBeInTheDocument(),
    );
  });

  it("keeps the placeholder when the request fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    render(<AiUsage initialMode="Replay mode" />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.getByText(/Live calls/)).toBeInTheDocument();
  });
});
