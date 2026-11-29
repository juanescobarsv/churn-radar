import { LogQuery, readQueryLog } from "@/features/ask/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const parsed = LogQuery.safeParse({
    requestId: new URL(request.url).searchParams.get("requestId"),
  });
  const headers = { "cache-control": "no-store" };
  if (!parsed.success) return Response.json({ error: "invalid_query" }, { status: 400, headers });
  try {
    return Response.json({ rows: await readQueryLog(parsed.data.requestId) }, { headers });
  } catch (err) {
    console.error("query log failed", err instanceof Error ? err.message : "unknown");
    return Response.json({ error: "internal_error" }, { status: 500, headers });
  }
}
