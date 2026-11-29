import { EMBEDDING_DIMS, type EmbeddingProvider } from "./types.js";

export const LOCAL_MODEL = "Xenova/all-MiniLM-L6-v2";

type Extractor = (
  text: string,
  options: { pooling: "mean"; normalize: boolean },
) => Promise<{ data: ArrayLike<number> }>;

/**
 * Runs the model in-process with transformers.js. The library is loaded by dynamic import on first
 * use only (it is excluded from the Vercel bundle and never loaded in CI); the model downloads then.
 */
export function createLocalEmbeddingProvider(): EmbeddingProvider {
  let extractor: Promise<Extractor> | undefined;
  const load = (): Promise<Extractor> => {
    extractor ??= import("@huggingface/transformers").then(
      async (m) =>
        (await m.pipeline("feature-extraction", LOCAL_MODEL, {
          dtype: "fp32",
        })) as unknown as Extractor,
    );
    return extractor;
  };
  return {
    name: "local",
    async embed(text) {
      const run = await load();
      const out = await run(text, { pooling: "mean", normalize: true });
      const v = Array.from(out.data);
      if (v.length !== EMBEDDING_DIMS) {
        throw new Error(`local model returned ${v.length} dimensions, expected ${EMBEDDING_DIMS}`);
      }
      return v;
    },
  };
}
