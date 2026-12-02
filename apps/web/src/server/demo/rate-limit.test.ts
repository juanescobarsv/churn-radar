import { afterEach, describe, expect, it, vi } from "vitest";
import { DEMO_RATE_LIMIT } from "./policy";
import { checkRateLimit, consumeMemory, ipKey, resetRateLimitMemory } from "./rate-limit";

const T = 10_000;
const NOW = 1_800_000_000_000;

afterEach(() => {
  resetRateLimitMemory();
  vi.restoreAllMocks();
});

describe("ipKey", () => {
  it(
    "uses the first forwarded hop, then x-real-ip, then unknown, and only returns a hash",
    () => {
      const a = ipKey(new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" }));
      const b = ipKey(new Headers({ "x-forwarded-for": "203.0.113.9", "x-real-ip": "1.1.1.1" }));
      const c = ipKey(new Headers({ "x-real-ip": "198.51.100.4" }));
      const d = ipKey(new Headers());
      expect(a).toBe(b);
      expect(new Set([a, c, d]).size).toBe(3);
      for (const k of [a, c, d]) expect(k).toMatch(/^[0-9a-f]{64}$/);
      expect(a).not.toContain("203.0.113.9");
      expect(d).toBe(ipKey(new Headers({ "x-forwarded-for": "" })));
    },
    T,
  );
});

describe("in-memory window", () => {
  it(
    "allows the limit, refuses the next call and resets in the next window",
    () => {
      const { max, windowMs } = DEMO_RATE_LIMIT;
      for (let i = 0; i < max; i++) expect(consumeMemory("k", NOW).allowed).toBe(true);
      const over = consumeMemory("k", NOW);
      expect(over.allowed).toBe(false);
      expect(over.retryAfterSec).toBeGreaterThanOrEqual(1);
      expect(over.retryAfterSec).toBeLessThanOrEqual(windowMs / 1000);
      expect(consumeMemory("other", NOW).allowed).toBe(true);
      expect(consumeMemory("k", NOW + windowMs).allowed).toBe(true);
    },
    T,
  );

  it(
    "stays bounded under many distinct keys",
    () => {
      for (let i = 0; i < DEMO_RATE_LIMIT.max; i++) consumeMemory("key-0", NOW);
      expect(consumeMemory("key-0", NOW).allowed).toBe(false);
      for (let i = 1; i < 6_000; i++) consumeMemory(`key-${i}`, NOW);
      expect(consumeMemory("key-0", NOW).allowed).toBe(true);
      expect(consumeMemory("fresh", NOW).allowed).toBe(true);
    },
    T,
  );
});

describe("checkRateLimit fallback", () => {
  it(
    "uses memory when no URL is set",
    async () => {
      const r = await checkRateLimit("nourl", undefined, NOW);
      expect(r.allowed).toBe(true);
    },
    T,
  );

  it(
    "falls back to memory, still limits, and warns once without the URL when postgres fails",
    async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const url = "postgres://rl:rl@127.0.0.1:1/none";
      let last = await checkRateLimit("fb", url, NOW);
      for (let i = 0; i < DEMO_RATE_LIMIT.max; i++) last = await checkRateLimit("fb", url, NOW);
      expect(last.allowed).toBe(false);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(warn.mock.calls)).not.toContain("rl:rl");
    },
    T * 3,
  );
});
