import type { ReactNode } from "react";
import { cn } from "./cn";

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        "inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-tag border border-border bg-raised px-1 font-mono text-micro text-text-3",
        className,
      )}
    >
      {children}
    </kbd>
  );
}
