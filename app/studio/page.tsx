import type { Metadata } from "next";
import { StudioClient } from "@/components/viewer/StudioClient";
import { getGarments, getSketches } from "@/lib/api";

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

  const [garments, sketches] = await Promise.all([getGarments(), getSketches()]);
  const initialGarmentId = garments.find((garment) => garment.id === requestedId)?.id ?? garments[0]?.id ?? "";

  return <StudioClient garments={garments} sketches={sketches} initialGarmentId={initialGarmentId} />;
}
