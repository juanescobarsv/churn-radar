import { expect, test } from "@playwright/test";
import { NAV_ITEMS } from "../src/components/shell/nav-items";

const PAGES = [
  { path: "/", heading: "Dashboard" },
  { path: "/ask", heading: "Ask your data" },
  { path: "/evals", heading: "Evals" },
  { path: "/segments/smb", heading: "SMB" },
];

for (const { path, heading } of PAGES) {
  test(`${path} renders inside the shell with both badges`, async ({ page }) => {
    const response = await page.goto(path);
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(heading);
    await expect(page.getByText("Synthetic data", { exact: true })).toBeVisible();
    await expect(page.getByText("Replay mode", { exact: true })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toBeVisible();
  });
}

test("nav reaches every section without a 404", async ({ page }) => {
  await page.goto("/");
  for (const name of ["Ask", "Evals", "Dashboard"]) {
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name }).click();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText("This page could not be found")).toHaveCount(0);
  }
});

test("fonts are self-hosted: no request to a font CDN", async ({ page }) => {
  const hosts = new Set<string>();
  page.on("request", (r) => hosts.add(new URL(r.url()).hostname));
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  expect([...hosts].filter((h) => /googleapis|gstatic|fonts\./.test(h))).toEqual([]);
});

test("a stored light theme is applied before first paint, without hydration warnings", async ({
  page,
}) => {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  await page.emulateMedia({ colorScheme: "dark" });
  await page.addInitScript(() => {
    if (!localStorage.getItem("churn-radar-theme"))
      localStorage.setItem("churn-radar-theme", "light");
    document.addEventListener("DOMContentLoaded", () => {
      (window as unknown as { __themeAtDcl: string | null }).__themeAtDcl =
        document.documentElement.getAttribute("data-theme");
    });
  });
  await page.goto("/");
  await page.reload();
  const atDcl = await page.evaluate(
    () => (window as unknown as { __themeAtDcl: string | null }).__themeAtDcl,
  );
  expect(atDcl).toBe("light");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(problems).toEqual([]);
});

test("without a stored choice the theme follows prefers-color-scheme", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("toggle switches theme and persists across reload", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByTestId("theme-toggle").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("375px: every nav item is reachable with a 44px touch target", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/");
  const links = page.getByRole("navigation", { name: "Primary" }).getByRole("link");
  await expect(links).toHaveCount(NAV_ITEMS.length);
  for (const link of await links.all()) {
    await expect(link).toBeVisible();
    const box = await link.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await expect(page.getByText("Synthetic data", { exact: true })).toBeVisible();
});

test("sidebar is 208px wide from the md breakpoint", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  const box = await page.locator("aside").boundingBox();
  expect(Math.round(box?.width ?? 0)).toBe(208);
});
