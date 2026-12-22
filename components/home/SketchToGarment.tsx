import Image from "next/image";
import { ArrowDown, ArrowRight, ArrowUpRight, Plus } from "lucide-react";
import { ButtonLink } from "@/components/ui/Button";
import { getGarments, getSketches, isBackendConfigured } from "@/lib/api";
import { CATEGORY_LABEL } from "@/lib/constants";
import type { Garment, Sketch } from "@/lib/types";

/**
 * Illustrative "sketch → garment" band. Uses the first sample garment and the
 * sketches it references. Server-rendered with the data service.
 */
export async function SketchToGarment() {
  const [garments, sketches] = await Promise.all([getGarments(), getSketches()]);
  const garment: Garment | undefined = garments[0];
  if (!garment) return null;

  const byId = new Map(sketches.map((sketch) => [sketch.id, sketch]));
  const sources = garment.contributingSketchIds
    .map((id) => byId.get(id))
    .filter((sketch): sketch is Sketch => sketch !== undefined)
    .slice(0, 3);

  return (
    <section aria-labelledby="transform-heading" className="on-paper bg-paper text-ink">
      <div className="mx-auto max-w-[1600px] px-5 py-24 md:px-10 md:py-32">
        <div className="grid gap-8 md:grid-cols-12 md:items-end">
          <div className="md:col-span-7">
            <p className="eyebrow text-paper-dim">03 — Sketch to garment</p>
            <h2 id="transform-heading" className="display mt-5 max-w-3xl text-[clamp(2rem,4.4vw,4.1rem)] text-ink">
              Three drawings walk into a studio. <span className="italic text-paper-dim">One garment walks out.</span>
            </h2>
          </div>
          <div className="md:col-span-5">
            <p className="max-w-md text-base leading-relaxed text-paper-dim">
              {isBackendConfigured
                ? "Each garment concept keeps the sketches it draws on. The sample below is illustrative: new garments created in the sketch studio carry a generated blueprint, contributor credits and a Blender template preview."
                : "Each garment concept keeps the sketches it draws on. The flow below is illustrative sample content: the combining is done by hand for now, and the concept visual is a shared sample illustration."}
            </p>
          </div>
        </div>

        <div className="mt-16 grid items-center gap-10 lg:grid-cols-12 lg:gap-8">
          {/* Source sketches */}
          <div className="lg:col-span-7">
            <p className="eyebrow mb-5 text-paper-dim">Source sketches</p>
            <div className="grid grid-cols-3 items-stretch gap-3 sm:gap-5">
              {sources.map((sketch, index) => (
                <div key={sketch.id} className="flex items-stretch gap-2 sm:gap-4">
                  <figure className="min-w-0 flex-1">
                    <div className="relative aspect-[3/4] overflow-hidden border border-paper-line bg-paper-soft">
                      <Image
                        src={sketch.imageUrl}
                        alt={`Hand-drawn sketch: ${sketch.title}`}
                        fill
                        sizes="(min-width: 1024px) 22vw, 30vw"
                        className="object-cover"
                      />
                    </div>
                    <figcaption className="mt-3">
                      <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-paper-dim">
                        Ref. 0{index + 1} · {CATEGORY_LABEL[sketch.category]}
                      </p>
                      <p className="mt-1 truncate text-sm text-ink">{sketch.title}</p>
                      <p className="truncate text-xs text-paper-dim">{sketch.contributorName}</p>
                    </figcaption>
                  </figure>
                  {index < sources.length - 1 ? (
                    <span
                      aria-hidden="true"
                      className="mt-[18%] hidden h-7 w-7 shrink-0 items-center justify-center border border-ink/25 text-ink sm:flex"
                    >
                      <Plus size={14} />
                    </span>
                  ) : null}
                </div>
              ))}
            </div>
          </div>

          {/* Connector */}
          <div className="flex items-center justify-center lg:col-span-1" aria-hidden="true">
            <span className="flex h-14 w-14 items-center justify-center rounded-full border border-ink/25 text-ink">
              <ArrowRight size={18} className="hidden lg:block" />
              <ArrowDown size={18} className="lg:hidden" />
            </span>
          </div>

          {/* Result */}
          <div className="lg:col-span-4">
            <p className="eyebrow mb-5 text-paper-dim">Garment concept</p>
            <figure className="border border-ink/15 bg-[#141413] p-3 text-bone">
              <div className="relative aspect-[4/5] overflow-hidden bg-[#141413]">
                <Image
                  src={garment.conceptImageUrl}
                  alt={`Concept illustration for ${garment.name}`}
                  fill
                  sizes="(min-width: 1024px) 28vw, 92vw"
                  className="object-cover"
                />
              </div>
              <figcaption className="flex items-end justify-between gap-4 px-2 pb-1 pt-5">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-bone-faint">
                    Concept study · sample visual
                  </p>
                  <p className="mt-2 font-serif text-3xl leading-none">{garment.name}</p>
                </div>
                <ButtonLink
                  href={`/studio?garment=${encodeURIComponent(garment.id)}`}
                  variant="ghost"
                  size="sm"
                  className="shrink-0 pb-1"
                  iconAfter={<ArrowUpRight size={13} />}
                >
                  View design
                </ButtonLink>
              </figcaption>
            </figure>
          </div>
        </div>
      </div>
    </section>
  );
}
