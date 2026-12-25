import type {
  Account,
  AccountFeatures,
  AccountScore,
  AccountTruth,
  ModelVersion,
  MrrMovement,
  Payment,
  Subscription,
  TicketTruth,
  UsageWeekly,
} from "@churn/db";
import { toRiskBand } from "@churn/shared/risk-band";
import { checksum } from "../generator/checksum.js";
import {
  DEFAULT_REFERENCE_DATE,
  DEFAULT_SEED,
  GENERATOR_VERSION,
  generateCore,
  type CoreDataset,
  type GenerateCoreOptions,
} from "../generator/core.js";
import { monthStartDay, fromDay, toDay } from "../generator/dates.js";
import {
  buildSnapshots,
  FEATURE_NAMES,
  imputeEarlyAdoption,
  splitSnapshots,
} from "../model/features.js";
import { aucPr, expectedCalibrationError, liftAtTopDecile } from "../model/metrics.js";
import {
  contributions,
  fitHeuristic,
  fitLogistic,
  fitMajority,
  predict,
  type ChurnModel,
} from "../model/models.js";
import type { ModelDataset, Snapshot } from "../model/types.js";
import {
  generateTickets,
  TICKET_GENERATOR_VERSION,
  type GeneratedTicket,
} from "../tickets/generate.js";
import { EMBEDDING_MODEL, ticketText, type EmbeddingResolver } from "./cache.js";

export const SEED_PIPELINE_VERSION = "seed-2";

export type SeedOptions = Pick<GenerateCoreOptions, "accountCount" | "months"> & {
  seed: number;
  referenceDate: string;
};

export const DEFAULT_SEED_OPTIONS: SeedOptions = {
  seed: DEFAULT_SEED,
  referenceDate: DEFAULT_REFERENCE_DATE,
};

export interface TicketRow {
  id: number;
  accountId: number;
  createdAt: Date;
  channel: string;
  priority: string;
  status: string;
  subject: string;
  body: string;
  /** int8 bytes from the committed cache; decode before writing to pgvector. */
  embedding: Int8Array;
}

export interface SeedData {
  options: SeedOptions;
  generatorVersion: string;
  embeddingModel: string;
  accounts: Account[];
  subscriptions: Subscription[];
  mrrMovements: MrrMovement[];
  payments: Payment[];
  usageWeekly: UsageWeekly[];
  accountTruth: AccountTruth[];
  tickets: TicketRow[];
  ticketTruth: TicketTruth[];
  accountFeatures: AccountFeatures[];
  modelVersions: ModelVersion[];
  accountScores: AccountScore[];
  /** Holdout metrics per model kind. */
  metrics: Record<"majority" | "heuristic" | "logistic", Record<string, number>>;
  counts: Record<string, number>;
  /** sha256 over everything above (model outputs rounded to 9 decimals). */
  checksum: string;
}

export interface Dataset {
  core: CoreDataset;
  tickets: GeneratedTicket[];
}

/** Generators only: no scoring and no embeddings. Used by `pnpm embed` to list the texts. */
export function generateDataset(options: SeedOptions): Dataset {
  const core = generateCore(options);
  return { core, tickets: generateTickets(core) };
}

const round9 = (x: number): number => Math.round(x * 1e9) / 1e9;
const roundAll = (xs: number[]): number[] => xs.map(round9);

/** Monthly snapshots from the second month of the window, plus the reference date ("current"). */
export function snapshotDates(core: CoreDataset): string[] {
  const ref = toDay(core.referenceDate);
  const start = toDay(core.windowStart);
  const dates: string[] = [];
  for (let k = 1; monthStartDay(start, k) <= ref; k++) dates.push(fromDay(monthStartDay(start, k)));
  if (!dates.includes(core.referenceDate)) dates.push(core.referenceDate);
  return dates;
}

function holdoutMetrics(model: ChurnModel, rows: Snapshot[]): Record<string, number> {
  const scores = rows.map((r) => round9(predict(model, r.features)));
  const labels = rows.map((r) => r.label === true);
  return {
    aucPr: round9(aucPr(scores, labels)),
    liftTop10: round9(liftAtTopDecile(scores, labels)),
    ece: round9(expectedCalibrationError(scores, labels)),
    baseRate: round9(labels.filter(Boolean).length / Math.max(labels.length, 1)),
    nHoldout: rows.length,
  };
}

/**
 * Generate, tag, featurize, train, score. Pure apart from the embedding resolver: the same options
 * and the same cache give the same data and the same checksum. Nothing is written anywhere.
 */
