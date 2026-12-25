/** Pure request policy for the public demo (ADR-038). No I/O: the proxy applies the decision. */

export const DEMO_MAX_BODY_BYTES = 8_000;
export const DEMO_RATE_LIMIT = { max: 20, windowMs: 60_000 } as const;
/**
 * Pages and read routes per window and address. Looser than the POST limit because one page view
 * is many requests: Next prefetches every visible link.
 */
export const DEMO_READ_LIMIT = 300;

export type DemoDecision =
  | { action: "read-limit" }
  | { action: "deny"; status: 403; error: "demo_read_only" }
  | { action: "too_large"; status: 413; error: "payload_too_large" }
  | { action: "limit-check" };

export interface DemoRequest {
  method: string;
  pathname: string;
  headers: Pick<Headers, "get">;
}

type ApiRule = { method: "GET" | "POST"; pattern: RegExp; limited?: boolean };

/** Deny by default: an /api route that is not listed here is refused, including every new one. */
export const API_ALLOWLIST: readonly ApiRule[] = [
  { method: "GET", pattern: /^\/api\/actions$/ },
  { method: "GET", pattern: /^\/api\/actions\/[^/]+$/ },
  { method: "GET", pattern: /^\/api\/ai-usage$/ },
  { method: "GET", pattern: /^\/api\/ask\/log$/ },
  { method: "POST", pattern: /^\/api\/ask$/, limited: true },
  { method: "POST", pattern: /^\/api\/playbook$/, limited: true },
];

const DENY: DemoDecision = { action: "deny", status: 403, error: "demo_read_only" };
const TOO_LARGE: DemoDecision = { action: "too_large", status: 413, error: "payload_too_large" };
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Decoded, lower-cased, slash-trimmed path so `/API/Ask/` and `/%61pi/ask` cannot dodge a rule. */
function normalize(pathname: string): string {
  let p: string;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    return "/api/invalid";
  }
  p = p.toLowerCase();
  return p.length > 1 ? p.replace(/\/+$/, "") : p;
}

function bodyWithinCap(headers: Pick<Headers, "get">): boolean {
  const raw = headers.get("content-length");
  if (raw === null || !/^\d+$/.test(raw)) return false;
  return Number(raw) <= DEMO_MAX_BODY_BYTES;
}

export function evaluateDemoRequest(req: DemoRequest): DemoDecision {
  const method = req.method.toUpperCase();
  const path = normalize(req.pathname);

  // Server actions are POSTs to a page; the header marks them whatever the path.
  if (req.headers.get("next-action") !== null) return DENY;

  if (path !== "/api" && !path.startsWith("/api/")) {
    return SAFE_METHODS.has(method) ? { action: "read-limit" } : DENY;
  }

  const lookup = method === "HEAD" ? "GET" : method;
  const rule = API_ALLOWLIST.find((r) => r.method === lookup && r.pattern.test(path));
  if (!rule) return DENY;
  if (method === "POST" && !bodyWithinCap(req.headers)) return TOO_LARGE;
  return rule.limited ? { action: "limit-check" } : { action: "read-limit" };
}
