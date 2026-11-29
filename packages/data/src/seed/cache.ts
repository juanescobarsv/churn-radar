import { createHash } from "node:crypto";
import { decodeInt8, encodeInt8 } from "@churn/ai/embeddings/codec";
import { LOCAL_MODEL } from "@churn/ai/embeddings/local";
import { EMBEDDING_DIMS } from "@churn/db/schema";

export { decodeInt8, encodeInt8, EMBEDDING_DIMS };

/** The model that fills the committed cache (ADR-020). */
export const EMBEDDING_MODEL = LOCAL_MODEL;

/** Committed int8 cache of ticket embeddings, relative to both `src/seed` and `dist/seed`. */
export const TICKET_CACHE_URL = new URL("../../embeddings/tickets.json", import.meta.url);
export const CHECKSUM_LOCK_URL = new URL("../../checksum.lock.json", import.meta.url);
export const EMBEDDINGS_DIR_URL = new URL("../../embeddings/", import.meta.url);

/** Text that is embedded for a ticket. */
export function ticketText(ticket: { subject: string; body: string }): string {
  return `${ticket.subject}\n${ticket.body}`;
}

/** Content address: sha256 hex of the model id and the exact text. */
export function embeddingKey(model: string, text: string): string {
  return createHash("sha256").update(`${model}\n${text}`).digest("hex");
}

/** On-disk shape of `tickets.json`: base64 of the raw int8 bytes per content address. */
export interface EmbeddingCacheFile {
  model: string;
  dims: number;
  vectors: Record<string, string>;
}

export type EmbeddingCache = Map<string, Int8Array>;

export function parseEmbeddingCache(json: string, model = EMBEDDING_MODEL): EmbeddingCache {
  const file = JSON.parse(json) as EmbeddingCacheFile;
  if (file.model !== model || file.dims !== EMBEDDING_DIMS) {
    throw new Error(`embedding cache is for ${file.model} (${file.dims}), expected ${model}`);
  }
  const cache: EmbeddingCache = new Map();
  for (const [key, b64] of Object.entries(file.vectors)) {
    const bytes = Buffer.from(b64, "base64");
    if (bytes.length !== EMBEDDING_DIMS) throw new Error(`cache entry ${key} has the wrong length`);
    cache.set(key, new Int8Array(bytes.buffer, bytes.byteOffset, bytes.length));
  }
  return cache;
}

/** Stable output: keys sorted, one entry per line, so diffs and the file hash are deterministic. */
export function serializeEmbeddingCache(cache: EmbeddingCache, model = EMBEDDING_MODEL): string {
  const lines = [...cache.keys()].sort().map((key) => {
    const bytes = cache.get(key) as Int8Array;
    const b64 = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString("base64");
    return `    ${JSON.stringify(key)}: ${JSON.stringify(b64)}`;
  });
  return `{\n  "model": ${JSON.stringify(model)},\n  "dims": ${EMBEDDING_DIMS},\n  "vectors": {\n${lines.join(",\n")}\n  }\n}\n`;
}

/** Resolves a ticket text to its int8 vector. */
export type EmbeddingResolver = (text: string) => Promise<Int8Array>;

export class EmbeddingCacheMiss extends Error {
  constructor(public readonly key: string) {
    super(`embedding cache miss for ${key.slice(0, 12)} (run pnpm embed and commit the cache)`);
  }
}

/**
 * Cache first. On a miss: with `frozen` (CI) it throws; otherwise it calls `fallback` (the local
 * model) and quantizes, or throws when there is none. The cache file is only ever written by `pnpm embed`.
 */
export function createEmbeddingResolver(
  cache: EmbeddingCache,
  options: {
    frozen: boolean;
    fallback?: (text: string) => Promise<number[] | null>;
    model?: string;
  },
): EmbeddingResolver {
  const model = options.model ?? EMBEDDING_MODEL;
  return async (text) => {
    const key = embeddingKey(model, text);
    const hit = cache.get(key);
    if (hit) return hit;
    if (options.frozen || !options.fallback) throw new EmbeddingCacheMiss(key);
    const vector = await options.fallback(text);
    if (!vector) throw new EmbeddingCacheMiss(key);
    const bytes = encodeInt8(vector);
    cache.set(key, bytes);
    return bytes;
  };
}
