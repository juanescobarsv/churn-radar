import { cn } from "./cn";

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      data-testid="skeleton"
      className={cn("h-4 animate-pulse rounded-code bg-raised", className)}
    />
  );
}
