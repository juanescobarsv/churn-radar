import type { ButtonHTMLAttributes } from "react";
import { cn } from "./cn";

type Variant = "primary" | "secondary" | "ghost";

const variants: Record<Variant, string> = {
  primary: "bg-accent text-on-accent border-transparent",
  secondary: "bg-raised text-text border-border-strong hover:border-accent",
  ghost: "bg-transparent text-text-2 border-transparent hover:bg-raised hover:text-text",
};

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant };

export function Button({
  variant = "secondary",
  className,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex min-h-touch items-center justify-center gap-2 rounded-control border px-3 text-base font-medium transition-colors duration-100 ease-linear active:translate-y-px disabled:opacity-50 md:min-h-7",
        variants[variant],
        className,
      )}
      {...rest}
    />
  );
}
