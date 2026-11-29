import type { ReactNode } from "react";
import { cn } from "./cn";
import { toneIcon, toneText, type Tone } from "./tone";

type BadgeProps = { tone?: Tone; children: ReactNode; className?: string };

/** Status as icon plus label, never color alone. */
export function Badge({ tone = "neutral", children, className }: BadgeProps) {
  const icon = toneIcon[tone];
  return (
    <span
      className={cn("inline-flex items-center gap-1 text-label text-text", className)}
      data-tone={tone}
    >
      {icon ? (
        <span aria-hidden="true" className={toneText[tone]}>
          {icon}
        </span>
      ) : null}
      <span>{children}</span>
    </span>
  );
}
