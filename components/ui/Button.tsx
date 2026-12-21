import Link from "next/link";
import type { ButtonHTMLAttributes, ComponentProps, ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "on-paper" | "on-paper-outline";
export type ButtonSize = "sm" | "md" | "lg";

const BASE =
  "inline-flex items-center justify-center gap-3 font-mono text-[11px] uppercase tracking-[0.18em] leading-none transition-colors duration-300 disabled:pointer-events-none disabled:opacity-40";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-bone text-ink hover:bg-citron hover:text-ink",
  secondary: "border border-bone/25 text-bone hover:border-bone hover:bg-bone/[0.06]",
  ghost: "text-bone hover:text-citron underline underline-offset-[6px] decoration-bone/30 hover:decoration-citron",
  "on-paper": "bg-ink text-paper hover:bg-[#2d2a25]",
  "on-paper-outline": "border border-ink/25 text-ink hover:border-ink hover:bg-ink/[0.05]",
};

const SIZES: Record<ButtonSize, string> = {
  sm: "px-4 py-3",
  md: "px-6 py-4",
  lg: "px-8 py-5",
};

export function buttonClasses(
  variant: ButtonVariant = "primary",
  size: ButtonSize = "md",
  className = "",
): string {
  const sizeClasses = variant === "ghost" ? "py-1" : SIZES[size];
  return [BASE, VARIANTS[variant], sizeClasses, className].filter(Boolean).join(" ");
}

interface CommonProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  children: ReactNode;
  /** Optional icon rendered after the label. Decorative only. */
  iconAfter?: ReactNode;
}

export type ButtonProps = CommonProps &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "children">;

/** Standard action button. */
export function Button({ variant = "primary", size = "md", className, children, iconAfter, ...rest }: ButtonProps) {
  return (
    <button className={buttonClasses(variant, size, className)} {...rest}>
      <span>{children}</span>
      {iconAfter ? (
        <span aria-hidden="true" className="inline-flex">
          {iconAfter}
        </span>
      ) : null}
    </button>
  );
}

export type ButtonLinkProps = CommonProps & Omit<ComponentProps<typeof Link>, "className" | "children">;

/** Link styled as a button. Use for navigation, not for actions. */
export function ButtonLink({ variant = "primary", size = "md", className, children, iconAfter, ...rest }: ButtonLinkProps) {
  return (
    <Link className={buttonClasses(variant, size, className)} {...rest}>
      <span>{children}</span>
      {iconAfter ? (
        <span aria-hidden="true" className="inline-flex">
          {iconAfter}
        </span>
      ) : null}
    </Link>
  );
}
