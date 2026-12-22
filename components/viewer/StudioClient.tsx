"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronRight, Info } from "lucide-react";
import { FusionPanel } from "@/components/viewer/FusionPanel";
import { GarmentInfo } from "@/components/viewer/GarmentInfo";
import { TransformationTimeline } from "@/components/viewer/TransformationTimeline";
import { ViewerControls } from "@/components/viewer/ViewerControls";
import { Loader } from "@/components/ui/Loader";
import { isBackendConfigured } from "@/lib/api";
import { TRANSFORMATION_STEPS } from "@/lib/mock-data";
import { useStudioStore } from "@/lib/store";
import type { Garment, Sketch } from "@/lib/types";

/** three.js, R3F and the GLB loader are only fetched on this page. */
const GarmentViewer = dynamic(() => import("@/components/viewer/GarmentViewer"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full min-h-[420px] w-full items-center justify-center bg-ink-soft">
      <Loader label="Preparing the 3D studio" />
    </div>
  ),
});

interface StudioClientProps {
  garments: Garment[];
  sketches: Sketch[];
  initialGarmentId: string;
}

export function StudioClient({ garments, sketches, initialGarmentId }: StudioClientProps) {
  const router = useRouter();
  const initialGarment = garments.find((g) => g.id === initialGarmentId) ?? garments[0];
  const [garmentId, setGarmentId] = useState<string>(initialGarment?.id ?? "");
  const [colourId, setColourId] = useState<string>(initialGarment?.defaultColourId ?? "");

  const garment = useMemo(() => garments.find((g) => g.id === garmentId) ?? null, [garments, garmentId]);

  const sketchById = useMemo(() => new Map(sketches.map((sketch) => [sketch.id, sketch])), [sketches]);
  const contributingSketches = useMemo(() => {
    if (!garment) return [];
    return garment.contributingSketchIds
      .map((id) => sketchById.get(id))
      .filter((sketch): sketch is Sketch => sketch !== undefined);
  }, [garment, sketchById]);

  const colourHex = useMemo(() => {
    if (!garment) return "#e6ded0";
    const colour = garment.palette.find((option) => option.id === colourId) ?? garment.palette[0];
    return colour?.hex ?? "#e6ded0";
  }, [garment, colourId]);

  // Start each studio visit from the front angle with a slow auto-spin.
  useEffect(() => {
    useStudioStore.setState({ angle: "front", autoRotate: true });
  }, []);

  const selectGarment = useCallback(
    (next: Garment) => {
      setGarmentId(next.id);
      setColourId(next.defaultColourId);
      useStudioStore.getState().resetView();
      useStudioStore.getState().setAutoRotate(true);
      router.replace(`/studio?garment=${encodeURIComponent(next.id)}`, { scroll: false });
    },
    [router],
  );

  if (!garment) {
    return (
      <section className="mx-auto max-w-[1600px] px-5 pb-28 pt-28 md:px-10 md:pt-36">
        <p className="eyebrow text-bone-dim">3D fashion studio</p>
        <h1 className="display mt-5 max-w-3xl text-5xl text-bone md:text-7xl">No garments yet.</h1>
        <p className="mt-6 max-w-xl text-base leading-relaxed text-bone-dim">
          The data service returned no garment concepts. Add one to the sample data or connect the backend, then reload
          this page.
        </p>
      </section>
    );
  }

  const garmentIndex = garments.findIndex((g) => g.id === garment.id) + 1;
  const hasPipelineGarments = garments.some((g) => g.generationMode === "ai" || g.generationMode === "mock");
  const viewerBadge = garment.modelIsSample
    ? "Live 3D · sample GLB"
    : garment.generationMode === "mock"
      ? "Live 3D · mock pipeline (no AI)"
      : garment.artworkMode === "procedural"
        ? "Live 3D · AI design · procedural artwork"
        : "Live 3D · AI-generated concept";

  return (
    <section className="mx-auto max-w-[1600px] px-5 pb-24 pt-28 md:px-10 md:pt-36">
      {/* Page head */}
      <div className="grid gap-8 md:grid-cols-12 md:items-end">
        <div className="md:col-span-8">
          <p className="eyebrow text-bone-dim">3D fashion studio</p>
          <h1 className="display mt-5 max-w-4xl text-[2.75rem] text-bone sm:text-6xl lg:text-7xl">
            Study the garment <span className="italic text-bone-dim">from every angle.</span>
          </h1>
        </div>
        <p className="max-w-sm text-sm leading-relaxed text-bone-dim md:col-span-4 md:justify-self-end">
          {hasPipelineGarments
            ? "Rotate, zoom and explore each piece. Every garment is labelled by origin: AI-generated, mock pipeline (no AI) or a hand-made sample."
            : isBackendConfigured
              ? "Rotate, zoom and explore the sample pieces. Fuse sketches below to generate a new garment through the connected backend."
              : "Rotate, zoom and change colour. The piece below is a live 3D sample. The concept notes and sketch references are sample content until the AI pipeline is connected."}
        </p>
      </div>

      {/* Garment switcher */}
      <div className="mt-12 border-y border-line">
        <div className="scrollbar-none flex items-stretch overflow-x-auto" role="tablist" aria-label="Garment concepts">
          {garments.map((item) => {
            const active = item.id === garment.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => selectGarment(item)}
                className={`group flex min-w-[220px] flex-1 items-start justify-between gap-6 border-r border-line px-1 py-5 text-left transition-colors last:border-r-0 md:px-5 ${
                  active ? "bg-bone/[0.04]" : "hover:bg-bone/[0.02]"
                }`}
              >
                <span>
                  <span className="block font-mono text-[10px] uppercase tracking-[0.16em] text-bone-faint">
                    Concept 0{garments.indexOf(item) + 1}
                  </span>
                  <span className={`mt-2 block font-serif text-2xl transition-colors ${active ? "text-citron" : "text-bone group-hover:text-bone"}`}>
                    {item.name}
                  </span>
                  <span className="mt-1 block text-xs text-bone-dim">{item.subtitle}</span>
                </span>
                <ChevronRight
                  size={16}
                  aria-hidden="true"
                  className={`mt-1 shrink-0 transition-all ${active ? "translate-x-0 text-citron" : "-translate-x-1 text-bone-faint opacity-0 group-hover:translate-x-0 group-hover:opacity-100"}`}
                />
              </button>
            );
          })}
        </div>
      </div>

      {/* Viewer + information panel */}
      <div className="mt-8 grid gap-8 lg:grid-cols-12 lg:gap-10">
        <div className="lg:col-span-7 xl:col-span-8">
          <div className="border border-line bg-[#0e0e0f]">
            <GarmentViewer
              key={garment.id}
              modelUrl={garment.modelUrl}
              colourHex={colourHex}
              interactive
              posterSrc={garment.conceptImageUrl}
              badge={viewerBadge}
              className="h-[62svh] min-h-[420px] w-full sm:h-[70svh] lg:h-[74svh] lg:max-h-[780px]"
              ariaLabel={`Interactive 3D view of ${garment.name}. Drag to rotate, scroll or pinch to zoom, or use the angle buttons below.`}
            />
            <div className="border-t border-line px-4 py-5 md:px-6">
              <ViewerControls />
            </div>
          </div>

          <div className="mt-4 flex flex-col gap-2 text-xs leading-relaxed text-bone-faint sm:flex-row sm:items-center sm:justify-between">
            <p className="flex items-start gap-2">
              <Info size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>Drag to rotate. Scroll or pinch to zoom. Use the angle buttons for fixed views.</span>
            </p>
            <p className="font-mono text-[10px] uppercase tracking-[0.14em]">
              {String(garmentIndex).padStart(2, "0")} / {String(garments.length).padStart(2, "0")} · {garment.modelUrl}
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-8 lg:col-span-5 xl:col-span-4">
          <GarmentInfo
            garment={garment}
            contributingSketches={contributingSketches}
            colourId={colourId}
            onColourChange={setColourId}
          />
          <TransformationTimeline steps={TRANSFORMATION_STEPS} connected={isBackendConfigured} />
        </div>
      </div>

      <FusionPanel sketches={sketches} />
    </section>
  );
}
