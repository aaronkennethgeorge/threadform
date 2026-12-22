"use client";

import dynamic from "next/dynamic";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { ButtonLink } from "@/components/ui/Button";
import { Loader } from "@/components/ui/Loader";
import type { Garment } from "@/lib/types";

/** The 3D viewer is fetched only in the browser, after the page is usable. */
const GarmentViewer = dynamic(() => import("@/components/viewer/GarmentViewer"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center">
      <Loader label="Loading 3D garment" />
    </div>
  ),
});

interface HeroProps {
  garment?: Garment | null;
  sketchCount?: number;
  conceptCount?: number;
  /** "live" = AI provider configured, "mock" = backend connected without AI, null = frontend only. */
  aiStatus?: "live" | "mock" | null;
}

export function Hero({ garment, sketchCount, conceptCount, aiStatus = null }: HeroProps) {
  const defaultColour = garment?.palette.find((option) => option.id === garment.defaultColourId) ?? garment?.palette[0];
  const colourHex = defaultColour?.hex ?? "#e6ded0";
  const isSample = !garment || garment.modelIsSample;
  const badgeText = garment?.modelIsSample
    ? "Live 3D · sample GLB asset"
    : garment?.generationMode === "mock"
      ? "Live 3D · mock pipeline (no AI)"
      : garment?.artworkMode === "procedural"
        ? "Live 3D · AI design · procedural artwork"
        : "Live 3D · AI-generated concept";
  const concepts = String(conceptCount ?? 3).padStart(2, "0");

  return (
    <section className="relative overflow-hidden" aria-labelledby="hero-heading">
      {/* Soft studio glow behind the 3D panel */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-[20%] top-[10%] hidden h-[70vh] w-[55vw] rounded-full bg-[#2a241c] opacity-60 blur-[140px] lg:block"
      />
      <div className="relative mx-auto grid min-h-[100svh] max-w-[1600px] grid-cols-1 gap-10 px-5 pb-14 pt-28 md:px-10 md:pb-16 lg:grid-cols-12 lg:gap-8 lg:pt-32">
        {/* Copy */}
        <div className="flex flex-col justify-center lg:col-span-6 xl:col-span-6">
          <p className="eyebrow reveal flex items-center gap-3 text-bone-dim">
            <span aria-hidden="true" className="h-1.5 w-1.5 bg-citron" />
            Experimental AI fashion platform — prototype
          </p>

          <h1
            id="hero-heading"
            className="display reveal-late mt-7 max-w-[12em] text-[clamp(2.75rem,6.6vw,6.25rem)] text-bone"
          >
            What happens when <span className="text-bone-dim">imagination</span> meets{" "}
            <span className="italic">fashion?</span>
          </h1>

          <p className="reveal-later mt-8 max-w-lg text-base leading-relaxed text-bone-dim md:text-lg">
            THREADFORM is an experiment in collaborative AI fashion. Human sketches go in. Shared garment concepts and
            interactive 3D pieces come out. One drawing can start an idea. Many drawings together can finish it.
          </p>

          <div className="reveal-later mt-10 flex flex-col gap-3 sm:flex-row sm:items-center">
            <ButtonLink href="/studio" variant="primary" size="lg" iconAfter={<ArrowUpRight size={15} />}>
              Explore the experiment
            </ButtonLink>
            <ButtonLink href="/submit" variant="secondary" size="lg">
              Submit a sketch
            </ButtonLink>
          </div>

          <dl className="mt-14 grid max-w-lg grid-cols-3 gap-6 border-t border-line pt-6">
            <div>
              <dt className="eyebrow text-bone-faint">Sketches</dt>
              <dd className="mt-2 font-serif text-2xl text-bone">{sketchCount ?? 12}</dd>
              <dd className="mt-0.5 text-xs text-bone-dim">{aiStatus ? "in the gallery" : "sample drawings"}</dd>
            </div>
            <div>
              <dt className="eyebrow text-bone-faint">Concepts</dt>
              <dd className="mt-2 font-serif text-2xl text-bone">{concepts}</dd>
              <dd className="mt-0.5 text-xs text-bone-dim">{aiStatus ? "garment concepts" : "garment studies"}</dd>
            </div>
            <div>
              <dt className="eyebrow text-bone-faint">AI services</dt>
              <dd className="mt-2 font-serif text-2xl text-bone">
                {aiStatus === "live" ? "Live" : aiStatus === "mock" ? "Mock" : "00"}
              </dd>
              <dd className="mt-0.5 text-xs text-bone-dim">
                {aiStatus === "live" ? "Gemini connected" : aiStatus === "mock" ? "no paid AI calls" : "not connected yet"}
              </dd>
            </div>
          </dl>
        </div>

        {/* Live 3D panel */}
        <div className="reveal-later flex lg:col-span-6 xl:col-span-6">
          <div className="relative flex min-h-[440px] w-full flex-1 overflow-hidden border border-line bg-[radial-gradient(ellipse_at_50%_36%,#282520_0%,#131312_58%,#0b0b0c_100%)] lg:min-h-[660px]">
            {garment ? (
              <GarmentViewer
                modelUrl={garment.modelUrl}
                colourHex={colourHex}
                interactive={false}
                posterSrc="/images/hero-poster.jpg"
                badge={badgeText}
                className="h-full min-h-[440px] w-full lg:min-h-[660px]"
                ariaLabel={
                  isSample
                    ? `Interactive 3D preview of the sample garment used for ${garment.name}. Drag to rotate.`
                    : `Interactive 3D preview of ${garment.name}. Drag to rotate.`
                }
              />
            ) : (
              <div className="flex h-full min-h-[440px] w-full items-center justify-center text-sm text-bone-dim lg:min-h-[660px]">
                No garment data is available.
              </div>
            )}

            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex items-end justify-between gap-4 bg-gradient-to-t from-ink/80 to-transparent p-4 md:p-5">
              <p className="eyebrow text-bone-dim">Drag to rotate</p>
              <p className="eyebrow hidden text-bone-dim sm:block">
                {garment ? `N° 001 — ${garment.name}` : ""}
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-line pt-5 lg:col-span-12">
          <p className="eyebrow text-bone-faint">Human sketches · Shared concepts · Interactive 3D</p>
          <a
            href="#idea"
            className="group hidden items-center gap-2 font-mono text-[10px] uppercase tracking-[0.18em] text-bone-dim transition-colors hover:text-bone sm:inline-flex"
          >
            Scroll
            <ArrowDownRight
              size={13}
              aria-hidden="true"
              className="transition-transform duration-300 group-hover:translate-x-0.5 group-hover:translate-y-0.5"
            />
          </a>
        </div>
      </div>
    </section>
  );
}
