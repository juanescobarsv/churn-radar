const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "host.docker.internal"]);

const isLocalValue = (value: string): boolean => {
  const v = value.toLowerCase();
  // A unix socket directory is local. An empty value is not "explicitly local".
  return LOCAL_HOSTS.has(v) || v.startsWith("/");
};

/** True when every place a host can come from names this machine (or a unix socket). */
export function isLocalDatabaseUrl(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const parsed = new URL(url);
  // `?host=` and `?hostaddr=` override the authority in pg, and may repeat: all values must be local.
  const overrides = [
    ...parsed.searchParams.getAll("host"),
    ...parsed.searchParams.getAll("hostaddr"),
  ];
  if (!overrides.every(isLocalValue)) return false;
  if (parsed.hostname === "") return overrides.length > 0;
  return isLocalValue(parsed.hostname);
}

/**
 * The seed truncates and rewrites every data table. It refuses a non-local host unless the caller
 * passes `allowRemote` (SEED_ALLOW_REMOTE=1). The message never contains the URL.
 */
export function assertSeedTarget(url: string, allowRemote: boolean): void {
  if (!URL.canParse(url)) throw new Error("seed refused: DATABASE_URL is not a valid URL");
  if (!isLocalDatabaseUrl(url) && !allowRemote) {
    throw new Error(
      "seed refused: DATABASE_URL points at a non-local host. Set SEED_ALLOW_REMOTE=1 to seed it.",
    );
  }
}