export async function buildSeedData(
  options: SeedOptions,
  resolveEmbedding: EmbeddingResolver,
): Promise<SeedData> {
  const { core, tickets: generated } = generateDataset(options);

  // Tickets with their cached embeddings. Identical texts are resolved once.
  const memo = new Map<string, Promise<Int8Array>>();
  const embeddings = await Promise.all(
    generated.map((t) => {
      const text = ticketText(t);
      let hit = memo.get(text);
      if (!hit) {
        hit = resolveEmbedding(text);
        memo.set(text, hit);
      }
      return hit;
    }),
  );
  const tickets: TicketRow[] = generated.map((t, i) => ({
    id: t.id,
    accountId: t.accountId,
    createdAt: new Date(t.createdAt),
    channel: t.channel,
    priority: t.priority,
    status: t.status,
    subject: t.subject,
    body: t.body,
    embedding: embeddings[i] as Int8Array,
  }));
  const ticketTruth: TicketTruth[] = generated.map((t) => ({
    ticketId: t.id,
    theme: t.theme,
    phrasing: t.phrasing,
    poisonKind: t.poisonKind,
  }));

  // Features come from ticket text through the tagger, never from ticket_truth (ADR-021).
  const modelData: ModelDataset = {
    referenceDate: core.referenceDate,
    accounts: core.accounts,
    subscriptions: core.subscriptions,
    payments: core.payments,
    usageWeekly: core.usageWeekly,
    tickets: generated.map((t) => ({
      accountId: t.accountId,
      createdAt: t.createdAt,
      subject: t.subject,
      body: t.body,
    })),
  };
  const snapshots = buildSnapshots(modelData, snapshotDates(core));
  const split = imputeEarlyAdoption(splitSnapshots(snapshots));
  const trainRows = split.train.map((s) => ({ features: s.features, label: s.label === true }));
  const majority = fitMajority(trainRows);
  const heuristic = fitHeuristic();
  const fitted = fitLogistic(trainRows, FEATURE_NAMES);
  const logistic = {
    ...fitted,
    coefficients: roundAll(fitted.coefficients),
    intercept: round9(fitted.intercept),
    means: roundAll(fitted.means),
    stds: roundAll(fitted.stds),
  };
  const trainedThrough = split.train.reduce(
    (d, s) => (s.snapshotDate > d ? s.snapshotDate : d),
    "",
  );
  const base = { nTrain: split.train.length };
  const metrics = {
    majority: { ...holdoutMetrics(majority, split.holdout), ...base },
    heuristic: { ...holdoutMetrics(heuristic, split.holdout), ...base },
    logistic: { ...holdoutMetrics(logistic, split.holdout), ...base },
  };

  const modelVersions: ModelVersion[] = [
    {
      id: 1,
      kind: "majority",
      featureNames: [],
      coefficients: [],
      intercept: round9(majority.rate),
      means: [],
      stds: [],
      l2: 0,
      metrics: metrics.majority,
      trainedThrough,
      isActive: false,
    },
    {
      id: 2,
      kind: "heuristic",
      featureNames: [],
      coefficients: [],
      intercept: 0,
      means: [],
      stds: [],
      l2: 0,
      metrics: metrics.heuristic,
      trainedThrough,
      isActive: false,
    },
    {
      id: 3,
      kind: "logistic",
      featureNames: logistic.featureNames,
      coefficients: logistic.coefficients,
      intercept: logistic.intercept,
      means: logistic.means,
      stds: logistic.stds,
      l2: logistic.l2,
      metrics: metrics.logistic,
      trainedThrough,
      isActive: true,
    },
  ];

  // Score every active account at the reference date with the active (logistic) model.
  const mrr = new Map(core.accounts.map((a) => [a.id, a.mrrCents]));
  const accountScores: AccountScore[] = split.current
    .filter((s) => s.snapshotDate === core.referenceDate)
    .map((s) => {
      const p = round9(predict(logistic, s.features));
      const accountMrr = mrr.get(s.accountId) ?? 0;
      return {
        accountId: s.accountId,
        modelVersionId: 3,
        snapshotDate: s.snapshotDate,
        pChurn: p,
        riskBand: toRiskBand(p),
        contributions: contributions(logistic, s.features, 5).map((c) => ({
          feature: c.feature,
          value: round9(c.value),
          contribution: round9(c.contribution),
        })),
        mrrCents: accountMrr,
        expectedLossCents: Math.round(p * accountMrr),
      };
    });

  const accountFeatures: AccountFeatures[] = [
    ...split.train.map((s) => ({ s, split: "train" as const })),
    ...split.holdout.map((s) => ({ s, split: "holdout" as const })),
    ...split.current.map((s) => ({ s, split: "current" as const })),
  ]
    .sort(
      (a, b) => a.s.snapshotDate.localeCompare(b.s.snapshotDate) || a.s.accountId - b.s.accountId,
    )
    .map(({ s, split: kind }) => ({
      accountId: s.accountId,
      snapshotDate: s.snapshotDate,
      features: Object.fromEntries(Object.entries(s.features).map(([k, v]) => [k, round9(v)])),
      labelChurn60d: s.label,
      split: kind,
    }));

  const out: Omit<SeedData, "checksum" | "counts"> = {
    options,
    generatorVersion: `${GENERATOR_VERSION}+${TICKET_GENERATOR_VERSION}+${SEED_PIPELINE_VERSION}`,
    embeddingModel: EMBEDDING_MODEL,
    accounts: core.accounts,
    subscriptions: core.subscriptions,
    mrrMovements: core.mrrMovements,
    payments: core.payments,
    usageWeekly: core.usageWeekly,
    accountTruth: core.accountTruth,
    tickets,
    ticketTruth,
    accountFeatures,
    modelVersions,
    accountScores,
    metrics,
  };
  const counts = {
    accounts: out.accounts.length,
    subscriptions: out.subscriptions.length,
    mrr_movements: out.mrrMovements.length,
    payments: out.payments.length,
    usage_weekly: out.usageWeekly.length,
    tickets: out.tickets.length,
    ticket_truth: out.ticketTruth.length,
    poisoned_tickets: generated.filter((t) => t.poisonKind !== null).length,
    account_features: out.accountFeatures.length,
    model_versions: out.modelVersions.length,
    account_scores: out.accountScores.length,
  };
  const sum = checksum({
    ...out,
    counts,
    tickets: tickets.map((t) => ({
      ...t,
      createdAt: t.createdAt.toISOString(),
      embedding: Buffer.from(
        t.embedding.buffer,
        t.embedding.byteOffset,
        t.embedding.length,
      ).toString("base64"),
    })),
  });
  return { ...out, counts, checksum: sum };
}
