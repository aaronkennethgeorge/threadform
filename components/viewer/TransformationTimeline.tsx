"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import type { TransformationStep } from "@/lib/types";

/** Stage bodies used when the FastAPI backend is connected. */
const CONNECTED_BODY: Record<string, string> = {
  sketches: "The hand drawings that start the process. Each keeps its contributor, category and notes.",
  analysis:
    "The backend vision engine extracts shapes, motifs, colours, details and uncertain elements from each sketch. Live AI when configured; otherwise a labelled mock reading.",
  composition:
    "A reasoning step combines the readings into one blueprint with palette, fabrics, placement and contributor credits.",
  final:
    "Generated garments use a Blender-built template preview (tshirt, hoodie, jacket) with generated artwork. The GLB is kept for projection mapping. Sample concepts use a hand-made visual. Not manufacturing-ready.",
};

interface TransformationTimelineProps {
  steps: TransformationStep[];
  /** True when the backend API is configured for this site. */
  connected?: boolean;
}

/**
 * Explains the sketch → concept → Blender pipeline. Static editorial content:
 * live job progress is shown in the sketch studio and fusion panel.
 */
export function TransformationTimeline({ steps, connected = false }: TransformationTimelineProps) {
  const [openId, setOpenId] = useState<string>(steps[0]?.id ?? "");

  return (
    <section aria-labelledby="timeline-heading" className="border border-line bg-ink-soft">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-6 md:p-7">
        <h2 id="timeline-heading" className="font-mono text-[11px] uppercase tracking-[0.18em] text-bone-dim">
          Transformation timeline
        </h2>
        <span className="border border-bone/15 px-2 py-1 font-mono text-[9px] uppercase tracking-[0.14em] text-bone-faint">
          {connected ? "Pipeline · backend connected" : "Placeholder · not connected"}
        </span>
      </header>

      <ol className="divide-y divide-line">
        {steps.map((step) => {
          const open = step.id === openId;
          const panelId = `timeline-panel-${step.id}`;
          return (
            <li key={step.id}>
              <button
                type="button"
                aria-expanded={open}
                aria-controls={panelId}
                onClick={() => setOpenId(open ? "" : step.id)}
                className="flex w-full items-center justify-between gap-4 px-6 py-4 text-left transition-colors hover:bg-bone/[0.03] md:px-7"
              >
                <span className="flex items-baseline gap-4">
                  <span className="font-mono text-[10px] tracking-[0.14em] text-bone-faint">{step.index}</span>
                  <span className={`text-sm transition-colors ${open ? "text-bone" : "text-bone-dim"}`}>{step.title}</span>
                </span>
                <ChevronDown
                  size={15}
                  aria-hidden="true"
                  className={`shrink-0 text-bone-faint transition-transform duration-300 ${open ? "rotate-180" : ""}`}
                />
              </button>
              <div id={panelId} hidden={!open} className="px-6 pb-5 pl-[3.6rem] md:px-7 md:pl-[4.1rem]">
                <p className="text-sm leading-relaxed text-bone-dim">
                  {connected ? (CONNECTED_BODY[step.id] ?? step.body) : step.body}
                </p>
              </div>
            </li>
          );
        })}
      </ol>

      <p className="border-t border-line px-6 py-4 text-xs leading-relaxed text-bone-faint md:px-7">
        {connected ? (
          <>
            Live progress for each job is shown in the sketch studio above and the fusion panel below, polled from{" "}
            <code className="font-mono text-[11px] text-bone-dim">getGenerationStatus()</code>.
          </>
        ) : (
          <>
            In the connected product, this timeline will show the live progress of a generation job from{" "}
            <code className="font-mono text-[11px] text-bone-dim">getGenerationStatus()</code>.
          </>
        )}
      </p>
    </section>
  );
}
