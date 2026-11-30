import type { Tone } from "@/components/ui";

export const KIND_LABEL: Record<string, string> = {
  email: "Email",
  discount: "Discount",
  alert: "Alert",
};

export const STATUS_TONE: Record<string, Tone> = {
  proposed: "accent",
  approved: "warning",
  executed: "good",
  rejected: "neutral",
  failed: "critical",
};

export const STATUS_LABEL: Record<string, string> = {
  proposed: "Awaiting review",
  approved: "Approved",
  executed: "Executed",
  rejected: "Rejected",
  failed: "Failed",
};

const FIELD_LABEL: Record<string, string> = {
  subject: "Subject",
  body: "Body",
  to_contact: "To",
  percent: "Percent off",
  months: "Months",
  code_prefix: "Code prefix",
  channel: "Channel",
  summary: "Summary",
  severity: "Severity",
};

export const fieldLabel = (k: string): string => FIELD_LABEL[k] ?? k;

export function formatWhen(iso: string | null): string {
  if (!iso) return "";
  return iso.slice(0, 16).replace("T", " ") + " UTC";
}
