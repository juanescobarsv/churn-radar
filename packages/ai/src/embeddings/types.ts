export { EMBEDDING_DIMS } from "@churn/db/schema";

/** Minimal pg-compatible surface (a `pg.Pool` satisfies it); keeps this package free of a direct `pg` dependency. */
export interface Queryable {
  query<R = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: R[]; rowCount: number | null }>;
}

export interface EmbeddingProvider {
  readonly name: "fake" | "local" | "precomputed";
  /** A unit-length vector of EMBEDDING_DIMS numbers, or null when none is available (precomputed miss). */
  embed(text: string): Promise<number[] | null>;
}
