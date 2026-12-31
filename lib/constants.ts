import type { SketchCategory } from "@/lib/types";

export interface CategoryOption {
  id: SketchCategory;
  label: string;
}

/** Sketch categories, shared by the upload form, the gallery filters and mock data. */
export const SKETCH_CATEGORIES: readonly CategoryOption[] = [
  { id: "outerwear", label: "Outerwear" },
  { id: "dresses", label: "Dresses" },
  { id: "knitwear", label: "Knitwear" },
  { id: "tailoring", label: "Tailoring" },
  { id: "bottoms", label: "Bottoms" },
  { id: "accessories", label: "Accessories" },
] as const;

export const CATEGORY_LABEL: Record<SketchCategory, string> = {
  outerwear: "Outerwear",
  dresses: "Dresses",
  knitwear: "Knitwear",
  tailoring: "Tailoring",
  bottoms: "Bottoms",
  accessories: "Accessories",
};

/* Upload rules (mirrored by the FastAPI validation in backend/app/services/images.py). */
export const UPLOAD_MAX_BYTES = 5 * 1024 * 1024; // 5 MB
export const UPLOAD_ACCEPTED_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export const UPLOAD_ACCEPT_ATTRIBUTE = "image/png,image/jpeg,image/webp";

export const SITE = {
  name: "THREADFORM",
  tagline: "Draw together. Leave a textile legacy.",
  description:
    "THREADFORM is an experimental AI fashion technology platform. It studies how human sketches can become collaborative garment concepts and Blender previews for projection mapping.",
} as const;
