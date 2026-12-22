import { ArrowUpRight } from "lucide-react";
import { ButtonLink } from "@/components/ui/Button";
import { PIPELINE_STAGES } from "@/lib/mock-data";

/** Short editorial preview of the six-stage technology pipeline. */
export function TechnologyTeaser() {
  return (
    <section aria-labelledby="tech-heading" className="border-t border-line">
      <div className="mx-auto max-w-[1600px] px-5 py-24 md:px-10 md:py-36">
        <div className="grid gap-8 md:grid-cols-12 md:items-end">
          <div className="md:col-span-7">
            <p className="eyebrow text-bone-dim">06 — Technology</p>
            <h2 id="tech-heading" className="display mt-5 max-w-3xl text-[clamp(2rem,4.2vw,3.9rem)] text-bone">
              Six stages from pencil line <span className="italic text-bone-dim">to managed garment design.</span>
            </h2>
          </div>
          <div className="md:col-span-5 md:justify-self-end">
            <p className="max-w-sm text-sm leading-relaxed text-bone-dim">
              Sketch creation, vision, reasoning, texture, Blender processing and design management. Today the sketch
              studio and design library run in the browser; the AI and Blender stages run in the connected backend.
            </p>
          </div>
        </div>

        <ol className="mt-16 grid gap-x-8 gap-y-0 border-t border-line sm:grid-cols-2 lg:grid-cols-3">
          {PIPELINE_STAGES.map((stage) => (
            <li key={stage.id} className="border-b border-line py-7">
              <div className="flex items-baseline gap-4">
                <span className="font-mono text-[11px] tracking-[0.16em] text-citron">{stage.index}</span>
                <h3 className="font-serif text-2xl leading-none text-bone">{stage.title}</h3>
              </div>
              <p className="mt-4 max-w-sm pr-4 text-sm leading-relaxed text-bone-dim">{stage.summary}</p>
            </li>
          ))}
        </ol>

        <div className="mt-12">
          <ButtonLink href="/technology" variant="secondary" size="md" iconAfter={<ArrowUpRight size={14} />}>
            Read the technology pipeline
          </ButtonLink>
        </div>
      </div>
    </section>
  );
}
