import { CATEGORY_LABEL } from "@/lib/constants";
import {
  CONTRIBUTORS,
  GARMENTS,
  SKETCHES,
} from "@/lib/mock-data";
import type {
  AdminMe,
  AdminOverview,
  AdminSessionDetail,
  AdminSessionSummary,
  ApiErrorShape,
  BackendMeta,
  GalleryArtwork,
  CollabSession,
  CollabSessionCreateInput,
  CollabSessionPreview,
  CollabSettingsUpdate,
  Contributor,
  FusionRequest,
  Garment,
  GenerationJob,
  Sketch,
  SketchQuery,
  SketchSubmissionResult,
  SketchUploadInput,
  StudioSketchSubmission,
  StudioSketchSubmissionResult,
  VoteResult,
} from "@/lib/types";

/**
 * THREADFORM data service.
 *
 * Every UI component talks to these functions only. The mock implementations
 * below are used while `NEXT_PUBLIC_API_BASE_URL` is empty. When it is set,
 * the same functions call the FastAPI backend instead.
 *
 * Backend routes (FastAPI in backend/, prefix /api/v1):
 *   GET  /meta                                         → BackendMeta
 *   GET  /sketches?category=&query=&limit=&offset=     → Sketch[]
 *   GET  /sketches/:id                                 → Sketch
 *   POST /sketches            (multipart/form-data)    → { sketch, job, mode }
 *   POST /studio/sketches     (multipart/form-data)    → { sketches, job, mode }
 *   GET  /garments                                     → Garment[]
 *   GET  /garments/:id                                 → Garment
 *   POST /fusions             { sketchIds, prompt? }   → GenerationJob
 *   GET  /jobs/:id                                     → GenerationJob
 *   GET  /contributors                                 → Contributor[]
 *   POST /sketches/:id/votes  { voterKey }             → { sketchId, liked, likes }
 *   GET  /votes?voterKey=                              → { sketchIds }
 *   POST /sessions                                    → CollabSession
 *   GET  /sessions/:code/preview                      → CollabSessionPreview
 *   POST /sessions/:code/join                         → CollabSession
 *   GET  /sessions/:code                              → CollabSession
 *   GET  /sessions/:code/display                      → CollabSession (read only)
 *   POST /sessions/:code/contributions                → CollabSession
 *   POST /sessions/:code/contributions/:id/remove     → CollabSession
 *   POST /sessions/:code/settings                     → CollabSession
 *   POST /sessions/:code/blend                        → CollabSession
 *
 * Response shapes must match the types in lib/types.ts. Error bodies are
 * { code, message } (see ApiErrorShape).
 */

const API_BASE_URL = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "").replace(/\/+$/, "");

/** True when a backend base URL is configured; false means mock mode. */
export const isBackendConfigured = API_BASE_URL.length > 0;

const API_ORIGIN = (() => {
  if (!API_BASE_URL) return "";
  try {
    return new URL(API_BASE_URL).origin;
  } catch {
    return "";
  }
})();

/** Base URL for GLB assets. Relative paths are resolved against it. */
export const MODEL_BASE_URL = (process.env.NEXT_PUBLIC_MODEL_BASE_URL ?? "/models").replace(/\/+$/, "");

