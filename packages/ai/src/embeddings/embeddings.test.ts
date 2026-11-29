import { describe, expect, it, vi } from "vitest";
import { cosine, decodeInt8, encodeInt8 } from "./codec.js";
import { createFakeEmbeddingProvider, fakeVector } from "./fake.js";
import { normalizeQueryText, queryHash } from "./normalize.js";
import { createPrecomputedEmbeddingProvider } from "./precomputed.js";
import { EMBEDDING_DIMS, type Queryable } from "./types.js";

const norm = (v: number[]): number => Math.sqrt(v.reduce((s, x) => s + x * x, 0));

describe("fake provider", () => {
  it("is deterministic, 384-dimensional and unit length", async () => {
    const p = createFakeEmbeddingProvider();
    const a = await p.embed("Export fails with E4021");
    const b = await p.embed("  export FAILS with   e4021 ");
    expect(a).toHaveLength(EMBEDDING_DIMS);
    expect(a).toEqual(b);
    expect(norm(a ?? [])).toBeCloseTo(1, 6);
    expect(fakeVector("something else")).not.toEqual(a);
  });
});

describe("int8 codec", () => {
  it("round-trips with cosine >= 0.999", () => {
    for (const text of ["a", "b", "export is broken", "pricing is too high", "x y z"]) {
      const v = fakeVector(text);
      const back = decodeInt8(encodeInt8(v));
      expect(cosine(v, back)).toBeGreaterThanOrEqual(0.999);
      expect(norm(back)).toBeCloseTo(1, 6);
    }
  });
  it("rejects a wrong length and handles a zero vector", () => {
    expect(() => encodeInt8([1, 2])).toThrow();
    expect(() => decodeInt8(new Int8Array(3))).toThrow();
    const zero = new Array<number>(EMBEDDING_DIMS).fill(0);
    expect(decodeInt8(encodeInt8(zero))).toEqual(zero);
  });
});

describe("precomputed provider", () => {
  it("looks up by normalized-text hash with a bind parameter, and returns null on a miss", async () => {
    const stored = fakeVector("hello");
    const query = vi.fn((_sql: string, values?: unknown[]) =>
      Promise.resolve({
        rows: values?.[0] === queryHash("Hello  ") ? [{ embedding: `[${stored.join(",")}]` }] : [],
        rowCount: 0,
      }),
    );
    const p = createPrecomputedEmbeddingProvider({ query } as unknown as Queryable);
    expect(await p.embed(" HELLO")).toEqual(stored);
    expect(await p.embed("unknown")).toBeNull();
    expect(query.mock.calls[0]?.[0]).toContain("$1");
  });
  it("normalizes text", () => {
    expect(normalizeQueryText("  A\tB\n c ")).toBe("a b c");
    expect(queryHash("A b")).toBe(queryHash("a  B"));
  });
});

describe.skipIf(process.env.RUN_LOCAL_EMBEDDINGS !== "1")("local provider (opt-in)", () => {
  it("embeds with Xenova/all-MiniLM-L6-v2", { timeout: 300_000 }, async () => {
    const { createLocalEmbeddingProvider } = await import("./local.js");
    const v = await createLocalEmbeddingProvider().embed("the export keeps failing");
    expect(v).toHaveLength(EMBEDDING_DIMS);
    expect(norm(v ?? [])).toBeCloseTo(1, 3);
  });
});
