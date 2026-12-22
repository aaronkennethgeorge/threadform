/**
 * Service functions and the backend routes they call once
 * `NEXT_PUBLIC_API_BASE_URL` is set. Shown on /technology and mirrored in the
 * README. Keep in sync with lib/api.ts.
 */

export interface IntegrationPoint {
  fn: string;
  method: "GET" | "POST";
  path: string;
  purpose: string;
  usedBy: string;
}

export const INTEGRATION_POINTS: IntegrationPoint[] = [
  {
    fn: "getBackendMeta",
    method: "GET",
    path: "/meta",
    purpose: "Read backend mode (live AI or mock), provider, limits and enabled services. Returns null when no backend answers.",
    usedBy: "Home, Sketch Studio fusion panel",
  },
  {
    fn: "getSketches",
    method: "GET",
    path: "/sketches",
    purpose: "List sketches with optional category, search text, limit and offset.",
    usedBy: "Explore, Home",
  },
  {
    fn: "getContributors",
    method: "GET",
    path: "/contributors",
    purpose: "List contributor profiles with sketch counts.",
    usedBy: "Home",
  },
  {
    fn: "uploadSketch",
    method: "POST",
    path: "/sketches",
    purpose: "Send an existing sketch image (multipart), store it, create the sketch and queue a vision job.",
    usedBy: "Submit",
  },
  {
    fn: "submitStudioSketch",
    method: "POST",
    path: "/studio/sketches",
    purpose: "Send front and/or back sketches (multipart), store them and start the vision, design and Blender pipeline.",
    usedBy: "Sketch Studio",
  },
  {
    fn: "getGarments",
    method: "GET",
    path: "/garments",
    purpose: "List garment concepts with palette, materials and sketch references.",
    usedBy: "Home, Studio",
  },
  {
    fn: "getGarmentById",
    method: "GET",
    path: "/garments/:id",
    purpose: "Fetch one garment concept. Should return 404 when it does not exist.",
    usedBy: "Studio",
  },
  {
    fn: "startFusion",
    method: "POST",
    path: "/fusions",
    purpose: "Start fusing 3–5 sketches (optional direction) into a new garment. Returns a queued job; duplicate requests and limit breaches are rejected.",
    usedBy: "Studio fusion panel",
  },
  {
    fn: "getGenerationStatus",
    method: "GET",
    path: "/jobs/:id",
    purpose: "Poll a generation job for stage, progress, blueprint, analyses, error and result.",
    usedBy: "Sketch Studio fusion panel",
  },
  {
    fn: "toggleSketchVote",
    method: "POST",
    path: "/sketches/:id/votes",
    purpose: "Add or remove the current guest's like on a sketch and return the new count.",
    usedBy: "Explore",
  },
];
