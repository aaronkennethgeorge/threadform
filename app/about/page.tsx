import type { Metadata } from "next";
import { ArrowUpRight } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { ButtonLink } from "@/components/ui/Button";
import { isBackendConfigured } from "@/lib/api";

export const metadata: Metadata = {
  title: "About",
  description:
    "The idea behind THREADFORM: human creativity, computer vision, generative AI and Blender modelling in service of collaborative fashion design.",
};

const BRINGS = [
  {
    title: "The human brings",
    items: [
      "Intent: what the garment is for and who wears it.",
      "The hand: line, proportion and the small decisions that make a drawing personal.",
      "Taste: what to keep and what to leave out.",
      "Context: culture, body, weather, occasion.",
    ],
  },
  {
    title: "The system brings",
    items: [
      "Patience: reading every sketch the same way, at any hour.",
      "Memory: keeping track of which idea came from which drawing.",
      "Comparison: finding what many sketches agree on.",
      "Translation: moving a line on paper into geometry, material and light.",
    ],
  },
] as const;

const ROLES = [
  {
    index: "01",
    title: "Computer vision",
    kicker: "Reading the drawing",
    body: "Computer vision turns a photo of a sketch into facts a system can work with: where the shoulders sit, how the hem falls, which seams and closures are drawn. It does not judge the drawing. It describes it, and says how sure it is.",
    now: "Not connected. Sketches in the gallery are sample images with hand-written notes.",
  },
  {
    index: "02",
    title: "Generative AI",
    kicker: "Proposing the garment",
    body: "Generative models work at two levels. A language model reasons about several sketches and writes a design direction with a contribution record. An image model turns material notes into textures and colour families. Both propose; neither decides.",
    now: "Not connected. Concept descriptions and palettes are written by hand for the prototype.",
  },
  {
    index: "03",
    title: "Blender modelling",
    kicker: "Making it tangible",
    body: "A garment blueprint goes into headless Blender, which applies artwork to a UV-mapped template, renders a preview and exports a GLB. The preview is managed in the design library, and the GLB is kept for projection mapping.",
    now: "Blender-built template previews for generated concepts, plus the GLB files for projection mapping.",
  },
] as const;

const PRINCIPLES = [
  {
    index: "01",
    title: "Attribution stays visible",
    body: "Every garment names the sketches it drew on. Contributors should always be able to see where their line ended up.",
  },
  {
    index: "02",
    title: "The system says what it cannot do",
    body: "A prototype that pretends to generate garments teaches nothing. This one states its limits on every screen.",
  },
  {
    index: "03",
    title: "The drawing keeps its authority",
    body: "AI is an assistant in this studio. The direction, the edits and the final call stay with people.",
  },
] as const;

