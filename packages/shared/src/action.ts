import { z } from "zod";

export const ACTION_KINDS = ["email", "discount", "alert"] as const;
export const ActionKind = z.enum(ACTION_KINDS);
export type ActionKind = z.infer<typeof ActionKind>;

export const ACTION_STATUSES = ["proposed", "approved", "rejected", "executed", "failed"] as const;
export const ActionStatus = z.enum(ACTION_STATUSES);
export type ActionStatus = z.infer<typeof ActionStatus>;

export const ACTION_EVENTS = [
  "proposed",
  "edited",
  "approved",
  "rejected",
  "executed",
  "failed",
] as const;
export const ActionEvent = z.enum(ACTION_EVENTS);
export type ActionEvent = z.infer<typeof ActionEvent>;

/** `agent`, `system`, or `human:<name>`. */
export const ActionActor = z.string().regex(/^(agent|system|human:[^\s].{0,63})$/);
export type ActionActor = z.infer<typeof ActionActor>;

export const EmailPayload = z.object({
  subject: z.string().trim().min(1).max(150),
  body: z.string().trim().min(1).max(5000),
  to_contact: z.string().email().max(254),
});
export type EmailPayload = z.infer<typeof EmailPayload>;

export const DiscountPayload = z.object({
  percent: z.number().int().min(1).max(100),
  months: z.number().int().min(1).max(36),
  code_prefix: z
    .string()
    .regex(/^[A-Z0-9]{2,12}$/)
    .optional(),
});
export type DiscountPayload = z.infer<typeof DiscountPayload>;

export const ALERT_SEVERITIES = ["low", "medium", "high"] as const;
export const AlertPayload = z.object({
  channel: z.string().regex(/^[a-z0-9_-]{1,40}$/),
  summary: z.string().trim().min(1).max(500),
  severity: z.enum(ALERT_SEVERITIES),
});
export type AlertPayload = z.infer<typeof AlertPayload>;

export const ACTION_PAYLOAD_SCHEMAS = {
  email: EmailPayload,
  discount: DiscountPayload,
  alert: AlertPayload,
} as const;

export interface ActionPayloadByKind {
  email: EmailPayload;
  discount: DiscountPayload;
  alert: AlertPayload;
}

/** Parses a payload against its kind's schema. Throws a ZodError on mismatch. */
export function parseActionPayload<K extends ActionKind>(
  kind: K,
  payload: unknown,
): ActionPayloadByKind[K] {
  return ACTION_PAYLOAD_SCHEMAS[kind].parse(payload) as ActionPayloadByKind[K];
}

export const ACTION_TRANSITIONS: Record<ActionStatus, readonly ActionStatus[]> = {
  proposed: ["approved", "rejected"],
  approved: ["executed", "failed"],
  rejected: [],
  executed: [],
  failed: [],
};

export function canTransition(from: ActionStatus, to: ActionStatus): boolean {
  return ACTION_TRANSITIONS[from].includes(to);
}

/** Statuses that count as an open action for the one-open-per-account-and-kind rule. */
export const OPEN_STATUSES = ["proposed", "approved"] as const satisfies readonly ActionStatus[];
