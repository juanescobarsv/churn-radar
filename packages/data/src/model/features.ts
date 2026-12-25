import { tagTicket } from "./tagger.js";
import {
  LABEL_WINDOW_DAYS,
  type Features,
  type ModelDataset,
  type Snapshot,
  type TaggedTheme,
} from "./types.js";

const TAGGED: TaggedTheme[] = [
  "export_bug",
  "pricing_objection",
  "competitor_mention",
  "champion_departure",
];

export const FEATURE_NAMES = [
  "usage_trend",
  "seat_change",
  "failed_payments_90d",
  "early_adoption",
  "has_early_window",
  "tenure_days",
  ...TAGGED.map((t) => `tickets_${t}_90d`),
];

export const dayNum = (date: string): number =>
  Date.parse(`${date.slice(0, 10)}T00:00:00Z`) / 86_400_000;
export const addDays = (date: string, days: number): string =>
  new Date((dayNum(date) + days) * 86_400_000).toISOString().slice(0, 10);

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

function groupBy<T extends { accountId: number }>(rows: T[]): Map<number, T[]> {
  const m = new Map<number, T[]>();
  for (const r of rows) {
    const list = m.get(r.accountId);
    if (list) list.push(r);
    else m.set(r.accountId, [r]);
  }
  return m;
}

/**
 * Point-in-time snapshots: one per account that is active on each snapshot date. Only rows dated
 * on or before the snapshot are read (weeks count only once complete); `churnedAt` feeds the label and
 * the active check, never a feature.
 */
export function buildSnapshots(dataset: ModelDataset, snapshotDates: string[]): Snapshot[] {
  const subs = groupBy(dataset.subscriptions);
  const pays = groupBy(dataset.payments);
  const usage = groupBy(dataset.usageWeekly);
  const tickets = groupBy(
    dataset.tickets.map((t) => ({
      accountId: t.accountId,
      theme: tagTicket(t.subject, t.body),
      day: dayNum(t.createdAt),
    })),
  );
  const ref = dayNum(dataset.referenceDate);
  const accounts = [...dataset.accounts].sort((a, b) => a.id - b.id);
  const out: Snapshot[] = [];

  for (const snapshotDate of [...snapshotDates].sort()) {
    const snap = dayNum(snapshotDate);
    for (const acct of accounts) {
      const signup = dayNum(acct.signupDate);
      const churn = acct.churnedAt ? dayNum(acct.churnedAt) : null;
      if (signup > snap || (churn !== null && churn <= snap)) continue;

      // Complete weeks only: the week [start, start + 7) must end on or before the snapshot.
      const weeks = (usage.get(acct.id) ?? [])
        .map((u) => ({ start: dayNum(u.weekStart), v: u.keyActions }))
        .filter((u) => u.start + 7 <= snap);
      const between = (from: number, to: number) =>
        weeks.filter((w) => w.start + 7 > snap - to && w.start + 7 <= snap - from).map((w) => w.v);
      const recent = mean(between(0, 28));
      const prior = mean(between(28, 56));

      const seatsAt = (day: number) =>
        (subs.get(acct.id) ?? []).find(
          (x) => dayNum(x.startedAt) <= day && (x.endedAt === null || dayNum(x.endedAt) > day),
        )?.seats;
      const seatsNow = seatsAt(snap);
      const seatsAtSignup = seatsAt(signup) ?? seatsNow ?? 1;
      const seatsBefore = seatsAt(snap - 90) ?? seatsNow;

      // A payment that is not "paid" had a failed first attempt on its due date, which is known at
      // the snapshot. The final status (failed vs recovered, possibly after it) is never used.
      const failed = (pays.get(acct.id) ?? []).filter((p) => {
        const d = dayNum(p.dueDate);
        return p.status !== "paid" && d <= snap && d > snap - 90;
      }).length;

      const early = weeks
        .filter((w) => w.start >= signup && w.start + 7 <= signup + 28)
        .map((w) => w.v);
      const recentTickets = (tickets.get(acct.id) ?? []).filter(
        (t) => t.day <= snap && t.day > snap - 90,
      );

      const features: Features = {
        usage_trend: prior > 0 ? (recent - prior) / prior : recent > 0 ? 1 : 0,
        seat_change: seatsNow && seatsBefore ? seatsNow / seatsBefore - 1 : 0,
        failed_payments_90d: failed,
        // Per seat, so a small healthy account does not look worse than a large struggling one.
        early_adoption: mean(early) / seatsAtSignup,
        has_early_window: early.length > 0 ? 1 : 0,
        tenure_days: snap - signup,
      };
      for (const t of TAGGED) {
        features[`tickets_${t}_90d`] = recentTickets.filter((x) => x.theme === t).length;
      }

      const complete = snap + LABEL_WINDOW_DAYS <= ref;
      out.push({
        accountId: acct.id,
        snapshotDate,
        features,
        label: complete ? churn !== null && churn <= snap + LABEL_WINDOW_DAYS : null,
      });
    }
  }
  return out;
}

/**
 * Accounts that signed up before the usage history starts, or a few days ago, have no early weeks.
 * Zero would read as "no adoption at all", so they get the mean of the training rows that do have
 * them; `has_early_window` keeps the two groups apart.
 */
export function imputeEarlyAdoption(split: SplitResult): SplitResult {
  const seen = split.train.filter((s) => s.features.has_early_window === 1);
  const fill = mean(seen.map((s) => s.features.early_adoption ?? 0));
  const apply = (rows: Snapshot[]) =>
    rows.map((s) =>
      s.features.has_early_window === 1
        ? s
        : { ...s, features: { ...s.features, early_adoption: fill } },
    );
  return {
    train: apply(split.train),
    holdout: apply(split.holdout),
    current: apply(split.current),
    gap: apply(split.gap),
  };
}

export interface SplitResult {
  train: Snapshot[];
  holdout: Snapshot[];
  current: Snapshot[];
  /** Labelled snapshots dropped because they sit inside the gap before the holdout. */
  gap: Snapshot[];
}

/**
 * Time-based split: the last `holdoutDates` labelled snapshot dates are the holdout; training uses
 * only snapshots at least 60 days before the first holdout date, so label windows never overlap.
 */
export function splitSnapshots(snapshots: Snapshot[], holdoutDates = 2): SplitResult {
  const dates = [
    ...new Set(snapshots.filter((s) => s.label !== null).map((s) => s.snapshotDate)),
  ].sort();
  const firstHoldout = dates[Math.max(dates.length - holdoutDates, 0)];
  const r: SplitResult = { train: [], holdout: [], current: [], gap: [] };
  for (const s of snapshots) {
    if (s.label === null) r.current.push(s);
    else if (firstHoldout === undefined) r.train.push(s);
    else if (s.snapshotDate >= firstHoldout) r.holdout.push(s);
    else if (dayNum(firstHoldout) - dayNum(s.snapshotDate) >= LABEL_WINDOW_DAYS) r.train.push(s);
    else r.gap.push(s);
  }
  if (r.train.length === 0) {
    throw new Error(
      "splitSnapshots: empty training set (need labelled snapshots 60+ days before the holdout)",
    );
  }
  return r;
}
