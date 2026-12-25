import { NextResponse, type NextRequest } from "next/server";
import { getEnv, isPublicDemo } from "@/server/env";
import { evaluateDemoRequest } from "@/server/demo/policy";
import { checkRateLimit, consumeRead, ipKey } from "@/server/demo/rate-limit";
import { refuseForeignHost } from "@/server/local-host";

const NO_STORE = { "cache-control": "no-store" };

export async function proxy(request: NextRequest): Promise<Response> {
  if (!isPublicDemo()) return refuseForeignHost(request.headers) ?? NextResponse.next();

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
  const limitUrl = getEnv().DATABASE_URL_RATELIMIT;
  const key = ipKey(request.headers, limitUrl);
  // Reads are counted in memory only: a database write per page view would cost more than it saves.
  const result =
    decision.action === "limit-check"
      ? await checkRateLimit(key, limitUrl)
      : consumeRead(key, Date.now());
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
