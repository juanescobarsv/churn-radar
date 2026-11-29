import { readFile } from "node:fs/promises";
import { createPrecomputedEmbeddingProvider } from "@churn/ai/embeddings/precomputed";
import type { EmbeddingProvider } from "@churn/ai/embeddings/types";
import type { ToolContext } from "@churn/ai/tools/context";
import { createOwnerPool, createReadonlyPool } from "@churn/db";
import { CHECKSUM_LOCK_URL } from "./paths.js";

type Pool = ReturnType<typeof createOwnerPool>;

/** Everything a suite needs from the seeded database. URLs come from the caller (no env reads). */
export interface EvalContext {
  /** Owner pool: ground truth (ticket_truth, account_truth), query_embeddings, ai_calls, query_log. */
  owner: Pool;
  /** `churn_ro` pool: every retrieval and tool query, exactly as the product runs them. */
  ro: Pool;
  /** Precomputed query embeddings (`query_embeddings`), as in CI and the deployed demo. */
  embeddings: EmbeddingProvider;
  referenceDate: string;
  /** `dataset_meta.checksum` of the seeded database. */
  seedChecksum: string;
  tools(embeddings?: EmbeddingProvider): Omit<ToolContext, "requestId" | "nonce">;
  close(): Promise<void>;
}

export async function readLockedSeedChecksum(url: URL = CHECKSUM_LOCK_URL): Promise<string> {
  const lock = JSON.parse(await readFile(url, "utf8")) as { checksum?: unknown };
  if (typeof lock.checksum !== "string") throw new Error("checksum.lock.json has no checksum");
  return lock.checksum;
}

export async function openEvalContext(urls: {
  databaseUrl: string;
  readonlyUrl: string;
}): Promise<EvalContext> {
  const owner = createOwnerPool(urls.databaseUrl, 4);
  const ro = createReadonlyPool(urls.readonlyUrl, 6);
  try {
    const meta = await owner.query<{ reference_date: Date | string; checksum: string }>(
      "SELECT reference_date, checksum FROM dataset_meta WHERE id = 1",
    );
    const row = meta.rows[0];
    if (!row) throw new Error("dataset_meta is empty: run `pnpm db:setup` first.");
    const locked = await readLockedSeedChecksum();
    if (row.checksum !== locked) {
      throw new Error(
        `the database holds dataset ${row.checksum.slice(0, 12)} but checksum.lock.json says ${locked.slice(0, 12)}: run \`pnpm db:setup\`.`,
      );
    }
    const referenceDate =
      row.reference_date instanceof Date
        ? row.reference_date.toISOString().slice(0, 10)
        : String(row.reference_date).slice(0, 10);
    const embeddings = createPrecomputedEmbeddingProvider(owner);
    return {
      owner,
      ro,
      embeddings,
      referenceDate,
      seedChecksum: row.checksum,
      tools: (e = embeddings) => ({ ro, log: owner, embeddings: e, referenceDate }),
      close: async () => {
        await Promise.all([owner.end(), ro.end()]);
      },
    };
  } catch (err) {
    await Promise.all([owner.end(), ro.end()]);
    throw err;
  }
}

/** Tries each provider in order and returns the first vector (precomputed, then the local model). */
export function fallbackEmbeddings(...providers: EmbeddingProvider[]): EmbeddingProvider {
  const first = providers[0];
  if (!first) throw new Error("fallbackEmbeddings needs at least one provider");
  return {
    name: first.name,
    async embed(text) {
      for (const p of providers) {
        const v = await p.embed(text);
        if (v) return v;
      }
      return null;
    },
  };
}
