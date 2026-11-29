import "server-only";
import { randomUUID } from "node:crypto";
import type { ToolContext } from "@churn/ai/tools/context";
import { churnBySegment, getKpis, mrrTrend, topAtRisk } from "@churn/ai/tools/dispatch";
import type { ToolName, ToolOutput, ToolResult } from "@churn/shared/tools";
import { getOwnerPool, getReadonlyPool } from "@/server/db";

export type DashboardData = {
  referenceDate: string;
  kpis: ToolOutput<"get_kpis">;
  trend: ToolOutput<"mrr_trend">["rows"];
  segments: ToolOutput<"churn_by_segment">["rows"];
  /** Ranked by expected loss; the top rows feed the table, all of them feed the saved-revenue math. */
  atRisk: ToolOutput<"top_at_risk">["rows"];
};

export type DashboardLoad =
  | { status: "empty" }
  | { status: "error"; message: string }
  | { status: "ok"; data: DashboardData };

const POSTGRES_UNDEFINED_TABLE = "42P01";

/** The reference date, or null when the database is unmigrated or unseeded. Query 1 of 5. */
async function readReferenceDate(): Promise<string | null> {
  try {
    // churn_ro has no grant on dataset_meta (it is not an analytics view), so the owner pool reads it.
    const res = await getOwnerPool().query<{ reference_date: string }>(
      "select to_char(reference_date, 'YYYY-MM-DD') as reference_date from dataset_meta where id = 1",
    );
    return res.rows[0]?.reference_date ?? null;
  } catch (e) {
    if ((e as { code?: string }).code === POSTGRES_UNDEFINED_TABLE) return null;
    throw e;
  }
}

function unwrap<N extends ToolName>(r: ToolResult<N>): ToolOutput<N> {
  if (!r.ok) throw new Error(`${r.tool}: ${r.code}`);
  return r.data;
}

/**
 * Loads the dashboard: one reference-date lookup, then four tool queries in parallel, five in
 * total. Uses only the typed tools on the read-only pool; no model or embedding code is imported.
 */
export async function loadDashboard(): Promise<DashboardLoad> {
  try {
    const referenceDate = await readReferenceDate();
    if (!referenceDate) return { status: "empty" };
    const ctx: ToolContext = {
      ro: getReadonlyPool(),
      log: getOwnerPool(),
      // The four dashboard tools never embed; fail loudly if that ever changes.
      embeddings: {
        name: "fake",
        embed: () => Promise.reject(new Error("the dashboard does not use embeddings")),
      },
      referenceDate,
      requestId: randomUUID(),
    };
    const [kpis, trend, segments, atRisk] = await Promise.all([
      getKpis(ctx, { window_days: 30 }),
      mrrTrend(ctx, { months: 12 }),
      churnBySegment(ctx, { dimension: "segment", window_days: 90 }),
      topAtRisk(ctx, { limit: 50 }),
    ]);
    const k = unwrap(kpis);
    if (k.activeAccounts === 0) return { status: "empty" };
    return {
      status: "ok",
      data: {
        referenceDate,
        kpis: k,
        trend: unwrap(trend).rows,
        segments: unwrap(segments).rows,
        atRisk: unwrap(atRisk).rows,
      },
    };
  } catch (e) {
    console.error("dashboard load failed", e);
    return { status: "error", message: "The dashboard data could not be loaded." };
  }
}
