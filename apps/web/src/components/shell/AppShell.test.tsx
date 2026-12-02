import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resetEnvCache } from "@/server/env";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn() }),
}));

import { AppShell } from "./AppShell";

afterEach(() => {
  vi.unstubAllEnvs();
  resetEnvCache();
});

describe("AppShell demo banner", () => {
  it("shows a status banner when PUBLIC_DEMO=1", () => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    resetEnvCache();
    render(<AppShell>content</AppShell>);
    const banner = screen.getByTestId("demo-banner");
    expect(banner).toHaveAttribute("role", "status");
    expect(banner).toHaveTextContent("Public demo: read-only, recorded data");
    expect(screen.getByText("content")).toBeInTheDocument();
  });

  it("renders no banner when the mode is off", () => {
    vi.stubEnv("PUBLIC_DEMO", "0");
    resetEnvCache();
    render(<AppShell>content</AppShell>);
    expect(screen.queryByTestId("demo-banner")).toBeNull();
  });
});
