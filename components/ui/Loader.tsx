import type { ReactNode } from "react";

interface LoaderProps {
  label?: string;
  size?: "sm" | "md" | "lg";
  className?: string;
  /** Hide the visible label but keep it for assistive technology. */
  hideLabel?: boolean;
}

const SIZES = {
  sm: "h-4 w-4 border-[1.5px]",
  md: "h-6 w-6 border-2",
  lg: "h-10 w-10 border-2",
} as const;

/** Compact loading indicator with an accessible status label. */
export function Loader({ label = "Loading", size = "md", className = "", hideLabel = false }: LoaderProps) {
  return (
    <span role="status" aria-live="polite" className={`inline-flex items-center gap-3 ${className}`}>
      <span
        aria-hidden="true"
        className={`inline-block animate-spin rounded-full border-current/20 border-t-current ${SIZES[size]}`}
      />
      <span className={hideLabel ? "sr-only" : "font-mono text-[11px] uppercase tracking-[0.18em] text-bone-dim"}>
        {label}
      </span>
    </span>
  );
}

interface SkeletonProps {
  className?: string;
  children?: ReactNode;
}

/** Quiet placeholder block for loading content. */
export function Skeleton({ className = "", children }: SkeletonProps) {
  return (
    <div aria-hidden="true" className={`animate-pulse bg-bone/[0.06] ${className}`}>
      {children}
    </div>
  );
}

interface NoticeProps {
  tone?: "neutral" | "error" | "success" | "accent";
  children: ReactNode;
  className?: string;
}

/** Small inline message used for errors, hints and confirmations. */
export function Notice({ tone = "neutral", children, className = "" }: NoticeProps) {
  const tones: Record<NonNullable<NoticeProps["tone"]>, string> = {
    neutral: "border-bone/15 bg-bone/[0.03] text-bone-dim",
    error: "border-[#e0856c]/40 bg-[#e0856c]/[0.07] text-[#f0b7a6]",
    success: "border-citron/40 bg-citron/[0.06] text-citron",
    accent: "border-citron/25 bg-citron/[0.04] text-bone",
  };
  return (
    <div role={tone === "error" ? "alert" : undefined} className={`border-l px-4 py-3 text-sm leading-relaxed ${tones[tone]} ${className}`}>
      {children}
    </div>
  );
}
