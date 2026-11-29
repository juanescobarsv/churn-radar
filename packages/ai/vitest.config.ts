import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Packages never read process.env in src/. This config is the one place a package looks at the
// environment: it loads the repo-root env files (without overriding) to find DATABASE_URL_TEST.
let dir = dirname(fileURLToPath(import.meta.url));
while (!existsSync(join(dir, "pnpm-workspace.yaml")) && dirname(dir) !== dir) dir = dirname(dir);
for (const file of [".env.local", ".env"]) {
  if (existsSync(join(dir, file))) process.loadEnvFile(join(dir, file));
}

const hasTestDb = Boolean(process.env.DATABASE_URL_TEST);
if (process.env.CI && !hasTestDb) {
  throw new Error(
    "DATABASE_URL_TEST is required when CI is set (database tests may not be skipped in CI).",
  );
}

export default defineConfig({
  test: {
    passWithNoTests: true,
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts", "src/index.ts"],
      thresholds: {
        // Core logic named in docs/plan.md T19; covered by the unit project alone.
        "src/guard/sql-guard.ts": { lines: 80, branches: 80 },
        "src/retrieval/rrf.ts": { lines: 80, branches: 80 },
        "src/llm/replay-key.ts": { lines: 80, branches: 80 },
        "src/llm/providers/replay.ts": { lines: 80, branches: 80 },
        "src/ask/protocol.ts": { lines: 80, branches: 80 },
        // The ask loop and the package as a whole need the database project (always on in CI).
        ...(hasTestDb
          ? {
              "src/ask/run.ts": { lines: 80, branches: 80 },
              lines: 80,
              statements: 80,
              functions: 80,
              branches: 80,
            }
          : {}),
      },
    },
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["src/**/*.test.ts"],
          exclude: ["src/**/*.db.test.ts"],
        },
      },
      // Serial: database-backed files share one test database per package.
      ...(hasTestDb
        ? [
            {
              extends: true as const,
              test: {
                name: "db",
                include: ["src/**/*.db.test.ts"],
                fileParallelism: false,
                testTimeout: 30_000,
                hookTimeout: 30_000,
              },
            },
          ]
        : []),
    ],
  },
});
