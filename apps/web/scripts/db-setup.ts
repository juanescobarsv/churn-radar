// CLI: `pnpm db:migrate`. Applies the migrations, sets the churn_ro password from the read-only
// URL and, when DATABASE_URL_TEST is set, creates and migrates one test database per package.
// Idempotent. Never prints a connection string.
import { migrateDatabase, migrateTestDatabases, TEST_PACKAGES } from "@churn/db/migrate";
import { loadRootEnv } from "../src/lib/root-env";

loadRootEnv();

const owner = process.env.DATABASE_URL || undefined;
const readonly = process.env.DATABASE_URL_READONLY || undefined;
const testOwner = process.env.DATABASE_URL_TEST || undefined;
const testReadonly = process.env.DATABASE_URL_TEST_READONLY || undefined;

async function main(): Promise<void> {
  if (!owner && !testOwner) {
    throw new Error("Set DATABASE_URL (and DATABASE_URL_READONLY) in the repo-root .env");
  }
  if (owner) {
    await migrateDatabase(owner, readonly);
    console.log(`db-setup: migrated main database${readonly ? " and synced churn_ro" : ""}`);
  }
  if (testOwner) {
    await migrateTestDatabases(testOwner, testReadonly);
    console.log(`db-setup: migrated test databases for ${TEST_PACKAGES.join(", ")}`);
  }
}

main().catch((err: unknown) => {
  // Print only the message: pg errors can carry connection details.
  console.error("db-setup failed:", err instanceof Error ? err.message : "unknown error");
  process.exit(1);
});
