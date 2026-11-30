import { ActionError, type ActionErrorCode } from "@churn/ai/actions/service";
import type { ZodType } from "zod";

const MAX_BODY_BYTES = 8_000;

const STATUS: Record<ActionErrorCode, number> = {
  invalid_input: 400,
  invalid_payload: 400,
  reason_required: 400,
  unknown_account: 404,
  not_found: 404,
  illegal_transition: 409,
  policy_violation: 422,
};

export function bad(message: string, status = 400): Response {
  return Response.json({ error: message }, { status });
}

/** The browser's Origin must name the host it called; `request.url` can carry an internal host. */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try {
    return host !== null && new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** Parses an id path segment; null for anything but a positive integer. */
export function parseId(raw: string): number | null {
  return /^[1-9]\d{0,9}$/.test(raw) ? Number(raw) : null;
}

/** Same-origin, size-capped, Zod-validated JSON body. Returns the data or a ready error response. */
export async function readBody<T>(
  request: Request,
  schema: ZodType<T>,
): Promise<{ data: T } | { error: Response }> {
  if (!isSameOrigin(request)) return { error: bad("cross-origin request", 403) };
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return { error: bad("body too large", 413) };
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { error: bad("body is not valid JSON") };
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) return { error: bad("invalid request body") };
  return { data: parsed.data };
}

/** Maps a service error to a JSON response. Unknown errors become a generic 500. */
export function errorResponse(e: unknown): Response {
  if (e instanceof ActionError) {
    return Response.json(
      { error: e.message, code: e.code, violations: e.violations },
      { status: STATUS[e.code] },
    );
  }
  console.error("actions api error", e instanceof Error ? e.name : "unknown");
  return bad("internal error", 500);
}
