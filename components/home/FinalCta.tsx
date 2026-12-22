import { ArrowUpRight, Upload } from "lucide-react";
import { ButtonLink } from "@/components/ui/Button";
import { isBackendConfigured } from "@/lib/api";

export function FinalCta() {
  const backendConnected = isBackendConfigured;

  return (
    <section aria-labelledby="cta-heading" className="relative overflow-hidden border-t border-line bg-ink-soft">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-[40%] left-1/2 h-[70vh] w-[80vw] -translate-x-1/2 rounded-full bg-[#2a241c] opacity-50 blur-[140px]"
      />
      <div className="relative mx-auto max-w-[1600px] px-5 py-28 md:px-10 md:py-40">
        <div className="grid gap-10 md:grid-cols-12 md:items-end">
          <div className="md:col-span-8">
            <p className="eyebrow flex items-center gap-3 text-bone-dim">
              <span aria-hidden="true" className="h-1.5 w-1.5 bg-citron" />
              07 — Take part
            </p>
            <h2 id="cta-heading" className="display mt-6 max-w-4xl text-[clamp(2.5rem,6vw,5.8rem)] text-bone">
              Bring a sketch. <span className="italic text-bone-dim">See what it becomes.</span>
            </h2>
            <p className="mt-8 max-w-xl text-base leading-relaxed text-bone-dim md:text-lg">
              {backendConnected
                ? "The experiment starts with a pencil. Draw a front and back sketch in the studio, submit it, and watch Gemini read and design it while Blender builds the preview. You can also fuse gallery sketches. Mock mode is always labelled."
                : "The experiment starts with a pencil. In this frontend-only build the studio lets you draw and download your sketch, and the upload screen checks your file. Nothing leaves your browser."}
            </p>
          </div>

          <div className="flex flex-col gap-3 md:col-span-4 md:items-stretch">
            <ButtonLink href="/studio" variant="primary" size="lg" iconAfter={<ArrowUpRight size={15} />}>
              Open the sketch studio
            </ButtonLink>
            <ButtonLink href="/submit" variant="secondary" size="lg" iconAfter={<Upload size={15} />}>
              Upload an existing sketch
            </ButtonLink>
            <p className="mt-2 text-xs leading-relaxed text-bone-faint">
              {backendConnected
                ? "No account needed for the prototype. Uploads are stored on the backend; live AI calls happen only when the backend is configured for them."
                : "No account needed for the prototype. No uploads are stored. The AI pipeline is not connected on this site."}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
