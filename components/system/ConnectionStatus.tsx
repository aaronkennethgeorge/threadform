"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { CheckCircle2, Loader2, RefreshCw, WifiOff } from "lucide-react";
import {
  backendWakeUrl,
  checkBackendHealth,
  getConnectionSnapshot,
  isBackendConfigured,
  subscribeConnection,
  type ConnectionSnapshot,
} from "@/lib/api";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { backoffDelay, logSafe } from "@/lib/resilience";

/**
 * Small connection indicator. It checks the backend with a short timeout and
 * updates whenever an API call succeeds or fails. Failed checks use bounded
 * exponential backoff (3s to 30s) and the API client starts a wake cycle for a
 * sleeping free-host backend. The banner recovers by itself when the backend
 * answers again; no page refresh is needed. It hides on the projection display.
 */
export function ConnectionStatus() {
  const pathname = usePathname();
  const online = useOnlineStatus();
  const [snapshot, setSnapshot] = useState<ConnectionSnapshot>(() => getConnectionSnapshot());
  const [checking, setChecking] = useState(false);
  const [hiddenOnDisplay, setHiddenOnDisplay] = useState(false);
  const manualCheckRef = useRef<() => void>(() => {});

  useEffect(() => {
    const update = () => {
      try {
        setHiddenOnDisplay(new URLSearchParams(window.location.search).get("view") === "display");
      } catch {
        setHiddenOnDisplay(false);
      }
    };
    update();
    window.addEventListener("popstate", update);
    return () => window.removeEventListener("popstate", update);
  }, [pathname]);

  // Manual Retry button: reset the backoff and check now.
  const runCheck = useCallback(() => {
    manualCheckRef.current();
  }, []);

  useEffect(() => {
    if (!isBackendConfigured) return;
    const unsubscribe = subscribeConnection(setSnapshot);
    let cancelled = false;
    let timer: number | undefined;
    let attempt = 0;

    function scheduleNext(ok: boolean) {
      if (cancelled) return;
      if (timer !== undefined) window.clearTimeout(timer);
      if (ok) {
        attempt = 0;
      }
      const wait = ok ? 30000 : backoffDelay(attempt, 3000, 30000);
      if (!ok) attempt = Math.min(attempt + 1, 8);
      timer = window.setTimeout(() => {
        if (document.visibilityState === "visible") void check(false);
        else scheduleNext(false);
      }, wait);
    }

    async function check(manual: boolean) {
      if (manual) setChecking(true);
      try {
        const result = await checkBackendHealth();
        if (!result.ok) logSafe("connection.retry_failed", { route: "health" });
        scheduleNext(result.ok);
      } finally {
        if (manual) setChecking(false);
      }
    }

    manualCheckRef.current = () => {
      attempt = 0;
      void check(true);
    };

    void check(false);

    const onOnline = () => {
      attempt = 0;
      void check(true);
    };
    const onOffline = () => {
      setSnapshot(getConnectionSnapshot());
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      attempt = 0;
      void check(false);
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      cancelled = true;
      unsubscribe();
      manualCheckRef.current = () => {};
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", onVisible);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, []);

  if (!isBackendConfigured || hiddenOnDisplay) return null;

  const checkingNow = checking || snapshot.status === "unknown";
  const offline = !online || snapshot.status === "offline";

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed bottom-3 right-3 z-[65] flex justify-end sm:bottom-4 sm:right-4"
    >
      <div
        className={`pointer-events-auto inline-flex items-center gap-2 rounded-full border px-3 py-2 font-mono text-[9px] uppercase tracking-[0.12em] shadow-[0_12px_35px_rgba(0,0,0,0.35)] backdrop-blur-md ${
          offline
            ? "border-[#e0856c]/55 bg-[#1a1212]/95 text-[#f0b7a6]"
            : checkingNow
              ? "border-white/15 bg-[#0f0f15]/95 text-bone-dim"
              : "border-[#d8f26b]/35 bg-[#0f0f15]/95 text-[#e7f6a6]"
        }`}
      >
        {offline ? (
          <WifiOff size={12} aria-hidden="true" />
        ) : checkingNow ? (
          <Loader2 size={12} className="animate-spin" aria-hidden="true" />
        ) : (
          <CheckCircle2 size={12} aria-hidden="true" />
        )}
        <span>
          {!online
            ? "You are offline · work stays on this device"
            : offline
              ? "Backend temporarily unavailable · reconnecting…"
              : checkingNow
                ? "Checking connection…"
                : "Backend connected"}
        </span>
        {offline && online && (
          <a
            href={backendWakeUrl()}
            target="_blank"
            rel="noopener noreferrer"
            className="ml-1 inline-flex items-center rounded-full border border-current/40 px-2 py-1 text-[8px] uppercase tracking-[0.1em] transition-opacity hover:opacity-80"
            aria-label="Open the backend health page to wake the server"
          >
            Wake server
          </a>
        )}
        {(offline || checking) && (
          <button
            type="button"
            onClick={runCheck}
            disabled={checking}
            className="inline-flex items-center gap-1 rounded-full border border-current/40 px-2 py-1 text-[8px] uppercase tracking-[0.1em] transition-opacity hover:opacity-80 disabled:opacity-50"
            aria-label="Retry backend connection"
          >
            <RefreshCw size={10} className={checking ? "animate-spin" : ""} aria-hidden="true" />
            {checking ? "Checking" : "Retry"}
          </button>
        )}
      </div>
    </div>
  );
}
