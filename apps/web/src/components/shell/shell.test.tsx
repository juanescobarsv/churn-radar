import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NAV_ITEMS, isActive } from "./nav-items";
import { providerModeLabel } from "./provider-mode";
import { THEME_KEY, themeInitScript } from "./theme";
import { ThemeToggle } from "./ThemeToggle";

let pathname = "/";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push: vi.fn() }),
}));

import { Breadcrumbs } from "./Breadcrumbs";
import { Sidebar } from "./Sidebar";

describe("providerModeLabel", () => {
  it("defaults to replay for unset or unknown values", () => {
    expect(providerModeLabel(undefined)).toBe("Replay mode");
    expect(providerModeLabel("nonsense")).toBe("Replay mode");
  });
  it("labels the other modes", () => {
    expect(providerModeLabel("claude-cli")).toBe("Claude CLI mode");
    expect(providerModeLabel("api")).toBe("API mode");
  });
});

describe("Sidebar and Breadcrumbs", () => {
  beforeEach(() => {
    pathname = "/";
  });

  it("renders every nav item and marks the active one", () => {
    pathname = "/evals";
    render(<Sidebar />);
    for (const item of NAV_ITEMS) {
      expect(screen.getByRole("link", { name: new RegExp(item.label) })).toHaveAttribute(
        "href",
        item.href,
      );
    }
    expect(screen.getByRole("link", { name: /Evals/ })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: /Ask/ })).not.toHaveAttribute("aria-current");
  });

  it("matches nested paths but keeps / exact", () => {
    expect(isActive("/accounts/a1", "/")).toBe(false);
    expect(isActive("/ask/x", "/ask")).toBe(true);
  });

  it("builds a breadcrumb from the path", () => {
    pathname = "/accounts/acct_42";
    render(<Breadcrumbs />);
    expect(screen.getByText("Accounts")).toBeInTheDocument();
    expect(screen.getByText("acct_42").className).toContain("font-mono");
  });
});

describe("theme", () => {
  const original = window.matchMedia;
  afterEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    window.matchMedia = original;
  });

  function mockPrefersLight(light: boolean) {
    window.matchMedia = ((q: string) => ({ matches: light && q.includes("light") })) as never;
  }

  it("init script applies a stored theme", () => {
    localStorage.setItem(THEME_KEY, "light");
    mockPrefersLight(false);
    new Function(themeInitScript)();
    expect(document.documentElement).toHaveAttribute("data-theme", "light");
  });

  it("init script follows prefers-color-scheme without a stored choice", () => {
    mockPrefersLight(true);
    new Function(themeInitScript)();
    expect(document.documentElement).toHaveAttribute("data-theme", "light");
  });

  it("toggle switches theme and persists it", () => {
    document.documentElement.setAttribute("data-theme", "dark");
    render(<ThemeToggle />);
    act(() => screen.getByTestId("theme-toggle").click());
    expect(document.documentElement).toHaveAttribute("data-theme", "light");
    expect(localStorage.getItem(THEME_KEY)).toBe("light");
    expect(screen.getByTestId("theme-toggle")).toHaveAccessibleName("Theme: light, switch to dark");
  });
});
