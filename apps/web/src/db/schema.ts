import { date, numeric, pgTable } from "drizzle-orm/pg-core";

// Stage B replaces this with the full data model (docs/architecture.md).
// Daily spend counter for model calls (factory default budget guard).
export const dailyBudget = pgTable("daily_budget", {
  day: date("day").primaryKey(),
  spentUsd: numeric("spent_usd", { precision: 10, scale: 4 }).notNull().default("0"),
});
