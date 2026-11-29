import { createHash } from "node:crypto";

/** Lowercase, trim and collapse whitespace so trivially different spellings share one vector. */
export function normalizeQueryText(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Key of `query_embeddings.query_hash`: sha256 hex of the normalized text. */
export function queryHash(text: string): string {
  return createHash("sha256").update(normalizeQueryText(text)).digest("hex");
}
