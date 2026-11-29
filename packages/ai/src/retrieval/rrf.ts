export const RRF_K = 60;

export interface Fused {
  id: number;
  vectorRank: number | null;
  ftsRank: number | null;
  score: number;
}

/**
 * Reciprocal rank fusion of two best-first id lists (ranks are 1-based): score = sum 1 / (k + rank).
 * Ties break on the lower id, so the result is deterministic. A one-sided list still works.
 */
export function rrfFuse(
  vectorIds: readonly number[],
  ftsIds: readonly number[],
  options: { k?: number; limit?: number } = {},
): Fused[] {
  const k = options.k ?? RRF_K;
  const limit = options.limit ?? 20;
  const byId = new Map<number, Fused>();
  const add = (ids: readonly number[], field: "vectorRank" | "ftsRank"): void => {
    ids.forEach((id, i) => {
      const entry = byId.get(id) ?? { id, vectorRank: null, ftsRank: null, score: 0 };
      if (entry[field] !== null) return; // a duplicate id keeps its best rank
      entry[field] = i + 1;
      entry.score += 1 / (k + i + 1);
      byId.set(id, entry);
    });
  };
  add(vectorIds, "vectorRank");
  add(ftsIds, "ftsRank");
  return [...byId.values()].sort((a, b) => b.score - a.score || a.id - b.id).slice(0, limit);
}
