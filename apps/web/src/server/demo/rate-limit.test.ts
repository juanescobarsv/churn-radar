import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEMO_RATE_LIMIT } from "./policy";
import {
  checkRateLimit,
  consumeMemory,
  consumeRead,
  ipKey,
  resetRateLimitMemory,
} from "./rate-limit";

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

describe("ipKey secret", () => {
  it("gives another key for another secret, and never the plain hash", () => {
    const h = new Headers({ "x-real-ip": "198.51.100.4" });
    expect(ipKey(h, "a")).not.toBe(ipKey(h, "b"));
    expect(ipKey(h)).not.toBe(createHash("sha256").update("198.51.100.4").digest("hex"));
  });
});

describe("ipKey for IPv6", () => {
  const key = (ip: string) => ipKey(new Headers({ "x-forwarded-for": ip }));
  it("groups one /64, whatever the notation, and separates two", () => {
    expect(key("2001:db8:1:2::1")).toBe(key("2001:DB8:1:2:ffff:0:0:9"));
    expect(key("2001:db8:1:2::1")).toBe(key("2001:0db8:0001:0002::"));
    expect(key("2001:db8:1:2::1")).not.toBe(key("2001:db8:1:3::1"));
  });
  it("treats an IPv4-mapped address as its IPv4 address", () => {
    expect(key("::ffff:203.0.113.9")).toBe(key("203.0.113.9"));
    expect(key("::ffff:203.0.113.9")).not.toBe(key("::ffff:203.0.113.10"));
  });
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

describe("page reads and Ask", () => {
  it("are counted apart, so many readers cannot reset an Ask counter", async () => {
    for (let i = 0; i < DEMO_RATE_LIMIT.max; i++) await checkRateLimit("k", undefined, NOW);
    for (let i = 0; i < 6_000; i++) consumeRead(`reader-${i}`, NOW);
    expect((await checkRateLimit("k", undefined, NOW)).allowed).toBe(false);
    expect(consumeRead("k", NOW).allowed).toBe(true);
  });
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
