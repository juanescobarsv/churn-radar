import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { DEMO_MAX_BODY_BYTES, evaluateDemoRequest, type DemoDecision } from "./policy";

const API_DIR = fileURLToPath(new URL("../../app/api", import.meta.url));
const T = 10_000;

type Outcome = "read-limit" | "deny" | "limit-check";

/** Every exported route handler and what the demo does with it. A new route must be added here. */
const EXPECTED: Record<string, Outcome> = {
  "GET /api/actions": "read-limit",
  "GET /api/actions/[id]": "read-limit",
  "POST /api/actions/propose": "deny",
  "POST /api/actions/[id]/approve": "deny",
  "POST /api/actions/[id]/edit": "deny",
  "POST /api/actions/[id]/reject": "deny",
  "GET /api/ai-usage": "read-limit",
  "GET /api/ask/log": "read-limit",
  "POST /api/ask": "limit-check",
  "POST /api/playbook": "limit-check",
};

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? routeFiles(join(dir, e.name))
      : e.name === "route.ts" || e.name === "route.tsx"
        ? [join(dir, e.name)]
        : [],
  );
}

function discoveredHandlers(): string[] {
  return routeFiles(API_DIR).flatMap((file) => {
    const route = `/api/${relative(API_DIR, join(file, ".."))
      .split(sep)
      .filter(Boolean)
      .join("/")}`.replace(/\/$/, "");
    const src = readFileSync(file, "utf8");
    const methods = [
      ...src.matchAll(
        /export\s+(?:async\s+function|function|const)\s+(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\b/g,
      ),
    ].map((m) => m[1]);
    return methods.map((m) => `${m} ${route}`);
  });
}

function decide(method: string, pathname: string, headers: Record<string, string> = {}) {
  const h = new Headers(headers);
  return evaluateDemoRequest({ method, pathname, headers: h });
}

const withBody = { "content-length": "100" };

describe("every API route has an explicit demo outcome", () => {
  const handlers = discoveredHandlers();

  it("finds the route files", () => {
    expect(handlers.length).toBeGreaterThan(0);
  });

  it("lists exactly the discovered handlers (a new route fails until it is added)", () => {
    expect([...handlers].sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  it.each(Object.entries(EXPECTED))(
    "%s -> %s",
    (key, outcome) => {
      const [method, route] = key.split(" ") as [string, string];
      const path = route.replace(/\[[^\]]+\]/g, "7");
      expect(decide(method, path, withBody).action).toBe(outcome);
    },
    T,
  );
});

describe("deny rules", () => {
  it(
    "refuses with the stable code",
    () => {
      expect(decide("POST", "/api/actions/propose", withBody)).toEqual({
        action: "deny",
        status: 403,
        error: "demo_read_only",
      });
    },
    T,
  );

  it(
    "refuses unknown /api paths and methods",
    () => {
      expect(decide("GET", "/api/new-thing").action).toBe("deny");
      expect(decide("DELETE", "/api/actions/7").action).toBe("deny");
      expect(decide("PUT", "/api/ask", withBody).action).toBe("deny");
      expect(decide("OPTIONS", "/api/ask").action).toBe("deny");
      expect(decide("GET", "/api/actions/7/approve").action).toBe("deny");
    },
    T,
  );

  it(
    "cannot be dodged by case, slashes or encoding",
    () => {
      expect(decide("POST", "/API/Actions/Propose", withBody).action).toBe("deny");
      expect(decide("POST", "/api/actions/propose/", withBody).action).toBe("deny");
      expect(decide("POST", "/%61pi/actions/propose", withBody).action).toBe("deny");
      expect(decide("GET", "/api/%E0%A4%A").action).toBe("deny");
    },
    T,
  );

  it(
    "refuses any request carrying a next-action header",
    () => {
      expect(decide("POST", "/accounts/1", { "next-action": "abc" }).action).toBe("deny");
      expect(decide("GET", "/", { "next-action": "abc" }).action).toBe("deny");
    },
    T,
  );

  it(
    "allows safe methods on pages and refuses the rest",
    () => {
      for (const m of ["GET", "HEAD", "OPTIONS"])
        expect(decide(m, "/accounts").action).toBe("read-limit");
      for (const m of ["POST", "PUT", "PATCH", "DELETE"]) {
        expect(decide(m, "/accounts", withBody).action).toBe("deny");
      }
    },
    T,
  );
});

describe("body cap", () => {
  const post = (len?: string): DemoDecision =>
    decide("POST", "/api/ask", len === undefined ? {} : { "content-length": len });

  it(
    "accepts up to the cap and refuses above, missing or malformed",
    () => {
      expect(post(String(DEMO_MAX_BODY_BYTES)).action).toBe("limit-check");
      const big = post(String(DEMO_MAX_BODY_BYTES + 1));
      expect(big).toEqual({ action: "too_large", status: 413, error: "payload_too_large" });
      expect(post().action).toBe("too_large");
      expect(post("abc").action).toBe("too_large");
      expect(post("-5").action).toBe("too_large");
    },
    T,
  );

  it(
    "checks the body of an unlisted POST after the allowlist",
    () => {
      expect(decide("POST", "/api/actions/propose").action).toBe("deny");
    },
    T,
  );
});
