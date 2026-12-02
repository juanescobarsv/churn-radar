import { join, resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.E2E_DEMO_PORT ?? 3101);
const baseURL = `http://127.0.0.1:${port}`;

// Runtime-built dummy: no key is ever committed, and the demo must never use it.
const dummyKey = ["dummy", "demo", String(port)].join("-");

export default defineConfig({
  testDir: "./e2e-demo",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL, trace: "on-first-retry" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `pnpm start --port ${port} --hostname 127.0.0.1`,
    url: baseURL,
    env: {
      PUBLIC_DEMO: "1",
      AI_PROVIDER: "claude-cli",
      CLAUDE_CLI_PATH: resolve(__dirname, "e2e-demo/fake-claude.sh"),
      EMBEDDING_PROVIDER: "local",
      ANTHROPIC_API_KEY_DEMO: dummyKey,
    },
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
