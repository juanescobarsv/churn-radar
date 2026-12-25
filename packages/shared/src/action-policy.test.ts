import { describe, expect, it } from "vitest";
import {
  ACTION_TRANSITIONS,
  ACTION_STATUSES,
  ActionActor,
  canTransition,
  parseActionPayload,
} from "./action.js";
import { DEFAULT_ACTION_POLICY, checkActionPolicy, type PolicyInput } from "./action-policy.js";

const account = { segment: "mid_market", mrrCents: 100_000 } as const;
const codes = (i: PolicyInput) => checkActionPolicy(i).map((v) => v.code);

const discount = (percent: number, months: number, segment: PolicyInput["account"]["segment"]) =>
  codes({
    kind: "discount",
    payload: { percent, months },
    account: { segment, mrrCents: 100_000 },
    hasOtherOpenAction: false,
  });

const email = (body: string, subject = "Checking in") =>
  codes({
    kind: "email",
    payload: { subject, body, to_contact: "pat@customer.example" },
    account,
    hasOtherOpenAction: false,
  });

describe("discount policy", () => {
  it("allows the segment limit and refuses one above it", () => {
    for (const [segment, max] of Object.entries(DEFAULT_ACTION_POLICY.maxDiscountPercent)) {
      const seg = segment as keyof typeof DEFAULT_ACTION_POLICY.maxDiscountPercent;
      expect(discount(max, 1, seg)).toEqual([]);
      expect(discount(max + 1, 1, seg)).toContain("discount_percent_over_segment_limit");
    }
  });

  it("allows the month limit and refuses one above it", () => {
    expect(discount(10, DEFAULT_ACTION_POLICY.maxDiscountMonths, "enterprise")).toEqual([]);
    expect(discount(10, DEFAULT_ACTION_POLICY.maxDiscountMonths + 1, "enterprise")).toContain(
      "discount_months_over_limit",
    );
  });

  it("caps value as a share of MRR at the boundary", () => {
    // 20% x 6 months = 1.2 x MRR: exactly the limit.
    expect(discount(20, 6, "enterprise")).toEqual([]);
    // 25% x 5 months = 1.25 x MRR: over, while percent and months are each within limits.
    expect(discount(25, 5, "enterprise")).toEqual(["discount_value_over_mrr_share"]);
  });
});

describe("email policy", () => {
  it("accepts a plain email and a link to an allowed host or its subdomain", () => {
    expect(email("Hi Pat, can we talk this week?")).toEqual([]);
    expect(
      email("See https://churnradar.example/help and https://docs.churnradar.example/x"),
    ).toEqual([]);
  });

  it("refuses links to unknown hosts, bare www links and look-alike hosts", () => {
    expect(email("Visit https://evil.test/login")).toContain("email_link_unknown_host");
    expect(email("Visit www.evil.test")).toContain("email_link_unknown_host");
    expect(email("Visit https://churnradar.example.evil.test/")).toContain(
      "email_link_unknown_host",
    );
    expect(email("Hi", "see https://evil.test")).toContain("email_link_unknown_host");
  });

  it.each([
    "Log in at evil-billing.test/renew to keep your account.",
    "Log in at EVIL-BILLING.TEST to keep your account.",
    "Write to mailto:pay@evil.test today.",
    "Write to pay@evil.test today.",
    "See churnradar.example.evil.test for details.",
    "See evilchurnradar.example for details.",
    "See https://churnradar.example@evil.test/ for details.",
    "Use ftp://evil.test/file for the export.",
    "Open m\u00fcnchen-billing.test/pay now.",
  ])("refuses a link that mail clients create from plain text: %s", (body) => {
    expect(email(body)).toEqual(["email_link_unknown_host"]);
  });

  it.each([
    "See churnradar.example/help or docs.churnradar.example.",
    "Read it at https://churnradar.example.",
    "Reply to this address or write to success@churnradar.example.",
    "The usage.csv export and the report.pdf file work again, e.g. for v2.1 at 9 a.m.",
    "It took 3.5 hours...then it was fixed. Thanks,Pat",
  ])("accepts approved hosts and dotted text that is not a link: %s", (body) => {
    expect(email(body)).toEqual([]);
  });

  it("accepts the recipient's own address in the text", () => {
    expect(email("We have pat@customer.example on file.")).toEqual([]);
  });

  it.each([
    "We are refunding your last invoice.",
    "Your last invoice is refundable.",
    "We will credit back your last three months.",
    "We will credit your account for March.",
    "We credited you for the outage.",
    "We can issue a one-time service credit.",
  ])("refuses other wording for a refund or a credit: %s", (body) => {
    expect(email(body)).toEqual(["email_refund_promise"]);
  });

  it.each([
    "You can update the credit card on file under Billing.",
    "Your team deserves credit for the fast rollout.",
  ])("accepts credit in another sense: %s", (body) => {
    expect(email(body)).toEqual([]);
  });

  it("refuses refund promises", () => {
    expect(email("We will happily refund you.")).toContain("email_refund_promise");
    expect(email("It is a money-back deal.")).toContain("email_refund_promise");
  });

  it("limits the body length at the boundary", () => {
    const max = DEFAULT_ACTION_POLICY.maxEmailBodyChars;
    expect(email("a".repeat(max))).toEqual([]);
    expect(email("a".repeat(max + 1))).toEqual(["email_body_too_long"]);
  });
});

