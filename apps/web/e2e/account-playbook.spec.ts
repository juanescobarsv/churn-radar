import { expect, test } from "@playwright/test";

// Needs the seeded database (pnpm db:setup), AI_PROVIDER=replay and the recorded fixtures.

test("dashboard to account: score, contributions, cited ticket, playbook, ticket page", async ({
  page,
}) => {
  await page.goto("/");
  const table = page.getByRole("table", { name: /top at-risk/i });
  await table.getByRole("link").first().click();
  await expect(page).toHaveURL(/\/accounts\/\d+/);

  await expect(page.getByTestId("risk-value")).toContainText("%");
  await expect(page.getByTestId("contribution")).toHaveCount(5);
  const evidence = page.getByRole("table", { name: "Evidence tickets" });
  await expect(evidence.getByRole("link").first()).toBeVisible();

  await page.getByRole("button", { name: "Generate playbook" }).click();
  const playbook = page.getByTestId("playbook");
  await expect(playbook.getByRole("heading", { name: "Actions" })).toBeVisible();
  await expect(playbook.getByTestId("save-rate")).toContainText("save rate");
  const cited = playbook.locator('a[href^="/tickets/"]', { hasText: /^T-\d+$/ }).first();
  await expect(cited).toBeVisible();
  const ref = (await cited.textContent()) ?? "";
  await cited.click();
  await expect(page).toHaveURL(/\/tickets\/\d+/);
  await expect(page.getByText(ref, { exact: true }).first()).toBeVisible();
});

test("summarize evidence is an explicit action and renders a cited summary", async ({ page }) => {
  await page.goto("/");
  await page
    .getByRole("table", { name: /top at-risk/i })
    .getByRole("link")
    .first()
    .click();
  await expect(page.getByTestId("evidence-summary")).toHaveCount(0);
  await page.getByRole("button", { name: "Summarize evidence" }).click();
  await expect(page.getByTestId("evidence-summary")).toBeVisible();
});

test("a segment page shows KPIs, top accounts and a playbook", async ({ page }) => {
  await page.goto("/segments/smb");
  await expect(page.getByText("Segment KPIs")).toBeVisible();
  await expect(page.getByRole("table", { name: /top at-risk accounts/i })).toBeVisible();
  await page.getByRole("button", { name: "Generate playbook" }).click();
  await expect(
    page.getByTestId("playbook").getByRole("heading", { name: "Actions" }),
  ).toBeVisible();
});

test("an unrecorded account shows the replay notice with links to recorded ones", async ({
  page,
}) => {
  await page.goto("/accounts/2");
  await page.getByRole("button", { name: "Generate playbook" }).click();
  const notice = page.getByTestId("replay-notice");
  await expect(notice).toBeVisible();
  await expect(notice.getByRole("link").first()).toHaveAttribute("href", /\/accounts\/\d+/);
});

test("unknown accounts and segments render the 404", async ({ page }) => {
  for (const path of ["/accounts/99999999", "/accounts/abc", "/segments/nope"]) {
    const res = await page.goto(path);
    expect(res?.status()).toBe(404);
  }
});
