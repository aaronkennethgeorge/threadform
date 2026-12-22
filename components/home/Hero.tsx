import Image from "next/image";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { ButtonLink } from "@/components/ui/Button";
import type { Garment } from "@/lib/types";

interface HeroProps {
  garment?: Garment | null;
  sketchCount?: number;
  conceptCount?: number;
  /** "live" = AI provider configured, "mock" = backend connected without AI, null = frontend only. */
  aiStatus?: "live" | "mock" | null;
}

export function Hero({ garment, sketchCount, conceptCount, aiStatus = null }: HeroProps) {
  const badgeText = garment?.modelIsSample
    ? "Sample concept visual"
    : garment?.generationMode === "mock"
      ? "Mock pipeline · no AI"
      : garment?.artworkMode === "procedural"
        ? "AI design · procedural artwork"
        : "AI-generated concept";
  const concepts = String(conceptCount ?? 3).padStart(2, "0");

  return (
    <section className="relative overflow-hidden" aria-labelledby="hero-heading">
      {/* Soft studio glow behind the preview panel */}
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
            Blender previews come out. One drawing can start an idea. Many drawings together can finish it.
          </p>

          <div className="reveal-later mt-10 flex flex-col gap-3 sm:flex-row sm:items-center">
            <ButtonLink href="/studio" variant="primary" size="lg" iconAfter={<ArrowUpRight size={15} />}>
              Open the sketch studio
            </ButtonLink>
            <ButtonLink href="/submit" variant="secondary" size="lg">
              Upload a sketch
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

        {/* Concept preview panel */}
        <div className="reveal-later flex lg:col-span-6 xl:col-span-6">
          <div className="relative flex min-h-[440px] w-full flex-1 overflow-hidden border border-line bg-[radial-gradient(ellipse_at_50%_36%,#282520_0%,#131312_58%,#0b0b0c_100%)] lg:min-h-[660px]">
            {garment ? (
              <Image
                src={garment.conceptImageUrl}
                alt={`Concept visual for ${garment.name}`}
                fill
                priority
                sizes="(min-width: 1024px) 50vw, 100vw"
                className="object-cover opacity-90"
              />
            ) : (
              <div className="flex h-full min-h-[440px] w-full items-center justify-center text-sm text-bone-dim lg:min-h-[660px]">
                No garment data is available.
              </div>
            )}

            <p className="eyebrow pointer-events-none absolute left-4 top-4 z-20 border border-bone/20 bg-ink/65 px-2.5 py-1 text-bone backdrop-blur-sm md:left-5 md:top-5">
              {garment ? badgeText : "Sample visual"}
            </p>

            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex items-end justify-between gap-4 bg-gradient-to-t from-ink/85 to-transparent p-4 md:p-5">
              <p className="eyebrow text-bone-dim">Sketch → AI design → Blender preview</p>
              <p className="eyebrow hidden text-bone-dim sm:block">
                {garment ? `N° 001 — ${garment.name}` : ""}
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-line pt-5 lg:col-span-12">
          <p className="eyebrow text-bone-faint">Human sketches · Shared concepts · Blender previews</p>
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
