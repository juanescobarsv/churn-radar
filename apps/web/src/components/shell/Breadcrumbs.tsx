"use client";

import { usePathname } from "next/navigation";
import { Fragment, useSyncExternalStore } from "react";

const SECTION_LABELS: Record<string, string> = {
  ask: "Ask",
  actions: "Actions",
  evals: "Evals",
  accounts: "Accounts",
};

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

const subscribeNever = () => () => undefined;

export function Breadcrumbs() {
  // The server renders an unmatched URL (global 404) with the pathname "/_not-found" while the
  // client knows the real one. Rendering crumbs from it on the server would be a hydration
  // mismatch (React 418) that throws away the no-flash theme attribute. So the server and the
  // hydration pass render only "Workspace" and the crumbs appear right after hydration.
  const hydrated = useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
  const livePathname = usePathname();
  const pathname = hydrated ? livePathname : "";
  const segments = pathname.split("/").filter(Boolean);
  const crumbs = !hydrated
    ? []
    : segments.length === 0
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
