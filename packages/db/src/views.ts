/**
 * Every relation the read-only role may query. This is also the SQL guard's relation allowlist
 * (docs/architecture.md section 5.2). The first four are created by migration 0001; the three
 * aggregates arrive with T11.
 */
export const ANALYTICS_VIEWS = [
  "accounts",
  "tickets",
  "usage_weekly",
  "payments",
  "account_scores",
  "mrr_monthly",
  "churn_monthly",
] as const;
export type AnalyticsView = (typeof ANALYTICS_VIEWS)[number];

/** The pass-through views created in T03 (no ground-truth columns). */
export const PASSTHROUGH_VIEWS = ["accounts", "tickets", "usage_weekly", "payments"] as const;

export const ANALYTICS_SCHEMA = "analytics";
