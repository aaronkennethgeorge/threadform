"use client";

import { Component, type ErrorInfo, type ReactNode } from "react";
import { logSafe } from "@/lib/resilience";

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
}

/**
 * Application-level boundary. A render error in one screen shows a recoverable
 * panel instead of a blank page. It never reloads itself in a loop.
 */
export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  override state: AppErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): AppErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    logSafe("ui.render_error", {
      message: error.message,
      component: info.componentStack?.split("\n")[1]?.trim().slice(0, 120) ?? "unknown",
    });
  }

  private handleRetry = () => {
    this.setState({ hasError: false });
  };

  override render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <section
        role="alert"
        className="mx-auto flex min-h-[70vh] max-w-2xl flex-col justify-center px-5 pb-24 pt-28 md:pt-36"
      >
        <div className="rounded-[28px] border border-white/12 bg-[#0f0f15] p-7 shadow-[0_30px_80px_rgba(0,0,0,0.4)] sm:p-9">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#f0b7a6]">Something went wrong</p>
          <h1 className="display mt-3 text-4xl text-bone">This view could not be shown.</h1>
          <p className="mt-4 text-sm leading-relaxed text-bone-dim">
            The rest of THREADFORM is still available. Your saved local draft, if any, stays in this browser. Try the
            view again, or reload the page.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex items-center justify-center rounded-2xl bg-bone px-5 py-3 font-mono text-[11px] uppercase tracking-[0.16em] text-ink transition-colors hover:bg-citron"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center justify-center rounded-2xl border border-white/20 px-5 py-3 font-mono text-[11px] uppercase tracking-[0.16em] text-bone transition-colors hover:border-white/50"
            >
              Reload page
            </button>
          </div>
        </div>
      </section>
    );
  }
}
