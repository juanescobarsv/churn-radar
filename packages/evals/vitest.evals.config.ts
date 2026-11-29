import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// `pnpm evals:ci`: the deterministic eval gate. Packages never read process.env in src/; this
// config is the one place the eval runner looks at the environment, and it hands the two database
// URLs to the suites through `provide` (read with `inject` in src/ci.eval.ts).
let dir = dirname(fileURLToPath(import.meta.url));
while (!existsSync(join(dir, "pnpm-workspace.yaml")) && dirname(dir) !== dir) dir = dirname(dir);
for (const file of [".env.local", ".env"]) {
  if (existsSync(join(dir, file))) process.loadEnvFile(join(dir, file));
}

const databaseUrl = process.env.DATABASE_URL;
const readonlyUrl = process.env.DATABASE_URL_READONLY;
if (!databaseUrl || !readonlyUrl) {
  throw new Error("evals:ci needs DATABASE_URL and DATABASE_URL_READONLY (seeded database).");
}

export default defineConfig({
  test: {
    include: ["src/**/*.eval.ts"],
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 300_000,
    provide: { databaseUrl, readonlyUrl },
  },
});
