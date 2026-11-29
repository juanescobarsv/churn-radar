import { createHash } from "node:crypto";
import { normalizeQueryText } from "./normalize.js";
import { EMBEDDING_DIMS, type EmbeddingProvider } from "./types.js";

/** Deterministic unit-length vector derived from a sha256 of the normalized text. Tests only. */
export function fakeVector(text: string): number[] {
  const digest = createHash("sha256").update(normalizeQueryText(text)).digest();
  let state = (digest.readUInt32LE(0) ^ digest.readUInt32LE(4)) >>> 0;
  const v: number[] = [];
  for (let i = 0; i < EMBEDDING_DIMS; i++) {
    state = (state + 0x6d2b79f5) >>> 0; // mulberry32
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    v.push(((t ^ (t >>> 14)) >>> 0) / 2 ** 32 - 0.5);
  }
  const norm = Math.sqrt(v.reduce((s, n) => s + n * n, 0));
  return v.map((n) => n / norm);
}

export function createFakeEmbeddingProvider(): EmbeddingProvider {
  return { name: "fake", embed: (text) => Promise.resolve(fakeVector(text)) };
}
