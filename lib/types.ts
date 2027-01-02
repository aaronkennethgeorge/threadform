/**
 * THREADFORM — shared domain types.
 *
 * These interfaces describe the data the UI needs. They are independent of any
 * backend: mock data, a FastAPI service, or a Supabase-backed API can all
 * satisfy them.
 */

/* -------------------------------------------------------------------------- */
/* Users and contributors                                                     */
/* -------------------------------------------------------------------------- */

export type UserRole = "contributor" | "curator" | "admin";

export interface User {
  id: string;
  displayName: string;
  email: string;
  role: UserRole;
  avatarUrl?: string;
  createdAt: string;
}

export interface Contributor {
  id: string;
  name: string;
  handle: string;
  location?: string;
  discipline?: string;
  bio?: string;
  sketchCount: number;
}

/* -------------------------------------------------------------------------- */
/* Sketches                                                                   */
/* -------------------------------------------------------------------------- */

export type SketchCategory =
  | "outerwear"
  | "dresses"
  | "knitwear"
  | "tailoring"
  | "bottoms"
  | "accessories";

export interface Sketch {
  id: string;
  title: string;
  description: string;
  imageUrl: string;
  category: SketchCategory;
  contributorId: string;
  contributorName: string;
  createdAt: string;
  tags: string[];
  /** Number of likes in the sample data set. Local likes are added on top. */
  likes: number;
}

export interface SketchQuery {
  category?: SketchCategory;
  query?: string;
  limit?: number;
  offset?: number;
}

/** Payload accepted by `uploadSketch()`. */
export interface SketchUploadInput {
  file: File;
  category: SketchCategory;
  title?: string;
  description?: string;
  contributorName?: string;
}

export interface SketchSubmissionResult {
  sketch: Sketch;
  job: GenerationJob;
  /** False in the prototype: nothing is stored on a server. */
  persisted: boolean;
  /** True when the result came from the mock service, not a real API. */
  mock: boolean;
  notice: string;
}

/** Payload accepted by `submitStudioSketch()` from the drawing studio. */
export interface StudioSketchSubmission {
  front?: File;
  back?: File;
  category: SketchCategory;
  title?: string;
  description?: string;
  prompt?: string;
  contributorName?: string;
}

export interface StudioSketchSubmissionResult {
  sketches: Sketch[];
  job: GenerationJob;
  /** False in the prototype: nothing is stored on a server. */
  persisted: boolean;
  /** True when the result came from the mock service, not a real API. */
  mock: boolean;
  notice: string;
}

/* -------------------------------------------------------------------------- */
/* Garments                                                                   */
/* -------------------------------------------------------------------------- */

export interface GarmentColourOption {
  id: string;
  name: string;
  hex: string;
}

export interface GarmentMaterial {
  part: string;
  composition: string;
  finish: string;
  note?: string;
}

export type GarmentStatus = "concept" | "sample";

/** Where a garment came from. "mock" means the backend mock pipeline ran, not AI. */
export type GarmentGenerationMode = "ai" | "mock" | "sample";

export interface Garment {
  id: string;
  name: string;
  category: string;
  /** 2D concept still shown on cards and in the "featured" sections. */
  conceptImageUrl: string;
  /** Rendered preview of the generated 3D garment (backend garments only). */
  previewImageUrl?: string;
  /** GLB file produced by Blender (kept for download and projection mapping). */
  modelUrl: string;
  /** True when the GLB is a stand-in sample, not a garment generated for this concept. */
  modelIsSample: boolean;
  /** "ai" = live AI pipeline, "mock" = local mock pipeline (no AI), "sample" = prototype sample. */
  generationMode?: GarmentGenerationMode;
  /** How the panel artwork was made: "ai" = Gemini image model, "procedural" = local fallback in a live run, "mock" = mock pipeline. */
  artworkMode?: "ai" | "procedural" | "mock";
  /** Concept description shown as the "AI design description" (sample copy in the prototype). */
  designDescription: string;
  /** Short editorial line used on cards. */
  subtitle: string;
  year: string;
  status: GarmentStatus;
  palette: GarmentColourOption[];
  defaultColourId: string;
  materials: GarmentMaterial[];
  contributingSketchIds: string[];
  tags: string[];
  /** 3D template used for generated garments. */
  template?: "tshirt" | "hoodie" | "jacket";
  /** Public artwork texture URLs by panel (backend garments only). */
  artwork?: Record<string, string>;
  /** Validated blueprint returned by the backend (backend garments only). */
  blueprint?: GarmentBlueprint | null;
}

