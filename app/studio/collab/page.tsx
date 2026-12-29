import type { Metadata } from "next";
import { CollabDisplay } from "@/components/studio/CollabDisplay";
import { CollaborationClient } from "@/components/studio/CollaborationClient";

export const metadata: Metadata = {
  title: "Collaborative Textile Studio",
  description:
    "Draw, add patterns, textures and colour together on one shared canvas. BLEND ALL sends the complete canvas to Gemini for premium 2D abstract textile artwork with preview, download, fullscreen and projection display controls.",
};

interface CollabPageProps {
  searchParams: Promise<{ session?: string | string[]; view?: string | string[] }>;
}

// Sessions and artwork URLs change at runtime.
export const dynamic = "force-dynamic";

export default async function CollabPage({ searchParams }: CollabPageProps) {
  const params = await searchParams;
  const rawSession = typeof params.session === "string" ? params.session : "";
  const sessionCode = rawSession.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
  const view = typeof params.view === "string" ? params.view : "";

  if (view === "display") {
    return <CollabDisplay initialCode={sessionCode} />;
  }

  return <CollaborationClient initialCode={sessionCode} />;
}
