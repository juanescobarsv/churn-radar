import { createHmac, randomBytes } from "node:crypto";
import { isIPv6 } from "node:net";
import { createOwnerPool } from "@churn/db";
import type { Pool } from "pg";
import { DEMO_RATE_LIMIT, DEMO_READ_LIMIT } from "./policy";

export interface RateResult {
  allowed: boolean;
  retryAfterSec: number;
}

const MAX_MEMORY_KEYS = 5_000;
const PG_TIMEOUT_MS = 1_500;
const processSecret = randomBytes(32).toString("hex");

type Counters = Map<string, { windowStart: number; count: number }>;
// One map per limit: page reads must not push out the counters of Ask and playbook.
const askCounters: Counters = new Map();
const readCounters: Counters = new Map();

/**
 * The part of an address that identifies one client: an IPv6 connection usually owns a whole /64,
 * so only that prefix counts. IPv4, and anything that is not an address, is used as it is.
 */
function clientNetwork(ip: string): string {
  if (!isIPv6(ip) || ip.includes("%")) return ip;
  // The URL parser gives one canonical spelling: lower case, no leading zeros, "::" for the gap.
  const [head = "", tail] = new URL(`http://[${ip}]`).hostname.slice(1, -1).split("::");
  const left = head.split(":").filter(Boolean);
  const right = (tail ?? "").split(":").filter(Boolean);
  const groups = [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
  if (groups.slice(0, 5).every((g) => g === "0") && groups[5] === "ffff") {
    const bytes = groups.slice(6).flatMap((g) => [parseInt(g, 16) >> 8, parseInt(g, 16) & 255]);
    return bytes.join(".");
  }
  return `${groups.slice(0, 4).join(":")}::/64`;
}

/**
 * Raw addresses are never stored or logged: only this keyed hash is, which cannot be matched to an
 * address without the secret. Stored counters need a secret that every instance shares, so the
 * proxy passes the counter connection string; without one, a random secret per process is enough.
 */
export function ipKey(headers: Pick<Headers, "get">, secret: string = processSecret): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || headers.get("x-real-ip")?.trim() || "unknown";
  return createHmac("sha256", secret).update(clientNetwork(ip)).digest("hex");
}

function windowOf(now: number): number {
  return now - (now % DEMO_RATE_LIMIT.windowMs);
}

function result(
  count: number,
  windowStart: number,
  now: number,
  max: number = DEMO_RATE_LIMIT.max,
): RateResult {
  const retryAfterSec = Math.max(
    1,
    Math.ceil((windowStart + DEMO_RATE_LIMIT.windowMs - now) / 1000),
  );
  return { allowed: count <= max, retryAfterSec };
}

function consume(memory: Counters, key: string, now: number, max?: number): RateResult {
  const windowStart = windowOf(now);
  const entry = memory.get(key);
  const count = entry?.windowStart === windowStart ? entry.count + 1 : 1;
  if (entry === undefined && memory.size >= MAX_MEMORY_KEYS) {
    for (const [k, v] of memory) if (v.windowStart !== windowStart) memory.delete(k);
    // Still full of live windows: drop the oldest insertion so the map stays bounded.
    if (memory.size >= MAX_MEMORY_KEYS) memory.delete(memory.keys().next().value as string);
  }
  memory.set(key, { windowStart, count });
  return result(count, windowStart, now, max);
}

export function consumeMemory(key: string, now: number): RateResult {
  return consume(askCounters, key, now);
}

export function consumeRead(key: string, now: number): RateResult {
  return consume(readCounters, key, now, DEMO_READ_LIMIT);
}

/** Atomic upsert on the counter table. The role behind `pool` may touch only that table. */
export async function consumePostgres(
  pool: Pick<Pool, "query">,
  key: string,
  now: number,
): Promise<RateResult> {
  const windowStart = windowOf(now);
  const { rows } = await pool.query<{ count: number }>(
    `INSERT INTO demo_rate_limit (key, window_start, count) VALUES ($1, $2, 1)
     ON CONFLICT (key, window_start) DO UPDATE SET count = demo_rate_limit.count + 1
     RETURNING count`,
    [key, new Date(windowStart)],
  );
  if (Math.random() < 0.01) {
    // Needs the DELETE grant; without it the old rows stay and the error is ignored.
    void Promise.resolve(
      pool.query("DELETE FROM demo_rate_limit WHERE window_start < $1", [
        new Date(now - 3_600_000),
      ]),
    ).catch(() => undefined);
  }
  return result(rows[0]?.count ?? Number.POSITIVE_INFINITY, windowStart, now);
}

let pool: Pool | undefined;
let warned = false;

/** Postgres counter when `url` is set; any failure falls back to the in-memory window and is logged once. */
export async function checkRateLimit(
  key: string,
  url: string | undefined,
  now = Date.now(),
): Promise<RateResult> {
  if (url) {
    try {
      pool ??= createOwnerPool(url, 2);
      return await Promise.race([
        consumePostgres(pool, key, now),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("rate limit store timeout")), PG_TIMEOUT_MS).unref(),
        ),
      ]);
    } catch (err) {
      if (!warned) {
        warned = true;
        console.warn(
          "demo rate limiter: postgres failed, using memory",
          (err as { code?: string }).code,
        );
      }
    }
  }
  return consumeMemory(key, now);
}

/** Test hook. */
export function resetRateLimitMemory(): void {
  askCounters.clear();
  readCounters.clear();
  warned = false;
}
