import type { ReactNode } from "react";

interface PageHeaderProps {
  eyebrow: string;
  title: ReactNode;
  lead?: ReactNode;
  children?: ReactNode;
}

/** Shared opening block for inner pages. Sits below the fixed navbar. */
export function PageHeader({ eyebrow, title, lead, children }: PageHeaderProps) {
  return (
    <header className="mx-auto max-w-[1600px] px-5 pb-12 pt-28 md:px-10 md:pb-16 md:pt-36">
      <p className="eyebrow flex items-center gap-3 text-bone-dim">
        <span aria-hidden="true" className="h-1.5 w-1.5 bg-citron" />
        {eyebrow}
      </p>
      <div className="mt-6 grid gap-6 md:grid-cols-12 md:items-end md:gap-8">
        <h1 className="display text-[clamp(2.5rem,5.6vw,5.2rem)] text-bone md:col-span-8">{title}</h1>
        {lead ? (
          <div className="max-w-md text-base leading-relaxed text-bone-dim md:col-span-4 md:justify-self-end">{lead}</div>
        ) : null}
      </div>
      {children}
    </header>
  );
}
