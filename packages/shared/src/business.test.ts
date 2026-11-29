import { describe, expect, it } from "vitest";
import { expectedLossCents, expectedSavedRevenue, mrrAtRisk } from "./business.js";

const A = [
  { pChurn: 0.5, mrrCents: 10_000 }, // 5000
  { pChurn: 0.1, mrrCents: 100_000 }, // 10000
  { pChurn: 1, mrrCents: 2_000 }, // 2000
];

describe("mrrAtRisk", () => {
  it("sums expected losses", () => {
    expect(mrrAtRisk(A)).toBe(17_000);
    expect(mrrAtRisk([])).toBe(0);
  });
  it("rejects invalid probabilities and amounts", () => {
    expect(() => mrrAtRisk([{ pChurn: 1.2, mrrCents: 1 }])).toThrow(RangeError);
    expect(() => mrrAtRisk([{ pChurn: 0.2, mrrCents: -1 }])).toThrow(RangeError);
  });
  it("rounds one account to whole cents", () => {
    expect(expectedLossCents({ pChurn: 0.333, mrrCents: 100 })).toBe(33);
  });
});

describe("expectedSavedRevenue", () => {
  it("takes the top k by expected loss, not by probability or MRR", () => {
    expect(expectedSavedRevenue(A, 1, 0.5)).toBe(5_000); // 10000 * 0.5
    expect(expectedSavedRevenue(A, 2, 0.5)).toBe(7_500); // (10000 + 5000) * 0.5
  });
  it("treats k larger than the list as the whole list", () => {
    expect(expectedSavedRevenue(A, 99, 1)).toBe(17_000);
  });
  it("is zero for k = 0 or an empty list", () => {
    expect(expectedSavedRevenue(A, 0, 1)).toBe(0);
    expect(expectedSavedRevenue([], 5, 1)).toBe(0);
  });
  it("handles save rates of 0 and 1", () => {
    expect(expectedSavedRevenue(A, 3, 0)).toBe(0);
    expect(expectedSavedRevenue(A, 3, 1)).toBe(mrrAtRisk(A));
  });
  it("rejects a bad k or save rate", () => {
    expect(() => expectedSavedRevenue(A, -1, 0.2)).toThrow(RangeError);
    expect(() => expectedSavedRevenue(A, 1.5, 0.2)).toThrow(RangeError);
    expect(() => expectedSavedRevenue(A, 1, 1.1)).toThrow(RangeError);
    expect(() => expectedSavedRevenue(A, 1, Number.NaN)).toThrow(RangeError);
  });
});
