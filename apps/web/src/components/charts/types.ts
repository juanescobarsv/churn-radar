export const CHART_HEIGHT = 224;

export type ChartPoint = {
  label: string;
  value: number;
  /** Human-readable value for the tooltip and the table alternative. */
  text: string;
};

export type SeriesColor = "input" | "output" | "cache";

/** Series colors come from the design tokens (globals.css), never literals. */
export const SERIES_COLOR: Record<SeriesColor, string> = {
  input: "var(--color-series-input)",
  output: "var(--color-series-output)",
  cache: "var(--color-series-cache)",
};

export type ChartProps = {
  data: readonly ChartPoint[];
  kind: "line" | "area" | "bar";
  color: SeriesColor;
};
