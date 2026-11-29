import { readFile, writeFile } from "node:fs/promises";
import { createOwnerPool, createReadonlyPool } from "@churn/db";
import { normalizeQueryText } from "../embeddings/normalize.js";
import { createLocalEmbeddingProvider } from "../embeddings/local.js";
import type { EmbeddingProvider } from "../embeddings/types.js";
import type { ToolContext } from "../tools/context.js";

export const EMBEDDING_MODEL = "Xenova/all-MiniLM-L6-v2";
export const QUERIES_RECORDED_URL = new URL(
  "../../../data/embeddings/queries.recorded.json",
  import.meta.url,
);
export const CHECKSUM_LOCK_URL = new URL("../../../data/checksum.lock.json", import.meta.url);

/** The dataset checksum committed by `pnpm embed`; fixtures are stamped with it. */
export async function readDatasetChecksum(): Promise<string> {
  const lock = JSON.parse(await readFile(CHECKSUM_LOCK_URL, "utf8")) as { checksum?: unknown };
  if (typeof lock.checksum !== "string") throw new Error("checksum.lock.json has no checksum");
  return lock.checksum;
}

/**
 * pgvector stores float4, so a vector rounded to 6 decimals and passed through `Math.fround` is
 * what the database holds. Recording with that vector makes replay (which reads it back from
 * `query_embeddings`) retrieve exactly what the recording run retrieved.
 */
export function quantizeVector(v: readonly number[]): number[] {
  return v.map((x) => Math.fround(Number(x.toFixed(6))));
}

interface QueryFile {
  model: string;
  queries: { text: string; embedding: number[] }[];
}

/** Wraps an embedding provider and remembers every query it embeds. */
export function createRecordingEmbeddings(inner: EmbeddingProvider): EmbeddingProvider & {
  readonly recorded: Map<string, { text: string; embedding: number[] }>;
} {
  const recorded = new Map<string, { text: string; embedding: number[] }>();
  return {
    name: inner.name,
    recorded,
    async embed(text) {
      const key = normalizeQueryText(text);
      const hit = recorded.get(key);
      if (hit) return hit.embedding;
      const v = await inner.embed(text);
      if (!v) return null;
      const embedding = quantizeVector(v);
      recorded.set(key, { text: text.trim(), embedding });
      return embedding;
    },
  };
}

export async function loadRecordedQueries(
  url: URL = QUERIES_RECORDED_URL,
): Promise<QueryFile["queries"]> {
  try {
    const file = JSON.parse(await readFile(url, "utf8")) as QueryFile;
    return file.queries;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

/** Merges new queries into the committed file, sorted by normalized text. */
export async function saveRecordedQueries(
  added: Iterable<{ text: string; embedding: number[] }>,
  url: URL = QUERIES_RECORDED_URL,
): Promise<number> {
  const merged = new Map<string, { text: string; embedding: number[] }>();
  for (const q of await loadRecordedQueries(url)) merged.set(normalizeQueryText(q.text), q);
  for (const q of added) merged.set(normalizeQueryText(q.text), q);
  const queries = [...merged.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, q]) => q);
  const file: QueryFile = { model: EMBEDDING_MODEL, queries };
  await writeFile(url, `${JSON.stringify(file)}\n`);
  return queries.length;
}

export interface RecordContext {
  tools: Omit<ToolContext, "requestId" | "nonce">;
  embeddings: ReturnType<typeof createRecordingEmbeddings>;
  close(): Promise<void>;
  /** Writes the embeddings of every search query seen so far. */
  saveQueries(): Promise<number>;
}

/** Pools and the local embedding model for a record run; `env` is passed in by the CLI. */
export async function openRecordContext(
  env: Record<string, string | undefined>,
): Promise<RecordContext> {
  const ownerUrl = env.DATABASE_URL;
  const roUrl = env.DATABASE_URL_READONLY;
  if (!ownerUrl || !roUrl) throw new Error("Set DATABASE_URL and DATABASE_URL_READONLY.");
  const owner = createOwnerPool(ownerUrl, 2);
  const ro = createReadonlyPool(roUrl, 4);
  const embeddings = createRecordingEmbeddings(createLocalEmbeddingProvider());
  const meta = await owner.query<{ reference_date: Date | string }>(
    "SELECT reference_date FROM dataset_meta WHERE id = 1",
  );
  const raw = meta.rows[0]?.reference_date;
  if (raw === undefined) throw new Error("dataset_meta is empty: run `pnpm db:setup` first.");
  const referenceDate =
    raw instanceof Date ? raw.toISOString().slice(0, 10) : String(raw).slice(0, 10);
  return {
    tools: { ro, log: owner, embeddings, referenceDate },
    embeddings,
    close: async () => {
      await Promise.all([owner.end(), ro.end()]);
    },
    saveQueries: () => saveRecordedQueries(embeddings.recorded.values()),
  };
}
