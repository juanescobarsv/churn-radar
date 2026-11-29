import {
  accountFeatures,
  accountScores,
  accounts,
  accountTruth,
  datasetMeta,
  modelVersions,
  mrrMovements,
  payments,
  queryEmbeddings,
  subscriptions,
  ticketTruth,
  tickets,
  usageWeekly,
  type Db,
} from "@churn/db";
import type { SeedData } from "./build.js";
import { decodeInt8 } from "./cache.js";
import type { QueryEmbeddingRow } from "./queries.js";

/** Rows per INSERT, sized so rows x columns stays far below the 65,535 parameter limit. */
const CHUNK = 1000;

async function insertChunks<T>(rows: T[], insert: (chunk: T[]) => Promise<unknown>, size = CHUNK) {
  for (let i = 0; i < rows.length; i += size) await insert(rows.slice(i, i + size));
}

/** Replaces every data table in one transaction: a failure leaves the previous data in place. */
export async function writeSeed(
  db: Db,
  data: SeedData,
  queries: QueryEmbeddingRow[] = [],
): Promise<void> {
  await db.transaction(async (tx) => {
    // Children first. Operational tables (ai_calls, query_log, daily_budget) are left alone.
    for (const table of [
      ticketTruth,
      tickets,
      accountScores,
      accountFeatures,
      modelVersions,
      accountTruth,
      usageWeekly,
      payments,
      mrrMovements,
      subscriptions,
      accounts,
      queryEmbeddings,
      datasetMeta,
    ]) {
      await tx.delete(table);
    }
    await insertChunks(data.accounts, (c) => tx.insert(accounts).values(c));
    await insertChunks(data.subscriptions, (c) => tx.insert(subscriptions).values(c));
    await insertChunks(data.mrrMovements, (c) => tx.insert(mrrMovements).values(c));
    await insertChunks(data.payments, (c) => tx.insert(payments).values(c));
    await insertChunks(data.usageWeekly, (c) => tx.insert(usageWeekly).values(c), 2000);
    await insertChunks(
      data.tickets,
      (c) =>
        tx.insert(tickets).values(c.map((t) => ({ ...t, embedding: decodeInt8(t.embedding) }))),
      250,
    );
    await insertChunks(data.ticketTruth, (c) => tx.insert(ticketTruth).values(c));
    await insertChunks(data.accountTruth, (c) => tx.insert(accountTruth).values(c));
    await insertChunks(data.modelVersions, (c) => tx.insert(modelVersions).values(c));
    await insertChunks(data.accountFeatures, (c) => tx.insert(accountFeatures).values(c), 2000);
    await insertChunks(data.accountScores, (c) => tx.insert(accountScores).values(c));
    await insertChunks(
      queries,
      (c) => tx.insert(queryEmbeddings).values(c).onConflictDoNothing(),
      100,
    );
    await tx.insert(datasetMeta).values({
      id: 1,
      seed: data.options.seed,
      referenceDate: data.options.referenceDate,
      generatorVersion: data.generatorVersion,
      checksum: data.checksum,
      embeddingModel: data.embeddingModel,
      counts: { ...data.counts, query_embeddings: queries.length },
    });
  });
}
