import { aiCalls } from "@churn/db/schema";
import { type Tracer, SpanStatusCode, trace } from "@opentelemetry/api";
import { isLlmError } from "../llm/errors.js";
import type { LlmProvider, LlmRequest, LlmResponse, ProviderName } from "../llm/types.js";
import { type BudgetGuard, type Reservation, allowAllBudget } from "./budget.js";
import { PRICE_TABLE_DATE, estimateCostUsd, estimateRequestCostUsd } from "./prices.js";

/** One `ai_calls` row, minus id and created_at. No prompt or ticket text. */
export interface AiCallRecord {
  requestId: string;
  feature: string;
  provider: string;
  model: string;
  promptVersion: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  latencyMs: number;
  estCostUsd: string;
  status: "ok" | "error";
  errorCode: string | null;
  bucket: "app" | "eval";
}

export interface AiCallSink {
  record(row: AiCallRecord): Promise<void>;
}

export interface AccountingDeps {
  sink: AiCallSink;
  budget?: BudgetGuard;
  tracer?: Tracer;
  /** Called when logging fails; a logging failure never fails the request. */
  onLogError?: (err: unknown) => void;
}

const LIVE: readonly ProviderName[] = ["claude-cli", "anthropic-api"];

/** Sink that inserts into `ai_calls` through a Drizzle client (structurally typed, no DB in tests). */
export function createDbSink(db: {
  insert: (table: typeof aiCalls) => {
    values: (row: typeof aiCalls.$inferInsert) => PromiseLike<unknown>;
  };
}): AiCallSink {
  return {
    async record(row) {
      await db.insert(aiCalls).values(row);
    },
  };
}

function usageOf(res: LlmResponse | undefined) {
  return {
    inputTokens: res?.usage.inputTokens ?? 0,
    outputTokens: res?.usage.outputTokens ?? 0,
    cacheReadTokens: res?.usage.cacheReadTokens ?? 0,
  };
}

/**
 * Wraps a provider: budget reservation before live calls, one `ai_calls` row and one `ai.call`
 * span per request. OTel is the API only; spans export only when the app registers an SDK with an
 * OTLP endpoint.
 */
export function withAccounting(provider: LlmProvider, deps: AccountingDeps): LlmProvider {
  const budget = deps.budget ?? allowAllBudget;
  const tracer = deps.tracer ?? trace.getTracer("churn-radar");
  return {
    name: provider.name,
    async complete(req: LlmRequest, signal?: AbortSignal) {
      const live = LIVE.includes(provider.name);
      let reservation: Reservation | undefined;
      if (live) {
        reservation = await budget.reserve({
          bucket: req.bucket,
          provider: provider.name,
          feature: req.feature,
          estCostUsd: estimateRequestCostUsd(req),
        });
      }
      const span = tracer.startSpan("ai.call");
      const started = Date.now();
      let res: LlmResponse | undefined;
      let failure: unknown;
      try {
        res = await provider.complete(req, signal);
        return res;
      } catch (err) {
        failure = err;
        throw err;
      } finally {
        const model = res?.model ?? (req.tier === "fast" ? "haiku" : "sonnet");
        const usage = usageOf(res);
        const latencyMs = res?.latencyMs ?? Date.now() - started;
        const errorCode = failure ? (isLlmError(failure) ? failure.code : "unknown") : null;
        const cost = res ? estimateCostUsd(res.model, res.usage) : 0;
        const attrs = {
          "ai.request_id": req.requestId,
          "ai.feature": req.feature,
          "ai.provider": provider.name,
          "ai.model": model,
          "ai.prompt_version": req.promptVersion,
          "ai.bucket": req.bucket,
          "ai.input_tokens": usage.inputTokens,
          "ai.output_tokens": usage.outputTokens,
          "ai.cache_read_tokens": usage.cacheReadTokens,
          "ai.latency_ms": latencyMs,
          "ai.est_cost_usd": cost,
          "ai.price_table_date": PRICE_TABLE_DATE,
          "ai.status": failure ? "error" : "ok",
        };
        if (reservation) {
          try {
            await budget.settle?.(reservation, cost);
          } catch (settleErr) {
            try {
              deps.onLogError?.(settleErr);
            } catch {
              // never let a logging hook fail the request
            }
          }
        }
        span.setAttributes(attrs);
        if (failure) {
          span.setAttribute("ai.error_code", errorCode ?? "unknown");
          span.setStatus({ code: SpanStatusCode.ERROR });
        }
        span.end();
        try {
          await deps.sink.record({
            requestId: req.requestId,
            feature: req.feature,
            provider: provider.name,
            model,
            promptVersion: req.promptVersion,
            ...usage,
            latencyMs,
            estCostUsd: cost.toFixed(4),
            status: failure ? "error" : "ok",
            errorCode,
            bucket: req.bucket,
          });
        } catch (logErr) {
          try {
            deps.onLogError?.(logErr);
          } catch {
            // never let a logging hook fail the request
          }
        }
      }
    },
  };
}
