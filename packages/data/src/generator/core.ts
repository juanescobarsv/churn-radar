import type {
  Account,
  AccountTruth,
  MrrMovement,
  Payment,
  Subscription,
  UsageWeekly,
} from "@churn/db";
import type { Plan, Segment, SignalKey } from "@churn/shared/domain";
import { fromDay, mondayOnOrAfter, monthStartDay, toDay } from "./dates.js";
import { CSMS, INDUSTRIES, NAME_NOUNS, NAME_PREFIXES, NAME_SUFFIXES, REGIONS } from "./names.js";
import { createRng, type Rng } from "./rng.js";
import {
  BASELINE,
  BASE_MONTHLY_HAZARD,
  DECOY,
  PRICE_PER_SEAT_CENTS,
  SEGMENT_MIX,
  SEGMENT_PLAN_MIX,
  SEGMENT_SEATS,
  SIGNALS,
  THEME_SIGNALS,
} from "./signals.js";

export const GENERATOR_VERSION = "core-1";
export const DEFAULT_SEED = 20260930;
export const DEFAULT_REFERENCE_DATE = "2026-09-30";
export const DEFAULT_ACCOUNT_COUNT = 1500;
export const DEFAULT_HISTORY_MONTHS = 18;

export interface GenerateCoreOptions {
  seed: number;
  /** "Now" for the whole product (`dataset_meta.reference_date`), as YYYY-MM-DD. */
  referenceDate: string;
  accountCount?: number;
  months?: number;
}

/** Per-account flags that T09 turns into ticket content. */
export interface AccountFlags {
  accountId: number;
  themes: Record<(typeof THEME_SIGNALS)[number], boolean>;
  isDecoy: boolean;
  /** Decoys open many tickets without being at risk. */
  ticketVolumeMultiplier: number;
}

export interface CoreDataset {
  seed: number;
  referenceDate: string;
  generatorVersion: string;
  windowStart: string;
  accounts: Account[];
  subscriptions: Subscription[];
  mrrMovements: MrrMovement[];
  payments: Payment[];
  usageWeekly: UsageWeekly[];
  accountTruth: AccountTruth[];
  accountFlags: AccountFlags[];
}

type Op = { kind: "expand" } | { kind: "contract" } | { kind: "cut"; fraction: number };
interface PlannedEvent {
  day: number;
  op: Op;
}
interface State {
  day: number;
  seats: number;
  plan: Plan;
  mrr: number;
}

const NEXT_PLAN: Record<Plan, Plan> = { starter: "growth", growth: "scale", scale: "scale" };

function mrrFor(plan: Plan, seats: number): number {
  return PRICE_PER_SEAT_CENTS[plan] * seats;
}

function clampDay(day: number, min: number): number {
  return Math.max(day, min);
}

function drawSignal(rng: Rng, eligibleEarlyAdoption: boolean): SignalKey | "decoy" | "none" {
  const signalTotal = Object.values(SIGNALS).reduce((sum, s) => sum + s.prevalence, 0);
  const entries: (readonly [SignalKey | "decoy" | "none", number])[] = [
    ...(Object.entries(SIGNALS) as [SignalKey, (typeof SIGNALS)[SignalKey]][]).map(
      ([key, spec]) => [key, spec.prevalence] as const,
    ),
    ["decoy", DECOY.prevalence],
    ["none", 1 - signalTotal - DECOY.prevalence],
  ];
  const drawn = rng.weighted(entries);
  return drawn === "low_early_adoption" && !eligibleEarlyAdoption ? "none" : drawn;
}

/**
 * Generate everything except tickets. Pure and deterministic: a function of the options only.
 * No wall clock, no Math.random; randomness comes from independent seeded streams per account.
 */
