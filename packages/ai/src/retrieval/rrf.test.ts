import { describe, expect, it } from "vitest";
import { rrfFuse } from "./rrf.js";

describe("rrfFuse", () => {
  it("ranks an id present in both lists above one in a single list", () => {
    const r = rrfFuse([1, 2, 3], [3, 4, 5]);
    expect(r[0]).toMatchObject({ id: 3, vectorRank: 3, ftsRank: 1 });
    expect(r[0]?.score).toBeCloseTo(1 / 63 + 1 / 61, 10);
  });
  it("breaks ties on the lower id, deterministically", () => {
    const r = rrfFuse([9], [4]);
    expect(r.map((x) => x.id)).toEqual([4, 9]);
    expect(rrfFuse([9], [4])).toEqual(r);
  });
  it("handles one-sided and empty lists", () => {
    expect(rrfFuse([5, 6], [])).toEqual([
      { id: 5, vectorRank: 1, ftsRank: null, score: 1 / 61 },
      { id: 6, vectorRank: 2, ftsRank: null, score: 1 / 62 },
    ]);
    expect(rrfFuse([], [7])[0]).toMatchObject({ id: 7, vectorRank: null, ftsRank: 1 });
    expect(rrfFuse([], [])).toEqual([]);
  });
  it("keeps the top 20 by default", () => {
    const ids = Array.from({ length: 50 }, (_, i) => i + 1);
    expect(rrfFuse(ids, ids)).toHaveLength(20);
    expect(rrfFuse(ids, [], { limit: 3 })).toHaveLength(3);
  });
});
