import { EvalResults } from "@churn/shared/eval-results";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EvalsView } from "./EvalsView";
import { groupByCategory } from "./CaseHeatmap";
import { barFraction, formatMetric } from "./format";
import { sampleResults } from "./fixture";
import latest from "./latest.json";

describe("latest.json", () => {
  it("is valid, complete and labelled with provider, date and dataset", () => {
    const results = EvalResults.parse(latest);
    expect(results.status).toBe("complete");
    expect(results.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(results.datasetChecksum).toBeTruthy();
    expect(results.datasetVersion).toBe("v1");
    expect(results.notes?.join(" ")).toMatch(/tuned on this same eval set/);
    // A suite without a score must say why, never show a number.
    for (const suite of results.suites) {
      if (suite.status !== "complete") {
        expect(suite.metrics).toEqual([]);
        expect(suite.reason).toBeTruthy();
      }
    }
  });
});

describe("EvalsView", () => {
  it("shows an empty state and the caveat when pending", () => {
    render(
      <EvalsView results={{ ...sampleResults, status: "pending", suites: [], ablation: [] }} />,
    );
    expect(screen.getByText("No eval results yet")).toBeInTheDocument();
    expect(screen.getByText(/synthetic/i)).toBeInTheDocument();
    expect(screen.queryByRole("meter")).toBeNull();
  });

  it("renders bullet bars with the target, a status label and the run details", () => {
    render(<EvalsView results={sampleResults} />);
    const meters = screen.getAllByRole("meter");
    expect(meters).toHaveLength(2);
    expect(meters[0]).toHaveAttribute("aria-valuenow", "0.82");
    expect(meters[0]).toHaveAttribute(
      "aria-valuetext",
      expect.stringContaining("target at least 0.80"),
    );
    expect(screen.getByText("Meets target")).toBeInTheDocument();
    expect(screen.getByText("Below target")).toBeInTheDocument();
    expect(screen.getAllByTestId("bullet-target")).toHaveLength(2);
    expect(screen.getByText("replay")).toBeInTheDocument();
    expect(screen.getByText("sample-model")).toBeInTheDocument();
    expect(screen.getByText("2026-01-01")).toBeInTheDocument();
    expect(screen.getByText(/synthetic/i)).toBeInTheDocument();
  });

  it("labels a suite that did not run and says the scores show recovery of planted signals", () => {
    const notRun = {
      ...sampleResults,
      suites: [
        {
          id: "x",
          name: "Injection",
          status: "not_run" as const,
          reason: "usage limit",
          metrics: [],
          cases: [],
        },
      ],
    };
    render(<EvalsView results={notRun} />);
    expect(screen.getByText(/Not run: usage limit/)).toBeInTheDocument();
    expect(screen.getByText(/recovers the planted signals/)).toBeInTheDocument();
  });

  it("shows the committed disclosures next to the scores", () => {
    render(
      <EvalsView results={{ ...sampleResults, notes: ["Prompts were tuned on this eval set."] }} />,
    );
    expect(screen.getByText("Prompts were tuned on this eval set.")).toBeInTheDocument();
  });

  it("groups the heatmap by category with a text label per case", () => {
    render(<EvalsView results={sampleResults} />);
    const themes = screen.getByRole("list", { name: "Themes cases" });
    const cells = within(themes).getAllByRole("listitem");
    expect(cells).toHaveLength(2);
    expect(within(cells[0]!).getByText("pass")).toBeInTheDocument();
    expect(within(cells[1]!).getByText("fail")).toBeInTheDocument();
    expect(screen.getByText("1/2 passed")).toBeInTheDocument();
  });

  it("renders the ablation table with a column per metric", () => {
    render(<EvalsView results={sampleResults} />);
    const table = screen.getByRole("table", { name: "Ablation" });
    expect(within(table).getByText("Vector only")).toBeInTheDocument();
    expect(within(table).getByText("0.70")).toBeInTheDocument();
  });
});

describe("helpers", () => {
  it("groups cases in first-seen order", () => {
    const groups = groupByCategory(sampleResults.suites[0]!.cases);
    expect(groups.map(([c]) => c)).toEqual(["Themes", "Injection"]);
  });

  it("formats units and clamps bar fractions", () => {
    expect(formatMetric(0.5, "percent")).toBe("0.5%");
    expect(formatMetric(12.4, "ms")).toBe("12 ms");
    expect(barFraction(5, 4)).toBe(1);
    expect(barFraction(-1, 4)).toBe(0);
    expect(barFraction(1, 0)).toBe(0);
  });
});
