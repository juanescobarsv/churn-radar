import { NextResponse, type NextRequest } from "next/server";
import { getEnv, isPublicDemo } from "@/server/env";
import { DEMO_READ_LIMIT, evaluateDemoRequest } from "@/server/demo/policy";
import { checkRateLimit, consumeMemory, ipKey } from "@/server/demo/rate-limit";

const NO_STORE = { "cache-control": "no-store" };

export async function proxy(request: NextRequest): Promise<NextResponse> {
  if (!isPublicDemo()) return NextResponse.next();

  const decision = evaluateDemoRequest({
    method: request.method,
    pathname: request.nextUrl.pathname,
    headers: request.headers,
  });
  if (decision.action === "deny" || decision.action === "too_large") {
    return NextResponse.json(
      { error: decision.error },
      { status: decision.status, headers: NO_STORE },
    );
  }
  const key = ipKey(request.headers);
  // Reads are counted in memory only: a database write per page view would cost more than it saves.
  const result =
    decision.action === "limit-check"
      ? await checkRateLimit(key, getEnv().DATABASE_URL_RATELIMIT)
      : consumeMemory(`read:${key}`, Date.now(), DEMO_READ_LIMIT);
  if (!result.allowed) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { ...NO_STORE, "retry-after": String(result.retryAfterSec) } },
    );
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
