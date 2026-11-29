import { defineConfig } from "vitest/config";

// Unit tests only (metrics, dataset contract, report, gate). The eval suites themselves run
// through vitest.evals.config.ts (`pnpm evals:ci`) against the seeded database.
export default defineConfig({
  test: {
    passWithNoTests: true,
    include: ["src/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts", "src/**/*.eval.ts"],
    },
  },
});
