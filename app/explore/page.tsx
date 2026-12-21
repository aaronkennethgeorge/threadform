import type { Metadata } from "next";
import { GalleryGrid } from "@/components/gallery/GalleryGrid";
import { PageHeader } from "@/components/layout/PageHeader";
import { getSketches, isBackendConfigured } from "@/lib/api";

export const metadata: Metadata = {
  title: "Explore sketches",
  description:
    "Browse community fashion sketches by category, search by title or contributor, and like the drawings that stand out.",
};

// Sketches include uploads stored by the backend, so render per request.
export const dynamic = "force-dynamic";

export default async function ExplorePage() {
  const sketches = await getSketches();

  return (
    <>
      <PageHeader
        eyebrow="Explore — sketch gallery"
        title={
          <>
            A gallery of ideas, <span className="italic text-bone-dim">drawn by hand.</span>
          </>
        }
        lead={
          isBackendConfigured
            ? "Filter by category, search by title, tag or contributor, and like the drawings that stand out. Sample sketches are mixed with sketches uploaded to the connected backend."
            : "Filter by category, search by title, tag or contributor, and like the drawings that stand out. All sketches here are original sample content made for this prototype."
        }
      />
      <section aria-label="Sketch gallery" className="mx-auto max-w-[1600px] px-5 pb-24 md:px-10 md:pb-32">
        <GalleryGrid sketches={sketches} />
      </section>
    </>
  );
}
