import type { ActionKind } from "@churn/shared/action";
import { z } from "zod";

/** Decisions need a named human; `agent` and `system` can never approve, edit or reject. */
export const HumanActor = z.string().regex(/^human:[^\s].{0,63}$/);

export const ApproveRequest = z.object({ actor: HumanActor });
export const EditRequest = z.object({
  actor: HumanActor,
  payload: z.record(z.string(), z.unknown()),
  reason: z.string().trim().max(300).optional(),
});
export const RejectRequest = z.object({
  actor: HumanActor,
  reason: z.string().trim().min(1).max(300),
});
export const ProposeRequest = z.object({ accountId: z.number().int().positive() });

export const QUEUE_STATUSES = [
  "all",
  "proposed",
  "approved",
  "rejected",
  "executed",
  "failed",
] as const;
export const QueueStatus = z.enum(QUEUE_STATUSES);
export type QueueStatus = z.infer<typeof QueueStatus>;

/** Name sent with every decision from the UI (the demo has no auth). */
export const UI_ACTOR = "human:reviewer";

export interface ActionView {
  id: number;
  accountId: number;
  accountName: string;
  kind: ActionKind;
  status: string;
  payload: Record<string, unknown>;
  proposedBy: string;
  createdAt: string;
  decidedAt: string | null;
  executedAt: string | null;
}

export interface LogView {
  id: number;
  actionId: number;
  event: string;
  actor: string;
  reason: string | null;
  detail: Record<string, unknown> | null;
  at: string;
}

export interface ProposeOutcome {
  kind: ActionKind;
  rationale: string;
  status: "created" | "existing" | "refused";
  actionId?: number;
  message?: string;
}
