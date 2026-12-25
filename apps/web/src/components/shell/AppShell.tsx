import type { ReactNode } from "react";
import { Tag } from "@/components/ui";
import { getEnv, isPublicDemo } from "@/server/env";
import { DemoBanner } from "./DemoBanner";
import { AiUsage } from "./AiUsage";
import { Breadcrumbs } from "./Breadcrumbs";
import { Sidebar } from "./Sidebar";
import { ThemeToggle } from "./ThemeToggle";
import { providerModeLabel } from "./provider-mode";

export function AppShell({ children }: { children: ReactNode }) {
  const mode = providerModeLabel(getEnv().AI_PROVIDER);
  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#content"
        className="sr-only rounded-control bg-accent text-on-accent focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:px-3 focus:py-2"
      >
        Skip to content
      </a>
      {isPublicDemo() ? <DemoBanner /> : null}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <Sidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border px-4 py-2 md:px-6">
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <Breadcrumbs />
              <Tag tone="warning" title="Every record in this app is generated and seeded">
                Synthetic data
              </Tag>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <AiUsage initialMode={mode} />
              <ThemeToggle />
            </div>
          </header>
          <main id="content" tabIndex={-1} className="flex-1 px-4 py-6 outline-none md:px-6">
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}