/* -------------------------------------------------------------------------- */
/* Backend AI structures                                                      */
/* -------------------------------------------------------------------------- */

export interface BlueprintColour {
  name: string;
  hex: string;
  role: string;
}

export interface BlueprintFabric {
  material: string;
  composition: string;
  finish: string;
  rationale: string;
}

export interface BlueprintPlacement {
  panel: string;
  placement: string;
  motifs: string[];
  colours: string[];
  notes: string;
}

export interface BlueprintSketchReference {
  sketch_id: string;
  contributor_id: string;
  contributor_name: string;
  title: string;
  category: string;
  role: string;
}

export interface BlueprintContributor {
  contributor_id: string;
  name: string;
  handle?: string | null;
  attribution: string;
}

export interface GarmentBlueprint {
  garment_name: string;
  garment_category: string;
  template: "tshirt" | "hoodie" | "jacket";
  style: string;
  colour_palette: BlueprintColour[];
  fabric_recommendations: BlueprintFabric[];
  design_description: string;
  construction_details: string[];
  artwork_placement: BlueprintPlacement[];
  sketch_references: BlueprintSketchReference[];
  contributors: BlueprintContributor[];
  garment_details: string[];
  tags: string[];
  subtitle: string;
  mode: "live" | "mock";
  provider: string;
  model: string;
}

export interface SketchAnalysis {
  sketch_id: string;
  contributor_id: string;
  summary: string;
  shapes_objects: string[];
  patterns_motifs: string[];
  dominant_colours: string[];
  artistic_elements: string[];
  fashion_applications: string[];
  decorative_details: string[];
  uncertain_elements: string[];
  confidence: number;
}

/** Response of `GET /meta` on the FastAPI backend. */
export interface BackendMeta {
  status: string;
  mode: "live" | "mock";
  ai: {
    mode: "live" | "mock";
    provider: string;
    textModel: string;
    imageModel: string;
    live: boolean;
  };
  database: string;
  storage: string;
  inngestEnabled: boolean;
  requireAuth: boolean;
  limits: {
    maxUploadBytes: number;
    minSketchesPerFusion: number;
    maxSketchesPerFusion: number;
    maxArtworkPanels: number;
    maxActiveJobsPerUser: number;
    maxFusionsPerHour: number;
    maxUploadsPerHour: number;
    fusionDedupeMinutes: number;
  };
}

/* -------------------------------------------------------------------------- */
/* Generation pipeline                                                        */
/* -------------------------------------------------------------------------- */

/** Job stages reported by the backend pipeline. */
export type JobStatus =
  | "queued"
  | "analysing"
  | "designing"
  | "generating_artwork"
  | "processing_3d"
  | "uploading"
  | "completed"
  | "failed";

export type GenerationJobType =
  | "sketch-analysis"
  | "fusion"
  | "garment-generation";

export interface GenerationJob {
  id: string;
  type: GenerationJobType;
  status: JobStatus;
  /** 0–100. */
  progress: number;
  inputSketchIds: string[];
  garmentId?: string;
  message?: string;
  createdAt: string;
  updatedAt: string;
  /** Current pipeline stage name. */
  stage?: string;
  prompt?: string | null;
  /** "live" = real AI providers, "mock" = local mock pipeline (no AI calls). */
  mode?: "live" | "mock";
  /** How the panel artwork was made in this job. */
  artworkMode?: "ai" | "procedural" | "mock";
  /** Safe message from the image model when the procedural artwork fallback was used. */
  artworkFallbackReason?: string | null;
  error?: string | null;
  blueprint?: GarmentBlueprint | null;
  analyses?: SketchAnalysis[] | null;
  estimatedCostUsd?: number;
  startedAt?: string | null;
  completedAt?: string | null;
}

/** Payload accepted by `startFusion()`. */
export interface FusionRequest {
  sketchIds: string[];
  prompt?: string;
}

/* -------------------------------------------------------------------------- */
/* Static editorial content (typed in mock-data)                              */
/* -------------------------------------------------------------------------- */

export interface ProcessStep {
  index: string;
  title: string;
  body: string;
  /** What the prototype does today vs. what the connected system will do. */
  now: string;
  later: string;
}

