import type { ReactNode } from "react";
import { cn } from "./cn";

type PanelProps = {
  title?: ReactNode;
  meta?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
};

export function Panel({ title, meta, children, className, bodyClassName }: PanelProps) {
  return (
    <section className={cn("rounded-panel border border-border bg-surface", className)}>
      {title ? (
        <header className="flex min-h-head items-center justify-between gap-3 border-b border-border px-4 py-1.5">
          <h2 className="text-label font-medium text-text-2">{title}</h2>
          {meta ? <div className="font-mono text-label text-text-3">{meta}</div> : null}
        </header>
      ) : null}
      <div className={bodyClassName ?? "p-4"}>{children}</div>
    </section>
  );
}
