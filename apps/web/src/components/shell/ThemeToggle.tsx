"use client";

import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui";
import { getTheme, setTheme, subscribeTheme, type Theme } from "./theme";

const serverTheme = (): Theme => "dark";

export function ThemeToggle() {
  const theme = useSyncExternalStore(subscribeTheme, getTheme, serverTheme);
  const next: Theme = theme === "dark" ? "light" : "dark";
  return (
    <Button
      variant="ghost"
      onClick={() => setTheme(next)}
      aria-label={`Theme: ${theme}, switch to ${next}`}
      data-testid="theme-toggle"
    >
      <span aria-hidden="true">{theme === "dark" ? "☾" : "☀"}</span>
      <span className="font-mono text-label capitalize">{theme}</span>
    </Button>
  );
}
