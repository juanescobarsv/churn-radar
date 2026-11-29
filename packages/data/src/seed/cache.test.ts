import { queryHash } from "@churn/ai/embeddings/normalize";
import { fakeEmbedding } from "@churn/db/testing";
import { describe, expect, it } from "vitest";
import {
  createEmbeddingResolver,
  EMBEDDING_MODEL,
  embeddingKey,
  EmbeddingCacheMiss,
  encodeInt8,
  parseEmbeddingCache,
  serializeEmbeddingCache,
  ticketText,
} from "./cache.js";
import { parseQueryFile } from "./queries.js";

describe("embedding cache", () => {
  it("keys on model id and exact text", () => {
    expect(embeddingKey("m", "a")).toMatch(/^[0-9a-f]{64}$/);
    expect(embeddingKey("m", "a")).not.toBe(embeddingKey("m2", "a"));
    expect(embeddingKey("m", "a")).not.toBe(embeddingKey("m", "a "));
    expect(ticketText({ subject: "s", body: "b" })).toBe("s\nb");
  });

  it("round-trips through the on-disk format with sorted keys", () => {
    const cache = new Map([
      ["bb", encodeInt8(fakeEmbedding(2))],
      ["aa", encodeInt8(fakeEmbedding(1))],
    ]);
    const json = serializeEmbeddingCache(cache);
    expect(json.indexOf('"aa"')).toBeLessThan(json.indexOf('"bb"'));
    const parsed = parseEmbeddingCache(json);
    expect([...parsed.keys()].sort()).toEqual(["aa", "bb"]);
    expect(parsed.get("aa")).toEqual(cache.get("aa"));
    expect(() => parseEmbeddingCache(json, "other-model")).toThrow(/expected other-model/);
  });

  it("fails on a miss when frozen, and never calls the fallback", async () => {
    let calls = 0;
    const resolve = createEmbeddingResolver(new Map(), {
      frozen: true,
      fallback: async () => {
        calls++;
        return fakeEmbedding(1);
      },
    });
    await expect(resolve("unseen text")).rejects.toBeInstanceOf(EmbeddingCacheMiss);
    expect(calls).toBe(0);
  });

  it("uses hits without the fallback, and quantizes the fallback on a miss when not frozen", async () => {
    const hit = encodeInt8(fakeEmbedding(5));
    const cache = new Map([[embeddingKey(EMBEDDING_MODEL, "known"), hit]]);
    let calls = 0;
    const resolve = createEmbeddingResolver(cache, {
      frozen: false,
      fallback: async () => {
        calls++;
        return fakeEmbedding(6);
      },
    });
    expect(await resolve("known")).toBe(hit);
    expect(calls).toBe(0);
    expect(await resolve("fresh")).toEqual(encodeInt8(fakeEmbedding(6)));
    expect(calls).toBe(1);
    await expect(createEmbeddingResolver(new Map(), { frozen: false })("x")).rejects.toBeInstanceOf(
      EmbeddingCacheMiss,
    );
  });
});

describe("query embedding files", () => {
  it("accepts number arrays and base64 int8, and rejects another model", () => {
    const v = fakeEmbedding(3);
    const bytes = encodeInt8(v);
    const b64 = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString("base64");
    const json = JSON.stringify({
      model: EMBEDDING_MODEL,
      queries: [
        { text: "Why Is  Export Failing?", embedding: v },
        { text: "pricing pushback", embedding: b64 },
      ],
    });
    const rows = parseQueryFile(json, "recorded");
    expect(rows).toHaveLength(2);
    expect(rows[0]?.queryHash).toBe(queryHash("why is export failing?"));
    expect(rows[1]?.embedding).toHaveLength(384);
    expect(rows.every((r) => r.source === "recorded")).toBe(true);
    expect(() => parseQueryFile(json.replace(EMBEDDING_MODEL, "x"), "eval")).toThrow(/model/);
    const bad = JSON.stringify({
      model: EMBEDDING_MODEL,
      queries: [{ text: "a", embedding: [1] }],
    });
    expect(() => parseQueryFile(bad, "eval")).toThrow(/embedding/);
  });
});
