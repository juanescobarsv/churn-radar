import { expect, test } from "@playwright/test";

test("/evals shows the committed results and the synthetic-data caveat", async ({ page }) => {
  const response = await page.goto("/evals");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Evals");
  await expect(page.getByRole("group", { name: "Run details" })).toBeVisible();
  await expect(page.getByRole("table", { name: "Ablation" })).toBeVisible();
  await expect(page.getByText(/recovers the planted signals/)).toBeVisible();
});

test("an unknown ticket id shows the 404", async ({ page }) => {
  // Out of int4 range, so the page answers without a database round trip.
  const response = await page.goto("/tickets/99999999999");
  expect(response?.status()).toBe(404);
  await expect(page.getByText("This page could not be found")).toBeVisible();
});

test("a non-numeric ticket id shows the 404", async ({ page }) => {
  const response = await page.goto("/tickets/not-a-ticket");
  expect(response?.status()).toBe(404);
});

test("a ticket id that is in range but absent shows the 404", async ({ page }) => {
  test.skip(!process.env.SEEDED_DB, "needs the seeded database");
  const response = await page.goto("/tickets/2000000000");
  expect(response?.status()).toBe(404);
});
