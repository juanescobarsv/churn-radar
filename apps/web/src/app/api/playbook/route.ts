import { PLAYBOOK_DEADLINE_MS, PlaybookRequest } from "@/features/accounts/schema";
import { playbookEvents } from "@/features/accounts/server";
import { ndjsonResponse } from "@/lib/ndjson";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BODY_BYTES = 2_000;

function bad(message: string, status = 400): Response {
  return Response.json({ error: message }, { status });
}

/** The browser's Origin must name the host it called; `request.url` can carry an internal host. */
function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try {
    return host !== null && new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** Same-origin NDJSON stream of a playbook or an evidence summary. */
export async function POST(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) return bad("cross-origin request", 403);
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return bad("body too large", 413);
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return bad("body is not valid JSON");
  }
  const parsed = PlaybookRequest.safeParse(json);
  if (!parsed.success) return bad("invalid request body");

  // Aborts the provider call when the client disconnects or the deadline passes.
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(PLAYBOOK_DEADLINE_MS)]);
  return ndjsonResponse(playbookEvents(parsed.data, signal), {
    deadlineMs: PLAYBOOK_DEADLINE_MS,
  });
}
