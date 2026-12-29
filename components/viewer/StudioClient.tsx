"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowUpRight, ChevronRight, Download, Sparkles } from "lucide-react";
import { SketchStudio } from "@/components/studio/SketchStudio";
import { FusionPanel } from "@/components/viewer/FusionPanel";
import { GarmentInfo } from "@/components/viewer/GarmentInfo";
import { TransformationTimeline } from "@/components/viewer/TransformationTimeline";
import { isBackendConfigured } from "@/lib/api";
import { TRANSFORMATION_STEPS } from "@/lib/mock-data";
import type { Garment, Sketch } from "@/lib/types";

interface StudioClientProps {
  garments: Garment[];
  sketches: Sketch[];
  initialGarmentId: string;
}

export function StudioClient({ garments, sketches, initialGarmentId }: StudioClientProps) {
  const router = useRouter();
  const [createdGarments, setCreatedGarments] = useState<Garment[]>([]);
  const [createdSketches, setCreatedSketches] = useState<Sketch[]>([]);
  const [selectedId, setSelectedId] = useState(initialGarmentId);

  const allGarments = useMemo(() => {
    const fresh = createdGarments.filter((item) => !garments.some((garment) => garment.id === item.id));
    return [...fresh, ...garments];
  }, [createdGarments, garments]);

  const allSketches = useMemo(() => {
    const fresh = createdSketches.filter((item) => !sketches.some((sketch) => sketch.id === item.id));
    return [...fresh, ...sketches];
  }, [createdSketches, sketches]);

  const selectedGarment = useMemo(
    () => allGarments.find((garment) => garment.id === selectedId) ?? allGarments[0] ?? null,
    [allGarments, selectedId],
  );

  const sketchById = useMemo(() => new Map(allSketches.map((sketch) => [sketch.id, sketch])), [allSketches]);
  const contributingSketches = useMemo(() => {
    if (!selectedGarment) return [];
    return selectedGarment.contributingSketchIds
      .map((id) => sketchById.get(id))
      .filter((sketch): sketch is Sketch => sketch !== undefined);
  }, [selectedGarment, sketchById]);

  useEffect(() => {
    if (initialGarmentId && garments.some((garment) => garment.id === initialGarmentId)) {
      setSelectedId(initialGarmentId);
    }
  }, [initialGarmentId, garments]);

  const handleGarmentReady = useCallback((garment: Garment) => {
    setCreatedGarments((prev) => (prev.some((item) => item.id === garment.id) ? prev : [garment, ...prev]));
  }, []);

  const handleSketchesReady = useCallback((fresh: Sketch[]) => {
    if (fresh.length === 0) return;
    setCreatedSketches((prev) => {
      const ids = new Set(prev.map((item) => item.id));
      return [...prev, ...fresh.filter((item) => !ids.has(item.id))];
    });
  }, []);

  const selectDesign = useCallback(
    (next: Garment) => {
      setSelectedId(next.id);
      router.replace(`/studio?garment=${encodeURIComponent(next.id)}`, { scroll: false });
    },
    [router],
  );

  const openDesign = useCallback(
    (garmentId: string) => {
      if (!garmentId) return;
      setSelectedId(garmentId);
      router.replace(`/studio?garment=${encodeURIComponent(garmentId)}`, { scroll: false });
      window.setTimeout(() => {
        document.getElementById("designs")?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 60);
    },
    [router],
  );

  const selectedIndex = selectedGarment ? allGarments.findIndex((garment) => garment.id === selectedGarment.id) + 1 : 0;
  const designBadge = selectedGarment
    ? selectedGarment.modelIsSample
      ? "Sample concept visual"
      : selectedGarment.generationMode === "mock"
        ? "Mock pipeline · no AI"
        : selectedGarment.artworkMode === "procedural"
          ? "AI design · procedural artwork"
          : "AI-generated concept"
    : "";

  return (
    <section className="mx-auto max-w-[1600px] px-5 pb-24 pt-28 md:px-10 md:pt-36">
      {/* Page head */}
      <div className="grid gap-8 md:grid-cols-12 md:items-end">
        <div className="md:col-span-8">
          <p className="eyebrow text-bone-dim">Fashion sketch studio</p>
          <h1 className="display mt-5 max-w-4xl text-[2.75rem] text-bone sm:text-6xl lg:text-7xl">
            Draw the line. <span className="italic text-bone-dim">Build the garment.</span>
          </h1>
        </div>
        <p className="max-w-sm text-sm leading-relaxed text-bone-dim md:col-span-4 md:justify-self-end">
          Sketch front and back views on the canvas. Gemini reads your drawings, designs a blueprint, and Blender
          builds the preview. Manage every design and its source sketches in one place.
        </p>
      </div>

      <div className="mt-8 flex flex-col gap-4 rounded-[24px] border border-[#8f7bff]/30 bg-gradient-to-r from-[#8f7bff]/[0.12] via-[#14131d] to-transparent p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#c4b5fd]">New — collaborative textile studio</p>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-bone-dim">
            Draw, add patterns, textures and colour together on one shared canvas. BLEND ALL sends the complete
            canvas to Gemini for premium 2D abstract textile artwork.
          </p>
        </div>
        <Link
          href="/studio/collab"
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-[#8f7bff]/60 bg-[#8f7bff]/15 px-4 py-3 font-mono text-[10px] uppercase tracking-[0.14em] text-bone transition-colors hover:bg-[#8f7bff]/30"
        >
          Open collaborative studio
          <ArrowUpRight size={14} aria-hidden="true" />
        </Link>
      </div>

      <div className="mt-10">
        <SketchStudio
          onGarmentReady={handleGarmentReady}
          onSketchesReady={handleSketchesReady}
          onOpenDesign={openDesign}
        />
      </div>

      {/* Design management */}
      <div id="designs" className="mt-20 scroll-mt-24">
        <div className="grid gap-8 md:grid-cols-12 md:items-end">
          <div className="md:col-span-8">
            <p className="eyebrow text-bone-dim">Design library — manage concepts</p>
            <h2 className="display mt-5 max-w-3xl text-4xl text-bone md:text-5xl">
              Every design, <span className="italic text-bone-dim">with its receipts.</span>
            </h2>
          </div>
          <p className="max-w-sm text-sm leading-relaxed text-bone-dim md:col-span-4 md:justify-self-end">
            Open a design to read its blueprint, palette, materials and source sketches. Sample concepts, mock
            pipeline output and live AI output are always labelled.
          </p>
        </div>

        {!selectedGarment ? (
          <div className="mt-10 border border-line bg-ink-soft p-6 md:p-8">
            <p className="text-sm leading-relaxed text-bone-dim">
              The data service returned no garment concepts yet. Submit a sketch above to create the first design.
            </p>
          </div>
        ) : (
          <>
            {/* Design switcher */}
            <div className="mt-10 border-y border-line">
              <div
                className="scrollbar-none flex items-stretch overflow-x-auto"
                role="tablist"
                aria-label="Garment designs"
              >
                {allGarments.map((item) => {
                  const active = item.id === selectedGarment.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => selectDesign(item)}
                      className={`group flex min-w-[220px] flex-1 items-start justify-between gap-6 border-r border-line px-1 py-5 text-left transition-colors last:border-r-0 md:px-5 ${
                        active ? "bg-bone/[0.04]" : "hover:bg-bone/[0.02]"
                      }`}
                    >
                      <span>
                        <span className="block font-mono text-[10px] uppercase tracking-[0.16em] text-bone-faint">
                          Concept {String(allGarments.indexOf(item) + 1).padStart(2, "0")}
                        </span>
                        <span
                          className={`mt-2 block font-serif text-2xl transition-colors ${
                            active ? "text-citron" : "text-bone group-hover:text-bone"
                          }`}
                        >
                          {item.name}
                        </span>
                        <span className="mt-1 block text-xs text-bone-dim">{item.subtitle}</span>
                      </span>
                      <ChevronRight
                        size={16}
                        aria-hidden="true"
                        className={`mt-1 shrink-0 transition-all ${
                          active
                            ? "translate-x-0 text-citron"
                            : "-translate-x-1 text-bone-faint opacity-0 group-hover:translate-x-0 group-hover:opacity-100"
                        }`}
                      />
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Preview + information panel */}
            <div className="mt-8 grid gap-8 lg:grid-cols-12 lg:gap-10">
              <div className="lg:col-span-7 xl:col-span-8">
                <div className="border border-line bg-[#0e0e0f]">
                  <div className="relative aspect-[4/5] max-h-[760px] w-full overflow-hidden bg-ink-soft sm:aspect-[5/4]">
                    <Image
                      key={selectedGarment.id}
                      src={selectedGarment.conceptImageUrl}
                      alt={`Concept visual for ${selectedGarment.name}`}
                      fill
                      sizes="(min-width: 1024px) 55vw, 100vw"
                      className="object-cover"
                    />
                    <p className="eyebrow pointer-events-none absolute left-4 top-4 border border-bone/20 bg-ink/65 px-2.5 py-1 text-bone backdrop-blur-sm md:left-5 md:top-5">
                      {designBadge}
                    </p>
                  </div>
                  <div className="flex flex-col gap-3 border-t border-line px-4 py-4 text-xs leading-relaxed text-bone-dim sm:flex-row sm:items-center sm:justify-between md:px-6">
                    <p className="flex items-start gap-2">
                      <Sparkles size={13} aria-hidden="true" className="mt-0.5 shrink-0 text-citron" />
                      <span>
                        {selectedGarment.modelIsSample
                          ? "Hand-made sample concept visual. It is not AI-generated."
                          : selectedGarment.generationMode === "mock"
                            ? "Built by the mock pipeline (no AI). Blender preview."
                            : "Blender template preview generated from the AI blueprint. Not manufacturing-ready."}
                      </span>
                    </p>
                    <div className="flex shrink-0 flex-wrap items-center gap-3">
                      {selectedGarment.modelUrl ? (
                        <a
                          href={selectedGarment.modelUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-bone-dim underline decoration-bone/30 underline-offset-4 transition-colors hover:text-citron"
                        >
                          <Download size={12} aria-hidden="true" />
                          GLB for projection mapping
                        </a>
                      ) : null}
                      <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-bone-faint">
                        {String(selectedIndex).padStart(2, "0")} / {String(allGarments.length).padStart(2, "0")}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-8 lg:col-span-5 xl:col-span-4">
                <GarmentInfo garment={selectedGarment} contributingSketches={contributingSketches} />
                <TransformationTimeline steps={TRANSFORMATION_STEPS} connected={isBackendConfigured} />
              </div>
            </div>
          </>
        )}
      </div>

      {/* Existing fusion flow, preserved for gallery sketches */}
      <FusionPanel sketches={allSketches} />
    </section>
  );
}