export default function AboutPage() {
  const backendConnected = isBackendConfigured;
  const roles = ROLES.map((role) => ({
    ...role,
    now: backendConnected
      ? role.index === "01"
        ? "Runs in the backend: Google Gemini vision when GEMINI_API_KEY is set, or a labelled local mock reading."
        : role.index === "02"
          ? "Runs in the backend: Gemini designs the piece and paints panel artwork in live mode; mock mode is labelled and no AI is called. Sample concepts remain hand-written."
          : "Sample concept visuals plus Blender-built template previews (tshirt, hoodie, jacket) for generated concepts. GLB files are kept for projection mapping. Template previews are not manufacturing-ready."
      : role.now,
  }));

  return (
    <>
      <PageHeader
        eyebrow="About — the project"
        title={
          <>
            A studio for ideas that need <span className="italic text-bone-dim">more than one hand.</span>
          </>
        }
        lead="THREADFORM is an experimental fashion technology platform. It explores how human sketches, read by machines and combined with care, can become shared garment concepts and Blender previews for projection mapping."
      />

      {/* The idea */}
      <section aria-labelledby="about-idea" className="border-t border-line">
        <div className="mx-auto max-w-[1600px] px-5 py-24 md:px-10 md:py-32">
          <div className="grid gap-10 md:grid-cols-12 md:gap-8">
            <div className="md:col-span-4">
              <p className="eyebrow text-bone-dim">01 — The idea</p>
            </div>
            <div className="md:col-span-8">
              <h2 id="about-idea" className="display max-w-3xl text-[clamp(2rem,4.2vw,3.9rem)] text-bone">
                Fashion is collaborative. The tools should be too.
              </h2>
              <div className="mt-10 grid gap-8 text-base leading-relaxed text-bone-dim md:grid-cols-2">
                <p>
                  A collection is rarely the work of one person. Pattern cutters, knit developers, illustrators and
                  makers all leave marks on the final garment. Digital tools usually flatten that into one person
                  working alone at one screen. THREADFORM starts from the opposite assumption: many sketches should be
                  able to meet, and the result should remember them.
                </p>
                <p>
                  {backendConnected
                    ? "The project is deliberately small in scope. It is a research prototype with two halves: a Next.js interface (a gallery, a sketch studio with front and back drawing views, an upload flow and a design library) and a FastAPI backend that reads sketches, designs garments, paints artwork with Gemini and builds template previews in Blender. Without API credentials the backend runs in mock mode and labels its output."
                    : "The project is deliberately small in scope. It is a frontend research prototype: a gallery, a sketch studio, an upload flow, a design library and a documented plan for the machine learning pipeline behind them. The backend, the database and the AI models live in backend/ and run in mock or live mode once connected. What exists now in this browser is the interface, the data contracts, a working drawing studio and the design library."}
                </p>
              </div>
              <blockquote className="mt-12 border-l border-citron pl-6 md:pl-8">
                <p className="display max-w-2xl text-3xl text-bone md:text-4xl">
                  The pencil stays human. <span className="italic text-bone-dim">The reading is shared.</span>
                </p>
              </blockquote>
            </div>
          </div>
        </div>
      </section>

      {/* Human + AI */}
      <section aria-labelledby="about-collab" className="border-t border-line bg-ink-soft">
        <div className="mx-auto max-w-[1600px] px-5 py-24 md:px-10 md:py-32">
          <div className="grid gap-10 md:grid-cols-12 md:gap-8">
            <div className="md:col-span-4">
              <p className="eyebrow text-bone-dim">02 — Human creativity and AI</p>
            </div>
            <div className="md:col-span-8">
              <h2 id="about-collab" className="display max-w-3xl text-[clamp(2rem,4.2vw,3.9rem)] text-bone">
                Neither a replacement, <span className="italic text-bone-dim">nor a gimmick.</span>
              </h2>
              <p className="mt-6 max-w-2xl text-base leading-relaxed text-bone-dim">
                Collaboration only works when each side does what it is good at. A person decides what matters. A model
                can hold many drawings in view at once and translate between line, word and shape. THREADFORM is built
                around that division of labour.
              </p>

              <div className="mt-12 grid gap-8 sm:grid-cols-2">
                {BRINGS.map((column) => (
                  <div key={column.title} className="border-t border-bone/20 pt-6">
                    <h3 className="font-serif text-3xl text-bone">{column.title}</h3>
                    <ul className="mt-5 space-y-3 text-sm leading-relaxed text-bone-dim">
                      {column.items.map((item) => (
                        <li key={item} className="flex gap-3">
                          <span aria-hidden="true" className="mt-2 h-1 w-1 shrink-0 bg-citron" />
                          {item}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>

              <p className="mt-10 max-w-2xl border-l border-bone/20 pl-4 text-sm leading-relaxed text-bone-faint">
                {backendConnected
                  ? "This is still a prototype. Sample concepts are hand-written and labelled as sample content. Generated garments say whether live AI or the mock pipeline (no AI) made them, and mock output is never presented as AI."
                  : "In this frontend-only build the AI side of the collaboration is not connected. Every description, garment note and sketch reference you read on this site was written by hand and labelled as sample content."}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Roles */}
      <section aria-labelledby="about-roles" className="border-t border-line">
        <div className="mx-auto max-w-[1600px] px-5 py-24 md:px-10 md:py-32">
          <div className="grid gap-8 md:grid-cols-12">
            <div className="md:col-span-4">
              <p className="eyebrow text-bone-dim">03 — Three roles</p>
            </div>
            <div className="md:col-span-8">
              <h2 id="about-roles" className="display max-w-3xl text-[clamp(2rem,4.2vw,3.9rem)] text-bone">
                Vision reads. AI proposes. <span className="italic text-bone-dim">Blender builds the preview.</span>
              </h2>
            </div>
          </div>

          <ol className="mt-16 grid gap-x-8 gap-y-12 md:grid-cols-3">
            {roles.map((role) => (
              <li key={role.index} className="flex flex-col border-t border-bone/20 pt-6">
                <p className="font-mono text-[11px] tracking-[0.18em] text-citron">{role.index}</p>
                <p className="eyebrow mt-5 text-bone-faint">{role.kicker}</p>
                <h3 className="mt-2 font-serif text-4xl leading-none text-bone">{role.title}</h3>
                <p className="mt-5 flex-1 text-sm leading-relaxed text-bone-dim">{role.body}</p>
                <p className="mt-8 border-t border-line pt-4 text-xs leading-relaxed text-bone-faint">
                  <span className="eyebrow mr-2 text-bone-dim">Now</span>
                  {role.now}
                </p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Future */}
      <section aria-labelledby="about-future" className="border-t border-line bg-ink-soft">
        <div className="mx-auto max-w-[1600px] px-5 py-24 md:px-10 md:py-32">
          <div className="grid gap-10 md:grid-cols-12 md:gap-8">
            <div className="md:col-span-4">
              <p className="eyebrow text-bone-dim">04 — The future of collaborative design</p>
            </div>
            <div className="md:col-span-8">
              <h2 id="about-future" className="display max-w-3xl text-[clamp(2rem,4.2vw,3.9rem)] text-bone">
                A wardrobe drawn by a community, <span className="italic text-bone-dim">with receipts.</span>
              </h2>
              <div className="mt-8 grid gap-8 text-base leading-relaxed text-bone-dim md:grid-cols-2">
                <p>
                  Imagine a shared studio where a student in Gothenburg posts a trench, a tailor in Paris posts a lapel,
                  and a knit developer in Istanbul posts a sleeve. The platform could read all three, propose a coat
                  that carries each idea, and show every contributor exactly what came from where.
                </p>
                <p>
                  That future needs more than a model. It needs attribution, moderation, clear consent for how sketches
                  are reused, and tools that let a contributor say no. Those are product and data decisions, not
                  features that can be faked at the interface. They are the reason this project starts with honest
                  foundations.
                </p>
              </div>

              <ol className="mt-12 grid gap-x-8 gap-y-10 sm:grid-cols-3">
                {PRINCIPLES.map((principle) => (
                  <li key={principle.index} className="border-t border-bone/20 pt-5">
                    <p className="font-mono text-[11px] tracking-[0.18em] text-citron">{principle.index}</p>
                    <h3 className="mt-4 font-serif text-2xl leading-tight text-bone">{principle.title}</h3>
                    <p className="mt-3 text-sm leading-relaxed text-bone-dim">{principle.body}</p>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </div>
      </section>

      <section aria-label="Next steps" className="border-t border-line">
        <div className="mx-auto flex max-w-[1600px] flex-col gap-5 px-5 py-16 sm:flex-row sm:items-center md:px-10 md:py-20">
          <ButtonLink href="/technology" variant="primary" size="lg" iconAfter={<ArrowUpRight size={15} />}>
            Read the technology pipeline
          </ButtonLink>
          <ButtonLink href="/studio" variant="secondary" size="lg" iconAfter={<ArrowUpRight size={15} />}>
            Open the sketch studio
          </ButtonLink>
        </div>
      </section>
    </>
  );
}
