"use client";

import { useEffect } from "react";
import { applyStoredTheme } from "./theme";

/**
 * Safety net for the inline head script. When Next renders a request-time 404 it can ship the page
 * as a client-rendered document, so the inline script never ran and React owns `<html>` without
 * `data-theme`. This applies the stored (or OS) theme once the client mounts, and only if the
 * attribute is missing, so it never fights the toggle.
 */
export function ThemeSync() {
  useEffect(() => {
    if (!document.documentElement.hasAttribute("data-theme")) applyStoredTheme();
  }, []);
  return null;
}
