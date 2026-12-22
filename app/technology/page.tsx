import type { Metadata } from "next";
import { ArrowDown, ArrowUpRight } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { ButtonLink } from "@/components/ui/Button";
import { isBackendConfigured } from "@/lib/api";
import { INTEGRATION_POINTS } from "@/lib/integration";
import { PIPELINE_STAGES } from "@/lib/mock-data";

export const metadata: Metadata = {
  title: "Technology",
  description:
    "The THREADFORM pipeline: sketch creation and uploads, AI vision analysis, design reasoning, texture generation, Blender processing and design management.",
};

const PROTOTYPE_READY_STAGES = new Set(["upload", "designs"]);

export default function TechnologyPage() {
  const backendConnected = isBackendConfigured;

  return (
    <>
      <PageHeader
        eyebrow="Technology — the pipeline"
        title={
          <>
            From pencil line to <span className="italic text-bone-dim">finished garment preview.</span>
          </>
        }
        lead={
          backendConnected
            ? "Six stages turn a drawn or uploaded sketch into an analysed garment design with a Blender preview. All six are implemented: the interface runs in Next.js, and the AI, Blender and storage stages run in the FastAPI backend. Mock mode is always labelled."
            : "Six stages turn a drawn or uploaded sketch into an analysed garment design with a Blender preview. Two of them run in this frontend-only build: sketch creation/upload and the design library. All six are implemented in the backend service and switch on when NEXT_PUBLIC_API_BASE_URL is set."
        }
      />

      {/* Pipeline overview */}
      <section aria-labelledby="pipeline-overview" className="border-t border-line">
        <div className="mx-auto max-w-[1600px] px-5 py-14 md:px-10 md:py-16">
          <h2 id="pipeline-overview" className="eyebrow text-bone-faint">
            The six stages
          </h2>
          <ol className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-6 lg:gap-0">
            {PIPELINE_STAGES.map((stage, index) => {
              const ready = PROTOTYPE_READY_STAGES.has(stage.id);
              const live = ready || backendConnected;
              return (
                <li key={stage.id} className="flex items-stretch lg:flex-col lg:border-l lg:border-line lg:pr-4">
                  <a
                    href={`#${stage.id}`}
                    className="group flex w-full items-start gap-3 border border-line p-4 transition-colors hover:border-bone/40 lg:border-0 lg:px-4 lg:py-0 lg:pl-5"
                  >
                    <span className="font-mono text-[11px] tracking-[0.16em] text-citron">{stage.index}</span>
                    <span className="flex-1">
                      <span className="block font-serif text-xl leading-tight text-bone transition-colors group-hover:text-citron">
                        {stage.title}
                      </span>
                      <span
                        className={`mt-2 inline-flex items-center gap-2 font-mono text-[9px] uppercase tracking-[0.14em] ${
                          live ? "text-citron" : "text-bone-faint"
                        }`}
                      >
                        <span aria-hidden="true" className={`h-1 w-1 ${live ? "bg-citron" : "bg-bone/30"}`} />
                        {ready ? (backendConnected ? "In prototype · stored" : "In prototype") : backendConnected ? "In backend" : "Not connected"}
                      </span>
                    </span>
                    {index < PIPELINE_STAGES.length - 1 ? (
                      <ArrowDown size={13} aria-hidden="true" className="mt-1 text-bone-faint lg:hidden" />
                    ) : null}
                  </a>
                </li>
              );
            })}
          </ol>
          <p className="mt-6 text-xs leading-relaxed text-bone-faint">
            {backendConnected
              ? "Stages 02–05 run in the FastAPI service in backend/ (Google Gemini, Google Gemini image generation, Blender, Supabase). Without GEMINI_API_KEY the service runs in mock mode: the workflow is real, the AI readings and artwork are local, and every result is labelled mock."
              : "Stage 01 (sketch studio drawing and upload preview) and stage 06 (design library) work in this frontend-only build. Stages 02–05 are implemented in backend/ and switch on when NEXT_PUBLIC_API_BASE_URL points at it; no AI service is called from this page."}
          </p>
        </div>
      </section>

      {/* Stage details */}
      <section aria-label="Pipeline stages in detail" className="border-t border-line">
        <div className="mx-auto max-w-[1600px] px-5 md:px-10">
          {PIPELINE_STAGES.map((stage) => {
            const ready = PROTOTYPE_READY_STAGES.has(stage.id);
            return (
              <article
                key={stage.id}
                id={stage.id}
                aria-labelledby={`${stage.id}-heading`}
                className="grid scroll-mt-24 gap-8 border-b border-line py-14 md:grid-cols-12 md:gap-8 md:py-20"
              >
                <div className="md:col-span-3">
                  <p className="font-mono text-[11px] tracking-[0.18em] text-citron">{stage.index}</p>
                  <h2 id={`${stage.id}-heading`} className="mt-4 font-serif text-4xl leading-[0.95] text-bone md:text-5xl">
                    {stage.title}
                  </h2>
                  <p
                    className={`mt-5 inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] ${
                      ready || backendConnected ? "text-citron" : "text-bone-faint"
                    }`}
                  >
                    <span aria-hidden="true" className={`h-1.5 w-1.5 ${ready || backendConnected ? "bg-citron" : "bg-bone/30"}`} />
                    {ready
                      ? backendConnected
                        ? "Runs in this prototype · stored in backend"
                        : "Runs in this prototype"
                      : backendConnected
                        ? "Implemented in backend"
                        : "Planned — not connected"}
                  </p>
                </div>

                <div className="md:col-span-6">
                  <p className="text-lg leading-relaxed text-bone">{stage.summary}</p>
                  <p className="mt-5 text-base leading-relaxed text-bone-dim">{stage.detail}</p>

                  <dl className="mt-9 grid gap-7 border-t border-line pt-7 sm:grid-cols-2">
                    <div>
                      <dt className="eyebrow text-bone-faint">Inputs</dt>
                      <dd>
                        <ul className="mt-4 space-y-2 text-sm leading-relaxed text-bone-dim">
                          {stage.inputs.map((item) => (
                            <li key={item} className="flex gap-3">
                              <span aria-hidden="true" className="mt-2 h-1 w-1 shrink-0 bg-bone/40" />
                              {item}
                            </li>
                          ))}
                        </ul>
                      </dd>
                    </div>
                    <div>
                      <dt className="eyebrow text-bone-faint">Outputs</dt>
                      <dd>
                        <ul className="mt-4 space-y-2 text-sm leading-relaxed text-bone-dim">
                          {stage.outputs.map((item) => (
                            <li key={item} className="flex gap-3">
                              <span aria-hidden="true" className="mt-2 h-1 w-1 shrink-0 bg-citron" />
                              {item}
                            </li>
                          ))}
                        </ul>
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="md:col-span-3">
                  {!backendConnected || ready ? (
                    <div className="border border-line bg-ink-soft p-5">
                      <p className="eyebrow text-bone-faint">In this prototype</p>
                      <p className="mt-3 text-sm leading-relaxed text-bone-dim">{stage.now}</p>
                    </div>
                  ) : null}
                  <div className={`${!backendConnected || ready ? "mt-3 " : ""}border border-bone/20 p-5`}>
                    <p className="eyebrow text-citron">{backendConnected ? "Backend implementation" : "When connected"}</p>
                    <p className="mt-3 text-sm leading-relaxed text-bone-dim">{stage.later}</p>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Integration surface */}
      <section aria-labelledby="integration-heading" className="border-t border-line bg-ink-soft">
        <div className="mx-auto max-w-[1600px] px-5 py-24 md:px-10 md:py-32">
          <div className="grid gap-8 md:grid-cols-12 md:items-end">
            <div className="md:col-span-7">
              <p className="eyebrow text-bone-dim">Integration surface</p>
              <h2 id="integration-heading" className="display mt-5 max-w-2xl text-[clamp(2rem,4vw,3.6rem)] text-bone">
                One service layer between the UI <span className="italic text-bone-dim">and the backend.</span>
              </h2>
            </div>
            <div className="md:col-span-5 md:justify-self-end">
              <p className="max-w-sm text-sm leading-relaxed text-bone-dim">
                Every screen reads data through <code className="font-mono text-[12px] text-bone">lib/api.ts</code>. Set{" "}
                <code className="font-mono text-[12px] text-bone">NEXT_PUBLIC_API_BASE_URL</code> and these functions
                call the FastAPI service in <code className="font-mono text-[12px] text-bone">backend/</code>; leave it
                empty and the site falls back to the bundled sample data.
              </p>
            </div>
          </div>

          <div className="mt-12 overflow-x-auto border border-line">
            <table className="w-full min-w-[780px] border-collapse text-left text-sm">
              <caption className="sr-only">
                Service functions, their API routes and where they are used
              </caption>
              <thead>
                <tr className="border-b border-line bg-ink font-mono text-[10px] uppercase tracking-[0.16em] text-bone-faint">
                  <th scope="col" className="px-4 py-3 font-normal">Service function</th>
                  <th scope="col" className="px-4 py-3 font-normal">API route</th>
                  <th scope="col" className="px-4 py-3 font-normal">Purpose</th>
                  <th scope="col" className="px-4 py-3 font-normal">Used by</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {INTEGRATION_POINTS.map((point) => (
                  <tr key={point.fn} className="align-top">
                    <th scope="row" className="whitespace-nowrap px-4 py-4 text-left font-mono text-xs font-normal text-bone">
                      {point.fn}()
                    </th>
                    <td className="whitespace-nowrap px-4 py-4 font-mono text-xs text-bone-dim">
                      <span className="text-citron">{point.method}</span> {point.path}
                    </td>
                    <td className="px-4 py-4 leading-relaxed text-bone-dim">{point.purpose}</td>
                    <td className="whitespace-nowrap px-4 py-4 text-bone-dim">{point.usedBy}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-10 grid gap-6 md:grid-cols-3">
            <div className="border-t border-bone/20 pt-4">
              <h3 className="eyebrow text-bone-dim">Base URL</h3>
              <p className="mt-3 text-sm leading-relaxed text-bone-dim">
                <code className="font-mono text-[12px] text-bone">NEXT_PUBLIC_API_BASE_URL</code> — empty means mock
                mode. Routes above are relative to it.
              </p>
            </div>
            <div className="border-t border-bone/20 pt-4">
              <h3 className="eyebrow text-bone-dim">Errors</h3>
              <p className="mt-3 text-sm leading-relaxed text-bone-dim">
                The API should answer errors as{" "}
                <code className="font-mono text-[12px] text-bone">{`{ code, message }`}</code>. The service layer turns
                non-2xx responses into <code className="font-mono text-[12px] text-bone">ApiError</code>.
              </p>
            </div>
            <div className="border-t border-bone/20 pt-4">
              <h3 className="eyebrow text-bone-dim">Types</h3>
              <p className="mt-3 text-sm leading-relaxed text-bone-dim">
                <code className="font-mono text-[12px] text-bone">User</code>,{" "}
                <code className="font-mono text-[12px] text-bone">Sketch</code>,{" "}
                <code className="font-mono text-[12px] text-bone">Garment</code>,{" "}
                <code className="font-mono text-[12px] text-bone">Contributor</code> and{" "}
                <code className="font-mono text-[12px] text-bone">GenerationJob</code> in{" "}
                <code className="font-mono text-[12px] text-bone">lib/types.ts</code> are the contract.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section aria-label="Next steps" className="border-t border-line">
        <div className="mx-auto flex max-w-[1600px] flex-col gap-5 px-5 py-16 sm:flex-row sm:items-center md:px-10 md:py-20">
          <ButtonLink href="/studio" variant="primary" size="lg" iconAfter={<ArrowUpRight size={15} />}>
            See the design library in the studio
          </ButtonLink>
          <ButtonLink href="/about" variant="secondary" size="lg" iconAfter={<ArrowUpRight size={15} />}>
            Read about the project
          </ButtonLink>
        </div>
      </section>
    </>
  );
}
