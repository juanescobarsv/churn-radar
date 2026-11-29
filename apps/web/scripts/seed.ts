// CLI: `pnpm db:seed`. Generates the synthetic dataset, scores it and writes everything in one
// transaction (packages/data/src/seed). Refuses a non-local DATABASE_URL unless SEED_ALLOW_REMOTE=1.
// With EMBEDDINGS_FROZEN=1 a ticket embedding cache miss is an error; otherwise a miss falls back
// to the local model (not saved: run `pnpm embed` to refresh the committed cache).
import { createDb, createOwnerPool } from "@churn/db";
import { createLocalEmbeddingProvider } from "@churn/ai/embeddings/local";
import { assertSeedTarget } from "@churn/data/seed/guard";
import { runSeed } from "@churn/data/seed/run";
import { loadRootEnv } from "../src/lib/root-env";

loadRootEnv();

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Set DATABASE_URL in the repo-root .env");
  assertSeedTarget(url, process.env.SEED_ALLOW_REMOTE === "1");
  const frozen = process.env.EMBEDDINGS_FROZEN === "1";

  const local = createLocalEmbeddingProvider();
  const pool = createOwnerPool(url, 2);
  try {
    const started = Date.now();
    const data = await runSeed({
      db: createDb(pool),
      frozen,
      fallback: frozen ? undefined : (text) => local.embed(text),
      log: (m) => console.log(`seed: ${m}`),
    });
    console.log(
      `seed: done in ${((Date.now() - started) / 1000).toFixed(1)}s, checksum ${data.checksum}`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  // Print only the message: pg errors can carry connection details.
  console.error("seed failed:", err instanceof Error ? err.message : "unknown error");
  process.exit(1);
});
