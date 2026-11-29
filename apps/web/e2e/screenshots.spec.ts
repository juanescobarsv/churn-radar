import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { THEME_KEY, type Theme } from "../src/components/shell/theme";

// Not part of the suite: `SCREENSHOTS=1 pnpm --filter @churn/web exec playwright test screenshots`
// rewrites the light and dark screenshots of every page in docs/screenshots/ (seeded database).
test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to refresh docs/screenshots");

const OUT = join(__dirname, "../../../docs/screenshots");
const THEMES: Theme[] = ["light", "dark"];
const GROWTH = "Why are Growth-plan accounts churning this quarter?";

type Shot = {
  name: string;
  /** Also captured at 375px. */
  mobile?: boolean;
  open: (page: Page) => Promise<void>;
};

async function firstAccount(page: Page) {
  await page.goto("/");
  await page
    .getByRole("table", { name: /top at-risk/i })
    .getByRole("link")
    .first()
    .click();
  await expect(page.getByTestId("risk-value")).toBeVisible();
}

const SHOTS: Shot[] = [
  {
    name: "dashboard",
    mobile: true,
    open: async (page) => {
      await page.goto("/");
      await expect(page.getByTestId("kpi-mrr")).toBeVisible();
    },
  },
  { name: "account", mobile: true, open: firstAccount },
  {
    name: "segment",
    open: async (page) => {
      await page.goto("/segments/smb");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    },
  },
  {
    name: "ask",
    mobile: true,
    open: async (page) => {
      await page.goto("/ask");
      await page.getByRole("button", { name: GROWTH }).click();
      await expect(page.getByTestId("answer")).toBeVisible();
    },
  },
  {
    name: "evals",
    open: async (page) => {
      await page.goto("/evals");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    },
  },
  {
    name: "ticket",
    open: async (page) => {
      await firstAccount(page);
      await page.getByRole("table", { name: "Evidence tickets" }).getByRole("link").first().click();
      await expect(page).toHaveURL(/\/tickets\/\d+/);
    },
  },
  {
    name: "not-found",
    open: async (page) => {
      await page.goto("/accounts/99999999");
      await expect(page.getByText("This page could not be found")).toBeVisible();
    },
  },
];

for (const theme of THEMES) {
  for (const shot of SHOTS) {
    const sizes = [{ label: "desktop", width: 1280, height: 800 }];
    if (shot.mobile) sizes.push({ label: "mobile", width: 375, height: 812 });
    for (const size of sizes) {
      test(`${shot.name} ${size.label} ${theme}`, async ({ page }) => {
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.addInitScript(
          ([key, value]) => localStorage.setItem(key as string, value as string),
          [THEME_KEY, theme],
        );
        await shot.open(page);
        await page.waitForLoadState("networkidle");
        await page.screenshot({
          path: join(OUT, `${shot.name}-${size.label}-${theme}.png`),
          fullPage: true,
        });
      });
    }
  }
}
