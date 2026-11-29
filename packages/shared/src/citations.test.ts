import { describe, expect, it } from "vitest";
import { formatTicketId, validateCitations } from "./citations.js";

describe("formatTicketId", () => {
  it("zero-pads to five digits", () => {
    expect(formatTicketId(1234)).toBe("T-01234");
    expect(formatTicketId(7)).toBe("T-00007");
    expect(formatTicketId(123456)).toBe("T-123456");
  });
  it("rejects invalid ids", () => {
    expect(() => formatTicketId(-1)).toThrow();
    expect(() => formatTicketId(1.5)).toThrow();
  });
});

describe("validateCitations", () => {
  const allowed = [formatTicketId(12), formatTicketId(345)];

  it("keeps allowed ids and strips the rest", () => {
    const r = validateCitations("Export bug [T-00012] and refund [T-99999] plus T-00345.", allowed);
    expect(r.text).toBe("Export bug [T-00012] and refund plus T-00345.");
    expect(r.valid).toEqual(["T-00012", "T-00345"]);
    expect(r.stripped).toEqual(["T-99999"]);
  });

  it("removes ids from bracket lists without leaving debris", () => {
    const r = validateCitations("See [T-00012, T-77777] and [T-88888].", allowed);
    expect(r.text).toBe("See [T-00012] and.");
    expect(r.stripped).toEqual(["T-77777", "T-88888"]);
  });

  it("is case sensitive and not fooled by non-canonical forms", () => {
    const r = validateCitations("t-00012 T-12 T-000012", allowed);
    expect(r.valid).toEqual([]);
    expect(r.stripped).toHaveLength(3);
  });

  it("does not touch words that merely contain t-digits", () => {
    const r = validateCitations("a post-2024 plan", allowed);
    expect(r.text).toBe("a post-2024 plan");
    expect(r.stripped).toEqual([]);
  });

  it("returns text unchanged when there is nothing to strip", () => {
    const r = validateCitations("No tickets here.", allowed);
    expect(r).toEqual({ text: "No tickets here.", valid: [], stripped: [] });
  });

  it("removes an id assembled by a removal (fixed point)", () => {
    const r = validateCitations("T-[ ]00099 and T-[ , ]5", allowed);
    expect(r.text).not.toMatch(/T-\d/i);
  });

  it("does not leak through a long chain of assembling removals", () => {
    const r = validateCitations("T-" + "T-1".repeat(21) + "T-99999", allowed);
    expect(r.text).not.toMatch(/T-\d/i);
  });

  it("folds look-alike dashes, letters, digits and invisible characters", () => {
    const attacks = [
      "T\u201199999",
      "T\u221299999",
      "\uFF34-\uFF19\uFF19\uFF19\uFF19\uFF19",
      "\u0422-99999",
      "T-9\u200B9999",
      "T-99\uDB40\uDC4199",
    ];
    for (const a of attacks) {
      const r = validateCitations(`see [${a}]`, allowed);
      expect(r.text).not.toMatch(/T-\d/i);
      expect(r.stripped).toHaveLength(1);
    }
  });

  it("property: no disallowed id survives random text", () => {
    let seed = 20261129;
    const rnd = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const pieces = [
      "T-",
      "T-1",
      "T-T-1",
      "t-",
      "[",
      "]",
      ",",
      " ",
      "0",
      "1",
      "9",
      "12",
      "345",
      "00012",
      "x",
      "\n",
      "T-00012",
      "T-00345",
      "(",
      ")",
    ];
    for (let n = 0; n < 2000; n++) {
      let s = "";
      const len = 1 + Math.floor(rnd() * 25);
      for (let i = 0; i < len; i++) s += pieces[Math.floor(rnd() * pieces.length)];
      const out = validateCitations(s, allowed).text;
      for (const m of out.matchAll(/(?<![A-Za-z0-9])T-\d+/gi)) {
        expect(allowed).toContain(m[0]);
      }
    }
  }, 20_000);
});
