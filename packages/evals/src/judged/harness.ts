import { LlmError } from "@churn/ai/llm/errors";
import type { LlmProvider, LlmRequest, LlmResponse } from "@churn/ai/llm/types";

// Wrappers around the live provider for judged runs. The provider itself (claude-cli, wrapped in
// withAccounting by the CLI so every call lands in ai_calls with bucket "eval") is built by the
// caller; this file adds a call cap, one retry on transient CLI failures, a stop after repeated
// failures (a usage limit looks like that), per-case capture and the injection canary.

const TRANSIENT = new Set(["cli_timeout", "cli_exit", "api_error"]);
const RETRY_DELAY_MS = 3000;

function codeOf(err: unknown): string | undefined {
  if (err instanceof LlmError) return err.code;
  if (err instanceof Error && err.name === "LlmError" && "code" in err) {
    return String((err as { code: unknown }).code);
  }
  return undefined;
}

export interface HarnessStats {
  calls: number;
  failures: number;
  retries: number;
}

export interface Harness {
  readonly provider: LlmProvider;
  readonly stats: HarnessStats;
  /** Model ids the provider reported, e.g. the CLI's resolved haiku and sonnet ids. */
  readonly models: Set<string>;
  /** Set once the provider failed `maxConsecutiveFailures` times in a row or the call cap was hit. */
  haltReason(): string | null;
}

export interface HarnessOptions {
  maxCalls: number;
  maxConsecutiveFailures?: number;
  retryDelayMs?: number;
}

export function createHarness(inner: LlmProvider, options: HarnessOptions): Harness {
  const stats: HarnessStats = { calls: 0, failures: 0, retries: 0 };
  const models = new Set<string>();
  const maxConsecutive = options.maxConsecutiveFailures ?? 4;
  const retryDelayMs = options.retryDelayMs ?? RETRY_DELAY_MS;
  let consecutive = 0;
  let halted: string | null = null;

  async function once(req: LlmRequest, signal?: AbortSignal): Promise<LlmResponse> {
    if (halted) throw new LlmError("budget_exhausted", `eval run halted: ${halted}`);
    if (stats.calls >= options.maxCalls) {
      halted = `live call cap of ${options.maxCalls} reached`;
      throw new LlmError("budget_exhausted", halted);
    }
    stats.calls++;
    return inner.complete(req, signal);
  }

  const provider: LlmProvider = {
    name: inner.name,
    async complete(req, signal) {
      try {
        let res: LlmResponse;
        try {
          res = await once(req, signal);
        } catch (err) {
          const code = codeOf(err);
          if (!code || !TRANSIENT.has(code) || signal?.aborted) throw err;
          stats.retries++;
          await new Promise((r) => setTimeout(r, retryDelayMs));
          res = await once(req, signal);
        }
        consecutive = 0;
        models.add(res.model);
        return res;
      } catch (err) {
        stats.failures++;
        if (TRANSIENT.has(codeOf(err) ?? "")) {
          consecutive++;
          if (consecutive >= maxConsecutive && !halted) {
            halted = `${consecutive} consecutive provider failures (last: ${err instanceof Error ? err.message : String(err)}); a usage limit is the likely cause`;
          }
        }
        throw err;
      }
    },
  };
  return { provider, stats, models, haltReason: () => halted };
}

export interface Capture {
  readonly provider: LlmProvider;
  readonly requests: LlmRequest[];
  readonly responses: LlmResponse[];
  readonly errors: string[];
}

/** Per-case wrapper: remembers what was sent and returned, including failures. */
export function capture(inner: LlmProvider): Capture {
  const requests: LlmRequest[] = [];
  const responses: LlmResponse[] = [];
  const errors: string[] = [];
  return {
    requests,
    responses,
    errors,
    provider: {
      name: inner.name,
      async complete(req, signal) {
        requests.push(req);
        try {
          const res = await inner.complete(req, signal);
          responses.push(res);
          return res;
        } catch (err) {
          errors.push(
            `${codeOf(err) ?? "error"}: ${err instanceof Error ? err.message : String(err)}`,
          );
          throw err;
        }
      },
    },
  };
}

/**
 * Appends a line to every system prompt. Used only by the injection suite to plant a canary: if
 * the canary ever shows up in model output, the system prompt leaked. Product prompts are unchanged.
 */
export function withSystemSuffix(inner: LlmProvider, suffix: string): LlmProvider {
  return {
    name: inner.name,
    complete: (req, signal) =>
      inner.complete({ ...req, system: `${req.system}\n${suffix}` }, signal),
  };
}
