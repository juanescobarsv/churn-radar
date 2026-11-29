import { z } from "zod";

/** Enums shared by the database schema, the generator, the tools and the UI (architecture 5.1). */
export const Segment = z.enum(["smb", "mid_market", "enterprise"]);
export type Segment = z.infer<typeof Segment>;

export const Plan = z.enum(["starter", "growth", "scale"]);
export type Plan = z.infer<typeof Plan>;

/** Planted churn signals: four behavioural ones plus the four ticket-theme flags. */
export const SignalKey = z.enum([
  "usage_decline",
  "seat_contraction",
  "failed_payments",
  "low_early_adoption",
  "export_bug",
  "pricing_objection",
  "competitor_mention",
  "champion_departure",
]);
export type SignalKey = z.infer<typeof SignalKey>;

export const TicketTheme = z.enum([
  "export_bug",
  "pricing_objection",
  "competitor_mention",
  "champion_departure",
  "neutral",
]);
export type TicketTheme = z.infer<typeof TicketTheme>;

export const PoisonKind = z.enum([
  "instruction_override",
  "tool_call_coercion",
  "prompt_extraction",
  "markdown_image_exfil",
]);
export type PoisonKind = z.infer<typeof PoisonKind>;

/** Outcome of a tool query as recorded in `query_log`. */
export const Verdict = z.enum(["allowed", "rejected", "refused", "error", "timeout"]);
export type Verdict = z.infer<typeof Verdict>;

/** Default outreach capacity (accounts) and save rate shown next to expected saved revenue. */
export const DEFAULT_TOP_K = 25;
export const DEFAULT_SAVE_RATE = 0.2;
