"use client";

import Image from "next/image";
import { Layers, Palette, Scissors } from "lucide-react";
import { CATEGORY_LABEL } from "@/lib/constants";
import type { Garment, Sketch } from "@/lib/types";

interface GarmentInfoProps {
  garment: Garment;
  contributingSketches: Sketch[];
}

function SectionTitle({ icon, children }: { icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <h3 className="flex items-center gap-2.5 font-mono text-[11px] uppercase tracking-[0.18em] text-bone-dim">
      {icon ? <span aria-hidden="true" className="text-bone-faint">{icon}</span> : null}
      {children}
    </h3>
  );
}

/**
 * Design management panel: name, category, AI design description, palette,
 * materials and contributing sketches. No live 3D viewer is used here.
 */
export function GarmentInfo({ garment, contributingSketches }: GarmentInfoProps) {
  const mode = garment.generationMode ?? (garment.modelIsSample ? "sample" : "ai");
  const isSample = mode === "sample";
  const proceduralArtwork = mode === "ai" && garment.artworkMode === "procedural";
  const descriptionBadge =
    mode === "ai"
      ? proceduralArtwork
        ? "AI design · procedural artwork"
        : "AI generated"
      : mode === "mock"
        ? "Mock pipeline · no AI"
        : "Sample copy · not AI generated";
  const templateLabel = garment.template ?? "garment";

  return (
    <article className="border border-line bg-ink-soft">
      {/* Identity */}
      <header className="border-b border-line p-6 md:p-7">
        <p className="eyebrow text-bone-faint">{garment.category}</p>
        <h3 className="display mt-3 text-4xl text-bone md:text-[2.75rem]">{garment.name}</h3>
        <p className="mt-3 text-sm text-bone-dim">{garment.subtitle}</p>
        <div className="mt-5 flex flex-wrap gap-2">
          {garment.tags.map((tag) => (
            <span
              key={tag}
              className="border border-bone/15 px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-bone-dim"
            >
              {tag}
            </span>
          ))}
        </div>
      </header>

      {/* AI design description */}
      <section className="border-b border-line p-6 md:p-7" aria-labelledby="design-description-heading">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="design-description-heading" className="font-mono text-[11px] uppercase tracking-[0.18em] text-bone-dim">
            {isSample ? "AI design description" : "Design description"}
          </h3>
          <span
            className={`border px-2 py-1 font-mono text-[9px] uppercase tracking-[0.14em] ${
              mode === "ai" ? "border-citron/50 text-citron" : "border-bone/15 text-bone-faint"
            }`}
          >
            {descriptionBadge}
          </span>
        </div>
        <p className="mt-4 text-[15px] leading-relaxed text-bone/90">{garment.designDescription}</p>
      </section>

      {/* Palette */}
      <section className="border-b border-line p-6 md:p-7">
        <SectionTitle icon={<Palette size={13} />}>Palette</SectionTitle>
        {garment.palette.length === 0 ? (
          <p className="mt-4 text-sm text-bone-dim">No palette is recorded for this garment.</p>
        ) : (
          <ul className="mt-5 flex flex-wrap gap-3">
            {garment.palette.map((colour) => (
              <li key={colour.id} className="flex items-center gap-2.5 border border-bone/15 px-3 py-2">
                <span
                  aria-hidden="true"
                  className="h-5 w-5 rounded-full border border-bone/25"
                  style={{ backgroundColor: colour.hex }}
                />
                <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-bone">{colour.name}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-4 text-xs leading-relaxed text-bone-faint">
          {isSample
            ? "Palette recorded for the sample concept. The sample visual is hand-made."
            : "Palette recorded in the generated blueprint. The Blender preview uses the blueprint palette and artwork."}
        </p>
      </section>

      {/* Materials */}
      <section className="border-b border-line p-6 md:p-7">
        <SectionTitle icon={<Layers size={13} />}>Material information</SectionTitle>
        <dl className="mt-5 space-y-5">
          {garment.materials.map((material) => (
            <div key={material.part} className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              <dt className="font-mono text-[10px] uppercase tracking-[0.16em] text-bone-faint">{material.part}</dt>
              <dd>
                <p className="text-sm text-bone">{material.composition}</p>
                <p className="text-sm text-bone-dim">{material.finish}</p>
                {material.note ? <p className="mt-1 text-xs leading-relaxed text-bone-faint">{material.note}</p> : null}
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-5 text-xs leading-relaxed text-bone-faint">
          {isSample
            ? "Material notes are concept copy. The sample concept visual is a hand-made illustration."
            : "Fabric notes come from the generated blueprint. Blender builds a stylised template preview, not a manufacturing pattern."}
        </p>
      </section>

      {/* Contributing sketches */}
      <section className="p-6 md:p-7">
        <SectionTitle icon={<Scissors size={13} />}>
          Contributing sketches ({contributingSketches.length})
        </SectionTitle>
        {contributingSketches.length === 0 ? (
          <p className="mt-4 text-sm text-bone-dim">
            No sketch records are loaded for this garment. The blueprint reference list below shows the source sketches.
          </p>
        ) : (
          <ul className="mt-5 space-y-3">
            {contributingSketches.map((sketch, index) => (
              <li key={sketch.id} className="flex items-center gap-4 border border-bone/10 p-2.5">
                <div className="relative h-[68px] w-[52px] shrink-0 overflow-hidden bg-paper">
                  <Image
                    src={sketch.imageUrl}
                    alt={`Sketch: ${sketch.title}`}
                    fill
                    sizes="52px"
                    className="object-cover"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-bone-faint">
                    Ref. 0{index + 1} · {CATEGORY_LABEL[sketch.category]}
                  </p>
                  <p className="mt-1 truncate text-sm text-bone">{sketch.title}</p>
                  <p className="truncate text-xs text-bone-dim">by {sketch.contributorName}</p>
                </div>
              </li>
            ))}
          </ul>
        )}

        {garment.blueprint?.sketch_references?.length ? (
          <div className="mt-5">
            <p className="eyebrow text-bone-faint">Blueprint source references</p>
            <ul className="mt-3 space-y-2 text-xs leading-relaxed text-bone-dim">
              {garment.blueprint.sketch_references.map((reference) => (
                <li key={reference.sketch_id} className="flex gap-2.5">
                  <span aria-hidden="true" className="mt-1.5 h-1 w-1 shrink-0 bg-citron" />
                  <span>
                    <span className="text-bone">{reference.title}</span> — {reference.role}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {garment.modelIsSample ? (
          <p className="mt-5 border-l border-citron/50 pl-3 text-xs leading-relaxed text-bone-dim">
            This sample concept uses hand-made sample content. It is not generated from these sketches.
          </p>
        ) : (
          <p className="mt-5 border-l border-citron/50 pl-3 text-xs leading-relaxed text-bone-dim">
            {mode === "mock"
              ? "Built by the backend mock pipeline: no AI model read the sketches, designed the piece or painted the artwork. Blender applied locally generated artwork to a prepared UV-mapped template."
              : proceduralArtwork
                ? "Designed by Gemini from the sketches and the direction, then built in Blender. The panel artwork uses the local procedural fallback because the image model was unavailable, so it is not AI artwork."
                : "Generated by the backend AI pipeline, then applied to a prepared UV-mapped template in Blender."}{" "}
            The GLB output is kept for projection mapping. This is a template-based visual preview, not a manufacturing-ready garment.
            {garment.template ? ` Template: ${templateLabel}.` : ""}
          </p>
        )}
      </section>
    </article>
  );
}