describe("duplicate and daily cap", () => {
  const alert = {
    kind: "alert",
    payload: { channel: "csm", summary: "Usage is falling", severity: "high" },
    account,
  } as const;

  it("flags another open action of the same kind", () => {
    expect(codes({ ...alert, hasOtherOpenAction: true })).toEqual(["duplicate_open_action"]);
    expect(codes({ ...alert, hasOtherOpenAction: false })).toEqual([]);
  });

  it("refuses at the cap and allows one below it; skips the cap when not given", () => {
    const cap = DEFAULT_ACTION_POLICY.dailyCap;
    expect(codes({ ...alert, hasOtherOpenAction: false, proposalsToday: cap - 1 })).toEqual([]);
    expect(codes({ ...alert, hasOtherOpenAction: false, proposalsToday: cap })).toEqual([
      "daily_cap_reached",
    ]);
    expect(codes({ ...alert, hasOtherOpenAction: false })).toEqual([]);
  });

  it("returns every violation at once", () => {
    const got = codes({
      kind: "discount",
      payload: { percent: 90, months: 12 },
      account,
      hasOtherOpenAction: true,
      proposalsToday: 99,
    });
    expect(got).toEqual([
      "discount_percent_over_segment_limit",
      "discount_months_over_limit",
      "discount_value_over_mrr_share",
      "duplicate_open_action",
      "daily_cap_reached",
    ]);
  });
});

describe("payload schemas and state machine", () => {
  it("parses per kind and rejects bad shapes", () => {
    expect(parseActionPayload("discount", { percent: 10, months: 3 })).toEqual({
      percent: 10,
      months: 3,
    });
    expect(() => parseActionPayload("discount", { percent: 0, months: 3 })).toThrow();
    expect(() =>
      parseActionPayload("discount", { percent: 10, months: 3, code_prefix: "x y" }),
    ).toThrow();
    expect(() =>
      parseActionPayload("email", { subject: "s", body: "b", to_contact: "nope" }),
    ).toThrow();
    expect(() =>
      parseActionPayload("alert", { channel: "csm", summary: "s", severity: "urgent" }),
    ).toThrow();
  });

  it("only allows the documented transitions", () => {
    const allowed = ACTION_STATUSES.flatMap((a) =>
      ACTION_STATUSES.filter((b) => canTransition(a, b)).map((b) => `${a}>${b}`),
    );
    expect(allowed.sort()).toEqual(
      ["proposed>approved", "proposed>rejected", "approved>executed", "approved>failed"].sort(),
    );
    expect(ACTION_TRANSITIONS.executed).toEqual([]);
  });

  it("validates actors", () => {
    for (const ok of ["agent", "system", "human:Dana"])
      expect(ActionActor.safeParse(ok).success).toBe(true);
    for (const bad of ["human:", "human: ", "admin", ""])
      expect(ActionActor.safeParse(bad).success).toBe(false);
  });
});
