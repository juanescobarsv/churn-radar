// CLI: `pnpm embed`. Fills the committed, content-addressed int8 ticket embedding cache
// (packages/data/embeddings/tickets.json) with the local model, then rewrites
// packages/data/checksum.lock.json. The only step that may download the model (once, from the
// Hugging Face hub); CI never runs it. Idempotent: only missing texts are embedded, stale ones are pruned.
import { createLocalEmbeddingProvider } from "@churn/ai/embeddings/local";
import { buildSeedData, DEFAULT_SEED_OPTIONS, generateDataset } from "@churn/data/seed/build";
import {
  createEmbeddingResolver,
  EMBEDDING_MODEL,
  embeddingKey,
  encodeInt8,
  ticketText,
  type EmbeddingCache,
} from "@churn/data/seed/cache";
import { toLock } from "@churn/data/seed/lock";
import { loadTicketCache, saveChecksumLock, saveTicketCache } from "@churn/data/seed/run";
import { loadRootEnv } from "../src/lib/root-env";

loadRootEnv();

async function main(): Promise<void> {
  const options = DEFAULT_SEED_OPTIONS;
  const { tickets } = generateDataset(options);
  const texts = [...new Set(tickets.map(ticketText))];
  const wanted = new Map(texts.map((t) => [embeddingKey(EMBEDDING_MODEL, t), t]));

  let existing: EmbeddingCache = new Map();
  try {
    existing = await loadTicketCache();
  } catch {
    console.log("embed: no usable cache yet, starting empty");
  }
  const cache: EmbeddingCache = new Map([...existing].filter(([key]) => wanted.has(key)));
  const missing = [...wanted].filter(([key]) => !cache.has(key));
  console.log(
    `embed: ${texts.length} unique texts, ${cache.size} cached, ${missing.length} to embed`,
  );

  if (missing.length > 0) {
    const provider = createLocalEmbeddingProvider();
    let done = 0;
    for (const [key, text] of missing) {
      const vector = await provider.embed(text);
      if (!vector) throw new Error("local embedding provider returned no vector");
      cache.set(key, encodeInt8(vector));
      if (++done % 500 === 0) console.log(`embed: ${done}/${missing.length}`);
    }
  }
  await saveTicketCache(cache);

  const data = await buildSeedData(options, createEmbeddingResolver(cache, { frozen: true }));
  await saveChecksumLock(toLock(options, data));
  console.log(`embed: cache complete (${cache.size} vectors), checksum ${data.checksum}`);
}

main().catch((err: unknown) => {
  console.error("embed failed:", err instanceof Error ? err.message : "unknown error");
  process.exit(1);
});
