import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.js";

/** The only database role the read-only URL may use (docs/architecture.md section 5.3). */
export const READONLY_ROLE = "churn_ro";

export type Db = ReturnType<typeof createDb>;

/**
 * Throws unless `url` connects as `churn_ro`. pg lets a `?user=` query parameter override the
 * username in the authority, so any query user is rejected too. The message never contains the URL.
 */
export function assertReadonlyUrl(url: string): void {
  if (!URL.canParse(url)) throw new Error("read-only database URL is not a valid URL");
  const parsed = new URL(url);
  if (!/^postgres(ql)?:$/.test(parsed.protocol)) {
    throw new Error("read-only database URL must be a postgres:// URL");
  }
  let user: string;
  try {
    user = decodeURIComponent(parsed.username);
  } catch {
    user = "";
  }
  // pg-connection-string lets these query parameters override or add to the authority.
  const authParams = ["user", "password", "passfile", "service", "options", "host", "hostaddr"];
  if (authParams.some((k) => parsed.searchParams.has(k)) || user !== READONLY_ROLE) {
    throw new Error(
      `read-only database URL must connect as ${READONLY_ROLE} with no auth query overrides`,
    );
  }
}

/** Pool for the owner role: migrations, seed and the app's own log tables. Never runs tool queries. */
export function createOwnerPool(url: string, max = 5, opts: { readOnly?: boolean } = {}): pg.Pool {
  const pool = withErrorHandler(new pg.Pool({ connectionString: url, max }));
  if (opts.readOnly) {
    // A session setting, not the startup `options` parameter, which Neon's pooler rejects.
    // pg queues this ahead of the caller's first query on the new client.
    pool.on("connect", (client) => {
      client.query("SET default_transaction_read_only = on").catch(() => client.end());
    });
  }
  return pool;
}

/** An idle-client error on a pool is otherwise an unhandled 'error' event that kills the process. */
function withErrorHandler(pool: pg.Pool): pg.Pool {
  pool.on("error", () => undefined);
  return pool;
}

/** Pool for retrieval, tools and "ask your data". Rejects any URL that is not `churn_ro`. */
export function createReadonlyPool(url: string, max = 5): pg.Pool {
  assertReadonlyUrl(url);
  return withErrorHandler(new pg.Pool({ connectionString: url, max }));
}

export function createDb(pool: pg.Pool) {
  return drizzle(pool, { schema });
}
