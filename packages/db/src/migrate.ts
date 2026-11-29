import { migrate } from "drizzle-orm/node-postgres/migrator";
import { fileURLToPath } from "node:url";
import { createDb, createOwnerPool } from "./client.js";
import { syncReadonlyPassword } from "./role.js";

/** One test database per package (architecture 5.3): churn_test_<package>. */
export const TEST_PACKAGES = ["db", "ai", "data", "evals", "web"] as const;
export type TestPackage = (typeof TEST_PACKAGES)[number];

const migrationsFolder = () => fileURLToPath(new URL("../drizzle", import.meta.url));

/** Same server and credentials as `serverUrl`, different database name. */
export function withDatabase(serverUrl: string, database: string): string {
  const u = new URL(serverUrl);
  u.pathname = `/${database}`;
  return u.toString();
}

export function testDatabaseName(pkg: TestPackage): string {
  return `churn_test_${pkg}`;
}

/** Applies the committed migrations (idempotent) and syncs the churn_ro password when given. */
export async function migrateDatabase(ownerUrl: string, readonlyUrl?: string): Promise<void> {
  const pool = createOwnerPool(ownerUrl, 1);
  try {
    await migrate(createDb(pool), { migrationsFolder: migrationsFolder() });
    if (readonlyUrl) await syncReadonlyPassword(pool, readonlyUrl);
  } finally {
    await pool.end();
  }
}

/** Creates `churn_test_<pkg>` for every package on the server behind `serverUrl`, then migrates it. */
export async function migrateTestDatabases(serverUrl: string, readonlyUrl?: string): Promise<void> {
  const admin = createOwnerPool(serverUrl, 1);
  try {
    for (const pkg of TEST_PACKAGES) {
      const name = testDatabaseName(pkg);
      const { rowCount } = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [
        name,
      ]);
      if (rowCount === 0) await admin.query(`CREATE DATABASE "${name}"`);
    }
  } finally {
    await admin.end();
  }
  for (const pkg of TEST_PACKAGES) {
    await migrateDatabase(withDatabase(serverUrl, testDatabaseName(pkg)), readonlyUrl);
  }
}
