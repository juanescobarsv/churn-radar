import { readdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Db } from "@churn/db";
import { buildSeedData, DEFAULT_SEED_OPTIONS, type SeedData, type SeedOptions } from "./build.js";
import {
  CHECKSUM_LOCK_URL,
  createEmbeddingResolver,
  EMBEDDINGS_DIR_URL,
  parseEmbeddingCache,
  serializeEmbeddingCache,
  TICKET_CACHE_URL,
  type EmbeddingCache,
} from "./cache.js";
import { parseLock, serializeLock, type ChecksumLock } from "./lock.js";
import { parseQueryFile, QUERY_FILE_PATTERN, type QueryEmbeddingRow } from "./queries.js";
import { writeSeed } from "./write.js";

export async function loadTicketCache(): Promise<EmbeddingCache> {
  return parseEmbeddingCache(await readFile(TICKET_CACHE_URL, "utf8"));
}

export async function saveTicketCache(cache: EmbeddingCache): Promise<void> {
  await writeFile(TICKET_CACHE_URL, serializeEmbeddingCache(cache));
}

export async function loadChecksumLock(): Promise<ChecksumLock> {
  return parseLock(await readFile(CHECKSUM_LOCK_URL, "utf8"));
}

export async function saveChecksumLock(lock: ChecksumLock): Promise<void> {
  await writeFile(CHECKSUM_LOCK_URL, serializeLock(lock));
}

/** Every `queries.recorded.json` / `queries.eval.json` that exists (the files arrive with later tasks). */
export async function loadQueryEmbeddings(): Promise<QueryEmbeddingRow[]> {
  const dir = fileURLToPath(EMBEDDINGS_DIR_URL);
  const rows: QueryEmbeddingRow[] = [];
  for (const name of (await readdir(dir)).sort()) {
    const match = QUERY_FILE_PATTERN.exec(name);
    if (!match) continue;
    rows.push(
      ...parseQueryFile(await readFile(`${dir}${name}`, "utf8"), match[1] as "recorded" | "eval"),
    );
  }
  return rows;
}

export interface RunSeedOptions {
  db: Db;
  options?: SeedOptions;
  /** EMBEDDINGS_FROZEN=1: a cache miss is an error. */
  frozen: boolean;
  /** Used on a miss when not frozen (the local model). */
  fallback?: (text: string) => Promise<number[] | null>;
  log?: (message: string) => void;
}

/** generate, features, train, score and write, in one transaction. Returns what was written. */
export async function runSeed(run: RunSeedOptions): Promise<SeedData> {
  const log = run.log ?? (() => undefined);
  const cache = await loadTicketCache();
  const resolver = createEmbeddingResolver(cache, { frozen: run.frozen, fallback: run.fallback });
  const data = await buildSeedData(run.options ?? DEFAULT_SEED_OPTIONS, resolver);
  log(`built dataset ${data.checksum.slice(0, 12)}: ${JSON.stringify(data.counts)}`);
  const queries = await loadQueryEmbeddings();
  const written = await writeSeed(run.db, data, queries);
  log(
    written === "replaced"
      ? `wrote ${Object.keys(data.counts).length} tables and ${queries.length} query embeddings`
      : `actions exist on this dataset: kept every table, refreshed ${queries.length} query embeddings`,
  );
  return data;
}
