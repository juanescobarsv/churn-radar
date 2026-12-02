import { NextResponse, type NextRequest } from "next/server";
import { getEnv, isPublicDemo } from "@/server/env";
import { evaluateDemoRequest } from "@/server/demo/policy";
import { checkRateLimit, ipKey } from "@/server/demo/rate-limit";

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
  if (decision.action === "limit-check") {
    const result = await checkRateLimit(ipKey(request.headers), getEnv().DATABASE_URL_RATELIMIT);
    if (!result.allowed) {
      return NextResponse.json(
        { error: "rate_limited" },
        { status: 429, headers: { ...NO_STORE, "retry-after": String(result.retryAfterSec) } },
      );
    }
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
