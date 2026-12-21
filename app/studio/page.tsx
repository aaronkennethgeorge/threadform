import type { Metadata } from "next";
import { StudioClient } from "@/components/viewer/StudioClient";
import { getGarments, getSketches } from "@/lib/api";

export const metadata: Metadata = {
  title: "3D Fashion Studio",
  description:
    "Explore THREADFORM garment concepts in an interactive 3D viewer with orbit, zoom, angle presets, materials and colour options.",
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