export interface PipelineStage {
  id: string;
  index: string;
  title: string;
  summary: string;
  detail: string;
  inputs: string[];
  outputs: string[];
  now: string;
  later: string;
}

export interface TransformationStep {
  id: string;
  index: string;
  title: string;
  body: string;
}

/* -------------------------------------------------------------------------- */
/* API helpers                                                                */
/* -------------------------------------------------------------------------- */

export interface ApiErrorShape {
  code: string;
  message: string;
}

export interface VoteResult {
  sketchId: string;
  liked: boolean;
  likes: number;
}

/* -------------------------------------------------------------------------- */
/* Collaborative abstract textile studio                                      */
/* -------------------------------------------------------------------------- */

export type CollabSessionStatus = "collecting" | "blending" | "ready";
export type CollabComposition = "balanced" | "layered" | "bold" | "airy";

export interface CollabBlendSettings {
  intensity: number;
  opacity: number;
  composition: CollabComposition;
}

export interface CollabParticipant {
  id: string;
  name: string;
  role: string;
  isOwner: boolean;
  isMe: boolean;
  joinedAt?: string;
  lastSeenAt?: string;
  online: boolean;
  contributionCount: number;
  status: string;
  submissionStatus: string;
}

export interface CollabContribution {
  id: string;
  number: number;
  participantId: string;
  participantName: string;
  imageUrl: string;
  width: number;
  height: number;
  note: string;
  opacity: number;
  intensity: number;
  createdAt: string;
  isMe: boolean;
}

export interface CollabPaletteColour {
  name: string;
  hex: string;
  role: string;
}

export interface CollabLayerInstruction {
  contribution_id: string;
  role: string;
  scale: number;
  rotation: number;
  offset_x: number;
  offset_y: number;
  blend_mode: string;
  opacity: number;
  intensity: number;
  notes: string;
}

export interface CollabHarmonisation {
  title: string;
  visual_analysis?: string;
  colour_analysis?: string;
  art_direction: string;
  palette: CollabPaletteColour[];
  composition: string;
  motifs: string[];
  texture_notes: string[];
  texture_plan?: string[];
  design_direction?: string[];
  harmony_notes: string[];
  layer_instructions: CollabLayerInstruction[];
  analysisModel?: string;
  artworkModel?: string;
}

export interface CollabFinalArtwork {
  url: string;
  width: number;
  height: number;
  mimeType: string;
  fileSize: number;
  createdAt?: string;
  version: number;
  harmonisationMode: string;
  engineMode: string;
  model: string;
  title: string;
  artDirection: string;
  harmonisationError?: string | null;
}

export interface CollabCombinedCanvas {
  url: string;
  width: number;
  height: number;
  createdAt?: string;
  version: number;
}

export interface CollabArtworkHistoryEntry {
  version: number;
  title: string;
  imageUrl: string;
  width: number;
  height: number;
  createdAt?: string;
  harmonisationMode: string;
}

export interface CollabVariation {
  id: string;
  number: number;
  url: string;
  width: number;
  height: number;
  mimeType: string;
  fileSize: number;
  createdAt?: string;
  version: number;
  title: string;
  artDirection: string;
  model: string;
  harmonisationMode: string;
  engineMode: string;
  patternStyle: string;
  patternStyleLabel: string;
  variationBrief: string;
  isFavourite: boolean;
}

export interface CollabSession {
  code: string;
  title: string;
  brief: string;
  ownerName: string;
  status: CollabSessionStatus;
  mode: "live" | "mock";
  isOwner: boolean;
  isParticipant: boolean;
  me: CollabParticipant | null;
  participants: CollabParticipant[];
  contributions: CollabContribution[];
  contributionCount: number;
  blendSettings: CollabBlendSettings;
  blendStage: string | null;
  blendError: string | null;
  blendErrorCode?: string | null;
  blendVersion: number;
  artworkStale: boolean;
  variationCount: number;
  patternStyle: string;
  patternStyleLabel: string;
  variations: CollabVariation[];
  favouriteVariationId: string | null;
  blendedContributionIds: string[];
  combinedCanvas: CollabCombinedCanvas | null;
  finalArtwork: CollabFinalArtwork | null;
  harmonisation: CollabHarmonisation | null;
  artworkHistory: CollabArtworkHistoryEntry[];
  createdAt?: string;
  updatedAt?: string;
}