/** Resolve a garment `modelUrl` against `NEXT_PUBLIC_MODEL_BASE_URL`. */
export function resolveModelUrl(modelUrl: string): string {
  if (/^https?:\/\//.test(modelUrl) || modelUrl.startsWith("/")) return modelUrl;
  return `${MODEL_BASE_URL}/${modelUrl.replace(/^\/+/, "")}`;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code = "api_error") {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

const GUEST_KEY_STORAGE = "threadform-guest-id";

/**
 * Stable anonymous id kept in this browser. The backend uses it to attribute
 * guest contributions, apply per-user limits and de-duplicate votes. The
 * backend never trusts it for authentication.
 */
export function getGuestId(): string {
  if (typeof window === "undefined") return "";
  try {
    let id = window.localStorage.getItem(GUEST_KEY_STORAGE);
    if (!id || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
      const random = typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID().replace(/-/g, "")
        : Math.random().toString(36).slice(2) + Date.now().toString(36);
      id = `guest-${random.slice(0, 24)}`;
      window.localStorage.setItem(GUEST_KEY_STORAGE, id);
    }
    return id;
  } catch {
    return "";
  }
}

/**
 * blitz.cloud Free apps sleep after 30 minutes without a browser visit.
 * Loading /health in a hidden iframe sends a browser document request that
 * can wake the app. The first request starts this in the background; if the
 * API answers 503 with X-Blitz-Gate: asleep, request() waits for it and
 * retries once.
 */
let wakePromise: Promise<void> | null = null;

function wakeBackend(): Promise<void> {
  if (typeof window === "undefined" || !API_ORIGIN) return Promise.resolve();
  if (wakePromise) return wakePromise;
  wakePromise = new Promise<void>((resolve) => {
    const frame = document.createElement("iframe");
    frame.hidden = true;
    frame.tabIndex = -1;
    frame.setAttribute("aria-hidden", "true");
    frame.title = "Backend warm-up";
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      frame.remove();
      wakePromise = null;
      resolve();
    };
    const timer = window.setTimeout(finish, 75000);
    frame.onload = finish;
    frame.onerror = finish;
    frame.src = `${API_ORIGIN}/health?wake=${Date.now()}`;
    (document.body ?? document.documentElement).appendChild(frame);
  });
  return wakePromise;
}

async function isAsleepResponse(response: Response): Promise<boolean> {
  if (response.status !== 503) return false;
  if ((response.headers.get("x-blitz-gate") ?? "").toLowerCase() === "asleep") return true;
  try {
    const body = (await response.clone().json()) as { status?: string };
    return body.status === "asleep";
  } catch {
    return false;
  }
}

/** Typed fetch wrapper used only when a backend URL is configured. */
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const guestId = getGuestId();
  const send = () =>
    fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: {
        Accept: "application/json",
        ...(guestId ? { "X-Guest-Id": guestId } : {}),
        ...(init?.headers ?? {}),
      },
      cache: "no-store",
    });
  let response: Response;
  try {
    void wakeBackend();
    response = await send();
    if (await isAsleepResponse(response)) {
      await wakeBackend();
      response = await send();
    }
  } catch {
    throw new ApiError("The service could not be reached. Check your connection and try again.", 0, "network_error");
  }

  if (!response.ok) {
    let body: Partial<ApiErrorShape> = {};
    try {
      body = (await response.json()) as Partial<ApiErrorShape>;
    } catch {
      // Non-JSON error body; fall through to the generic message.
    }
    throw new ApiError(
      body.message ?? `Request failed with status ${response.status}.`,
      response.status,
      body.code ?? "request_failed",
    );
  }

  return (await response.json()) as T;
}

/**
 * Backend status and limits. Returns null when no backend is configured or it
 * does not answer. The studio fusion panel uses this to show the real mode
 * (live AI or mock) and the enforcement limits.
 */
