import { queryHash } from "@churn/ai/embeddings/normalize";
import { decodeInt8, EMBEDDING_DIMS, EMBEDDING_MODEL } from "./cache.js";

/**
 * `packages/data/embeddings/queries.<source>.json`, written by `pnpm record` (recorded) and the
 * evals (eval): `{ model, queries: [{ text, embedding }] }` where `embedding` is either 384 numbers
 * or the base64 of 384 int8 bytes (the ticket cache encoding). The file name gives the source.
 */
export interface QueryEmbeddingRow {
  queryHash: string;
  queryText: string;
  embedding: number[];
  source: "recorded" | "eval";
}

export const QUERY_FILE_PATTERN = /^queries\.(recorded|eval)\.json$/;

function fail(message: string): never {
  throw new Error(`invalid query embeddings file: ${message}`);
}

export function parseQueryFile(
  json: string,
  source: QueryEmbeddingRow["source"],
  model = EMBEDDING_MODEL,
): QueryEmbeddingRow[] {
  const file = JSON.parse(json) as { model?: unknown; queries?: unknown };
  if (file.model !== model) fail(`model is ${String(file.model)}, expected ${model}`);
  if (!Array.isArray(file.queries)) fail("queries must be an array");
  return (file.queries as { text?: unknown; embedding?: unknown }[]).map((q, i) => {
    if (typeof q.text !== "string" || q.text.length === 0) fail(`queries[${i}].text`);
    let embedding: number[];
    if (typeof q.embedding === "string") {
      const bytes = Buffer.from(q.embedding, "base64");
      if (bytes.length !== EMBEDDING_DIMS) fail(`queries[${i}].embedding length`);
      embedding = decodeInt8(new Int8Array(bytes.buffer, bytes.byteOffset, bytes.length));
    } else if (
      Array.isArray(q.embedding) &&
      q.embedding.length === EMBEDDING_DIMS &&
      q.embedding.every((x) => typeof x === "number" && Number.isFinite(x))
    ) {
      embedding = q.embedding as number[];
    } else {
      fail(`queries[${i}].embedding`);
    }
    return { queryHash: queryHash(q.text), queryText: q.text, embedding, source };
  });
}
