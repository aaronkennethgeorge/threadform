import { ArrowUpRight } from "lucide-react";
import { ButtonLink } from "@/components/ui/Button";

const FACTS = [
  { value: "12", label: "sample sketches in the gallery" },
  { value: "03", label: "garment concepts with sketch references" },
  { value: "01", label: "sketch studio for front and back drawings" },
  { value: "00", label: "AI services connected in this prototype" },
] as const;

export function Intro() {
  return (
    <section id="idea" aria-labelledby="intro-heading" className="scroll-mt-24 border-t border-line">
      <div className="mx-auto max-w-[1600px] px-5 py-24 md:px-10 md:py-36">
        <div className="grid gap-10 md:grid-cols-12 md:gap-8">
          <div className="md:col-span-4">
            <p className="eyebrow text-bone-dim">01 — The idea</p>
            <p className="mt-6 max-w-xs text-sm leading-relaxed text-bone-dim">
              THREADFORM is a research prototype. It asks a simple question: what if a garment could be designed by many
              hands, each holding a pencil, with AI as the studio assistant?
            </p>
          </div>

          <div className="md:col-span-8">
            <h2 id="intro-heading" className="display max-w-4xl text-[clamp(2rem,4.2vw,3.9rem)] text-bone">
              Fashion designed by many hands, <span className="italic text-bone-dim">not one.</span>
            </h2>
            <div className="mt-10 grid gap-8 text-base leading-relaxed text-bone-dim md:grid-cols-2">
              <p>
                A sketch holds a whole idea in a few lines: a shoulder, a hem, the way a sleeve falls. THREADFORM studies
                how those lines can be read by software, compared across contributors, and turned into something a
                person can turn around and inspect.
              </p>
              <p>
                The role of AI here is not to replace the drawing. It is to read many drawings, find what they agree on,
                and help a designer see a garment that no single sketch contained. The human keeps the pencil. The
                system does the reading.
              </p>
            </div>
            <div className="mt-10">
              <ButtonLink href="/about" variant="ghost" iconAfter={<ArrowUpRight size={14} />}>
                Read about the project
              </ButtonLink>
            </div>
          </div>
        </div>

        <dl className="mt-20 grid grid-cols-2 gap-x-8 gap-y-10 border-t border-line pt-10 lg:grid-cols-4">
          {FACTS.map((fact) => (
            <div key={fact.label}>
              <dt className="sr-only">{fact.label}</dt>
              <dd className="font-serif text-5xl text-bone md:text-6xl">{fact.value}</dd>
              <dd className="mt-3 max-w-[18ch] text-sm leading-snug text-bone-dim">{fact.label}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
