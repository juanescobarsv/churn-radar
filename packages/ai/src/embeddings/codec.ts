import { EMBEDDING_DIMS } from "./types.js";

/** Quantizes a vector to int8, scaled by its largest component (decoding re-normalizes, so the scale is not stored). */
export function encodeInt8(vector: readonly number[]): Int8Array {
  if (vector.length !== EMBEDDING_DIMS) {
    throw new Error(`expected ${EMBEDDING_DIMS} dimensions, got ${vector.length}`);
  }
  let max = 0;
  for (const x of vector) max = Math.max(max, Math.abs(x));
  const out = new Int8Array(vector.length);
  if (max === 0) return out;
  for (let i = 0; i < vector.length; i++) out[i] = Math.round(((vector[i] ?? 0) / max) * 127);
  return out;
}

/** Inverse of `encodeInt8`, re-normalized to unit length. */
export function decodeInt8(bytes: Int8Array): number[] {
  if (bytes.length !== EMBEDDING_DIMS) {
    throw new Error(`expected ${EMBEDDING_DIMS} dimensions, got ${bytes.length}`);
  }
  let norm = 0;
  for (const b of bytes) norm += b * b;
  norm = Math.sqrt(norm);
  return Array.from(bytes, (b) => (norm === 0 ? 0 : b / norm));
}

export function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}
