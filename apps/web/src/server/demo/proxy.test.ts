import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";
import { resetEnvCache } from "@/server/env";
import { DEMO_RATE_LIMIT, DEMO_READ_LIMIT } from "./policy";
import { resetRateLimitMemory } from "./rate-limit";

const T = 10_000;
// The window is a clock minute: start just before one ends, and only the test moves the clock.
const WINDOW_END = Date.parse("2026-12-24T12:01:00Z");

function setMode(value: "0" | "1"): void {
  vi.stubEnv("PUBLIC_DEMO", value);
  vi.stubEnv("DATABASE_URL_RATELIMIT", "");
  resetEnvCache();
}

function req(method: string, path: string, headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost${path}`, { method, headers });
}

beforeEach(() => {
  vi.useFakeTimers({ now: WINDOW_END - 100, toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  resetEnvCache();
  resetRateLimitMemory();
});

describe("proxy", () => {
  it(
    "passes a local request when the mode is off",
    async () => {
      setMode("0");
      const res = await proxy(req("POST", "/api/actions/propose", { host: "localhost" }));
      expect(res.status).toBe(200);
      expect(res.headers.get("x-middleware-next")).toBe("1");
    },
    T,
  );

  it(
    "answers a mutating request with exactly demo_read_only and no-store",
    async () => {
      setMode("1");
      const res = await proxy(req("POST", "/api/actions/1/approve", { "content-length": "10" }));
      expect(res.status).toBe(403);
      expect(await res.text()).toBe('{"error":"demo_read_only"}');
      expect(res.headers.get("cache-control")).toBe("no-store");
    },
    T,
  );

  it(
    "answers an oversized body with 413",
    async () => {
      setMode("1");
      const res = await proxy(req("POST", "/api/ask", { "content-length": "9000" }));
      expect(res.status).toBe(413);
      expect(await res.json()).toEqual({ error: "payload_too_large" });
    },
    T,
  );

  it(
    "lets a read through and rate limits POST /api/ask per IP",
    async () => {
      setMode("1");
      expect((await proxy(req("GET", "/api/actions"))).headers.get("x-middleware-next")).toBe("1");
      const headers = { "content-length": "20", "x-forwarded-for": "203.0.113.50" };
      for (let i = 0; i < DEMO_RATE_LIMIT.max; i++) {
        expect((await proxy(req("POST", "/api/ask", headers))).status).toBe(200);
      }
      const over = await proxy(req("POST", "/api/ask", headers));
      expect(over.status).toBe(429);
      expect(await over.json()).toEqual({ error: "rate_limited" });
      expect(over.headers.get("retry-after")).toBe("1");
      const other = await proxy(
        req("POST", "/api/ask", { ...headers, "x-forwarded-for": "198.51.100.1" }),
      );
      expect(other.status).toBe(200);
      vi.setSystemTime(WINDOW_END);
      expect((await proxy(req("POST", "/api/ask", headers))).status).toBe(200);
    },
    T * 3,
  );

  it(
    "applies the looser read limit to pages without touching the Ask allowance",
    async () => {
      setMode("1");
      const headers = { "x-forwarded-for": "203.0.113.60" };
      for (let i = 0; i < DEMO_READ_LIMIT; i++) {
        expect((await proxy(req("GET", "/accounts/1", headers))).status).toBe(200);
      }
      expect((await proxy(req("GET", "/tickets/1", headers))).status).toBe(429);
      const ask = await proxy(req("POST", "/api/ask", { ...headers, "content-length": "20" }));
      expect(ask.status).toBe(200);
      vi.setSystemTime(WINDOW_END);
      expect((await proxy(req("GET", "/tickets/1", headers))).status).toBe(200);
    },
    T * 3,
  );
});
