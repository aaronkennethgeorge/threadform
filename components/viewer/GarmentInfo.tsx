"use client";

import Image from "next/image";
import { Layers, Palette, Scissors } from "lucide-react";
import { CATEGORY_LABEL } from "@/lib/constants";
import type { Garment, Sketch } from "@/lib/types";

interface GarmentInfoProps {
  garment: Garment;
  contributingSketches: Sketch[];
  colourId: string;
  onColourChange: (colourId: string) => void;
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
 * Right-hand information panel for the 3D studio:
 * name, category, AI design description (sample copy), contributing sketches,
 * materials and colour options.
 */
export function GarmentInfo({ garment, contributingSketches, colourId, onColourChange }: GarmentInfoProps) {
  const selectedColour = garment.palette.find((colour) => colour.id === colourId) ?? garment.palette[0];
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
        <h2 className="display mt-3 text-4xl text-bone md:text-[2.75rem]">{garment.name}</h2>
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

      {/* Colour options */}
      <section className="border-b border-line p-6 md:p-7">
        <div className="flex items-center justify-between gap-4">
          <SectionTitle icon={<Palette size={13} />}>Colour options</SectionTitle>
          <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-bone-faint">
            {selectedColour ? selectedColour.name : "—"}
          </span>
        </div>
        <fieldset className="mt-5">
          <legend className="sr-only">Choose a garment colour</legend>
          <div className="flex flex-wrap gap-3">
            {garment.palette.map((colour) => {
              const checked = colour.id === colourId;
              return (
                <label
                  key={colour.id}
                  className={`group relative flex cursor-pointer items-center gap-3 border px-3 py-2.5 transition-colors ${
                    checked ? "border-citron" : "border-bone/15 hover:border-bone/45"
                  }`}
                >
                  <input
                    type="radio"
                    name="garment-colour"
                    value={colour.id}
                    checked={checked}
                    onChange={() => onColourChange(colour.id)}
                    className="peer sr-only"
                  />
                  <span
                    aria-hidden="true"
                    className="h-5 w-5 rounded-full border border-bone/25"
                    style={{ backgroundColor: colour.hex }}
                  />
                  <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-bone peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-citron">
                    {colour.name}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
        <p className="mt-4 text-xs leading-relaxed text-bone-faint">
          {isSample
            ? "Colour options tint the shell material of the sample model live in the viewer."
            : "Palette options recorded in the generated blueprint. The 3D model shows the generated artwork and base fabric colour."}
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
            ? "Material notes are concept copy. The sample GLB uses two simple materials."
            : "Fabric notes come from the generated blueprint. The 3D view uses a stylised template mesh, not a manufacturing pattern."}
        </p>
      </section>

      {/* Contributing sketches */}
      <section className="p-6 md:p-7">
        <SectionTitle icon={<Scissors size={13} />}>
          Contributing sketches ({contributingSketches.length})
        </SectionTitle>
        {contributingSketches.length === 0 ? (
          <p className="mt-4 text-sm text-bone-dim">No sketch references are recorded for this garment.</p>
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
        {garment.modelIsSample ? (
          <p className="mt-5 border-l border-citron/50 pl-3 text-xs leading-relaxed text-bone-dim">
            The 3D view uses <span className="text-bone">sample-garment.glb</span>, a clearly labelled sample asset made
            for this prototype. It is not generated from these sketches.
          </p>
        ) : (
          <p className="mt-5 border-l border-citron/50 pl-3 text-xs leading-relaxed text-bone-dim">
            {mode === "mock"
              ? "Built by the backend mock pipeline: no AI model read the sketches, designed the piece or painted the artwork. Blender applied the locally generated artwork to a prepared UV-mapped template."
              : proceduralArtwork
                ? "Designed by Gemini from the sketches and the direction, then built in Blender. The panel artwork uses the local procedural fallback because the image model was unavailable, so it is not AI artwork."
                : "Generated by the backend AI pipeline, then applied to a prepared UV-mapped template in Blender."}{" "}
            This is a template-based visual preview, not a manufacturing-ready garment.
            {garment.template ? ` Template: ${templateLabel}.` : ""}
          </p>
        )}
      </section>
    </article>
  );
}
