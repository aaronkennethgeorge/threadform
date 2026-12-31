"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Download, Eye, Loader2, Maximize2, Move, RefreshCw, Sparkles } from "lucide-react";
import { SharedCanvas } from "@/components/studio/SharedCanvas";
import { SafeImage } from "@/components/ui/SafeImage";
import { ApiError, fetchWithTimeoutResponse, getCollabDisplaySession } from "@/lib/api";
import { backoffDelay, logSafe } from "@/lib/resilience";
import type { CollabSession } from "@/lib/types";

type Pin = [number, number];

const DEFAULT_PINS: Pin[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

function errorText(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return fallback;
}

function solveHomography(pins: Pin[], width: number, height: number): string | null {
  const A: number[][] = [];
  const corners = [
    [0, 0],
    [width, 0],
    [width, height],
    [0, height],
  ];
  corners.forEach((corner, index) => {
    const [x, y] = corner as [number, number];
    const pin = pins[index] ?? DEFAULT_PINS[index];
    if (!pin) return;
    const u = pin[0] * width;
    const v = pin[1] * height;
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  });
  for (let col = 0; col < 8; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < 8; row += 1) {
      if (Math.abs((A[row]?.[col] ?? 0)) > Math.abs((A[pivot]?.[col] ?? 0))) pivot = row;
    }
    const rowA = A[col];
    const rowB = A[pivot];
    if (!rowA || !rowB) return null;
    [A[col], A[pivot]] = [rowB, rowA];
    const current = A[col];
    if (!current) return null;
    const divisor = current[col];
    if (!divisor || Math.abs(divisor) < 1e-10) return null;
    for (let row = 0; row < 8; row += 1) {
      if (row === col) continue;
      const target = A[row];
      if (!target) continue;
      const factor = (target[col] ?? 0) / divisor;
      A[row] = target.map((value, j) => value - factor * (current[j] ?? 0));
    }
  }
  const values = A.map((row, index) => (row[8] ?? 0) / (row[index] ?? 1));
  if (values.some((value) => !Number.isFinite(value))) return null;
  const [a, b, c, d, e, f, p, q] = values;
  return `matrix3d(${a},${d},0,${p},${b},${e},0,${q},0,0,1,0,${c},${f},0,1)`;
}

interface CollabDisplayProps {
  initialCode: string;
}

