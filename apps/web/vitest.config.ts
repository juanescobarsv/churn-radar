import react from "@vitejs/plugin-react";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Database tests need DATABASE_URL_TEST from the repo-root env files (never overriding the shell).
for (const file of [".env.local", ".env"]) {
  const path = fileURLToPath(new URL(`../../${file}`, import.meta.url));
  if (existsSync(path)) process.loadEnvFile(path);
}

const alias = {
  "@": fileURLToPath(new URL("./src", import.meta.url)),
  // The real package throws outside the Next server bundle; tests stub it.
  "server-only": fileURLToPath(new URL("./vitest.server-only.ts", import.meta.url)),
};

export default defineConfig({
  plugins: [react()],
  resolve: { alias },
  test: {
    coverage: { provider: "v8", include: ["src/lib/**", "src/server/**"] },
    projects: [
      {
        extends: true,
        test: {
          name: "node",
          environment: "node",
          include: ["src/lib/**/*.test.ts", "src/server/**/*.test.ts", "src/features/**/*.test.ts"],
          exclude: ["src/**/*.db.test.ts"],
          testTimeout: 30_000,
          hookTimeout: 30_000,
        },
      },
      ...(process.env.DATABASE_URL_TEST
        ? [
            {
              extends: true as const,
              test: {
                name: "db",
                environment: "node",
                include: ["src/**/*.db.test.ts"],
                fileParallelism: false,
                testTimeout: 30_000,
                hookTimeout: 30_000,
              },
            },
          ]
        : []),
      {
        extends: true,
        test: {
          name: "jsdom",
          environment: "jsdom",
          include: ["src/**/*.test.tsx"],
          setupFiles: ["./vitest.setup.ts"],
        },
      },
    ],
  },
});
