import { expect, test } from "@playwright/test";

test("an unknown route shows the 404 inside the shell with a way back", async ({ page }) => {
  const response = await page.goto("/no-such-page");
  expect(response?.status()).toBe(404);
  await expect(page.getByText("This page could not be found")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
  await page.getByRole("link", { name: "Back to the dashboard" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("X-Robots-Tag is present on pages, errors, the OG image and API responses", async ({
  request,
}) => {
  for (const path of [
    "/",
    "/ask",
    "/evals",
    "/no-such-page",
    "/opengraph-image",
    "/api/ai-usage",
  ]) {
    const res = await request.get(path);
    expect(res.headers()["x-robots-tag"], path).toBe("noindex, nofollow");
  }
});

test("security headers are set and the framework is not advertised", async ({ request }) => {
  const headers = (await request.get("/")).headers();
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(headers["x-powered-by"]).toBeUndefined();
});

test("the Open Graph image is a PNG and the page links to it", async ({ page, request }) => {
  await page.goto("/");
  const href = await page.locator('meta[property="og:image"]').getAttribute("content");
  expect(href).toContain("opengraph-image");
  const res = await request.get("/opengraph-image");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("image/png");
});

test("every route has its own title", async ({ page }) => {
  const titles = new Map<string, string>();
  for (const [path, title] of [
    ["/", "Dashboard | Churn Radar"],
    ["/ask", "Ask your data | Churn Radar"],
    ["/evals", "Evals | Churn Radar"],
    ["/segments/smb", "SMB segment | Churn Radar"],
    ["/accounts/1", "Account #1 | Churn Radar"],
  ] as const) {
    await page.goto(path);
    titles.set(path, await page.title());
    expect(titles.get(path)).toBe(title);
  }
});

test("the usage indicator shows the replay mode and a zero live-call counter", async ({ page }) => {
  await page.goto("/");
  const usage = page.getByTestId("ai-usage");
  await expect(usage.getByText("Replay mode", { exact: true })).toBeVisible();
  await expect(usage.getByText(/Live calls 0\/\d+/)).toBeVisible();
});

test("a failed playbook request shows an error with a retry that recovers", async ({ page }) => {
  test.skip(!process.env.SEEDED_DB, "needs the seeded database");
  await page.goto("/");
  await page
    .getByRole("table", { name: /top at-risk/i })
    .getByRole("link")
    .first()
    .click();
  let fail = true;
  await page.route("**/api/playbook", (route) =>
    fail ? route.fulfill({ status: 500, body: "boom" }) : route.continue(),
  );
  await page.getByRole("button", { name: "Generate playbook" }).click();
  // Scoped to main: Next's route announcer is a second role="alert", outside it.
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  fail = false;
  await page
    .getByRole("button", { name: /try again|retry|generate playbook/i })
    .first()
    .click();
  await expect(
    page.getByTestId("playbook").getByRole("heading", { name: "Actions" }),
  ).toBeVisible();
});

test("a recorded answer works in replay mode, which the budget guard exempts", async ({ page }) => {
  test.skip(!process.env.SEEDED_DB, "needs the seeded database");
  await page.goto("/ask");
  await page
    .getByRole("button", { name: "Why are Growth-plan accounts churning this quarter?" })
    .click();
  await expect(page.getByTestId("answer")).toBeVisible();
});

test.describe("global 404 with a stored light theme on an OS-dark browser", () => {
  test.use({ colorScheme: "dark" });

  for (const path of ["/nope", "/accounts/999999", "/segments/zzz", "/tickets/abc"]) {
    test(`${path} keeps the stored theme, returns 404 and logs no console errors`, async ({
      page,
    }) => {
      const errors: string[] = [];
      page.on("console", (m) => {
        // The browser logs the document's own 404 status; only real errors count.
        if (m.type() === "error" && !/status of 404/.test(m.text())) errors.push(m.text());
      });
      page.on("pageerror", (e) => errors.push(e.message));
      await page.addInitScript(() => localStorage.setItem("churn-radar-theme", "light"));
      const res = await page.goto(path);
      expect(res?.status()).toBe(404);
      await page.waitForLoadState("networkidle");
      expect(errors).toEqual([]);
      await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    });
  }
});
