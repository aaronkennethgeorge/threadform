import type { Metadata } from "next";
import { StudioClient } from "@/components/viewer/StudioClient";
import { getGarments, getSketches } from "@/lib/api";
import type { Garment, Sketch } from "@/lib/types";

export const metadata: Metadata = {
  title: "Fashion Sketch Studio",
  description:
    "Draw front and back garment sketches, submit them to the THREADFORM Gemini vision and Blender pipeline, and manage the resulting AI garment designs.",
};

interface StudioPageProps {
  searchParams: Promise<{ garment?: string | string[] }>;
}

// Generated garments and artwork URLs change at runtime.
export const dynamic = "force-dynamic";

export default async function StudioPage({ searchParams }: StudioPageProps) {
  const params = await searchParams;
  const requestedId = typeof params.garment === "string" ? params.garment : undefined;

  // The solo studio stays usable even while the backend is waking up. Live
  // garments and sketches are loaded when the service is available; otherwise
  // the drawing tools still render and no server error page is shown.
  let garments: Garment[] = [];
  let sketches: Sketch[] = [];
  try {
    const [loadedGarments, loadedSketches] = await Promise.all([getGarments(), getSketches()]);
    garments = loadedGarments;
    sketches = loadedSketches;
  } catch {
    garments = [];
    sketches = [];
  }
  const initialGarmentId = garments.find((garment) => garment.id === requestedId)?.id ?? garments[0]?.id ?? "";

  return <StudioClient garments={garments} sketches={sketches} initialGarmentId={initialGarmentId} />;
}
