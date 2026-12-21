import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/PageHeader";
import { SketchUploader } from "@/components/upload/SketchUploader";
import { isBackendConfigured } from "@/lib/api";

export const metadata: Metadata = {
  title: "Submit a sketch",
  description:
    "Add a hand-drawn garment sketch to THREADFORM. Files are validated in the browser and, when the backend is connected, stored and queued for vision analysis.",
};

export default function SubmitPage() {
  const backendConnected = isBackendConfigured;

  return (
    <>
      <PageHeader
        eyebrow="Submit — sketch upload"
        title={
          <>
            Every garment starts <span className="italic text-bone-dim">with one line.</span>
          </>
        }
        lead={
          backendConnected
            ? "Add a drawing of a garment you would like to see exist. Your sketch joins the gallery, receives an AI vision reading and becomes available to future fusion concepts."
            : "Add a drawing of a garment you would like to see exist. In the connected platform this sketch would join the gallery and become available to future fusion concepts."
        }
      />

      <section aria-label="Sketch submission form" className="mx-auto max-w-[1600px] px-5 pb-24 md:px-10 md:pb-32">
        <div className="mb-10 flex flex-col gap-3 border-l border-citron/60 pl-4 text-sm leading-relaxed text-bone-dim sm:flex-row sm:items-center sm:justify-between sm:gap-8">
          <p>
            {backendConnected ? (
              <>
                <span className="text-bone">Prototype notice:</span> sketches are stored on the THREADFORM backend. If
                the backend is in mock mode, vision readings are local heuristics labelled mock and no paid AI is called.
              </>
            ) : (
              <>
                <span className="text-bone">Prototype notice:</span> uploads are not saved. This screen shows the full
                upload flow and stops at a mock submission.
              </>
            )}
          </p>
          <p className="shrink-0 font-mono text-[10px] uppercase tracking-[0.16em] text-bone-faint">
            {backendConnected ? "Backend connected" : "No backend connected"}
          </p>
        </div>

        <SketchUploader />
      </section>
    </>
  );
}
