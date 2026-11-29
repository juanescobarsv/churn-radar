import { describe, expect, it } from "vitest";
import { RRF_K, rrfFuse, type Fused } from "./rrf.js";

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** A best-first id list drawn from a small universe, so lists overlap often. May hold duplicates. */
function randomList(
  next: () => number,
  universe: number,
  maxLen: number,
  dupes: boolean,
): number[] {
  const len = Math.floor(next() * (maxLen + 1));
  const out: number[] = [];
  while (out.length < len) {
    const id = 1 + Math.floor(next() * universe);
    if (dupes || !out.includes(id)) out.push(id);
    if (!dupes && out.length >= universe) break;
  }
  return out;
}

const next = rng(424242);
const CASES = Array.from({ length: 400 }, () => ({
  a: randomList(next, 40, 30, false),
  b: randomList(next, 40, 30, false),
}));

describe("rrfFuse invariants", () => {
  it("returns each id once, drawn from the union of the inputs", () => {
    for (const { a, b } of CASES) {
      const out = rrfFuse(a, b, { limit: 1000 });
      const ids = out.map((x) => x.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(new Set(ids)).toEqual(new Set([...a, ...b]));
    }
  });

  it("is sorted by score descending, then id ascending", () => {
    for (const { a, b } of CASES) {
      const out = rrfFuse(a, b, { limit: 1000 });
      for (let i = 1; i < out.length; i++) {
        const prev = out[i - 1] as Fused;
        const cur = out[i] as Fused;
        expect(prev.score > cur.score || (prev.score === cur.score && prev.id < cur.id)).toBe(true);
      }
    }
  });

  it("scores are positive, bounded by two top ranks, and equal the sum of reciprocal ranks", () => {
    for (const { a, b } of CASES) {
      for (const f of rrfFuse(a, b, { limit: 1000 })) {
        const expected =
          (f.vectorRank === null ? 0 : 1 / (RRF_K + f.vectorRank)) +
          (f.ftsRank === null ? 0 : 1 / (RRF_K + f.ftsRank));
        expect(f.score).toBeCloseTo(expected, 12);
        expect(f.score).toBeGreaterThan(0);
        expect(f.score).toBeLessThanOrEqual(2 / (RRF_K + 1));
        expect(f.vectorRank !== null || f.ftsRank !== null).toBe(true);
      }
    }
  });

  it("records the 1-based position of an id in each input list", () => {
    for (const { a, b } of CASES) {
      for (const f of rrfFuse(a, b, { limit: 1000 })) {
        expect(f.vectorRank).toBe(a.includes(f.id) ? a.indexOf(f.id) + 1 : null);
        expect(f.ftsRank).toBe(b.includes(f.id) ? b.indexOf(f.id) + 1 : null);
      }
    }
  });

  it("is deterministic and does not mutate its inputs", () => {
    for (const { a, b } of CASES) {
      const aCopy = [...a];
      const bCopy = [...b];
      expect(rrfFuse(a, b)).toEqual(rrfFuse(a, b));
      expect(a).toEqual(aCopy);
      expect(b).toEqual(bCopy);
    }
  });

  it("is symmetric in score and order when the two lists swap roles", () => {
    for (const { a, b } of CASES) {
      const fwd = rrfFuse(a, b, { limit: 1000 });
      const rev = rrfFuse(b, a, { limit: 1000 });
      expect(rev.map((x) => x.id)).toEqual(fwd.map((x) => x.id));
      expect(rev.map((x) => x.score)).toEqual(fwd.map((x) => x.score));
    }
  });

  it("the limit takes a prefix of the unlimited ranking", () => {
    for (const { a, b } of CASES) {
      const full = rrfFuse(a, b, { limit: 1000 });
      for (const limit of [0, 1, 5, 20]) {
        expect(rrfFuse(a, b, { limit })).toEqual(full.slice(0, limit));
      }
    }
  });

  it("an id ranked first in both lists wins; adding a list never lowers a shared id's score", () => {
    for (const { a, b } of CASES) {
      const both = a.filter((id) => b.includes(id));
      const only = rrfFuse(a, [], { limit: 1000 });
      const fused = rrfFuse(a, b, { limit: 1000 });
      const before = new Map(only.map((x) => [x.id, x.score]));
      for (const f of fused) {
        if (before.has(f.id)) expect(f.score).toBeGreaterThanOrEqual(before.get(f.id) ?? 0);
      }
      if (a[0] !== undefined && a[0] === b[0]) expect(fused[0]?.id).toBe(a[0]);
      expect(both.length).toBeLessThanOrEqual(Math.min(a.length, b.length));
    }
  });

  it("a duplicated id keeps only its best rank within a list", () => {
    const next2 = rng(99);
    for (let n = 0; n < 200; n++) {
      const a = randomList(next2, 10, 25, true);
      const out = rrfFuse(a, [], { limit: 1000 });
      for (const f of out) expect(f.vectorRank).toBe(a.indexOf(f.id) + 1);
      expect(out.map((x) => x.id)).toEqual(
        [...new Set(a)].sort(
          (x, y) => 1 / (RRF_K + a.indexOf(y) + 1) - 1 / (RRF_K + a.indexOf(x) + 1) || x - y,
        ),
      );
    }
  });

  it("a larger k flattens the gap between ranks but never reorders a single list", () => {
    const ids = [5, 3, 9, 1, 7];
    for (const k of [1, 10, RRF_K, 1000]) {
      expect(rrfFuse(ids, [], { k }).map((x) => x.id)).toEqual(ids);
    }
    const gap = (k: number) => {
      const [x, y] = rrfFuse(ids, [], { k });
      return (x as Fused).score - (y as Fused).score;
    };
    expect(gap(1000)).toBeLessThan(gap(1));
  });
});
