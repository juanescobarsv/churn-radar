// File locations. Every module that needs one imports it from here, so the URLs resolve the same
// way from src/ (Vitest, tsx) and from dist/ (both sit one level below the package root).

export const PACKAGE_ROOT_URL = new URL("../", import.meta.url);
export const DATASET_ROOT_URL = new URL("../dataset/", import.meta.url);
export const RESULTS_DIR_URL = new URL("../results/", import.meta.url);
export const DETERMINISTIC_RESULTS_URL = new URL("../results/deterministic.json", import.meta.url);
export const JUDGED_RESULTS_URL = new URL("../results/judged.json", import.meta.url);
export const CHECKSUM_LOCK_URL = new URL("../../data/checksum.lock.json", import.meta.url);
export const EVAL_QUERIES_URL = new URL("../../data/embeddings/queries.eval.json", import.meta.url);
export const LATEST_JSON_URL = new URL(
  "../../../apps/web/src/features/evals/latest.json",
  import.meta.url,
);
export const EVALS_DOC_URL = new URL("../../../docs/evals.md", import.meta.url);
export const BADGES_DIR_URL = new URL("../../../docs/badges/", import.meta.url);

/** The dataset version every suite reads. Bump it with a new `dataset/vN/` directory. */
export const DATASET_VERSION = "v1";
