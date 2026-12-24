"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { Kbd, cn } from "@/components/ui";
import { NAV_ITEMS, isActive } from "./nav-items";

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));
}

/** "g" then a letter jumps to a section, matching the kbd hints. */
function useGoToShortcuts() {
  const router = useRouter();
  useEffect(() => {
    let armed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      const key = e.key.toUpperCase();
      if (armed) {
        armed = false;
        clearTimeout(timer);
        const hit = NAV_ITEMS.find((n) => n.keys[1] === key);
        if (hit) router.push(hit.href);
      } else if (key === "G") {
        armed = true;
        timer = setTimeout(() => (armed = false), 1000);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearTimeout(timer);
    };
  }, [router]);
}

/** 208px sidebar from md up; a top bar with 44px targets below it. */
export function Sidebar() {
  const pathname = usePathname();
  useGoToShortcuts();
  return (
    <aside className="flex items-center gap-2 border-b border-border bg-bg px-3 md:sticky md:top-0 md:h-screen md:w-sidebar md:shrink-0 md:flex-col md:items-stretch md:gap-0 md:border-r md:border-b-0 md:px-3 md:py-4">
      <div className="flex items-center gap-2 pr-2 md:mb-4 md:px-2">
        <span
          aria-hidden="true"
          className="flex size-6 items-center justify-center rounded-control bg-text font-mono text-micro font-semibold text-bg"
        >
          CR
        </span>
        <span className="text-h2 font-semibold whitespace-nowrap max-sm:sr-only">Churn Radar</span>
      </div>
      <nav aria-label="Primary" className="flex gap-1 overflow-x-auto md:flex-col">
        {NAV_ITEMS.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "relative flex min-h-touch focus-visible:outline-offset-[-2px] items-center justify-between gap-3 rounded-control px-2.5 text-base transition-colors duration-100 ease-linear md:min-h-8",
                active
                  ? "bg-raised text-text before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:rounded-l-control before:bg-accent"
                  : "text-text-2 hover:bg-raised hover:text-text",
              )}
            >
              {item.label}
              <span className="hidden gap-1 md:flex" aria-hidden="true">
                {item.keys.map((k) => (
                  <Kbd key={k}>{k}</Kbd>
                ))}
              </span>
            </Link>
          );
        })}
      </nav>
      <p className="mt-auto hidden border-t border-border px-2 pt-3 text-micro text-text-3 md:block">
        Seeded synthetic data. Not real customers.
      </p>
    </aside>
  );
}
