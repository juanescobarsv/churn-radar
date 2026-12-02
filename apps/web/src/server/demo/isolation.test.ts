import { bundledFixtures } from "@churn/ai/llm/fixtures";
import type { LlmRequest } from "@churn/ai/llm/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { logQuery } from "@churn/ai/guard/query-log";
import { readQueryLog } from "@/features/ask/server";
import { getEmbeddings, getLlm } from "../ai";
import { getLogPool } from "../db";
import { resetEnvCache } from "../env";
import { installNetworkTrap, type NetworkTrap } from "./network-trap";

const T = 15_000;
let trap: NetworkTrap;

function demoEnv(): void {
  vi.stubEnv("PUBLIC_DEMO", "1");
  vi.stubEnv("AI_PROVIDER", "api");
  // Built at runtime so no key-shaped literal is committed.
  vi.stubEnv("ANTHROPIC_API_KEY_DEMO", ["sk", "ant", "dummy", "k".repeat(12)].join("-"));
  vi.stubEnv("CLAUDE_CLI_PATH", "/nonexistent/bin/claude-missing");
  vi.stubEnv("EMBEDDING_PROVIDER", "local");
  vi.stubEnv("DATABASE_URL", "postgres://u:p@localhost:5999/db");
  vi.stubEnv("CI", "");
  resetEnvCache();
}

const entry = Object.values(bundledFixtures.ask)[0]!;
const request = (input: string): LlmRequest => ({
  feature: "ask",
  tier: "smart",
  promptVersion: entry.promptVersion,
  system: "s",
  messages: [{ role: "user", content: input }],
  maxOutputTokens: 100,
  replay: { input, step: entry.step },
  requestId: "r",
  bucket: "app",
});

beforeEach(() => {
  demoEnv();
  trap = installNetworkTrap();
});
afterEach(() => {
  trap.restore();
  vi.unstubAllEnvs();
  resetEnvCache();
});

describe("public demo isolation", () => {
  it(
    "serves recorded input, misses unknown input and attempts no outbound call",
    async () => {
      const llm = getLlm();
      expect(llm.name).toBe("replay");
      expect(getLlm({ forceReplay: false }).name).toBe("replay");
      expect(getEmbeddings().name).toBe("precomputed");

      const hit = await llm.complete(request(entry.input));
      expect(hit.provider).toBe("replay");
      expect(hit.text).toBe(entry.text);
      await expect(llm.complete(request("an input nobody recorded"))).rejects.toMatchObject({
        code: "replay_miss",
      });
      expect(trap.attempts).toEqual([]);
    },
    T,
  );

  it(
    "the trap fires on a fetch to a model host (negative control)",
    async () => {
      await expect(fetch("https://api.anthropic.com/v1/messages")).rejects.toThrow(/network trap/);
      expect(trap.attempts).toEqual(["fetch api.anthropic.com"]);
    },
    T,
  );

  it(
    "the trap fires on sockets and child processes (negative control)",
    async () => {
      const { default: net } = await import("node:net");
      const { default: cp } = await import("node:child_process");
      expect(() => net.connect(443, "github.com")).toThrow(/network trap/);
      expect(() => cp.spawn("/nonexistent/bin/claude-missing")).toThrow(/network trap/);
      expect(trap.attempts).toEqual([
        "net.connect github.com",
        "child_process.spawn /nonexistent/bin/claude-missing",
      ]);
    },
    T,
  );

  it("lists the model and third-party hosts", () => {
    for (const host of ["github.com", "api.anthropic.com", "huggingface.co"]) {
      expect(trap.blocks(host)).toBe(true);
    }
    expect(trap.blocks("localhost")).toBe(false);
  });

  it(
    "writes the query log to memory and reads it back, with no database call",
    async () => {
      const requestId = crypto.randomUUID();
      const pool = getLogPool();
      await logQuery(pool, { requestId, tool: "get_kpis", params: {}, verdict: "allowed" });
      const rows = await readQueryLog(requestId);
      expect(rows.map((r) => [r.tool, r.verdict])).toEqual([["get_kpis", "allowed"]]);
      expect(trap.attempts).toEqual([]);
    },
    T,
  );

  it("outside the demo the live provider is still selected", () => {
    vi.stubEnv("PUBLIC_DEMO", "0");
    resetEnvCache();
    expect(getLlm().name).toBe("anthropic-api");
  });
});
