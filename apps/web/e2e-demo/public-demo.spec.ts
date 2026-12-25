import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import pg from "pg";
import { loadRootEnv } from "../src/lib/root-env";

// Needs the seeded database (pnpm db:setup) and `pnpm build`; PUBLIC_DEMO=1 comes from the config.
const GROWTH = "Why are Growth-plan accounts churning this quarter?";
const SCRIPT = join(__dirname, "fake-claude.sh");
const CANARY = join(__dirname, ".canary");
const TABLES = ["actions", "action_log", "query_log"] as const;

async function rowCounts(): Promise<Record<string, number>> {
  loadRootEnv();
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const out: Record<string, number> = {};
    for (const t of TABLES) {
      const res = await client.query<{ n: string }>(`select count(*) as n from ${t}`);
      out[t] = Number(res.rows[0]?.n);
    }
    return out;
  } finally {
    await client.end();
  }
}

test.describe.configure({ mode: "serial" });

let before: Record<string, number>;
test.beforeAll(async () => {
  rmSync(CANARY, { force: true });
  // Control: the canary must fire when the script runs with an empty env, as the CLI provider runs it.
  expect(() =>
    execFileSync(SCRIPT, [], {
      env: { PATH: "/usr/bin:/bin", NODE_ENV: "test" },
      stdio: "ignore",
    }),
  ).toThrow();
  expect(existsSync(CANARY)).toBe(true);
  rmSync(CANARY, { force: true });
  before = await rowCounts();
});

test.afterAll(async () => {
  expect(await rowCounts()).toEqual(before);
  expect(existsSync(CANARY)).toBe(false);
});

test("the banner shows on the dashboard and the pages carry data", async ({ page }) => {
  await page.goto("/");
  const banner = page.getByTestId("demo-banner");
  await expect(banner).toBeVisible();
  await expect(banner).toHaveText("Public demo: read-only, recorded data");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Dashboard");

  const response = await page.goto("/accounts/1");
  expect(response?.status()).toBe(200);
  await expect(page.getByTestId("demo-banner")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByTestId("propose")).toBeDisabled();
  await expect(page.getByTestId("demo-readonly-note")).toBeVisible();
});

test("a recorded chip streams an answer and an unknown question shows the replay message", async ({
  page,
}) => {
  await page.goto("/ask");
  await page.getByRole("button", { name: GROWTH }).click();
  await expect(page.getByTestId("answer")).toBeVisible();
  // The log rows arrive with the answer, not from a second request another instance may serve.
  await expect(page.getByTestId("query-log").getByRole("listitem").first()).toBeVisible();

  await page.goto("/ask");
  await page.getByLabel("Question").fill("What is the airspeed of an unladen swallow?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  const miss = page.getByTestId("replay-miss");
  await expect(miss).toContainText("This public demo replays recorded examples");
  await expect(miss.getByRole("button", { name: GROWTH })).toBeVisible();
});

test("the actions queue shows no enabled mutation buttons", async ({ page }) => {
  await page.goto("/actions");
  await expect(page.getByTestId("demo-banner")).toBeVisible();
  for (const id of ["approve", "edit", "reject"]) {
    for (const button of await page.getByTestId(id).all()) await expect(button).toBeDisabled();
  }
});

test("mutating routes answer 403 demo_read_only", async ({ request }) => {
  for (const path of ["/api/actions/propose", "/api/actions/1/approve"]) {
    const res = await request.post(path, { data: { accountId: 1 } });
    expect(res.status()).toBe(403);
    expect(await res.text()).toBe('{"error":"demo_read_only"}');
  }
});

test("an oversize body is refused with 413", async ({ request }) => {
  const res = await request.post("/api/ask", { data: { question: "x".repeat(9000) } });
  expect(res.status()).toBe(413);
});

test("the ask route is rate limited per IP", async ({ request }) => {
  const headers = { "x-forwarded-for": "203.0.113.77" };
  const statuses: number[] = [];
  // 41 = 2 x 20 + 1: even if the minute turns once on the way, one window gets more than 20.
  for (let i = 0; i < 41; i++) {
    const res = await request.post("/api/ask", { headers, data: { question: `q${i}` } });
    statuses.push(res.status());
  }
  expect(statuses.slice(0, 20).every((s) => s !== 429)).toBe(true);
  expect(statuses.slice(20)).toContain(429);
});
