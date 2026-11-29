import { describe, expect, it } from "vitest";
import {
  DEFAULT_SAVE_RATE,
  DEFAULT_TOP_K,
  PoisonKind,
  Segment,
  SignalKey,
  TicketTheme,
  Verdict,
} from "./domain.js";

describe("domain enums", () => {
  it("parse their own options and reject others", () => {
    for (const e of [Segment, SignalKey, TicketTheme, PoisonKind, Verdict]) {
      for (const v of e.options) expect(e.parse(v)).toBe(v);
      expect(e.safeParse("nope").success).toBe(false);
    }
  });
  it("ticket-theme signals are a subset of SignalKey", () => {
    for (const t of TicketTheme.options.filter((t) => t !== "neutral")) {
      expect(SignalKey.options).toContain(t);
    }
  });
  it("has sane default assumptions", () => {
    expect(DEFAULT_TOP_K).toBeGreaterThan(0);
    expect(DEFAULT_SAVE_RATE).toBeGreaterThan(0);
    expect(DEFAULT_SAVE_RATE).toBeLessThanOrEqual(1);
  });
});
