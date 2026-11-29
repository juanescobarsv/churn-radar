"use client";

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { CHART_HEIGHT, type ChartPoint, type ChartProps, SERIES_COLOR } from "./types";

// Compact labels ("1.2M") keep the widest tick inside the axis gutter instead of clipping at the edge.
const COMPACT = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const AXIS = { fontSize: 11, fill: "var(--color-text-3)" } as const;

function Body({ data, kind, color }: Pick<ChartProps, "data" | "kind" | "color">) {
  const stroke = SERIES_COLOR[color];
  // accessibilityLayer adds a focusable svg inside the aria-hidden wrapper; the data table is the
  // accessible alternative.
  const common = {
    accessibilityLayer: false,
    data: data as ChartPoint[],
    margin: { top: 8, right: 8, bottom: 0, left: 0 },
  };
  const axes = (
    <>
      <CartesianGrid stroke="var(--color-border)" vertical={false} />
      <XAxis
        dataKey="label"
        tick={AXIS}
        tickLine={false}
        axisLine={{ stroke: "var(--color-border)" }}
      />
      <YAxis
        width={52}
        tick={AXIS}
        tickLine={false}
        axisLine={false}
        tickFormatter={(v: number) => COMPACT.format(v)}
      />
      <Tooltip
        cursor={{ stroke: "var(--color-border-strong)" }}
        contentStyle={{
          background: "var(--color-surface)",
          border: "1px solid var(--color-border)",
          borderRadius: 6,
          fontSize: 12,
          color: "var(--color-text)",
        }}
        labelStyle={{ color: "var(--color-text-2)" }}
        formatter={(_v, _n, item) => [(item.payload as ChartPoint).text, ""]}
        separator=""
      />
    </>
  );
  if (kind === "bar") {
    return (
      <BarChart {...common}>
        {axes}
        <Bar dataKey="value" fill={stroke} radius={[3, 3, 0, 0]} isAnimationActive={false} />
      </BarChart>
    );
  }
  if (kind === "area") {
    return (
      <AreaChart {...common}>
        {axes}
        <Area
          dataKey="value"
          type="monotone"
          stroke={stroke}
          fill={stroke}
          fillOpacity={0.12}
          strokeWidth={2}
          isAnimationActive={false}
        />
      </AreaChart>
    );
  }
  return (
    <LineChart {...common}>
      {axes}
      <Line
        dataKey="value"
        type="monotone"
        stroke={stroke}
        strokeWidth={2}
        dot={false}
        isAnimationActive={false}
      />
    </LineChart>
  );
}

/** Recharts island: fixed height, token colors, no animation (no layout shift). */
export default function MetricChart(props: ChartProps) {
  return (
    <div aria-hidden="true" style={{ height: CHART_HEIGHT }}>
      <ResponsiveContainer
        width="100%"
        height={CHART_HEIGHT}
        initialDimension={{ width: 480, height: CHART_HEIGHT }}
      >
        <Body data={props.data} kind={props.kind} color={props.color} />
      </ResponsiveContainer>
    </div>
  );
}
