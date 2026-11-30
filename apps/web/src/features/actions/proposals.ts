import type { ActionKind } from "@churn/shared/action";

/** One draft action with the reason a reviewer sees next to it. */
export interface ProposalDraft {
  kind: ActionKind;
  payload: Record<string, unknown>;
  rationale: string;
}

export interface AccountFacts {
  id: number;
  name: string;
  segment: "smb" | "mid_market" | "enterprise";
  mrrCents: number;
  csm: string;
  riskBand: "low" | "medium" | "high" | null;
}

/** Where drafts come from. T23 supplies a model-backed source; this file ships a fixed one. */
export interface ProposalSource {
  propose(account: AccountFacts): Promise<ProposalDraft[]>;
}

const DISCOUNT_PERCENT = { smb: 10, mid_market: 15, enterprise: 20 } as const;

const slug = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Fixed rules, no model: the same account always yields the same drafts, inside policy limits. */
export const stubProposalSource: ProposalSource = {
  async propose(a) {
    const risk = a.riskBand ?? "medium";
    return [
      {
        kind: "email",
        payload: {
          subject: `Checking in on ${a.name}`,
          body: `Hi,\n\nI am ${a.csm}, your customer success manager. I would like to hear how things are going and where we can help.\n\nBest,\n${a.csm}`,
          to_contact: `ops@${slug(a.name)}.example`,
        },
        rationale: "A personal check-in from the account's CSM.",
      },
      {
        kind: "discount",
        payload: { percent: DISCOUNT_PERCENT[a.segment], months: 3, code_prefix: "SAVE" },
        rationale: `Segment default for ${a.segment.replace("_", " ")}, three months.`,
      },
      {
        kind: "alert",
        payload: {
          channel: "cs-escalations",
          summary: `${a.name} is ${risk} risk. Review the account before the next renewal.`,
          severity: risk,
        },
        rationale: "Notify the success team.",
      },
    ];
  },
};
