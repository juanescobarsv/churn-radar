import { describe, expect, it } from "vitest";
import { normalizeInput, replayKey } from "./replay-key.js";
import type { Feature } from "./types.js";

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const FEATURES: Feature[] = ["rerank", "ticket_qa", "playbook", "ask", "judge"];
const WORDS = ["why", "did", "churn", "rise", "Acme", "export", "bug", "T-00012", '","', "\\", "é"];

function randomInput(next: () => number): string {
  const n = 1 + Math.floor(next() * 6);
  return Array.from({ length: n }, () => WORDS[Math.floor(next() * WORDS.length)]).join(" ");
}

const key = (feature: Feature, promptVersion: string, input: string, step: number) =>
  replayKey({ feature, promptVersion, input, step });

describe("normalizeInput", () => {
  it("is idempotent and collapses case, outer whitespace and runs of whitespace", () => {
    const next = rng(5);
    for (let i = 0; i < 300; i++) {
      const input = randomInput(next);
      const messy = `  \t${input.split(" ").join(" \n  ")}\r\n `.toUpperCase();
      expect(normalizeInput(normalizeInput(messy))).toBe(normalizeInput(messy));
      expect(normalizeInput(messy)).toBe(normalizeInput(input));
    }
  });

  it("treats composed and decomposed accents as the same text", () => {
    expect(normalizeInput("café")).toBe(normalizeInput("café"));
  });
});

describe("replayKey", () => {
  it("is a 64-character lowercase hex digest", async () => {
    expect(await key("ask", "v1", "hello", 0)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("is stable under harmless input differences", async () => {
    const next = rng(11);
    for (let i = 0; i < 100; i++) {
      const input = randomInput(next);
      const base = await key("ask", "v1", input, 2);
      expect(await key("ask", "v1", `  ${input.toUpperCase()}\n`, 2)).toBe(base);
      expect(await key("ask", "v1", input.replace(/ /g, "   "), 2)).toBe(base);
    }
  });

  it("never collides across distinct (feature, prompt version, input, step) tuples", async () => {
    const next = rng(2026);
    const seen = new Map<string, string>();
    for (let i = 0; i < 600; i++) {
      const feature = FEATURES[Math.floor(next() * FEATURES.length)] as Feature;
      const version = `v${Math.floor(next() * 4)}`;
      const input = randomInput(next);
      const step = Math.floor(next() * 4);
      const tuple = JSON.stringify([feature, version, normalizeInput(input), step]);
      const k = await key(feature, version, input, step);
      const prior = seen.get(k);
      if (prior !== undefined) expect(prior).toBe(tuple);
      seen.set(k, tuple);
    }
  });

  it("cannot be forged by moving text between fields", async () => {
    // A delimiter-joined key would let `v1` + `|x` collide with `v1|x` + ``.
    expect(await key("ask", "v1", "x", 0)).not.toBe(await key("ask", "v1x", "", 0));
    expect(await key("ask", 'v1","x', "y", 0)).not.toBe(await key("ask", "v1", 'x","y', 0));
    expect(await key("ask", "v1", "a b", 1)).not.toBe(await key("ask", "v1", "a", 1));
  });

  it("depends on every part of the key", async () => {
    const base = await key("ask", "v1", "q", 0);
    expect(await key("playbook", "v1", "q", 0)).not.toBe(base);
    expect(await key("ask", "v2", "q", 0)).not.toBe(base);
    expect(await key("ask", "v1", "other", 0)).not.toBe(base);
    expect(await key("ask", "v1", "q", 1)).not.toBe(base);
  });
});
