import { describe, expect, it } from "vitest";
import { toRiskBand } from "./risk-band.js";

describe("toRiskBand", () => {
  it.each([
    [0, "low"],
    [0.329, "low"],
    [0.33, "medium"],
    [0.659, "medium"],
    [0.66, "high"],
    [1, "high"],
  ] as const)("maps %s to %s", (score, band) => {
    expect(toRiskBand(score)).toBe(band);
  });

  it("rejects scores outside 0-1", () => {
    expect(() => toRiskBand(1.2)).toThrow();
    expect(() => toRiskBand(-0.1)).toThrow();
  });
});
