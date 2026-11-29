import type { ReactNode } from "react";
import { cn } from "./cn";
import { toneBorder, type Tone } from "./tone";

type TagProps = { tone?: Tone; children: ReactNode; className?: string; title?: string };

/** Outlined uppercase mono label, for example SYNTHETIC DATA or a model name. */
export function Tag({ tone = "neutral", children, className, title }: TagProps) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex h-5 items-center rounded-tag border px-1.5 font-mono text-micro tracking-wide whitespace-nowrap text-text uppercase",
        toneBorder[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
