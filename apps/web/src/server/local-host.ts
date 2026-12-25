const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** Reads Host only: the caller of a page's own API can set x-forwarded-host. */
export function isLoopbackHost(headers: Pick<Headers, "get">): boolean {
  const host = headers.get("host");
  if (!host) return false;
  try {
    return LOOPBACK_HOSTS.has(new URL(`http://${host}`).hostname);
  } catch {
    return false;
  }
}

/**
 * The local app has no login, so outside Vercel and the public demo it answers only to a loopback
 * host name. Null when the request may proceed.
 */
export function refuseForeignHost(headers: Pick<Headers, "get">): Response | null {
  if (process.env.VERCEL || isLoopbackHost(headers)) return null;
  return Response.json(
    { error: "forbidden_host" },
    { status: 403, headers: { "cache-control": "no-store" } },
  );
}
