import { ndjsonResponse } from "@/lib/ndjson";
import { isSameOrigin } from "@/features/actions/http";
import { ASK_DEADLINE_MS, ASK_TIMEOUT_EVENT, AskBody, askEvents } from "@/features/ask/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function json(body: unknown, status: number): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) return json({ error: "cross_origin" }, 403);
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return json({ error: "invalid_body" }, 400);
  }
  const body = AskBody.safeParse(raw);
  if (!body.success) return json({ error: "invalid_body" }, 400);
  try {
    const events = await askEvents(body.data.question, request.signal);
    if (!events) return json({ error: "not_seeded" }, 503);
    return ndjsonResponse(events, {
      deadlineMs: ASK_DEADLINE_MS,
      onDeadline: (last) =>
        last?.type === "done" || last?.type === "error" ? undefined : ASK_TIMEOUT_EVENT,
    });
  } catch (err) {
    console.error("ask route failed", err instanceof Error ? err.message : "unknown");
    return json({ error: "internal_error" }, 500);
  }
}