export function generateCore(options: GenerateCoreOptions): CoreDataset {
  const { seed, referenceDate } = options;
  const accountCount = options.accountCount ?? DEFAULT_ACCOUNT_COUNT;
  const months = options.months ?? DEFAULT_HISTORY_MONTHS;
  const refDay = toDay(referenceDate);
  const windowStart = monthStartDay(refDay, -(months - 1));

  // Phase A: signup dates first, so ids are ordered by signup date (ties by draw index).
  const signups = Array.from({ length: accountCount }, (_, index) => {
    const rng = createRng(seed, "signup", index);
    const preExisting = rng.chance(BASELINE.preExistingShare);
    const monthOffset = preExisting ? -rng.int(1, 24) : rng.int(0, months - 2);
    const day = monthStartDay(windowStart, monthOffset) + rng.int(0, 27);
    return { index, day };
  }).sort((a, b) => a.day - b.day || a.index - b.index);

  const names = new Set<string>();
  const out: CoreDataset = {
    seed,
    referenceDate,
    generatorVersion: GENERATOR_VERSION,
    windowStart: fromDay(windowStart),
    accounts: [],
    subscriptions: [],
    mrrMovements: [],
    payments: [],
    usageWeekly: [],
    accountTruth: [],
    accountFlags: [],
  };

  signups.forEach((signup, rank) => {
    const id = rank + 1;
    const rng = createRng(seed, "account", id);
    const signupDay = signup.day;
    const inWindow = signupDay >= windowStart;

    // Identity.
    let name = `${rng.pick(NAME_PREFIXES)} ${rng.pick(NAME_NOUNS)} ${rng.pick(NAME_SUFFIXES)}`;
    if (names.has(name)) name = `${name} ${id}`;
    names.add(name);
    const segment: Segment = rng.weighted(SEGMENT_MIX);
    const startPlan: Plan = rng.weighted(SEGMENT_PLAN_MIX[segment]);

    // Signal, decoy and hazard.
    const eligibleEarly = inWindow && signupDay <= refDay - 90;
    const drawn = drawSignal(rng, eligibleEarly);
    const isDecoy = drawn === "decoy";
    const signal: SignalKey | null = drawn === "decoy" || drawn === "none" ? null : drawn;
    const hazard =
      BASE_MONTHLY_HAZARD *
      (signal ? SIGNALS[signal].hazardMultiplier : isDecoy ? DECOY.hazardMultiplier : 1);

    // Churn: monthly Bernoulli draws; never in the signup month, never after the reference date.
    let churnDay: number | null = null;
    for (let m = 0; m < months; m++) {
      const monthStart = monthStartDay(windowStart, m);
      if (monthStart <= signupDay) continue;
      if (rng.chance(hazard)) {
        const day = monthStart + rng.int(0, 27);
        if (day <= refDay && day > signupDay) churnDay = day;
        break;
      }
    }
    const endDay = churnDay ?? refDay;

    // Signal onset: before the churn date for churners, before the reference date otherwise.
    const spec = signal ? SIGNALS[signal] : null;
    const onsetMin = spec?.effect.onsetDaysMin ?? 0;
    const onsetMax = spec?.effect.onsetDaysMax ?? 0;
    const lead = churnDay === null ? rng.int(14, 70) : rng.int(onsetMin || 30, onsetMax || 90);
    const rawOnset = endDay - lead;
    const onset = clampDay(rawOnset, Math.max(signupDay + 14, windowStart));
    const hasOnset = onset < endDay;

    // Seats and plan timeline.
    const minSeats = signal === "seat_contraction" ? (spec?.effect.minSeats ?? 6) : 1;
    const [seatMin, seatMax] = SEGMENT_SEATS[segment];
    const startSeats = Math.max(minSeats, rng.int(seatMin, seatMax));
    const planned: PlannedEvent[] = [];
    const expandRate = BASELINE.monthlyExpansionRate * (isDecoy ? 2 : 1);
    for (let m = 0; m < months + 24; m++) {
      const monthStart = monthStartDay(windowStart, m - 24);
      const day = monthStart + rng.int(0, 27);
      if (day <= signupDay || day >= endDay || day < windowStart) continue;
      if (rng.chance(expandRate)) planned.push({ day, op: { kind: "expand" } });
      else if (rng.chance(BASELINE.monthlyContractionRate))
        planned.push({ day, op: { kind: "contract" } });
    }
    if (signal === "seat_contraction" && hasOnset && spec) {
      planned.push({
        day: onset,
        op: {
          kind: "cut",
          fraction: rng.range(spec.effect.seatsCutMin ?? 0.3, spec.effect.seatsCutMax ?? 0.55),
        },
      });
    }
    planned.sort((a, b) => a.day - b.day);

    const first: State = {
      day: signupDay,
      seats: startSeats,
      plan: startPlan,
      mrr: mrrFor(startPlan, startSeats),
    };
    const states: State[] = [first];
    const movements: { day: number; kind: MrrMovement["kind"]; delta: number; after: number }[] = [
      {
        day: inWindow ? signupDay : windowStart,
        kind: "new",
        delta: first.mrr,
        after: first.mrr,
      },
    ];
    for (const event of planned) {
      const prev = states.at(-1) ?? first;
      let seats = prev.seats;
      let plan = prev.plan;
      if (event.op.kind === "expand") {
        seats += Math.max(1, Math.round(seats * rng.range(0.1, 0.25)));
        if (rng.chance(BASELINE.upgradeShare)) plan = NEXT_PLAN[plan];
      } else if (event.op.kind === "contract") {
        if (seats <= 2) continue;
        seats -= Math.max(1, Math.round(seats * 0.1));
      } else {
        seats = Math.max(1, Math.round(seats * (1 - event.op.fraction)));
      }
      const mrr = mrrFor(plan, seats);
      if (mrr === prev.mrr) continue;
      states.push({ day: event.day, seats, plan, mrr });
      movements.push({
        day: event.day,
        kind: mrr > prev.mrr ? "expansion" : "contraction",
        delta: mrr - prev.mrr,
        after: mrr,
      });
    }
    const last = states.at(-1) ?? first;
    if (churnDay !== null) {
      movements.push({ day: churnDay, kind: "churn", delta: -last.mrr, after: 0 });
    }
    const stateAt = (day: number): State => {
      let current = first;
      for (const s of states) if (s.day <= day) current = s;
      return current;
    };

    // Rows: account, subscriptions, movements.
    out.accounts.push({
      id,
      name,
      segment,
      plan: last.plan,
      industry: rng.pick(INDUSTRIES),
      region: rng.pick(REGIONS),
      seats: last.seats,
      mrrCents: churnDay === null ? last.mrr : 0,
      signupDate: fromDay(signupDay),
      churnedAt: churnDay === null ? null : fromDay(churnDay),
      csm: rng.pick(CSMS),
    });
    states.forEach((s, i) => {
      const next = states[i + 1];
      out.subscriptions.push({
        id: out.subscriptions.length + 1,
        accountId: id,
        plan: s.plan,
        seats: s.seats,
        mrrCents: s.mrr,
        startedAt: fromDay(s.day),
        endedAt: next ? fromDay(next.day) : churnDay === null ? null : fromDay(churnDay),
      });
    });
    for (const m of movements) {
      out.mrrMovements.push({
        id: out.mrrMovements.length + 1,
        accountId: id,
        month: fromDay(monthStartDay(m.day)),
        kind: m.kind,
        deltaCents: m.delta,
        mrrAfterCents: m.after,
      });
    }

    // Payments: one invoice a month on the signup day-of-month, within [window, end].
    const payRng = createRng(seed, "payments", id);
    const dom = signupDay - monthStartDay(signupDay);
    const failing = signal === "failed_payments" && hasOnset;
    for (let m = -24; m < months; m++) {
      const due = monthStartDay(windowStart, m) + dom;
      if (due < signupDay || due < windowStart || due > endDay) continue;
      const issueRate =
        failing && due >= onset
          ? (spec?.effect.failRate ?? 0.5)
          : isDecoy
            ? DECOY.paymentIssueRate
            : BASELINE.paymentIssueRate;
      let status: Payment["status"] = "paid";
      let attempts = 1;
      if (payRng.chance(issueRate)) {
        const recoverShare =
          failing && due >= onset
            ? 1 - (spec?.effect.stayFailedShare ?? 0.6)
            : isDecoy
              ? DECOY.paymentRecoverShare
              : BASELINE.paymentRecoverShare;
        if (payRng.chance(recoverShare)) {
          status = "recovered";
          attempts = payRng.int(2, 3);
        } else {
          status = "failed";
          attempts = 3;
        }
      }
      out.payments.push({
        id: out.payments.length + 1,
        accountId: id,
        dueDate: fromDay(due),
        amountCents: stateAt(due).mrr,
        status,
        attempts,
      });
    }

    // Weekly usage: Mondays from the first full week after signup to the end date.
    const useRng = createRng(seed, "usage", id);
    const adoption = useRng.range(0.4, 0.8) * (isDecoy ? DECOY.usageBoost : 1);
    const declineStart = signal === "usage_decline" && hasOnset ? onset : null;
    for (let week = mondayOnOrAfter(Math.max(signupDay, windowStart)); week <= endDay; week += 7) {
      const seats = stateAt(week).seats;
      let factor = useRng.range(0.9, 1.1);
      if (isDecoy) factor *= useRng.range(DECOY.weeklyNoiseMin, DECOY.weeklyNoiseMax);
      if (declineStart !== null && week >= declineStart && spec) {
        const ramp = Math.min(1, (week - declineStart) / (spec.effect.rampDays ?? 70));
        factor *= 1 - ramp * (1 - (spec.effect.floorFactor ?? 0.25));
      }
      if (signal === "low_early_adoption" && spec) {
        const weeksIn = (week - signupDay) / 7;
        factor *=
          weeksIn < (spec.effect.earlyWeeks ?? 8)
            ? (spec.effect.earlyFactor ?? 0.35)
            : (spec.effect.laterFactor ?? 0.6);
      }
      const activeUsers = Math.max(1, Math.min(seats, Math.round(seats * adoption * factor)));
      const sessions = Math.round(activeUsers * useRng.range(3, 6));
      const keyActions = Math.round(sessions * useRng.range(2, 5));
      out.usageWeekly.push({
        accountId: id,
        weekStart: fromDay(week),
        activeUsers,
        sessions,
        keyActions,
        exports: Math.round(keyActions * 0.03 * useRng.range(0.5, 1.5)),
      });
    }

    // Ground truth and ticket flags.
    out.accountTruth.push({
      accountId: id,
      signal: signal ?? "none",
      strength: signal ? SIGNALS[signal].hazardMultiplier : 0,
      isDecoy,
    });
    out.accountFlags.push({
      accountId: id,
      themes: {
        export_bug: signal === "export_bug",
        pricing_objection: signal === "pricing_objection",
        competitor_mention: signal === "competitor_mention",
        champion_departure: signal === "champion_departure",
      },
      isDecoy,
      ticketVolumeMultiplier: isDecoy ? DECOY.ticketVolumeMultiplier : 1,
    });
  });

  return out;
}
