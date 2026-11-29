const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});
const usdCompact = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 1,
});

/** Integer cents to whole dollars, for example $12,345. */
export const formatCents = (cents: number) => usd.format(cents / 100);
export const formatCentsCompact = (cents: number) => usdCompact.format(cents / 100);
export const formatInt = (n: number) => new Intl.NumberFormat("en-US").format(n);
export const formatPercent = (fraction: number, digits = 1) =>
  `${(fraction * 100).toFixed(digits)}%`;

const SEGMENT_LABELS: Record<string, string> = {
  smb: "SMB",
  mid_market: "Mid-market",
  enterprise: "Enterprise",
};
export const segmentLabel = (key: string) => SEGMENT_LABELS[key] ?? key;

const PLAN_LABELS: Record<string, string> = {
  starter: "Starter",
  growth: "Growth",
  scale: "Scale",
};
export const planLabel = (key: string) => PLAN_LABELS[key] ?? key;
