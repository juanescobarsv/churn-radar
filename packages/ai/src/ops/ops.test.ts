import { SpanStatusCode, type Tracer } from "@opentelemetry/api";
import { describe, expect, it, vi } from "vitest";
import { LlmError } from "../llm/errors.js";
import { createFakeProvider } from "../llm/providers/fake.js";
import type { LlmProvider, LlmRequest } from "../llm/types.js";
import { type AiCallRecord, createDbSink, withAccounting } from "./accounting.js";
import type { BudgetGuard } from "./budget.js";
import { PRICE_TABLE_DATE, estimateCostUsd, estimateRequestCostUsd } from "./prices.js";

const req: LlmRequest = {
  feature: "ask",
  tier: "fast",
  promptVersion: "v1",
  system: "SECRET SYSTEM",
  messages: [{ role: "user", content: "TICKET TEXT" }],
  maxOutputTokens: 100,
  replay: { input: "q", step: 0 },
  requestId: "req-1",
  bucket: "eval",
};

function liveStub(
  impl: () => Promise<{ text: string }>,
  name: "claude-cli" | "replay" = "claude-cli",
): LlmProvider {
  return {
    name,
    complete: async () => {
      const { text } = await impl();
      return {
        text,
        usage: { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 2000 },
        model: "claude-haiku-5-5",
        provider: name,
        latencyMs: 42,
      };
    },
  };
}

function spyTracer() {
  const span = {
    setAttributes: vi.fn(),
    setAttribute: vi.fn(),
    setStatus: vi.fn(),
    end: vi.fn(),
  };
  const tracer = { startSpan: vi.fn(() => span) } as unknown as Tracer;
  return { span, tracer };
}

describe("estimateRequestCostUsd", () => {
  it("covers the full output allowance and grows with the prompt and the tier", () => {
    expect(estimateRequestCostUsd(req)).toBeGreaterThan((req.maxOutputTokens * 5) / 1_000_000);
    expect(estimateRequestCostUsd({ ...req, system: "x".repeat(9000) })).toBeGreaterThan(
      estimateRequestCostUsd(req),
    );
    expect(estimateRequestCostUsd({ ...req, tier: "smart" })).toBeGreaterThan(
      estimateRequestCostUsd(req),
    );
  });
});

describe("estimateCostUsd", () => {
  it("prices by family, 0 for unknown models, table is dated", () => {
    expect(PRICE_TABLE_DATE).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const usage = { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 1_000_000 };
    expect(estimateCostUsd("claude-haiku-5-5", usage)).toBeGreaterThan(0);
    expect(estimateCostUsd("sonnet", usage)).toBeGreaterThan(estimateCostUsd("haiku", usage));
    expect(estimateCostUsd("replay-model", usage)).toBe(0);
  });
});

const reservation = { day: "today", bucket: "eval" as const, estCostUsd: 0.01 };

