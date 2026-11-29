import {
  isToolName,
  ToolInputs,
  ToolOutputs,
  type ToolFailure,
  type ToolName,
  type ToolRawInput,
  type ToolResult,
} from "@churn/shared/tools";
import { logQuery, type QueryLogEntry } from "../guard/query-log.js";
import type { ToolContext } from "./context.js";
import { IMPLS, Recorder, ToolError } from "./impl.js";

const MAX_LOGGED_REASON = 300;

function failure(
  tool: string,
  verdict: ToolFailure["verdict"],
  code: string,
  message: string,
): ToolFailure {
  return { ok: false, tool, verdict, code, message };
}

/**
 * Validates the arguments, runs the tool on the read-only pool, writes one `query_log` row, and
 * returns a typed result. It never throws: unknown tools and invalid arguments come back as a
 * `rejected` failure, and a logging failure never changes the result.
 */
export async function dispatchTool(
  name: string,
  rawArgs: unknown,
  ctx: ToolContext,
): Promise<ToolResult<ToolName>> {
  const base = { requestId: ctx.requestId, tool: name.slice(0, 100), params: rawArgs ?? {} };
  if (!isToolName(name)) {
    const result = failure(name, "rejected", "unknown_tool", `unknown tool "${name.slice(0, 60)}"`);
    await logQuery(ctx.log, { ...base, verdict: "rejected", reason: "unknown_tool" });
    return result;
  }
  const parsed = ToolInputs[name].safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const message = parsed.error.issues
      .slice(0, 5)
      .map((i) => `${i.path.join(".") || "arguments"}: ${i.message}`)
      .join("; ");
    await logQuery(ctx.log, {
      ...base,
      verdict: "rejected",
      reason: `invalid_arguments: ${message}`.slice(0, MAX_LOGGED_REASON),
    });
    return failure(name, "rejected", "invalid_arguments", message);
  }

  const rec = new Recorder(ctx.ro);
  const started = performance.now();
  const entry = (extra: Partial<QueryLogEntry>): QueryLogEntry => ({
    ...base,
    params: parsed.data,
    sql: rec.loggedSql ?? rec.sqls.join(";\n"),
    durationMs: rec.durationMs || Math.round(performance.now() - started),
    verdict: "allowed",
    ...extra,
  });
  try {
    // The implementation table is indexed by the validated name; the cast joins the two keyed types.
    const impl = IMPLS[name] as (a: unknown, c: ToolContext, r: Recorder) => Promise<unknown>;
    const data = ToolOutputs[name].parse(await impl(parsed.data, ctx, rec));
    await logQuery(
      ctx.log,
      entry({
        rowCount: rec.rowCount,
        reason: rec.truncated ? "truncated" : (rec.retrievalMode ?? null),
      }),
    );
    return {
      ok: true,
      tool: name,
      data,
      meta: {
        rowCount: rec.rowCount,
        durationMs: rec.durationMs,
        truncated: rec.truncated,
        ...(name === "run_select" ? { sql: rec.sqls.join(";\n") } : {}),
      },
    } as ToolResult<ToolName>;
  } catch (e) {
    if (e instanceof ToolError) {
      await logQuery(
        ctx.log,
        entry({
          sql: e.sql ?? entry({}).sql,
          verdict: e.verdict,
          reason: `${e.code}: ${e.message}`.slice(0, MAX_LOGGED_REASON),
        }),
      );
      return failure(name, e.verdict, e.code, e.message);
    }
    await logQuery(ctx.log, entry({ verdict: "error", reason: "internal_error" }));
    return failure(name, "error", "internal_error", "the tool failed");
  }
}

/** Typed wrapper for pages: same validation, pool, logging and caps as `dispatchTool`. */
export async function callTool<N extends ToolName>(
  name: N,
  args: ToolRawInput<N>,
  ctx: ToolContext,
): Promise<ToolResult<N>> {
  return (await dispatchTool(name, args, ctx)) as ToolResult<N>;
}

export const getKpis = (ctx: ToolContext, args: ToolRawInput<"get_kpis"> = {}) =>
  callTool("get_kpis", args, ctx);
export const churnBySegment = (ctx: ToolContext, args: ToolRawInput<"churn_by_segment"> = {}) =>
  callTool("churn_by_segment", args, ctx);
export const mrrTrend = (ctx: ToolContext, args: ToolRawInput<"mrr_trend"> = {}) =>
  callTool("mrr_trend", args, ctx);
export const topAtRisk = (ctx: ToolContext, args: ToolRawInput<"top_at_risk"> = {}) =>
  callTool("top_at_risk", args, ctx);
export const accountDetail = (ctx: ToolContext, args: ToolRawInput<"account_detail">) =>
  callTool("account_detail", args, ctx);
export const searchTickets = (ctx: ToolContext, args: ToolRawInput<"search_tickets">) =>
  callTool("search_tickets", args, ctx);
export const runSelect = (ctx: ToolContext, args: ToolRawInput<"run_select">) =>
  callTool("run_select", args, ctx);
