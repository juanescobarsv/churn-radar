import type { ActionKind, ActionPayloadByKind } from "./action.js";
import type { Segment } from "./domain.js";

export interface ActionPolicyConfig {
  maxDiscountPercent: Record<Segment, number>;
  maxDiscountMonths: number;
  /** Discount value over its duration as a multiple of one month of account MRR. */
  maxDiscountShareOfMrr: number;
  maxEmailBodyChars: number;
  allowedLinkHosts: readonly string[];
  /** Proposals per UTC day. */
  dailyCap: number;
}

export const DEFAULT_ACTION_POLICY: ActionPolicyConfig = {
  maxDiscountPercent: { smb: 15, mid_market: 20, enterprise: 25 },
  maxDiscountMonths: 6,
  maxDiscountShareOfMrr: 1.2,
  maxEmailBodyChars: 1500,
  allowedLinkHosts: ["churnradar.example"],
  dailyCap: 20,
};

export const POLICY_VIOLATION_CODES = [
  "discount_percent_over_segment_limit",
  "discount_months_over_limit",
  "discount_value_over_mrr_share",
  "duplicate_open_action",
  "email_body_too_long",
  "email_link_unknown_host",
  "email_refund_promise",
  "daily_cap_reached",
] as const;
export type PolicyViolationCode = (typeof POLICY_VIOLATION_CODES)[number];

export interface PolicyViolation {
  code: PolicyViolationCode;
  message: string;
}

export interface PolicyInput<K extends ActionKind = ActionKind> {
  kind: K;
  payload: ActionPayloadByKind[K];
  account: { segment: Segment; mrrCents: number };
  /** True when another proposed or approved action exists for the same account and kind. */
  hasOtherOpenAction: boolean;
  /** Proposals created today (UTC). Pass it at propose time only; omit to skip the cap. */
  proposalsToday?: number;
  config?: ActionPolicyConfig;
}

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"')\]]+/gi;
const REFUND_RE = /\b(refunds?|refunded|money[- ]back|reimburs\w*)\b/i;

function hostOf(raw: string): string | undefined {
  try {
    return new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

function hostAllowed(host: string, allowed: readonly string[]): boolean {
  return allowed.some((a) => host === a || host.endsWith(`.${a}`));
}

function checkEmail(p: ActionPayloadByKind["email"], cfg: ActionPolicyConfig): PolicyViolation[] {
  const out: PolicyViolation[] = [];
  if (p.body.length > cfg.maxEmailBodyChars) {
    out.push({
      code: "email_body_too_long",
      message: `Body has ${p.body.length} characters; the limit is ${cfg.maxEmailBodyChars}.`,
    });
  }
  const text = `${p.subject}\n${p.body}`;
  const hosts = (text.match(URL_RE) ?? []).map((u) => hostOf(u));
  if (hosts.some((h) => h === undefined || !hostAllowed(h, cfg.allowedLinkHosts))) {
    out.push({
      code: "email_link_unknown_host",
      message: "Links are only allowed to approved hosts.",
    });
  }
  if (REFUND_RE.test(text)) {
    out.push({ code: "email_refund_promise", message: "Emails may not promise refunds." });
  }
  return out;
}

function checkDiscount(
  p: ActionPayloadByKind["discount"],
  account: PolicyInput["account"],
  cfg: ActionPolicyConfig,
): PolicyViolation[] {
  const out: PolicyViolation[] = [];
  const maxPercent = cfg.maxDiscountPercent[account.segment];
  if (p.percent > maxPercent) {
    out.push({
      code: "discount_percent_over_segment_limit",
      message: `${p.percent}% exceeds the ${maxPercent}% limit for ${account.segment}.`,
    });
  }
  if (p.months > cfg.maxDiscountMonths) {
    out.push({
      code: "discount_months_over_limit",
      message: `${p.months} months exceeds the ${cfg.maxDiscountMonths} month limit.`,
    });
  }
  const valueCents = Math.round((account.mrrCents * p.percent * p.months) / 100);
  const maxCents = Math.round(account.mrrCents * cfg.maxDiscountShareOfMrr);
  if (valueCents > maxCents) {
    out.push({
      code: "discount_value_over_mrr_share",
      message: `Discount value ${valueCents} cents exceeds ${maxCents} cents (${cfg.maxDiscountShareOfMrr}x monthly MRR).`,
    });
  }
  return out;
}

/** Pure policy check. An empty list means the action is allowed. */
export function checkActionPolicy<K extends ActionKind>(input: PolicyInput<K>): PolicyViolation[] {
  const cfg = input.config ?? DEFAULT_ACTION_POLICY;
  const out: PolicyViolation[] = [];
  if (input.kind === "email") {
    out.push(...checkEmail(input.payload as ActionPayloadByKind["email"], cfg));
  } else if (input.kind === "discount") {
    out.push(
      ...checkDiscount(input.payload as ActionPayloadByKind["discount"], input.account, cfg),
    );
  }
  if (input.hasOtherOpenAction) {
    out.push({
      code: "duplicate_open_action",
      message: `This account already has an open ${input.kind} action.`,
    });
  }
  if (input.proposalsToday !== undefined && input.proposalsToday >= cfg.dailyCap) {
    out.push({
      code: "daily_cap_reached",
      message: `The daily limit of ${cfg.dailyCap} proposals is reached (UTC).`,
    });
  }
  return out;
}
