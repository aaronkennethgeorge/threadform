"use client";

import { Pause, Play, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { useStudioStore, type ViewAngle } from "@/lib/store";

const ANGLES: { id: Exclude<ViewAngle, "free">; label: string }[] = [
  { id: "front", label: "Front" },
  { id: "three-quarter", label: "3/4" },
  { id: "side", label: "Side" },
  { id: "back", label: "Back" },
  { id: "detail", label: "Detail" },
];

const BUTTON =
  "inline-flex h-10 items-center justify-center gap-2 border border-bone/15 px-3.5 font-mono text-[10px] uppercase tracking-[0.16em] text-bone-dim transition-colors hover:border-bone/50 hover:text-bone aria-pressed:border-citron aria-pressed:bg-citron aria-pressed:text-ink";

/**
 * Control bar for the 3D viewer. Reads and writes the shared studio store,
 * which the camera rig inside the canvas follows.
 */
export function ViewerControls() {
  const angle = useStudioStore((state) => state.angle);
  const autoRotate = useStudioStore((state) => state.autoRotate);
  const setAngle = useStudioStore((state) => state.setAngle);
  const toggleAutoRotate = useStudioStore((state) => state.toggleAutoRotate);
  const zoom = useStudioStore((state) => state.zoom);
  const resetView = useStudioStore((state) => state.resetView);

  return (
    <div
      role="group"
      aria-label="3D viewer controls"
      className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="eyebrow mr-1 text-bone-faint">Angle</span>
        {ANGLES.map((preset) => (
          <button
            key={preset.id}
            type="button"
            aria-pressed={angle === preset.id}
            onClick={() => setAngle(preset.id)}
            className={BUTTON}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-pressed={autoRotate}
          onClick={toggleAutoRotate}
          className={BUTTON}
          title={autoRotate ? "Pause the slow rotation" : "Start a slow automatic rotation"}
        >
          {autoRotate ? <Pause size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
          <span>{autoRotate ? "Pause spin" : "Auto spin"}</span>
        </button>
        <button type="button" onClick={() => zoom("out")} className={BUTTON} aria-label="Zoom out">
          <ZoomOut size={14} aria-hidden="true" />
        </button>
        <button type="button" onClick={() => zoom("in")} className={BUTTON} aria-label="Zoom in">
          <ZoomIn size={14} aria-hidden="true" />
        </button>
        <button type="button" onClick={resetView} className={BUTTON} aria-label="Reset the view to the front angle">
          <RotateCcw size={13} aria-hidden="true" />
          <span>Reset</span>
        </button>
      </div>
    </div>
  );
}
