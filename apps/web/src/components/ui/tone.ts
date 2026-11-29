export type Tone = "neutral" | "good" | "warning" | "serious" | "critical" | "accent";

/** Text color class per tone. Status tones always render with an icon and a label next to them. */
export const toneText: Record<Tone, string> = {
  neutral: "text-text-2",
  good: "text-good",
  warning: "text-warning",
  serious: "text-serious",
  critical: "text-critical",
  accent: "text-accent",
};

export const toneBg: Record<Tone, string> = {
  neutral: "bg-text-3",
  good: "bg-good",
  warning: "bg-warning",
  serious: "bg-serious",
  critical: "bg-critical",
  accent: "bg-accent",
};

export const toneBorder: Record<Tone, string> = {
  neutral: "border-text-3",
  good: "border-good",
  warning: "border-warning",
  serious: "border-serious",
  critical: "border-critical",
  accent: "border-accent",
};

/** Shape per status so meaning never depends on color alone. */
export const toneIcon: Record<Tone, string> = {
  neutral: "",
  good: "●",
  warning: "◐",
  serious: "▲",
  critical: "◆",
  accent: "●",
};
