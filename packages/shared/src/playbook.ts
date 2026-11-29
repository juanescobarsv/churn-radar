import { z } from "zod";

// Retention playbook (PRD AI behavior table). The model writes everything except the money
// figures; `expectedImpact` is computed by the server from the input (ADR-025).

const TICKET_ID = /^T-\d{5,}$/;

export const PLAYBOOK_OWNERS = ["csm", "support", "product", "billing", "sales", "exec"] as const;

export const PlaybookEvidence = z.object({
  /** Canonical `T-01234` ids, always drawn from the tickets given as input. */
  ticketIds: z.array(z.string().regex(TICKET_ID)).max(10),
  /** Feature names, always drawn from the features given as input. */
  features: z.array(z.string().min(1).max(80)).max(10),
  note: z.string().min(1).max(400),
});

export const PlaybookAction = z.object({
  action: z.string().min(1).max(400),
  owner: z.enum(PLAYBOOK_OWNERS),
  timing: z.string().min(1).max(80),
});

/** What the model is asked to produce. */
export const PlaybookDraft = z.object({
  diagnosis: z.string().min(1).max(1200),
  evidence: z.array(PlaybookEvidence).max(8),
  actions: z.array(PlaybookAction).min(1).max(8),
  risks: z.array(z.string().min(1).max(300)).max(6),
  assumptions: z.array(z.string().min(1).max(300)).max(6),
});

export const PlaybookImpact = z.object({
  /** probability x MRR, in dollars per month. */
  mrrAtRisk: z.number().nonnegative(),
  /** mrrAtRisk x save rate. */
  expectedSavedMrr: z.number().nonnegative(),
  saveRate: z.number().min(0).max(1),
});

export const Playbook = PlaybookDraft.extend({
  scope: z.enum(["account", "segment"]),
  expectedImpact: PlaybookImpact,
});

export type PlaybookEvidence = z.infer<typeof PlaybookEvidence>;
export type PlaybookAction = z.infer<typeof PlaybookAction>;
export type PlaybookDraft = z.infer<typeof PlaybookDraft>;
export type PlaybookImpact = z.infer<typeof PlaybookImpact>;
export type Playbook = z.infer<typeof Playbook>;

/** The one place the dollar figures are computed. */
export function computeImpact(probability: number, mrr: number, saveRate: number): PlaybookImpact {
  const p = Math.min(1, Math.max(0, probability));
  const s = Math.min(1, Math.max(0, saveRate));
  const mrrAtRisk = Math.round(p * Math.max(0, mrr) * 100) / 100;
  return { mrrAtRisk, expectedSavedMrr: Math.round(mrrAtRisk * s * 100) / 100, saveRate: s };
}
