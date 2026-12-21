"use client";

import Image from "next/image";
import { Component, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Canvas } from "@react-three/fiber";
import { useProgress } from "@react-three/drei";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { GarmentModel } from "@/components/viewer/GarmentModel";
import { INITIAL_CAMERA_POSITION, StudioRig } from "@/components/viewer/StudioRig";
import { Loader } from "@/components/ui/Loader";
import { buttonClasses } from "@/components/ui/Button";
import { usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";
import { useStudioStore } from "@/lib/store";

type ViewerStatus = "loading" | "ready" | "error";

interface ModelErrorBoundaryProps {
  children: ReactNode;
  onError: (error: Error) => void;
}

interface ModelErrorBoundaryState {
  failed: boolean;
}

/** Catches GLB load failures and reports them to the viewer shell. */
class ModelErrorBoundary extends Component<ModelErrorBoundaryProps, ModelErrorBoundaryState> {
  override state: ModelErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): ModelErrorBoundaryState {
    return { failed: true };
  }

  override componentDidCatch(error: Error): void {
    this.props.onError(error);
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

export interface GarmentViewerProps {
  /** URL of the GLB file. */
  modelUrl: string;
  /** Selected colour (hex) used to tint the "Shell" material. */
  colourHex: string;
  /** Studio mode allows zooming; compact mode (hero) only rotates. */
  interactive?: boolean;
  /** Extra classes for the outer wrapper. */
  className?: string;
  /** Describes the garment for assistive technology. */
  ariaLabel?: string;
  /** Optional still image shown behind the canvas while the model loads. */
  posterSrc?: string;
  /** Short label shown in the top-left corner. */
  badge?: string;
}

const SLOW_LOAD_MS = 20000;

/**
 * Interactive 3D garment viewer.
 *
 * Loaded with `next/dynamic` and `ssr: false` so three.js and the GLB file are
 * only fetched on pages that show a garment. If the model is missing, a clear
 * error panel appears with a retry button, and the rest of the page keeps
 * working.
 */
export default function GarmentViewer({
  modelUrl,
  colourHex,
  interactive = false,
  className = "",
  ariaLabel = "Interactive 3D view of the garment. Use the controls to change the angle.",
  posterSrc,
  badge = "Live 3D · sample GLB",
}: GarmentViewerProps) {
  const reducedMotion = usePrefersReducedMotion();
  const { active, progress } = useProgress();
  const [status, setStatus] = useState<ViewerStatus>("loading");
  const [attempt, setAttempt] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  // Reset to the loading state whenever the model URL changes.
  useEffect(() => {
    setStatus("loading");
    setErrorMessage(null);
    setSlow(false);
  }, [modelUrl]);

  // "Still loading" hint for slow connections or a hanging request.
  useEffect(() => {
    if (status !== "loading") return;
    const timer = window.setTimeout(() => setSlow(true), SLOW_LOAD_MS);
    return () => window.clearTimeout(timer);
  }, [status, attempt, modelUrl]);

  const handleReady = useCallback(() => {
    setStatus("ready");
    setSlow(false);
  }, []);

  const handleError = useCallback((error: Error) => {
    setStatus("error");
    setErrorMessage(error.message || "The model file could not be parsed.");
  }, []);

  const handleRetry = useCallback(() => {
    setErrorMessage(null);
    setStatus("loading");
    setSlow(false);
    setAttempt((n) => n + 1);
    const store = useStudioStore.getState();
    store.resetView();
  }, []);

  const showLoader = status === "loading";
  const percent = Math.round(progress);

  return (
    <div
      ref={wrapperRef}
      role="group"
      aria-label={ariaLabel}
      aria-busy={showLoader}
      className={`relative isolate overflow-hidden ${className}`}
    >
      {posterSrc && showLoader ? (
        <Image
          src={posterSrc}
          alt=""
          aria-hidden="true"
          fill
          priority
          sizes="(min-width: 1024px) 50vw, 100vw"
          className="pointer-events-none object-cover opacity-70 transition-opacity duration-700"
        />
      ) : null}

      {status !== "error" ? (
        <Canvas
          shadows
          dpr={[1, 2]}
          camera={{ position: INITIAL_CAMERA_POSITION, fov: 30, near: 0.1, far: 40 }}
          gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
        >
          <ModelErrorBoundary key={`${modelUrl}-${attempt}`} onError={handleError}>
            <Suspense fallback={null}>
              <GarmentModel url={modelUrl} colourHex={colourHex} onReady={handleReady} />
            </Suspense>
            <StudioRig interactive={interactive} reducedMotion={reducedMotion} />
          </ModelErrorBoundary>
        </Canvas>
      ) : null}

      {/* Corner labels */}
      <p className="eyebrow pointer-events-none absolute left-4 top-4 text-bone-dim md:left-5 md:top-5">{badge}</p>

      {/* Loading overlay */}
      {showLoader ? (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 bg-ink/35 px-6 text-center">
          <Loader label={active && percent > 0 && percent < 100 ? `Loading garment ${percent}%` : "Loading garment"} />
          {slow ? (
            <p className="max-w-xs text-xs leading-relaxed text-bone-dim">
              This is taking longer than expected. The model file may be large or missing.
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Error overlay */}
      {status === "error" ? (
        <div className="absolute inset-0 z-10 flex items-center justify-center px-6 py-10">
          <div className="max-w-md border border-line bg-ink-soft/95 p-6 md:p-8" role="alert">
            <AlertTriangle size={20} aria-hidden="true" className="text-[#e0856c]" />
            <p className="eyebrow mt-4 text-bone-dim">3D model unavailable</p>
            <h3 className="display mt-2 text-3xl text-bone">The garment could not be loaded.</h3>
            <p className="mt-3 text-sm leading-relaxed text-bone-dim">
              The viewer asked for <code className="font-mono text-[12px] text-bone">{modelUrl}</code> and did not get a
              usable model. The rest of the page still works, and the garment details remain available.
            </p>
            {errorMessage ? (
              <p className="mt-3 font-mono text-[11px] leading-relaxed text-bone-faint">{errorMessage}</p>
            ) : null}
            <button type="button" onClick={handleRetry} className={buttonClasses("secondary", "sm", "mt-6")}>
              <RotateCcw size={13} aria-hidden="true" />
              Try again
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
