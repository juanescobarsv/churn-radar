"use client";

import { usePathname } from "next/navigation";
import { Fragment } from "react";

const SECTION_LABELS: Record<string, string> = { ask: "Ask", evals: "Evals", accounts: "Accounts" };

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export function Breadcrumbs() {
  const pathname = usePathname();
  const segments = pathname.split("/").filter(Boolean);
  const crumbs =
    segments.length === 0
      ? [{ label: "Dashboard", mono: false }]
      : segments.map((s, i) => ({
          label: i === 0 ? (SECTION_LABELS[s] ?? s) : safeDecode(s),
          mono: i > 0,
        }));
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-base">
      <span className="text-text-2">Workspace</span>
      {crumbs.map((c, i) => (
        <Fragment key={`${i}-${c.label}`}>
          <span aria-hidden="true" className="text-text-3">
            /
          </span>
          <span
            aria-current={i === crumbs.length - 1 ? "page" : undefined}
            className={`truncate ${c.mono ? "font-mono" : ""} ${i === crumbs.length - 1 ? "font-medium text-text" : "text-text-2"}`}
          >
            {c.label}
          </span>
        </Fragment>
      ))}
    </nav>
  );
}
