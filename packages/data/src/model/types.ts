import type { TicketTheme } from "@churn/shared/domain";

/**
 * The slice of the dataset the model code reads. Dates are `YYYY-MM-DD` strings (ticket
 * timestamps may be full ISO strings). Structural, so the generator's output and DB rows both fit.
 * `ticket_truth` is deliberately absent: ticket themes come from the text tagger.
 */
export interface ModelDataset {
  /** Last day of data; a snapshot is labelled only if its 60-day window ends on or before it. */
  referenceDate: string;
  accounts: { id: number; signupDate: string; churnedAt: string | null }[];
  subscriptions: { accountId: number; seats: number; startedAt: string; endedAt: string | null }[];
  payments: { accountId: number; dueDate: string; status: "paid" | "failed" | "recovered" }[];
  usageWeekly: { accountId: number; weekStart: string; keyActions: number }[];
  tickets: { accountId: number; createdAt: string; subject: string; body: string }[];
}

export type Features = Record<string, number>;
export type SnapshotSplit = "train" | "holdout" | "current";

export interface Snapshot {
  accountId: number;
  snapshotDate: string;
  features: Features;
  /** Churned within 60 days after the snapshot; null when the window is incomplete. */
  label: boolean | null;
}

export type TaggedTheme = Exclude<TicketTheme, "neutral">;
export const LABEL_WINDOW_DAYS = 60;
