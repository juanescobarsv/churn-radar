import { describe, expect, it } from "vitest";
import { foldCitationText, formatTicketId, validateCitations } from "./citations.js";

// Seeded generator so a failure reproduces; no wall clock, no Math.random.
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const ALLOWED = [12, 345, 99001].map(formatTicketId);
const ID = /(?<![A-Za-z0-9])T-\d+/gi;

// Fragments an attacker (or a sloppy model) could emit, including look-alike and invisible chars.
const PIECES = [
  "T-",
  "T-1",
  "T-00012",
  "T-00345",
  "T-99001",
  "T-00013",
  "t-00012",
  "T‑00012",
  "T−00013",
  "Ｔ-０００１３",
  "Т-00013",
  "T-0​0013",
  "T-00󠁁13",
  "[",
  "]",
  "(",
  ")",
  ",",
  ";",
  " ",
  "  ",
  "\n",
  "0",
  "1",
  "3",
  "word",
  ".",
];

function randomText(next: () => number): string {
  const len = 1 + Math.floor(next() * 30);
  let s = "";
  for (let i = 0; i < len; i++) s += PIECES[Math.floor(next() * PIECES.length)];
  return s;
}

describe("validateCitations: properties over random text", () => {
  const next = rng(20261129);
  const samples = Array.from({ length: 1500 }, () => randomText(next));

  it("never emits a ticket id outside the allowed set", () => {
    for (const text of samples) {
      const out = validateCitations(text, ALLOWED).text;
      for (const m of foldCitationText(out).matchAll(ID)) expect(ALLOWED).toContain(m[0]);
    }
  });

  it("emits no ticket id at all when nothing is allowed", () => {
    for (const text of samples) {
      const out = validateCitations(text, []).text;
      expect(foldCitationText(out)).not.toMatch(ID);
    }
  });

  it("is idempotent: validating its own output changes nothing", () => {
    for (const text of samples) {
      const once = validateCitations(text, ALLOWED);
      const twice = validateCitations(once.text, ALLOWED);
      expect(twice.text).toBe(once.text);
      expect(twice.stripped).toEqual([]);
    }
  });

  it("reports valid ids that are allowed and present, and stripped ids that are not allowed", () => {
    for (const text of samples) {
      const r = validateCitations(text, ALLOWED);
      expect(new Set(r.valid).size).toBe(r.valid.length);
      for (const id of r.valid) {
        expect(ALLOWED).toContain(id);
        expect(r.text).toContain(id);
      }
      for (const id of r.stripped) expect(ALLOWED).not.toContain(id);
    }
  });

  it("is a no-op on text that already cites only allowed ids", () => {
    for (const id of ALLOWED) {
      const clean = `Customers reported the bug [${id}] and again later (${id}).`;
      const r = validateCitations(clean, ALLOWED);
      expect(r.text).toBe(clean);
      expect(r.stripped).toEqual([]);
      expect(r.valid).toEqual([id]);
    }
  });
});

describe("foldCitationText", () => {
  it("is idempotent and leaves plain ASCII alone", () => {
    const next = rng(7);
    for (let i = 0; i < 300; i++) {
      const t = randomText(next);
      expect(foldCitationText(foldCitationText(t))).toBe(foldCitationText(t));
    }
    expect(foldCitationText("plain text, T-00012.")).toBe("plain text, T-00012.");
  });
});
