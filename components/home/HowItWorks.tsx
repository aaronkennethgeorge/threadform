import { isBackendConfigured } from "@/lib/api";
import { HOW_IT_WORKS } from "@/lib/mock-data";

export function HowItWorks() {
  const backendConnected = isBackendConfigured;

  return (
    <section aria-labelledby="how-heading" className="border-t border-line bg-ink-soft">
      <div className="mx-auto max-w-[1600px] px-5 py-24 md:px-10 md:py-36">
        <div className="grid gap-8 md:grid-cols-12">
          <div className="md:col-span-4">
            <p className="eyebrow text-bone-dim">02 — How it works</p>
          </div>
          <div className="md:col-span-8">
            <h2 id="how-heading" className="display max-w-3xl text-[clamp(2rem,4.2vw,3.9rem)] text-bone">
              From paper to polygon in four moves.
            </h2>
            <p className="mt-6 max-w-xl text-base leading-relaxed text-bone-dim">
              {backendConnected
                ? "Each step below says what exists in the interface today and what the connected backend does. The backend runs in live AI mode or in a labelled mock mode; nothing is hidden behind a demo."
                : "Each step below says what exists in this frontend-only build and what the connected platform adds. Nothing is hidden behind a demo: the prototype does exactly what it says."}
            </p>
          </div>
        </div>

        <ol className="mt-16 grid gap-x-8 gap-y-12 sm:grid-cols-2 lg:grid-cols-4">
          {HOW_IT_WORKS.map((step) => (
            <li key={step.index} className="flex flex-col border-t border-bone/20 pt-6">
              <p className="font-mono text-[11px] tracking-[0.18em] text-citron">{step.index}</p>
              <h3 className="mt-5 font-serif text-3xl leading-tight text-bone">{step.title}</h3>
              <p className="mt-4 text-sm leading-relaxed text-bone-dim">{step.body}</p>
              <dl className="mt-8 space-y-3 border-t border-line pt-5 text-xs leading-relaxed">
                <div>
                  <dt className="eyebrow text-bone-faint">Now</dt>
                  <dd className="mt-1.5 text-bone-dim">{step.now}</dd>
                </div>
                <div>
                  <dt className="eyebrow text-bone-faint">{backendConnected ? "Backend pipeline" : "When connected"}</dt>
                  <dd className="mt-1.5 text-bone-faint">{step.later}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
