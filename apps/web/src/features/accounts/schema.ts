import { Segment } from "@churn/shared/domain";
import { z } from "zod";

/** Default save-rate assumption shown next to the expected impact. */
export const DEFAULT_SAVE_RATE = 0.2;
/** Server deadline of `/api/playbook`; the client aborts a little after it. */
export const PLAYBOOK_DEADLINE_MS = 45_000;
export const CLIENT_ABORT_MS = PLAYBOOK_DEADLINE_MS + 5_000;

const MAX_INT4 = 2_147_483_647;
const SaveRate = z.number().min(0).max(1).default(DEFAULT_SAVE_RATE);
/** Answer from the recorded fixtures even when a live provider is configured. */
const UseRecorded = z.boolean().default(false);

/** Body of `POST /api/playbook`. `evidence_summary` is the explicit cited-summary action. */
export const PlaybookRequest = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("playbook"),
    scope: z.discriminatedUnion("type", [
      z.object({ type: z.literal("account"), id: z.number().int().min(1).max(MAX_INT4) }),
      z.object({ type: z.literal("segment"), key: Segment }),
    ]),
    saveRate: SaveRate,
    useRecorded: UseRecorded,
  }),
  z.object({
    kind: z.literal("evidence_summary"),
    accountId: z.number().int().min(1).max(MAX_INT4),
    useRecorded: UseRecorded,
  }),
]);
export type PlaybookRequest = z.infer<typeof PlaybookRequest>;
export type PlaybookRequestInput = z.input<typeof PlaybookRequest>;

/** Evidence tickets as listed on the page and in the first stream section. */
export const EvidenceTicket = z.object({
  id: z.string().regex(/^T-\d{5,}$/),
  subject: z.string(),
  /** Which retriever found it; absent when the list did not come from one search. */
  vector: z.boolean().optional(),
  fts: z.boolean().optional(),
});
export type EvidenceTicket = z.infer<typeof EvidenceTicket>;

/** Typed errors that offer the recorded answer when one exists. */
export const RECORDED_FALLBACK_CODES = [
  "cli_missing",
  "cli_timeout",
  "cli_exit",
  "invalid_output",
  "budget_exhausted",
] as const;
