import "server-only";
import { createDb, createOwnerPool, createReadonlyPool, type Db } from "@churn/db";
import type { LogPoolLike } from "@churn/ai/guard/query-log";
import type { Pool } from "pg";
import { getEnv, isPublicDemo } from "./env";
import { getMemoryLog } from "./demo/memory-log";

let owner: Pool | undefined;
let readonly: Pool | undefined;
let db: Db | undefined;

/** Owner pool: the app's own log tables and budget counter. Never used to run a tool query. */
export function getOwnerPool(): Pool {
  const url = getEnv().DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  // The public demo's owner pool cannot write (ADR-038). Pool 'error' events are handled inside.
  owner ??= createOwnerPool(url, 5, { readOnly: isPublicDemo() });
  return owner;
}

/** Where tools write `query_log`: the owner pool, or an in-memory buffer in the read-only demo. */
export function getLogPool(): LogPoolLike {
  return isPublicDemo() ? getMemoryLog() : getOwnerPool();
}

/** Read-only pool (`churn_ro`) for retrieval and tools. Never falls back to the owner URL. */
export function getReadonlyPool(): Pool {
  const url = getEnv().DATABASE_URL_READONLY;
  if (!url) throw new Error("DATABASE_URL_READONLY is not set");
  readonly ??= createReadonlyPool(url);
  return readonly;
}

/** Drizzle client over the owner pool, typed with the full schema. */
export function getDb(): Db {
  db ??= createDb(getOwnerPool());
  return db;
}

/**
 * The dataset's reference date (YYYY-MM-DD), or null when the database is not migrated or seeded.
 * `dataset_meta` is a base table `churn_ro` cannot read (ADR-014), so this fixed query runs on the
 * owner pool (ADR-032).
 */
export async function getReferenceDate(): Promise<string | null> {
  try {
    const res = await getOwnerPool().query<{ d: string }>(
      "select to_char(reference_date, 'YYYY-MM-DD') as d from dataset_meta where id = 1",
    );
    return res.rows[0]?.d ?? null;
  } catch (e) {
    if ((e as { code?: string }).code === "42P01") return null;
    throw e;
  }
}
