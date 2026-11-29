import type { Plan, Segment, SignalKey } from "@churn/shared/domain";

/**
 * The planted signals: the single documented table that drives the generator and that evals and
 * models are scored against (`account_truth`). Every effect size lives here; nothing else in the
 * generator hard-codes one.
 *
 * - `prevalence`: share of accounts that carry the signal (each account has at most one).
 *   `low_early_adoption` needs a signup in the window with 90+ days of history, so its actual
 *   share is lower than listed (the rest become plain accounts).
 * - `hazardMultiplier`: churn hazard relative to a plain account (BASE_MONTHLY_HAZARD).
 * - `effect`: the observable footprint, applied from the account's onset date (see core.ts):
 *   for churners the onset is shortly before the churn date, otherwise shortly before the
 *   reference date, so at-risk accounts that have not churned yet show the same pattern.
 *
 * The four ticket-theme signals have no billing or usage footprint here. They are exposed as
 * per-account flags (`AccountFlags.themes`) that the ticket generator (T09) turns into ticket
 * themes.
 */
export interface SignalSpec {
  prevalence: number;
  hazardMultiplier: number;
  description: string;
  effect: Record<string, number>;
}

export const SIGNALS: Record<SignalKey, SignalSpec> = {
  usage_decline: {
    prevalence: 0.049,
    hazardMultiplier: 10.0,
    description: "Weekly usage ramps down to a floor over the onset window.",
    effect: { onsetDaysMin: 50, onsetDaysMax: 110, rampDays: 70, floorFactor: 0.25 },
  },
  seat_contraction: {
    prevalence: 0.035,
    hazardMultiplier: 10.0,
    description: "One contraction movement removes a share of seats.",
    effect: {
      onsetDaysMin: 30,
      onsetDaysMax: 90,
      seatsCutMin: 0.3,
      seatsCutMax: 0.55,
      minSeats: 6,
    },
  },
  failed_payments: {
    prevalence: 0.035,
    hazardMultiplier: 10.0,
    description: "After onset, invoices fail often and stay failed more often than they recover.",
    effect: { onsetDaysMin: 40, onsetDaysMax: 100, failRate: 0.5, stayFailedShare: 0.6 },
  },
  low_early_adoption: {
    prevalence: 0.035,
    hazardMultiplier: 8.0,
    description: "First weeks of usage are low and never reach a normal level.",
    effect: { earlyWeeks: 8, earlyFactor: 0.35, laterFactor: 0.6 },
  },
  export_bug: {
    prevalence: 0.035,
    hazardMultiplier: 8.0,
    description: "Ticket flag: export failures. Consumed by T09.",
    effect: {},
  },
  pricing_objection: {
    prevalence: 0.028,
    hazardMultiplier: 8.0,
    description: "Ticket flag: pricing and renewal objections. Consumed by T09.",
    effect: {},
  },
  competitor_mention: {
    prevalence: 0.028,
    hazardMultiplier: 10.0,
    description: "Ticket flag: competitor comparisons. Consumed by T09.",
    effect: {},
  },
  champion_departure: {
    prevalence: 0.021,
    hazardMultiplier: 12.0,
    description: "Ticket flag: the internal champion left. Consumed by T09.",
    effect: {},
  },
};

/** Decoys: noisy but healthy power users. They look alarming on single metrics and churn at only 0.2x the base hazard. */
export const DECOY = {
  prevalence: 0.07,
  hazardMultiplier: 0.2,
  usageBoost: 1.5,
  weeklyNoiseMin: 0.45,
  weeklyNoiseMax: 1.6,
  paymentIssueRate: 0.15,
  paymentRecoverShare: 0.9,
  ticketVolumeMultiplier: 3,
} as const;

/**
 * Monthly logo-churn hazard of an account with no signal. T09 tuned this together with the signal
 * prevalences and hazard multipliers above so that the churn model targets hold on the default seed
 * while logo churn stays at 2-3% a month (a rarer, stronger signal separates the top decile better
 * than a common, weak one).
 */
export const BASE_MONTHLY_HAZARD = 0.0095;

/** Baseline per-account payment, billing and plan behaviour. */
export const BASELINE = {
  paymentIssueRate: 0.03,
  paymentRecoverShare: 0.7,
  monthlyExpansionRate: 0.02,
  monthlyContractionRate: 0.006,
  upgradeShare: 0.15,
  /** Share of accounts already live when the history window opens. */
  preExistingShare: 0.35,
} as const;

export const THEME_SIGNALS = [
  "export_bug",
  "pricing_objection",
  "competitor_mention",
  "champion_departure",
] as const satisfies readonly SignalKey[];

export const PRICE_PER_SEAT_CENTS: Record<Plan, number> = {
  starter: 1200,
  growth: 2400,
  scale: 4000,
};

export const SEGMENT_MIX: readonly (readonly [Segment, number])[] = [
  ["smb", 0.6],
  ["mid_market", 0.3],
  ["enterprise", 0.1],
];

export const SEGMENT_SEATS: Record<Segment, readonly [number, number]> = {
  smb: [4, 25],
  mid_market: [20, 120],
  enterprise: [100, 600],
};

export const SEGMENT_PLAN_MIX: Record<Segment, readonly (readonly [Plan, number])[]> = {
  smb: [
    ["starter", 0.7],
    ["growth", 0.3],
  ],
  mid_market: [
    ["starter", 0.15],
    ["growth", 0.65],
    ["scale", 0.2],
  ],
  enterprise: [
    ["growth", 0.2],
    ["scale", 0.8],
  ],
};
