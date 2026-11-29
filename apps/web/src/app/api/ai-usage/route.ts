import { getAiUsage, budgetLimits } from "@/server/ai";
import { getEnv } from "@/server/env";

export const dynamic = "force-dynamic";

/** Today's live-call counter for the shell indicator. Counts only; no prompts, no user text. */
export async function GET(): Promise<Response> {
  const headers = { "cache-control": "no-store" };
  const limits = budgetLimits();
  let usage = null;
  try {
    usage = await getAiUsage();
  } catch (err) {
    console.error("ai usage failed", err instanceof Error ? err.name : "unknown");
  }
  return Response.json(
    {
      mode: getEnv().AI_PROVIDER,
      calls: usage?.calls ?? 0,
      limit: limits.callLimit.app,
      estCostUsd: usage?.estCostUsd ?? 0,
      budgetUsd: limits.budgetUsd,
    },
    { headers },
  );
}