describe("withAccounting", () => {
  it("settles the reservation it was given, also when the call fails", async () => {
    const settle = vi.fn(async () => undefined);
    const deps = {
      sink: { record: async () => undefined },
      budget: { reserve: async () => reservation, settle },
    };
    await withAccounting(
      liveStub(async () => ({ text: "x" })),
      deps,
    ).complete(req);
    expect(settle).toHaveBeenLastCalledWith(reservation, expect.closeTo(0.0037, 6));
    const failing = withAccounting(
      liveStub(async () => {
        throw new LlmError("cli_timeout", "slow");
      }),
      deps,
    );
    await expect(failing.complete(req)).rejects.toThrow();
    expect(settle).toHaveBeenLastCalledWith(reservation, 0);
  });

  it("records one row and one span without prompt text", async () => {
    const rows: AiCallRecord[] = [];
    const { span, tracer } = spyTracer();
    const p = withAccounting(
      liveStub(async () => ({ text: "out" })),
      { sink: { record: async (r) => void rows.push(r) }, tracer },
    );
    const res = await p.complete(req);
    expect(res.text).toBe("out");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      requestId: "req-1",
      feature: "ask",
      provider: "claude-cli",
      model: "claude-haiku-5-5",
      promptVersion: "v1",
      inputTokens: 1000,
      outputTokens: 500,
      cacheReadTokens: 2000,
      latencyMs: 42,
      status: "ok",
      errorCode: null,
      bucket: "eval",
    });
    expect(Number(rows[0]?.estCostUsd)).toBeGreaterThan(0);
    expect(tracer.startSpan).toHaveBeenCalledWith("ai.call");
    expect(span.end).toHaveBeenCalledOnce();
    const dumped = JSON.stringify([rows, span.setAttributes.mock.calls]);
    expect(dumped).not.toContain("TICKET TEXT");
    expect(dumped).not.toContain("SECRET SYSTEM");
  });

  it("records failures with the error code and re-throws", async () => {
    const rows: AiCallRecord[] = [];
    const { span, tracer } = spyTracer();
    const p = withAccounting(
      liveStub(async () => {
        throw new LlmError("cli_timeout", "slow");
      }),
      { sink: { record: async (r) => void rows.push(r) }, tracer },
    );
    await expect(p.complete(req)).rejects.toMatchObject({ code: "cli_timeout" });
    expect(rows[0]).toMatchObject({
      status: "error",
      errorCode: "cli_timeout",
      estCostUsd: "0.0000",
    });
    expect(span.setStatus).toHaveBeenCalledWith({ code: SpanStatusCode.ERROR });
  });

  it("a logging failure never fails the request", async () => {
    const onLogError = vi.fn();
    const p = withAccounting(
      liveStub(async () => ({ text: "ok" })),
      {
        sink: {
          record: async () => {
            throw new Error("db down");
          },
        },
        onLogError,
      },
    );
    await expect(p.complete(req)).resolves.toMatchObject({ text: "ok" });
    expect(onLogError).toHaveBeenCalledOnce();
  });

  it("reserves budget before live calls only", async () => {
    const reserve = vi.fn(async () => reservation);
    const budget: BudgetGuard = { reserve };
    const sink = { record: async () => undefined };
    await withAccounting(
      liveStub(async () => ({ text: "x" })),
      { sink, budget },
    ).complete(req);
    expect(reserve).toHaveBeenCalledWith({
      bucket: "eval",
      provider: "claude-cli",
      feature: "ask",
      estCostUsd: estimateRequestCostUsd(req),
    });
    reserve.mockClear();
    await withAccounting(createFakeProvider(["x"]), { sink, budget }).complete(req);
    await withAccounting(
      liveStub(async () => ({ text: "x" }), "replay"),
      { sink, budget },
    ).complete(req);
    expect(reserve).not.toHaveBeenCalled();
  });

  it("an exhausted budget refuses the call without invoking the provider", async () => {
    const inner = vi.fn(async () => ({ text: "x" }));
    const p = withAccounting(liveStub(inner), {
      sink: { record: async () => undefined },
      budget: {
        reserve: async () => {
          throw new LlmError("budget_exhausted", "no");
        },
      },
    });
    await expect(p.complete(req)).rejects.toMatchObject({ code: "budget_exhausted" });
    expect(inner).not.toHaveBeenCalled();
  });
});

describe("createDbSink", () => {
  it("inserts the row into ai_calls", async () => {
    const values = vi.fn(async () => undefined);
    const insert = vi.fn(() => ({ values }));
    const row: AiCallRecord = {
      requestId: "r",
      feature: "ask",
      provider: "fake",
      model: "m",
      promptVersion: "v1",
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      latencyMs: 0,
      estCostUsd: "0.0000",
      status: "ok",
      errorCode: null,
      bucket: "app",
    };
    await createDbSink({ insert } as never).record(row);
    expect(values).toHaveBeenCalledWith(row);
  });
});
