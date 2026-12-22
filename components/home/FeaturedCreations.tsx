import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { ButtonLink } from "@/components/ui/Button";
import { getGarments } from "@/lib/api";

/** Featured 3D creations: concept stills that open directly in the studio. */
const COUNT_WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];

export async function FeaturedCreations() {
  const garments = await getGarments();
  const allSample = garments.length > 0 && garments.every((garment) => garment.modelIsSample);
  const countWord = COUNT_WORDS[garments.length] ?? String(garments.length);

  return (
    <section aria-labelledby="featured-heading" className="border-t border-line">
      <div className="mx-auto max-w-[1600px] px-5 py-24 md:px-10 md:py-36">
        <div className="grid gap-8 md:grid-cols-12 md:items-end">
          <div className="md:col-span-8">
            <p className="eyebrow text-bone-dim">04 — Featured creations</p>
            <h2 id="featured-heading" className="display mt-5 max-w-3xl text-[clamp(2rem,4.2vw,3.9rem)] text-bone">
              {countWord} studies in cloth <span className="italic text-bone-dim">and code.</span>
            </h2>
          </div>
          <div className="md:col-span-4 md:justify-self-end">
            <p className="max-w-xs text-sm leading-relaxed text-bone-dim">
              Each study names the sketches it grew from. Open one to read its design notes, palette, materials and
              source sketches in the design library.
            </p>
          </div>
        </div>

        <ul className="mt-16 grid gap-x-8 gap-y-14 md:grid-cols-3">
          {garments.map((garment, index) => (
            <li key={garment.id}>
              <article className="group relative flex h-full flex-col">
                <div className="relative aspect-[4/5] overflow-hidden border border-line bg-ink-soft">
                  <Image
                    src={garment.conceptImageUrl}
                    alt={`Concept illustration for ${garment.name}`}
                    fill
                    sizes="(min-width: 768px) 31vw, 92vw"
                    className="object-cover transition-transform duration-700 ease-out group-hover:scale-[1.03]"
                  />
                  <span className="eyebrow absolute left-4 top-4 border border-bone/20 bg-ink/60 px-2.5 py-1 text-bone backdrop-blur-sm">
                    {garment.modelIsSample
                      ? "Sample visual"
                      : garment.generationMode === "mock"
                        ? "Mock pipeline · no AI"
                        : garment.artworkMode === "procedural"
                          ? "AI design · procedural artwork"
                          : "AI-generated concept"}
                  </span>
                </div>

                <div className="flex flex-1 flex-col border-b border-line pb-6 pt-6">
                  <div className="flex items-baseline justify-between gap-4">
                    <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-bone-faint">
                      Concept 0{index + 1} · {garment.category}
                    </p>
                    <span className="font-mono text-[10px] tracking-[0.14em] text-bone-faint">{garment.year}</span>
                  </div>

                  <h3 className="mt-4 font-serif text-4xl leading-none text-bone">
                    <Link
                      href={`/studio?garment=${encodeURIComponent(garment.id)}`}
                      className="after:absolute after:inset-0 after:content-[''] group-hover:text-citron"
                    >
                      {garment.name}
                    </Link>
                  </h3>
                  <p className="mt-3 text-sm leading-relaxed text-bone-dim">{garment.subtitle}</p>

                  <div className="mt-6 flex items-center justify-between gap-4">
                    <ul className="flex items-center gap-2" aria-label="Colour options">
                      {garment.palette.map((colour) => (
                        <li
                          key={colour.id}
                          title={colour.name}
                          aria-label={colour.name}
                          className="h-3.5 w-3.5 rounded-full border border-bone/25"
                          style={{ backgroundColor: colour.hex }}
                        />
                      ))}
                    </ul>
                    <span className="inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-bone-dim transition-colors group-hover:text-citron">
                      Open in studio
                      <ArrowUpRight
                        size={13}
                        aria-hidden="true"
                        className="transition-transform duration-300 group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
                      />
                    </span>
                  </div>

                  <p className="mt-5 text-xs leading-relaxed text-bone-faint">
                    Draws on {garment.contributingSketchIds.length} sketches ·{" "}
                    {garment.modelIsSample
                      ? "Sample concept visual"
                      : garment.generationMode === "mock"
                        ? "Blender template preview · mock pipeline"
                        : garment.artworkMode === "procedural"
                          ? "Blender template preview · AI design, procedural artwork"
                          : "Blender template preview · AI artwork"}
                  </p>
                </div>
              </article>
            </li>
          ))}
        </ul>

        <div className="mt-14 flex flex-col gap-6 border-t border-line pt-8 sm:flex-row sm:items-center sm:justify-between">
          <p className="max-w-xl text-xs leading-relaxed text-bone-faint">
            {allSample
              ? "All three concepts currently use hand-made sample visuals. Each entry has its own palette and notes, and the design library says clearly which content is sample material."
              : "Every entry says where it came from: AI-generated, mock pipeline (no AI) or sample. Generated pieces use a stylised Blender template preview, not a manufacturing-ready garment."}
          </p>
          <ButtonLink href="/studio" variant="secondary" size="md" className="shrink-0">
            Open the sketch studio
          </ButtonLink>
        </div>
      </div>
    </section>
  );
}
