import { render, screen, within } from "@testing-library/react";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  Kbd,
  Panel,
  RiskMeter,
  Skeleton,
  StatTile,
  Tag,
  riskBand,
} from "@/components/ui";

describe("RiskMeter", () => {
  it("exposes role=meter with its value and a text band label", () => {
    render(<RiskMeter value={78} />);
    const meter = screen.getByRole("meter");
    expect(meter).toHaveAttribute("aria-valuenow", "78");
    expect(meter).toHaveAttribute("aria-valuemin", "0");
    expect(meter).toHaveAttribute("aria-valuemax", "100");
    expect(screen.getByText("Critical")).toBeInTheDocument();
  });

  it.each([
    [0, "Low"],
    [29, "Low"],
    [30, "Moderate"],
    [59, "Moderate"],
    [60, "High"],
    [74, "High"],
    [75, "Critical"],
    [100, "Critical"],
  ])("maps %i to %s", (value, label) => {
    expect(riskBand(value).label).toBe(label);
  });

  it("clamps out-of-range values", () => {
    render(<RiskMeter value={140} />);
    expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "100");
  });
});

describe("DataTable", () => {
  type Row = { id: string; mrr: number };
  const rows: Row[] = [
    { id: "acct_1", mrr: 1200 },
    { id: "acct_2", mrr: 90 },
  ];
  const columns = [
    { key: "id", header: "Account", mono: true, render: (r: Row) => r.id },
    { key: "mrr", header: "MRR", numeric: true, render: (r: Row) => r.mrr },
  ];

  it("renders 34px rows with mono numerals", () => {
    render(<DataTable columns={columns} rows={rows} rowKey={(r) => r.id} caption="Accounts" />);
    const body = screen.getAllByRole("row").slice(1);
    expect(body).toHaveLength(rows.length);
    body.forEach((row) => expect(row.className).toContain("h-row"));
    expect(screen.getByText("1200").className).toContain("font-mono");
    expect(screen.getByText("acct_1").className).toContain("font-mono");
    expect(screen.getByRole("columnheader", { name: "MRR" })).toBeInTheDocument();
  });
});

describe("other primitives", () => {
  it("Panel renders a titled header and body", () => {
    render(
      <Panel title="Recent runs" meta="7 of 128">
        body
      </Panel>,
    );
    expect(screen.getByRole("heading", { name: "Recent runs" })).toBeInTheDocument();
    expect(screen.getByText("7 of 128")).toBeInTheDocument();
    expect(screen.getByText("body")).toBeInTheDocument();
  });

  it("StatTile shows label, value and unit", () => {
    render(<StatTile label="Runs" value="128" unit="7d" />);
    expect(screen.getByText("128").className).toContain("font-mono");
    expect(screen.getByText("Runs")).toBeInTheDocument();
    expect(screen.getByText("7d")).toBeInTheDocument();
  });

  it("Badge pairs an icon with its label for status tones", () => {
    const { container } = render(<Badge tone="critical">Critical</Badge>);
    expect(container.querySelector("[aria-hidden='true']")).toHaveTextContent(/\S/);
    expect(screen.getByText("Critical")).toBeInTheDocument();
  });

  it("Tag and Kbd render their children", () => {
    render(
      <>
        <Tag>Sample</Tag>
        <Kbd>G</Kbd>
      </>,
    );
    expect(screen.getByText("Sample")).toBeInTheDocument();
    expect(screen.getByText("G").tagName).toBe("KBD");
  });

  it("Button defaults to type=button", () => {
    render(<Button>Go</Button>);
    expect(screen.getByRole("button", { name: "Go" })).toHaveAttribute("type", "button");
  });

  it("Skeleton is hidden from assistive tech", () => {
    render(<Skeleton />);
    expect(screen.getByTestId("skeleton")).toHaveAttribute("aria-hidden", "true");
  });

  it("EmptyState and ErrorState render designed states", () => {
    render(
      <>
        <EmptyState title="Nothing here" description="Try later" />
        <ErrorState title="Broke" description="Retry" />
      </>,
    );
    expect(screen.getByText("Nothing here")).toBeInTheDocument();
    const alert = screen.getByRole("alert");
    expect(within(alert).getByText("Broke")).toBeInTheDocument();
    expect(within(alert).getByText("Error")).toBeInTheDocument();
  });
});

describe("design rules", () => {
  function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return sources(path);
      return /\.(tsx?|css)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
    });
  }

  it("has no hex color under src/components", () => {
    const hex = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/;
    const offenders = sources(join(process.cwd(), "src/components")).filter((f) =>
      hex.test(readFileSync(f, "utf8")),
    );
    expect(offenders).toEqual([]);
  });
});