export interface CollabSessionPreview {
  code: string;
  title: string;
  brief: string;
  ownerName: string;
  status: CollabSessionStatus;
  participantCount: number;
  contributionCount: number;
  hasFinalArtwork: boolean;
  mode: "live" | "mock";
}

export interface CollabSessionCreateInput {
  title?: string;
  brief?: string;
  ownerName: string;
}

export interface CollabSettingsUpdate {
  intensity?: number;
  opacity?: number;
  composition?: CollabComposition;
  contributionSettings?: { id: string; opacity?: number; intensity?: number }[];
}

/* -------------------------------------------------------------------------- */
/* Public gallery                                                             */
/* -------------------------------------------------------------------------- */

export interface GalleryArtwork {
  id: string;
  title: string;
  brief: string;
  createdAt?: string;
  version: number;
  participantCount: number;
  contributionCount: number;
  artwork: {
    url: string;
    width: number;
    height: number;
    mimeType: string;
    fileSize: number;
    model: string;
    artDirection: string;
    version: number;
    createdAt?: string;
  };
  combinedCanvas: {
    url: string;
    width: number;
    height: number;
    version: number;
  } | null;
}

/* -------------------------------------------------------------------------- */
/* Admin dashboard                                                            */
/* -------------------------------------------------------------------------- */

export interface AdminMe {
  displayName: string;
  email: string | null;
  authMethod: string;
  role: "admin";
}

export interface AdminSessionSummary {
  code: string;
  title: string;
  brief: string;
  ownerName: string;
  status: string;
  mode: string;
  createdAt?: string;
  updatedAt?: string;
  blendedAt?: string;
  participantCount: number;
  contributionCount: number;
  hasCombinedCanvas: boolean;
  hasFinalArtwork: boolean;
  artworkStale: boolean;
  blendStage?: string | null;
  blendErrorCode?: string | null;
  blendError?: string | null;
  blendVersion: number;
  artworkTitle: string;
  artworkModel: string;
  analysisModel: string;
  artworkMode: string;
  finalArtworkUrl: string;
  combinedCanvasUrl: string;
  historyCount: number;
}

export interface AdminOverview {
  generatedAt: string;
  administrator: { displayName: string; email: string | null; authMethod: string };
  system: {
    mode: string;
    aiProvider: string;
    textModel: string;
    collageImageModel: string;
    soloImageModel: string;
    database: string;
    storage: string;
    supabaseConfigured: boolean;
    adminTokenConfigured: boolean;
    adminEmailAllowlistConfigured: boolean;
  };
  counts: {
    sessions: number;
    readyArtworks: number;
    collecting: number;
    blending: number;
    contributions: number;
    sessionsWithErrors: number;
  };
  recentSessions: AdminSessionSummary[];
}

export interface AdminParticipant {
  id: string;
  name: string;
  role: string;
  isOwner: boolean;
  joinedAt?: string;
  lastSeenAt?: string;
  online: boolean;
  contributionCount: number;
  status: string;
}

export interface AdminContribution {
  id: string;
  number: number;
  participantId: string;
  participantName: string;
  imageUrl: string;
  mimeType: string;
  width: number;
  height: number;
  note: string;
  opacity: number;
  intensity: number;
  createdAt: string;
}

export interface AdminHistoryEntry {
  version: number;
  title: string;
  imageUrl: string;
  width: number;
  height: number;
  fileSize: number;
  createdAt?: string;
  harmonisationMode: string;
  model: string;
  artDirection: string;
}

export interface AdminSessionDetail {
  code: string;
  title: string;
  brief: string;
  ownerName: string;
  status: string;
  mode: string;
  createdAt?: string;
  updatedAt?: string;
  blendStartedAt?: string;
  blendedAt?: string;
  blendSettings: CollabBlendSettings;
  blendStage?: string | null;
  blendError?: string | null;
  blendErrorCode?: string | null;
  blendVersion: number;
  artworkStale: boolean;
  participantCount: number;
  contributionCount: number;
  participants: AdminParticipant[];
  contributions: AdminContribution[];
  combinedCanvas: CollabCombinedCanvas | null;
  geminiAnalysis: CollabHarmonisation | null;
  finalArtwork: CollabFinalArtwork | null;
  artworkHistory: AdminHistoryEntry[];
}
