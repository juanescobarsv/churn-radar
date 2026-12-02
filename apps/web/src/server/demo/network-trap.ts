import childProcess from "node:child_process";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { vi } from "vitest";

export interface NetworkTrap {
  /** Every blocked attempt, as "<channel> <target>". */
  readonly attempts: string[];
  /** True for every host except loopback and the allowed ones, so model hosts are trapped. */
  blocks(host: string): boolean;
  restore(): void;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function hostOf(target: unknown): string {
  if (typeof target === "string") return URL.canParse(target) ? new URL(target).hostname : target;
  if (target instanceof URL) return target.hostname;
  if (target instanceof Request) return new URL(target.url).hostname;
  if (typeof target === "object" && target !== null) {
    const o = target as { hostname?: string; host?: string };
    return o.hostname ?? o.host ?? "localhost";
  }
  return "localhost";
}

/**
 * Records and throws on any outbound attempt through fetch, http(s), sockets or child processes,
 * except loopback and `allowedHosts` (the test database). Call `restore()` when done.
 */
export function installNetworkTrap(allowedHosts: readonly string[] = []): NetworkTrap {
  const attempts: string[] = [];
  const allowed = new Set([...LOOPBACK, ...allowedHosts]);
  const spies: { mockRestore(): void }[] = [];

  const guard = (channel: string, host: string) => {
    if (allowed.has(host)) return;
    attempts.push(`${channel} ${host}`);
    throw new Error(`network trap: ${channel} ${host}`);
  };

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: unknown, init?: unknown) => {
    guard("fetch", hostOf(input));
    return origFetch(input as RequestInfo, init as RequestInit);
  }) as typeof fetch;

  for (const [name, mod] of [
    ["http", http],
    ["https", https],
  ] as const) {
    for (const fn of ["request", "get"] as const) {
      const orig = mod[fn] as (...a: unknown[]) => unknown;
      spies.push(
        vi.spyOn(mod, fn).mockImplementation(((...args: unknown[]) => {
          guard(`${name}.${fn}`, hostOf(args[0]));
          return orig(...args);
        }) as never),
      );
    }
  }

  const origConnect = net.Socket.prototype.connect as (...a: unknown[]) => unknown;
  spies.push(
    vi.spyOn(net.Socket.prototype, "connect").mockImplementation(function (
      this: net.Socket,
      ...args: unknown[]
    ) {
      // net.connect passes pre-normalized args as one array; Socket#connect takes (options|port, host).
      const first = Array.isArray(args[0]) ? args[0][0] : args[0];
      if (typeof first === "string") return origConnect.apply(this, args); // unix socket path
      const isPath = typeof first === "object" && first !== null && "path" in first;
      if (!isPath) {
        const host = typeof first === "object" ? hostOf(first) : String(args[1] ?? "localhost");
        guard("net.connect", host);
      }
      return origConnect.apply(this, args);
    } as never),
  );

  for (const fn of [
    "spawn",
    "spawnSync",
    "exec",
    "execSync",
    "execFile",
    "execFileSync",
    "fork",
  ] as const) {
    spies.push(
      vi.spyOn(childProcess, fn).mockImplementation(((cmd: unknown) => {
        attempts.push(`child_process.${fn} ${String(cmd)}`);
        throw new Error(`network trap: child_process.${fn}`);
      }) as never),
    );
  }

  return {
    attempts,
    blocks: (host) => !allowed.has(host),
    restore() {
      globalThis.fetch = origFetch;
      for (const s of spies) s.mockRestore();
    },
  };
}
