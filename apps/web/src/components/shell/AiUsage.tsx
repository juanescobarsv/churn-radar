"use client";

import { useEffect, useState } from "react";
import { Tag } from "@/components/ui";
import { AiUsageData, usageExhausted, usageLabel } from "./ai-usage";
import { providerModeLabel } from "./provider-mode";

/**
 * Today's live model calls against the daily limit, the estimated cost and the provider mode.
 * Fetched on the client so static pages stay static. In replay mode the counter stays at zero:
 * recorded answers cost nothing and never touch the budget.
 */
export function AiUsage({ initialMode }: { initialMode: string }) {
  const [usage, setUsage] = useState<AiUsageData | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/ai-usage", { signal: controller.signal, cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("usage unavailable"))))
      .then((json: unknown) => {
        const parsed = AiUsageData.safeParse(json);
        if (parsed.success) setUsage(parsed.data);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  const exhausted = usage ? usageExhausted(usage) : false;
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="ai-usage">
      <Tag tone="accent" title="AI provider mode">
        {usage ? providerModeLabel(usage.mode) : initialMode}
      </Tag>
      <Tag
        tone={exhausted ? "critical" : "neutral"}
        title="Live model calls today against the daily limit, and the API-equivalent cost estimate. Recorded answers are free."
      >
        {usage ? usageLabel(usage) : "Live calls \u2013"}
      </Tag>
      {exhausted ? <span className="sr-only">The daily live budget is used up.</span> : null}
    </div>
  );
}
