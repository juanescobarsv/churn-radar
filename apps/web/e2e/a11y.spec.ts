import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { THEME_KEY, type Theme } from "../src/components/shell/theme";

// Needs the seeded database (pnpm db:setup), AI_PROVIDER=replay and EMBEDDING_PROVIDER=precomputed.

const THEMES: Theme[] = ["light", "dark"];

async function useTheme(page: Page, theme: Theme) {
  await page.addInitScript(
    ([key, value]) => localStorage.setItem(key as string, value as string),
    [THEME_KEY, theme],
  );
}

async function firstAccountPath(page: Page): Promise<string> {
  await page.goto("/");
  const href = await page
    .getByRole("table", { name: /top at-risk/i })
    .getByRole("link")
    .first()
    .getAttribute("href");
  expect(href).toMatch(/^\/accounts\/\d+/);
  return href as string;
}

async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .options({
      runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
      // Off by default in axe: a control's name must contain its visible text.
      rules: { "label-content-name-mismatch": { enabled: true } },
    })
    .analyze();
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.map((n) => n.target.join(" ")) }));
}

for (const theme of THEMES) {
  test.describe(`axe, ${theme} theme`, () => {
    test.beforeEach(async ({ page }) => useTheme(page, theme));

    for (const path of ["/", "/ask", "/evals", "/segments/smb"]) {
      test(`${path} has no serious or critical violation`, async ({ page }) => {
        await page.goto(path);
        await page.waitForLoadState("networkidle");
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        expect(await seriousViolations(page)).toEqual([]);
        // On a phone the wide tables scroll sideways.
        await page.setViewportSize({ width: 390, height: 844 });
        expect(await seriousViolations(page)).toEqual([]);
      });
    }

    test("an account page has no serious or critical violation", async ({ page }) => {
      await page.goto(await firstAccountPath(page));
      await page.waitForLoadState("networkidle");
      await expect(page.getByTestId("risk-value")).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
    });

    test("the Ask answer view has no serious or critical violation", async ({ page }) => {
      await page.goto("/ask");
      await page
        .getByRole("button", { name: "Why are Growth-plan accounts churning this quarter?" })
        .click();
      await expect(page.getByTestId("answer")).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
    });
  });
}

test("the Ask flow works by keyboard alone and focus is visible", async ({ page }) => {
  await page.goto("/ask");
  const prompt = page.getByRole("button", { name: /Growth-plan accounts churning/ });
  // Tab through the shell until the first suggested prompt receives focus.
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press("Tab");
    if (await prompt.evaluate((el) => el === document.activeElement)) break;
  }
  await expect(prompt).toBeFocused();
  const outline = await prompt.evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(outline).not.toBe("none");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("answer")).toBeVisible();
});

test("the dashboard to account to playbook flow works by keyboard alone", async ({ page }) => {
  await page.goto("/");
  const link = page
    .getByRole("table", { name: /top at-risk/i })
    .getByRole("link")
    .first();
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press("Tab");
    if (await link.evaluate((el) => el === document.activeElement)) break;
  }
  await expect(link).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/accounts\/\d+/);
  const generate = page.getByRole("button", { name: "Generate playbook" });
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press("Tab");
    if (await generate.evaluate((el) => el === document.activeElement)) break;
  }
  await expect(generate).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByTestId("playbook").getByRole("heading", { name: "Actions" }),
  ).toBeVisible();
});

test("the first Tab stop skips the sidebar", async ({ page }) => {
  await page.goto("/evals");
  // The page streams in behind a loading skeleton that has no tab stop. Wait for the element the
  // last Tab must reach, or that Tab leaves the document.
  await expect(page.getByRole("region", { name: "Ablation" })).toBeVisible();
  const skip = page.getByRole("link", { name: "Skip to content" });
  await page.keyboard.press("Tab");
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toBeFocused();
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest("main"))).toBe(true);
});

test("on a phone a wide table takes focus and scrolls with the arrow keys", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/evals");
  const table = page.getByRole("region", { name: "Ablation" });
  await table.focus();
  await expect(table).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => table.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
});

test("the evals page is reachable by keyboard from the nav", async ({ page }) => {
  await page.goto("/");
  const evals = page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("link", { name: "Evals" });
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press("Tab");
    if (await evals.evaluate((el) => el === document.activeElement)) break;
  }
  await expect(evals).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/evals$/);
});

test("reduced motion switches animations and transitions off", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const probe = await page.evaluate(() => {
    const el = document.createElement("div");
    el.className = "animate-pulse transition-colors";
    document.body.appendChild(el);
    const s = getComputedStyle(el);
    return { animation: s.animationName, transition: s.transitionDuration };
  });
  expect(probe.animation).toBe("none");
  expect(["0s", ""]).toContain(probe.transition);
});

test.describe("375px", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  async function expectNoHorizontalScroll(page: Page) {
    const offenders = await page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      const wide = [...document.querySelectorAll("body *")]
        .filter((el) => el.getBoundingClientRect().right > width + 0.5)
        .slice(0, 5)
        .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}`);
      return { overflow: document.documentElement.scrollWidth - width, wide };
    });
    expect(offenders.overflow, JSON.stringify(offenders.wide)).toBeLessThanOrEqual(0);
  }

  test("dashboard, account and ask fit the viewport and keep 44px nav targets", async ({
    page,
  }) => {
    const account = await firstAccountPath(page);
    await expectNoHorizontalScroll(page);
    for (const link of await page
      .getByRole("navigation", { name: "Primary" })
      .getByRole("link")
      .all()) {
      expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5);
    }
    await page.goto(account);
    await expect(page.getByTestId("risk-value")).toBeVisible();
    await expectNoHorizontalScroll(page);
    await page.goto("/ask");
    await page
      .getByRole("button", { name: "Why are Growth-plan accounts churning this quarter?" })
      .click();
    await expect(page.getByTestId("answer")).toBeVisible();
    await expectNoHorizontalScroll(page);
  });
});