export function CollabDisplay({ initialCode }: CollabDisplayProps) {
  const [code, setCode] = useState(initialCode);
  const [codeInput, setCodeInput] = useState(initialCode);
  const [session, setSession] = useState<CollabSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(initialCode));
  const [reveal, setReveal] = useState(true);
  const [adjusting, setAdjusting] = useState(false);
  const [pins, setPins] = useState<Pin[]>(DEFAULT_PINS);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const lastFinalVersionRef = useRef(0);

  useEffect(() => {
    document.body.classList.add("projection-display");
    return () => document.body.classList.remove("projection-display");
  }, []);

  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    onChange();
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // Load saved projection corner pins for this session.
  useEffect(() => {
    if (!code) return;
    try {
      const saved = window.localStorage.getItem(`threadform-projection-${code}`);
      if (saved) {
        const parsed = JSON.parse(saved) as Pin[];
        if (
          Array.isArray(parsed) &&
          parsed.length === 4 &&
          parsed.every(
            (pin) =>
              Array.isArray(pin) &&
              pin.length === 2 &&
              typeof pin[0] === "number" &&
              typeof pin[1] === "number",
          )
        ) {
          setPins(parsed);
        } else {
          setPins(DEFAULT_PINS);
        }
      } else {
        setPins(DEFAULT_PINS);
      }
    } catch {
      setPins(DEFAULT_PINS);
    }
  }, [code]);

  // Poll the public display endpoint for live canvas and new final artwork.
  // A connection loss keeps the last known frame on screen and backs off.
  useEffect(() => {
    if (!code) {
      setLoading(false);
      setSession(null);
      return;
    }
    let cancelled = false;
    let failures = 0;
    let timer: number | null = null;

    function schedule(ms: number) {
      if (cancelled) return;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => void load(), ms);
    }

    async function load() {
      if (cancelled) return;
      if (typeof document !== "undefined" && document.hidden) {
        schedule(5000);
        return;
      }
      try {
        const next = await getCollabDisplaySession(code);
        if (cancelled) return;
        failures = 0;
        setReconnecting(false);
        setError(null);
        setSession(next);
        setLoading(false);
        const version = next.finalArtwork?.version ?? 0;
        if (version > 0 && version !== lastFinalVersionRef.current) {
          lastFinalVersionRef.current = version;
          setReveal(true);
        }
        if (version === 0 && lastFinalVersionRef.current !== 0) {
          lastFinalVersionRef.current = 0;
        }
        schedule(2400);
      } catch (err) {
        if (cancelled) return;
        failures += 1;
        if (err instanceof ApiError && err.status === 404) {
          setError("No session uses this code. Check the display code and try again.");
          setSession(null);
          setLoading(false);
          return;
        }
        logSafe("display.poll_failed", {
          attempt: failures,
          status: err instanceof ApiError ? err.status : 0,
        });
        setReconnecting(true);
        if (failures >= 2) setLoading(false);
        schedule(backoffDelay(Math.max(0, failures - 1), 2400, 15000));
      }
    }

    void load();
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [code, retryNonce]);

  // Apply the corner-pin projection warp to the stage.
  useEffect(() => {
    if (!adjusting) {
      const stage = stageRef.current;
      if (stage) {
        stage.style.transform = "";
        stage.style.width = "";
        stage.style.height = "";
        stage.style.left = "";
        stage.style.top = "";
      }
      return;
    }
    const apply = () => {
      const stage = stageRef.current;
      if (!stage) return;
      const width = window.innerWidth;
      const height = window.innerHeight;
      stage.style.width = `${width}px`;
      stage.style.height = `${height}px`;
      stage.style.left = "0";
      stage.style.top = "0";
      stage.style.transformOrigin = "0 0";
      const transform = solveHomography(pins, width, height);
      stage.style.transform = transform ?? "";
    };
    apply();
    window.addEventListener("resize", apply);
    return () => window.removeEventListener("resize", apply);
  }, [pins, adjusting]);

  const toggleAdjust = () => {
    if (!adjusting) setReveal(false);
    setAdjusting((value) => !value);
  };

  const updatePin = useCallback(
    (index: number, x: number, y: number) => {
      setPins((prev) => {
        const next = prev.map((pin, pinIndex) =>
          pinIndex === index
            ? ([Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y))] as Pin)
            : pin,
        );
        try {
          window.localStorage.setItem(`threadform-projection-${code}`, JSON.stringify(next));
        } catch {
          // Storage may be unavailable.
        }
        return next;
      });
    },
    [code],
  );

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    } else {
      void document.documentElement.requestFullscreen().catch(() => undefined);
    }
  };

  const downloadArtwork = async () => {
    if (!session?.finalArtwork) return;
    setDownloadError(null);
    try {
      const response = await fetchWithTimeoutResponse(session.finalArtwork.url, 25000);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `threadform-textile-${session.code}-v${session.finalArtwork.version}.png`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch {
      setDownloadError("Download was blocked. Open the studio to download the artwork.");
    }
  };

  const finalArtwork = session?.finalArtwork ?? null;
  const liveReady = Boolean(session);
  const showFinal = Boolean(finalArtwork && reveal);
  const inviteUrl = useMemo(() => {
    if (!session?.code || typeof window === "undefined") return "";
    return `${window.location.origin}/studio/collab?session=${session.code}`;
  }, [session?.code]);

  if (!code) {
    return (
      <section className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center px-5 py-24">
        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#c4b5fd]">Projection display</p>
        <h1 className="display mt-4 text-5xl text-bone">Open a shared canvas.</h1>
        <p className="mt-4 text-sm leading-relaxed text-bone-dim">
          Enter the session code to show the live shared canvas or the final Gemini textile artwork on a projector or
          screen.
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const clean = codeInput.trim().toUpperCase();
            if (!clean) {
              setError("Enter a session code.");
              return;
            }
            setLoading(true);
            setError(null);
            setCode(clean);
            window.history.replaceState(null, "", `/studio/collab?session=${encodeURIComponent(clean)}&view=display`);
          }}
          className="mt-8 flex flex-col gap-3 sm:flex-row"
        >
          <input
            type="text"
            value={codeInput}
            onChange={(event) => setCodeInput(event.target.value.toUpperCase())}
            maxLength={8}
            placeholder="Session code, e.g. ABC123"
            aria-label="Session code"
            className="field-input flex-1 font-mono uppercase tracking-[0.2em]"
            autoComplete="off"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#8f7bff] to-[#d8f26b] px-6 py-4 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-[#0b0b0c]"
          >
            Open display
            <ArrowUpRight size={15} aria-hidden="true" />
          </button>
        </form>
        {error ? <p className="mt-4 text-sm text-[#f0b7a6]">{error}</p> : null}
        <Link
          href="/studio/collab"
          className="mt-8 inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-bone-dim hover:text-bone"
        >
          Back to the studio
          <ArrowUpRight size={13} aria-hidden="true" />
        </Link>
      </section>
    );
  }

  return (
    <div className="fixed inset-0 z-[70] overflow-hidden bg-black text-bone">
      {/* Warped stage */}
      <div
        ref={stageRef}
        className="absolute inset-0 origin-top-left overflow-hidden bg-black"
        style={{ willChange: adjusting ? "transform" : undefined }}
      >
        <div
          key={showFinal ? `final-${finalArtwork?.version}` : `live-${session?.updatedAt}`}
          className="collage-reveal absolute inset-0 flex items-center justify-center bg-black"
        >
          {showFinal && finalArtwork ? (
            <SafeImage
              src={finalArtwork.url}
              alt={finalArtwork.title || "Final abstract textile artwork"}
              fallbackLabel="Final artwork could not be loaded. Keeping the live canvas ready."
              className="h-full w-full object-contain"
            />
          ) : session && session.contributions.length > 0 ? (
            <SharedCanvas
              contributions={session.contributions}
              settings={session.blendSettings}
              className="h-full w-full object-contain"
              ariaLabel="Live shared canvas on the projection display"
            />
          ) : (
            <div className="flex flex-col items-center gap-4 px-8 text-center">
              <Sparkles size={28} aria-hidden="true" className="text-[#c4b5fd]" />
              <p className="font-serif text-4xl text-bone">{session?.title || "Shared canvas"}</p>
              <p className="max-w-md text-sm leading-relaxed text-bone-dim">
                {loading
                  ? "Opening the shared canvas…"
                  : "Waiting for the first layer. Join the session and add marks to the shared canvas."}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Top status */}
      <div className="pointer-events-none absolute left-4 top-4 z-20 flex flex-wrap items-center gap-2 sm:left-6 sm:top-6">
        <span className="rounded-full border border-white/20 bg-black/55 px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.16em] text-white backdrop-blur-sm">
          {session?.title || "Shared canvas"}
        </span>
        <span className="rounded-full border border-white/20 bg-black/55 px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.16em] text-white/85 backdrop-blur-sm">
          {showFinal
            ? "Gemini final textile artwork"
            : session?.status === "blending"
              ? "Gemini is blending…"
              : "Live shared canvas"}
        </span>
        {reconnecting ? (
          <span className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-[#e0856c]/50 bg-black/60 px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-[#f0b7a6] backdrop-blur-sm">
            <Loader2 size={11} className="animate-spin" aria-hidden="true" />
            Reconnecting · showing last saved view
            <button
              type="button"
              onClick={() => setRetryNonce((value) => value + 1)}
              className="inline-flex items-center gap-1 rounded-full border border-current/40 px-2 py-0.5 text-[8px] uppercase tracking-[0.1em] hover:opacity-80"
            >
              <RefreshCw size={9} aria-hidden="true" />
              Retry now
            </button>
          </span>
        ) : null}
      </div>

      {/* Display controls (like the reference bar, quiet until hovered) */}
      <div className="absolute bottom-4 left-4 z-30 flex max-w-[calc(100%-2rem)] flex-wrap items-center gap-2 rounded-2xl border border-white/15 bg-black/60 p-1.5 opacity-40 backdrop-blur-md transition-opacity hover:opacity-100 focus-within:opacity-100 sm:bottom-6 sm:left-6">
        <button
          type="button"
          onClick={() => setReveal((value) => !value)}
          disabled={!finalArtwork}
          className="inline-flex items-center gap-2 rounded-xl border border-white/20 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.12em] text-white transition-colors hover:border-[#8f7bff] hover:bg-[#8f7bff]/20 disabled:cursor-not-allowed disabled:opacity-35"
        >
          <Eye size={13} aria-hidden="true" />
          {reveal && finalArtwork ? "Back to live" : "Reveal AI artwork"}
        </button>
        <button
          type="button"
          onClick={toggleAdjust}
          aria-pressed={adjusting}
          className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 font-mono text-[10px] uppercase tracking-[0.12em] transition-colors ${
            adjusting
              ? "border-[#d8f26b] bg-[#d8f26b]/20 text-[#e7f6a6]"
              : "border-white/20 text-white hover:border-white/50"
          }`}
        >
          <Move size={13} aria-hidden="true" />
          {adjusting ? "Done adjusting" : "Adjust projection"}
        </button>
        <button
          type="button"
          onClick={toggleFullscreen}
          className="inline-flex items-center gap-2 rounded-xl border border-white/20 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.12em] text-white transition-colors hover:border-white/50"
        >
          <Maximize2 size={13} aria-hidden="true" />
          {isFullscreen ? "Exit full screen" : "Full screen"}
        </button>
        <button
          type="button"
          onClick={() => void downloadArtwork()}
          disabled={!finalArtwork}
          className="inline-flex items-center gap-2 rounded-xl border border-white/20 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.12em] text-white transition-colors hover:border-white/50 disabled:cursor-not-allowed disabled:opacity-35"
        >
          <Download size={13} aria-hidden="true" />
          Download
        </button>
        <Link
          href={`/studio/collab?session=${session?.code || code}`}
          className="inline-flex items-center gap-2 rounded-xl border border-white/20 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.12em] text-white transition-colors hover:border-white/50"
        >
          Back to studio
          <ArrowUpRight size={13} aria-hidden="true" />
        </Link>
      </div>

      {/* Join hint */}
      <div className="pointer-events-none absolute bottom-4 right-4 z-20 hidden max-w-sm rounded-2xl border border-white/15 bg-black/55 p-3 text-right backdrop-blur-md sm:bottom-6 sm:right-6 md:block">
        <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-white/60">Join the shared canvas</p>
        <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.14em] text-white">
          Code {session?.code || code} · {session?.contributionCount ?? 0}{" "}
          {(session?.contributionCount ?? 0) === 1 ? "layer" : "layers"}
        </p>
        {inviteUrl ? <p className="mt-1 truncate font-mono text-[9px] text-white/45">{inviteUrl}</p> : null}
      </div>

      {/* Projection corner pins */}
      {adjusting ? (
        <div className="absolute inset-0 z-40">
          {pins.map((pin, index) => (
            <div
              key={index}
              role="slider"
              aria-label={`Projection corner ${index + 1}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(pin[0] * 100)}
              tabIndex={0}
              onPointerDown={(event) => {
                event.preventDefault();
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => {
                if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
                updatePin(index, event.clientX / window.innerWidth, event.clientY / window.innerHeight);
              }}
              onPointerUp={(event) => {
                try {
                  event.currentTarget.releasePointerCapture(event.pointerId);
                } catch {
                  // Pointer capture may already be released.
                }
              }}
              className="absolute h-9 w-9 -translate-x-1/2 -translate-y-1/2 touch-none cursor-move rounded-full border-[3px] border-white bg-[#8f7bff] shadow-[0_0_0_4px_rgba(0,0,0,0.45),0_0_25px_rgba(143,123,255,0.8)]"
              style={{
                left: `${Math.min(window.innerWidth - 18, Math.max(18, pin[0] * window.innerWidth))}px`,
                top: `${Math.min(window.innerHeight - 18, Math.max(18, pin[1] * window.innerHeight))}px`,
              }}
            />
          ))}
          <div className="pointer-events-none absolute left-1/2 top-5 -translate-x-1/2 rounded-full border border-white/20 bg-black/65 px-4 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-white backdrop-blur-md">
            Drag the four pins onto the corners of your projection surface
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="absolute left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-[#e0856c]/50 bg-[#141014] p-6 text-center">
          <p className="text-sm leading-relaxed text-[#f0b7a6]">{error}</p>
          <button
            type="button"
            onClick={() => {
              setSession(null);
              setError(null);
              setCode("");
              window.history.replaceState(null, "", "/studio/collab?view=display");
            }}
            className="mt-4 rounded-xl border border-white/25 px-4 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-bone"
          >
            Change code
          </button>
        </div>
      ) : null}

      {downloadError ? (
        <div className="absolute bottom-20 left-1/2 z-40 -translate-x-1/2 rounded-full border border-[#e0856c]/50 bg-black/75 px-4 py-2 text-xs text-[#f0b7a6]">
          {downloadError}
        </div>
      ) : null}

      {session?.blendError && !finalArtwork ? (
        <div
          role="alert"
          className="absolute bottom-24 left-4 z-30 max-w-xs rounded-xl border border-[#e0856c]/45 bg-black/75 p-3 text-[11px] leading-relaxed text-[#f0b7a6] backdrop-blur-md sm:left-6"
          title={session.blendError}
        >
          <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-[#f0b7a6]">
            {/(429|quota|resource_exhausted|limit: 0|allowance|rate limit)/i.test(session.blendError)
              ? "Image quota reached · canvas saved"
              : "Blend failed"}
          </p>
          <p className="mt-1 line-clamp-2 break-words text-[#f6d3c8]">{session.blendError}</p>
          <Link
            href={`/studio/collab?session=${session.code}`}
            className="mt-2 inline-flex items-center gap-1 font-mono text-[9px] uppercase tracking-[0.12em] text-white underline decoration-white/40 underline-offset-2 hover:decoration-white"
          >
            Open studio to retry
            <ArrowUpRight size={11} aria-hidden="true" />
          </Link>
        </div>
      ) : null}
      {liveReady && !session?.finalArtwork && session?.status !== "blending" ? (
        <div className="pointer-events-none absolute bottom-20 right-4 z-20 hidden rounded-full border border-white/15 bg-black/55 px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-white/70 backdrop-blur-sm sm:right-6 md:block">
          Waiting for BLEND ALL in the studio
        </div>
      ) : null}
    </div>
  );
}
