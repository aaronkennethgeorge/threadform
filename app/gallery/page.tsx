import type { Metadata } from "next";
import { CollabGallery } from "@/components/gallery/CollabGallery";

export const metadata: Metadata = {
  title: "Gallery",
  description: "Completed collaborative textile artwork created by THREADFORM groups from their shared canvas.",
};

export default function GalleryPage() {
  return <CollabGallery />;
}
