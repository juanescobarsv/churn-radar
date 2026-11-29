import "server-only";
import { createDb, createOwnerPool, createReadonlyPool, type Db } from "@churn/db";
import type { Pool } from "pg";
import { getEnv } from "./env";

let owner: Pool | undefined;
let readonly: Pool | undefined;
let db: Db | undefined;

/** Owner pool: the app's own log tables and budget counter. Never used to run a tool query. */
export function getOwnerPool(): Pool {
  const url = getEnv().DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  owner ??= createOwnerPool(url); // pool 'error' events are handled inside createOwnerPool
  return owner;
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
