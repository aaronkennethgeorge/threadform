"use client";

import { useEffect } from "react";
import { logSafe } from "@/lib/resilience";

export default function RouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    logSafe("route.render_error", { message: error.message, digest: error.digest });
  }, [error]);

  return (
    <section className="mx-auto flex min-h-[75vh] max-w-2xl flex-col justify-center px-5 pb-24 pt-28 md:pt-36">
      <div className="rounded-[28px] border border-white/12 bg-[#0f0f15] p-7 shadow-[0_30px_80px_rgba(0,0,0,0.4)] sm:p-9">
        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#f0b7a6]">Page error</p>
        <h1 className="display mt-3 text-4xl text-bone">This page could not be loaded.</h1>
        <p className="mt-4 text-sm leading-relaxed text-bone-dim">
          Your work on this device is not lost. Try this page again. If the problem continues, use the navigation to
          return to the studio or gallery.
        </p>
        <div className="mt-7 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={reset}
            className="inline-flex items-center justify-center rounded-2xl bg-bone px-5 py-3 font-mono text-[11px] uppercase tracking-[0.16em] text-ink transition-colors hover:bg-citron"
          >
            Try again
          </button>
          <a
            href="/studio/collab"
            className="inline-flex items-center justify-center rounded-2xl border border-white/20 px-5 py-3 font-mono text-[11px] uppercase tracking-[0.16em] text-bone transition-colors hover:border-white/50"
          >
            Back to studio
          </a>
        </div>
      </div>
    </section>
  );
}