export async function getBackendMeta(): Promise<BackendMeta | null> {
  if (!isBackendConfigured) return null;
  try {
    return await request<BackendMeta>("/meta");
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/* Mock helpers                                                               */
/* -------------------------------------------------------------------------- */

/** Small, fixed delay so loading states are visible but the UI stays snappy. */
function mockDelay(ms = 320): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** In-memory job store for mock jobs. Cleared on page reload. */
const mockJobs = new Map<string, GenerationJob>();

function nowIso(): string {
  return new Date().toISOString();
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

const MOCK_NOTICE =
  "Frontend-only prototype: your sketch was not uploaded or saved anywhere, and no AI analysis was started.";

/* -------------------------------------------------------------------------- */
/* Sketches                                                                   */
/* -------------------------------------------------------------------------- */

export async function getSketches(query: SketchQuery = {}): Promise<Sketch[]> {
  if (isBackendConfigured) {
    const params = new URLSearchParams();
    if (query.category) params.set("category", query.category);
    if (query.query) params.set("query", query.query);
    if (query.limit !== undefined) params.set("limit", String(query.limit));
    if (query.offset !== undefined) params.set("offset", String(query.offset));
    const suffix = params.size > 0 ? `?${params.toString()}` : "";
    return request<Sketch[]>(`/sketches${suffix}`);
  }

  await mockDelay();
  let items = [...SKETCHES];
  if (query.category) items = items.filter((s) => s.category === query.category);
  if (query.query) {
    const q = query.query.trim().toLowerCase();
    items = items.filter((s) =>
      [s.title, s.description, s.contributorName, ...s.tags].some((field) =>
        field.toLowerCase().includes(q),
      ),
    );
  }
  // Newest first.
  items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const offset = query.offset ?? 0;
  const limit = query.limit ?? items.length;
  return items.slice(offset, offset + limit);
}

export async function getContributors(): Promise<Contributor[]> {
  if (isBackendConfigured) return request<Contributor[]>("/contributors");
  await mockDelay(120);
  return [...CONTRIBUTORS];
}

/**
 * Submit a sketch.
 *
 * Prototype: validates the file, builds a local preview sketch and a queued
 * mock job. Nothing leaves the browser. Replace the mock branch with the
 * multipart POST when the backend exists.
 */
export async function uploadSketch(input: SketchUploadInput): Promise<SketchSubmissionResult> {
  if (isBackendConfigured) {
    const form = new FormData();
    form.set("file", input.file);
    form.set("category", input.category);
    if (input.title) form.set("title", input.title);
    if (input.description) form.set("description", input.description);
    if (input.contributorName) form.set("contributorName", input.contributorName);
    const result = await request<{ sketch: Sketch; job: GenerationJob; mode?: "live" | "mock" }>("/sketches", {
      method: "POST",
      body: form,
    });
    const mock = result.job.mode === "mock" || result.mode === "mock";
    return {
      sketch: result.sketch,
      job: result.job,
      persisted: true,
      mock,
      notice: mock
        ? "Sketch stored on the server. The backend is in mock mode, so no paid AI service was called."
        : "Sketch stored on the server. Vision analysis is queued.",
    };
  }

  await mockDelay(700);

  const timestamp = nowIso();
  const sketchId = makeId("local-sketch");
  const jobId = makeId("local-job");
  const title = input.title?.trim() || `Untitled ${CATEGORY_LABEL[input.category].toLowerCase()} sketch`;
  const contributorName = input.contributorName?.trim() || "Guest contributor";

  const sketch: Sketch = {
    id: sketchId,
    title,
    description: input.description?.trim() ?? "",
    imageUrl: "",
    category: input.category,
    contributorId: "local-guest",
    contributorName,
    createdAt: timestamp,
    tags: [],
    likes: 0,
  };

  const job: GenerationJob = {
    id: jobId,
    type: "sketch-analysis",
    status: "queued",
    progress: 0,
    inputSketchIds: [sketchId],
    message: "Queued in the mock service. No analysis will run.",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  mockJobs.set(jobId, job);

  return { sketch, job, persisted: false, mock: true, notice: MOCK_NOTICE };
}

/**
 * Submit a front sketch, a back sketch, or both from the drawing studio.
 *
 * With a backend, POST /studio/sketches stores the sketches and starts the
 * existing vision, design and Blender pipeline. Without a backend, this
 * returns a labelled preview result and sends nothing.
 */
export async function submitStudioSketch(input: StudioSketchSubmission): Promise<StudioSketchSubmissionResult> {
  if (isBackendConfigured) {
    const form = new FormData();
    if (input.front) form.set("front", input.front);
    if (input.back) form.set("back", input.back);
    form.set("category", input.category);
    if (input.title) form.set("title", input.title);
    if (input.description) form.set("description", input.description);
    if (input.prompt) form.set("prompt", input.prompt);
    if (input.contributorName) form.set("contributorName", input.contributorName);
    const result = await request<{ sketches: Sketch[]; job: GenerationJob; mode?: "live" | "mock" }>(
      "/studio/sketches",
      { method: "POST", body: form },
    );
    const mock = result.job.mode === "mock" || result.mode === "mock";
    return {
      sketches: result.sketches,
      job: result.job,
      persisted: true,
      mock,
      notice: mock
        ? "Sketches stored on the server. The backend is in mock mode, so no paid AI service was called."
        : "Sketches stored. Gemini vision, design and Blender generation are running.",
    };
  }

  await mockDelay(500);
  const timestamp = nowIso();
  const job: GenerationJob = {
    id: makeId("local-studio"),
    type: "fusion",
    status: "queued",
    progress: 0,
    inputSketchIds: [],
    mode: "mock",
    message: "Frontend-only prototype: the sketch was not sent, and no AI analysis or Blender job was started.",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  mockJobs.set(job.id, job);
  return {
    sketches: [],
    job,
    persisted: false,
    mock: true,
    notice:
      "Frontend-only prototype: your sketch was not uploaded or saved anywhere, and no AI analysis or Blender job was started.",
  };
}

/* -------------------------------------------------------------------------- */
/* Collaborative abstract textile studio                                     */
/* -------------------------------------------------------------------------- */

function requireCollabBackend(): void {
  if (!isBackendConfigured) {
    throw new ApiError(
      "Collaborative artwork needs the connected backend. No shared canvas or AI blend is available without it.",
      503,
      "backend_not_configured",
    );
  }
}

export async function getCollabSessionPreview(code: string): Promise<CollabSessionPreview> {
  requireCollabBackend();
  return request<CollabSessionPreview>(`/sessions/${encodeURIComponent(code)}/preview`);
}

export async function createCollabSession(input: CollabSessionCreateInput): Promise<CollabSession> {
  requireCollabBackend();
  return request<CollabSession>("/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function joinCollabSession(code: string, name: string): Promise<CollabSession> {
  requireCollabBackend();
  return request<CollabSession>(`/sessions/${encodeURIComponent(code)}/join`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
}

export async function getCollabSession(code: string): Promise<CollabSession> {
  requireCollabBackend();
  return request<CollabSession>(`/sessions/${encodeURIComponent(code)}`);
}

export async function getCollabDisplaySession(code: string): Promise<CollabSession> {
  requireCollabBackend();
  return request<CollabSession>(`/sessions/${encodeURIComponent(code)}/display`);
}

export async function addCollabContribution(
  code: string,
  input: { file: File; note?: string },
): Promise<CollabSession> {
  requireCollabBackend();
  const form = new FormData();
  form.set("file", input.file);
  if (input.note) form.set("note", input.note);
  return request<CollabSession>(`/sessions/${encodeURIComponent(code)}/contributions`, {
    method: "POST",
    body: form,
  });
}

export async function removeCollabContribution(code: string, contributionId: string): Promise<CollabSession> {
  requireCollabBackend();
  return request<CollabSession>(
    `/sessions/${encodeURIComponent(code)}/contributions/${encodeURIComponent(contributionId)}/remove`,
    { method: "POST" },
  );
}

export async function updateCollabSettings(
  code: string,
  payload: CollabSettingsUpdate,
): Promise<CollabSession> {
  requireCollabBackend();
  return request<CollabSession>(`/sessions/${encodeURIComponent(code)}/settings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function blendCollabSession(code: string): Promise<CollabSession> {
  requireCollabBackend();
  return request<CollabSession>(`/sessions/${encodeURIComponent(code)}/blend`, {
    method: "POST",
  });
}

/* -------------------------------------------------------------------------- */
/* Public gallery                                                             */
/* -------------------------------------------------------------------------- */

export async function getGallery(): Promise<GalleryArtwork[]> {
  requireCollabBackend();
  return request<GalleryArtwork[]>("/gallery");
}

/* -------------------------------------------------------------------------- */
/* Admin dashboard API (server-side authorization on every request)           */
/* -------------------------------------------------------------------------- */

async function adminRequest<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  if (!isBackendConfigured) {
    throw new ApiError("The admin dashboard needs the connected backend.", 503, "backend_not_configured");
  }
  const clean = token.trim();
  if (!clean) throw new ApiError("Enter your administrator access token.", 401, "admin_auth_required");
  const send = () =>
    fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${clean}`,
        ...(init?.headers ?? {}),
      },
      cache: "no-store",
    });
  let response: Response;
  try {
    void wakeBackend();
    response = await send();
    if (await isAsleepResponse(response)) {
      await wakeBackend();
      response = await send();
    }
  } catch {
    throw new ApiError("The service could not be reached. Check your connection and try again.", 0, "network_error");
  }
  if (!response.ok) {
    let body: Partial<ApiErrorShape> = {};
    try {
      body = (await response.json()) as Partial<ApiErrorShape>;
    } catch {
      // Non-JSON error body.
    }
    throw new ApiError(
      body.message ?? `Request failed with status ${response.status}.`,
      response.status,
      body.code ?? "request_failed",
    );
  }
  return (await response.json()) as T;
}

export async function getAdminMe(token: string): Promise<AdminMe> {
  return adminRequest<AdminMe>("/admin/me", token);
}

export async function getAdminOverview(token: string): Promise<AdminOverview> {
  return adminRequest<AdminOverview>("/admin/overview", token);
}

export async function getAdminSessions(
  token: string,
  params: { status?: string; limit?: number; offset?: number } = {},
): Promise<{ total: number; limit: number; offset: number; items: AdminSessionSummary[] }> {
  const search = new URLSearchParams();
  if (params.status) search.set("status", params.status);
  if (params.limit !== undefined) search.set("limit", String(params.limit));
  if (params.offset !== undefined) search.set("offset", String(params.offset));
  const suffix = search.size > 0 ? `?${search.toString()}` : "";
  return adminRequest<{ total: number; limit: number; offset: number; items: AdminSessionSummary[] }>(
    `/admin/sessions${suffix}`,
    token,
  );
}

export async function getAdminSessionDetail(code: string, token: string): Promise<AdminSessionDetail> {
  return adminRequest<AdminSessionDetail>(`/admin/sessions/${encodeURIComponent(code)}`, token);
}

/* -------------------------------------------------------------------------- */
/* Garments                                                                   */
/* -------------------------------------------------------------------------- */

export async function getGarments(): Promise<Garment[]> {
  if (isBackendConfigured) return request<Garment[]>("/garments");
  await mockDelay(160);
  return [...GARMENTS];
}

export async function getGarmentById(id: string): Promise<Garment | null> {
  if (isBackendConfigured) {
    try {
      return await request<Garment>(`/garments/${encodeURIComponent(id)}`);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  }
  await mockDelay(120);
  return GARMENTS.find((g) => g.id === id) ?? null;
}

/* -------------------------------------------------------------------------- */
/* Fusion / generation jobs                                                   */
/* -------------------------------------------------------------------------- */

export async function startFusion(input: FusionRequest): Promise<GenerationJob> {
  if (input.sketchIds.length === 0) {
    throw new ApiError("Choose at least one sketch before starting a fusion.", 400, "empty_selection");
  }

  if (isBackendConfigured) {
    return request<GenerationJob>("/fusions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
  }

  await mockDelay(450);
  const timestamp = nowIso();
  const job: GenerationJob = {
    id: makeId("local-fusion"),
    type: "fusion",
    status: "queued",
    progress: 0,
    inputSketchIds: input.sketchIds,
    message: "Queued in the mock service. No AI generation is connected.",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  mockJobs.set(job.id, job);
  return job;
}

export async function getGenerationStatus(jobId: string): Promise<GenerationJob> {
  if (isBackendConfigured) {
    return request<GenerationJob>(`/jobs/${encodeURIComponent(jobId)}`);
  }
  await mockDelay(150);
  const job = mockJobs.get(jobId);
  if (!job) {
    throw new ApiError("Job not found. Mock jobs only exist until the page is reloaded.", 404, "job_not_found");
  }
  return { ...job };
}

/** Toggle a like for a sketch on the backend. Returns null in frontend-mock mode. */
export async function toggleSketchVote(sketchId: string, voterKey: string): Promise<VoteResult | null> {
  if (!isBackendConfigured) return null;
  try {
    return await request<VoteResult>(`/sketches/${encodeURIComponent(sketchId)}/votes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ voterKey }),
    });
  } catch {
    // Likes remain optimistic in this browser; a failed vote must not break the gallery.
    return null;
  }
}

/** True when a job id was created by the mock service in this browser session. */
export function isMockJob(jobId: string): boolean {
  return mockJobs.has(jobId);
}
