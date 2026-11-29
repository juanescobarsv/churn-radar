import { expect, test } from "@playwright/test";

// Needs the seeded database (pnpm db:setup) and AI_PROVIDER=replay.
const money = (text: string | null) => Number((text ?? "").replace(/[^0-9.]/g, ""));

test("the four KPI tiles show non-zero values and both badges are visible", async ({ page }) => {
  await page.goto("/");
  for (const id of ["kpi-mrr", "kpi-mrr-at-risk", "kpi-accounts-at-risk", "kpi-saved"]) {
    await expect(page.getByTestId(id)).toBeVisible();
    expect(money(await page.getByTestId(id).textContent())).toBeGreaterThan(0);
  }
  await expect(page.getByText("Synthetic data", { exact: true })).toBeVisible();
  await expect(page.getByText("Replay mode", { exact: true })).toBeVisible();
});

test("k=50 and a 25% save rate change expected saved revenue and print both assumptions", async ({
  page,
}) => {
  await page.goto("/");
  const before = money(await page.getByTestId("kpi-saved").textContent());

  await page.getByLabel("Outreach capacity (top k)").fill("50");
  await page.getByLabel("Save rate (%)").fill("25");
  await page.getByRole("button", { name: "Recompute" }).click();

  await expect(page).toHaveURL(/k=50/);
  await expect(page).toHaveURL(/save=25/);
  const after = money(await page.getByTestId("kpi-saved").textContent());
  expect(after).not.toBe(before);
  const assumptions = page.getByTestId("assumptions");
  await expect(assumptions).toContainText("50");
  await expect(assumptions).toContainText("25%");
});

test("out-of-range query values are clamped", async ({ page }) => {
  await page.goto("/?k=9999&save=500");
  await expect(page.getByLabel("Outreach capacity (top k)")).toHaveValue("50");
  await expect(page.getByLabel("Save rate (%)")).toHaveValue("100");
});

test("charts have fixed height, lazy islands and a table alternative", async ({ page }) => {
  await page.goto("/");
  const tables = page.getByRole("img", { name: /chart; the data table below/ });
  await expect(tables).toHaveCount(3);
  await expect(page.locator("svg.recharts-surface").first()).toBeVisible();
  const box = await page.locator("svg.recharts-surface").first().boundingBox();
  expect(box?.height).toBeGreaterThan(200);
  await page.getByText("Data table").first().click();
  await expect(page.getByRole("table", { name: "Churned MRR by month" })).toBeVisible();
});

test("at-risk rows link to the account page", async ({ page }) => {
  await page.goto("/");
  const table = page.getByRole("table", { name: /top at-risk/i });
  await expect(table.getByRole("row")).toHaveCount(11);
  await table.getByRole("link").first().click();
  await expect(page).toHaveURL(/\/accounts\/\d+/);
});
