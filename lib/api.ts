import { CATEGORY_LABEL } from "@/lib/constants";
import { backoffDelay, isProbablyOffline, logSafe } from "@/lib/resilience";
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

/* -------------------------------------------------------------------------- */
/* Connection state, timeouts and bounded retries                             */
/* -------------------------------------------------------------------------- */

export type ConnectionStatus = "unknown" | "online" | "offline";

export interface ConnectionSnapshot {
  status: ConnectionStatus;
  lastCheckedAt: number | null;
  lastError: string | null;
}

type ConnectionListener = (snapshot: ConnectionSnapshot) => void;

let connectionSnapshot: ConnectionSnapshot = {
  status: isBackendConfigured ? "unknown" : "online",
  lastCheckedAt: null,
  lastError: null,
};
const connectionListeners = new Set<ConnectionListener>();

export function getConnectionSnapshot(): ConnectionSnapshot {
  return connectionSnapshot;
}

export function subscribeConnection(listener: ConnectionListener): () => void {
  connectionListeners.add(listener);
  listener(connectionSnapshot);
  return () => {
    connectionListeners.delete(listener);
  };
}

function setConnection(status: ConnectionStatus, error: string | null = null): void {
  const changed = connectionSnapshot.status !== status || connectionSnapshot.lastError !== error;
  connectionSnapshot = { status, lastCheckedAt: Date.now(), lastError: error };
  if (changed) {
    logSafe(status === "online" ? "connection.reachable" : "connection.unavailable", {
      status,
      error: error ?? undefined,
    });
  }
  for (const listener of [...connectionListeners]) {
    try {
      listener(connectionSnapshot);
    } catch {
      // A listener must never break an API request.
    }
  }
}

/**
 * Free-host sleep behaviour (blitz.cloud Free): the backend sleeps after about
 * 30 minutes with no browser visit. Programmatic requests, including health
 * polls and API calls, do not count as a visit and do not wake it.
 *
 * While the app is asleep the host gate answers HTTP 503 with no CORS headers.
 * A cross-origin fetch therefore cannot read that reply: the browser reports a
 * network error and the old wake path (which looked for the 503 body or the
 * X-Blitz-Gate header) never ran. A browser document navigation to the backend
 * origin does wake the app, so we open a hidden document request and then poll
 * /health with bounded backoff until it answers. Only one wake cycle runs at a
 * time, with a cooldown between cycles.
 */
const WAKE_COOLDOWN_MS = 30000;
const HEALTH_PROBE_TIMEOUT_MS = 7000;

let wakePromise: Promise<void> | null = null;
let lastWakeAttemptAt = 0;

/** URL of the backend health endpoint. A browser visit to it wakes a sleeping app. */
export function backendWakeUrl(): string {
  return API_ORIGIN ? `${API_ORIGIN}/health` : "";
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientStatus(status: number): boolean {
  return status === 408 || status === 502 || status === 503 || status === 504;
}

interface ResponseProbe {
  /** The reply came from a gateway or sleeping host, not from the THREADFORM API. */
  gateway: boolean;
  /** The host says the app is asleep. */
  asleep: boolean;
}

/**
 * Tell a gateway/sleep failure from a real API error. A THREADFORM error body
 * is JSON with a string `code` (for example storage_error or provider_error).
 * The backend answered in that case, so the banner must stay connected.
 */
async function probeResponse(response: Response): Promise<ResponseProbe> {
  if (!isTransientStatus(response.status)) return { gateway: false, asleep: false };
  const gateHeader = (response.headers.get("x-blitz-gate") ?? "").toLowerCase() === "asleep";
  let hasAppCode = false;
  let bodyAsleep = false;
  try {
    const body = (await response.clone().json()) as { code?: unknown; status?: unknown };
    hasAppCode = typeof body?.code === "string" && body.code.length > 0;
    bodyAsleep = body?.status === "asleep";
  } catch {
    // Not JSON: an HTML gateway error page, or a CORS-blocked reply.
  }
  if (gateHeader || bodyAsleep) return { gateway: true, asleep: true };
  return { gateway: !hasAppCode, asleep: false };
}

/** One health request. Never changes connection state and never throws. */
async function probeHealth(
  timeoutMs = HEALTH_PROBE_TIMEOUT_MS,
): Promise<{ ok: boolean; detail?: BackendHealth }> {
  if (!API_ORIGIN) return { ok: true };
  try {
    const response = await fetchTimed(
      `${API_ORIGIN}/health?probe=${Date.now()}`,
      { headers: { Accept: "application/json" }, cache: "no-store" },
      timeoutMs,
    );
    if (!response.ok) return { ok: false };
    let detail: BackendHealth | undefined;
    try {
      detail = (await response.json()) as BackendHealth;
    } catch {
      detail = undefined;
    }
    return { ok: true, detail };
  } catch {
    return { ok: false };
  }
}

/**
 * Ask the host to wake the backend and poll until it answers.
 * Safe to call often: one cycle runs at a time and a cooldown stops bursts.
 */
export function wakeBackend(): Promise<void> {
  if (typeof window === "undefined" || !API_ORIGIN) return Promise.resolve();
  if (isProbablyOffline()) return Promise.resolve();
  if (wakePromise) return wakePromise;
  const now = Date.now();
  if (now - lastWakeAttemptAt < WAKE_COOLDOWN_MS) return Promise.resolve();
  lastWakeAttemptAt = now;

  wakePromise = (async () => {
    // 1. A browser document request is the only request that wakes the app.
    let frame: HTMLIFrameElement | null = null;
    try {
      frame = document.createElement("iframe");
      frame.hidden = true;
      frame.tabIndex = -1;
      frame.setAttribute("aria-hidden", "true");
      frame.title = "Backend wake-up";
      frame.src = `${backendWakeUrl()}?wake=${Date.now()}`;
      (document.body ?? document.documentElement).appendChild(frame);
    } catch {
      frame = null;
    }
    logSafe("connection.wake_started", { route: "health" });
    try {
      // 2. Poll health with bounded backoff (about 75 seconds of waiting).
      // Free-host wakes take about 10-25 seconds and can take over a minute.
      let attempt = 0;
      let woke = false;
      while (attempt < 7) {
        const wait = attempt === 0 ? 2000 : backoffDelay(attempt, 2000, 15000);
        await delay(wait);
        if (isProbablyOffline()) break;
        const probe = await probeHealth();
        if (probe.ok) {
          woke = true;
          setConnection("online");
          break;
        }
        attempt += 1;
      }
      logSafe(woke ? "connection.wake_ready" : "connection.wake_timeout", { route: "health" });
    } finally {
      frame?.remove();
      wakePromise = null;
    }
  })();
  return wakePromise;
}

function requestTimeout(init?: RequestInit): number {
  if (init?.body instanceof FormData) return 60000;
  const method = (init?.method ?? "GET").toUpperCase();
  return method === "GET" ? 15000 : 25000;
}

async function fetchTimed(url: string, init: RequestInit | undefined, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let externalAbort: (() => void) | null = null;
  if (init?.signal) {
    if (init.signal.aborted) controller.abort();
    else {
      externalAbort = () => controller.abort();
      init.signal.addEventListener("abort", externalAbort, { once: true });
    }
  }
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    if (init?.signal && externalAbort) init.signal.removeEventListener("abort", externalAbort);
  }
}

function routeLabel(path: string): string {
  const clean = path.split("?")[0] ?? path;
  return clean
    .replace(/\/sessions\/[^/]+/g, "/sessions/:code")
    .replace(/\/admin\/sessions\/[^/]+/g, "/admin/sessions/:code")
    .replace(/\/sketches\/[^/]+/g, "/sketches/:id")
    .replace(/\/jobs\/[^/]+/g, "/jobs/:id")
    .replace(/\/garments\/[^/]+/g, "/garments/:id")
    .replace(/\/contributions\/[^/]+/g, "/contributions/:id");
}

async function fetchApi(
  url: string,
  init: RequestInit | undefined,
  options: { timeoutMs?: number; retry?: boolean; label?: string } = {},
): Promise<Response> {
  const method = (init?.method ?? "GET").toUpperCase();
  const canRetry = options.retry ?? (method === "GET" || method === "HEAD");
  const timeoutMs = options.timeoutMs ?? requestTimeout(init);
  const baseAttempts = canRetry ? 2 : 1;
  const label = options.label ?? "api";
  let tries = 0;
  let wakeWaited = false;

  while (true) {
    tries += 1;
    let response: Response;
    let probe: ResponseProbe = { gateway: false, asleep: false };
    try {
      response = await fetchTimed(url, init, timeoutMs);
      probe = await probeResponse(response);
      if (probe.gateway) {
        setConnection("offline", probe.asleep ? "asleep" : `HTTP ${response.status}`);
        void wakeBackend();
      } else {
        // The API answered, even if the answer is an application error
        // (storage_error 503, provider_error 502, 429 quota, 500). Those do
        // not mean the backend is down.
        setConnection("online");
      }
    } catch (error) {
      const aborted = error instanceof Error && error.name === "AbortError";
      const browserOffline = isProbablyOffline();
      if (!browserOffline) void wakeBackend();
      if (canRetry && tries < baseAttempts) {
        await delay(650 * tries);
        continue;
      }
      setConnection("offline", browserOffline ? "network" : aborted ? "timeout" : "network");
      logSafe("api.request_failed", {
        route: label,
        status: 0,
        reason: aborted ? "timeout" : "network",
      });
      throw new ApiError(
        browserOffline
          ? "You are offline. Check your connection and try again."
          : aborted
            ? "The service did not answer in time. It may be waking up. Try again in a moment."
            : "The service could not be reached. It may be waking up. Try again in a moment.",
        0,
        aborted ? "timeout" : "network_error",
      );
    }

    // A readable asleep reply (for example from a proxy that adds CORS): wait
    // for one wake cycle, then try the request once more.
    if (probe.asleep && !wakeWaited) {
      wakeWaited = true;
      await wakeBackend();
      continue;
    }

    if (canRetry && probe.gateway && tries < baseAttempts) {
      await delay(650 * tries);
      continue;
    }

    return response;
  }
}

async function parseResponse<T>(response: Response, label: string): Promise<T> {
  if (!response.ok) {
    let body: Partial<ApiErrorShape> = {};
    try {
      body = (await response.json()) as Partial<ApiErrorShape>;
    } catch {
      // Non-JSON error body; fall through to the generic message.
    }
    let message = body.message;
    if (response.status === 429) {
      message = message ?? "Too many requests. Wait a moment and try again.";
    } else if (response.status === 503) {
      message = message ?? "The service is temporarily unavailable. Try again shortly.";
    } else {
      message = message ?? `Request failed with status ${response.status}.`;
    }
    logSafe("api.request_error", {
      route: label,
      status: response.status,
      code: body.code ?? "request_failed",
    });
    throw new ApiError(message, response.status, body.code ?? "request_failed");
  }
  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError("The server returned an unexpected response. Try again.", response.status, "invalid_response");
  }
}

/** Typed fetch wrapper used only when a backend URL is configured. */
async function request<T>(
  path: string,
  init?: RequestInit,
  options: { timeoutMs?: number; retry?: boolean } = {},
): Promise<T> {
  const guestId = getGuestId();
  const label = routeLabel(path);
  const response = await fetchApi(
    `${API_BASE_URL}${path}`,
    {
      ...init,
      headers: {
        Accept: "application/json",
        ...(guestId ? { "X-Guest-Id": guestId } : {}),
        ...(init?.headers ?? {}),
      },
      cache: "no-store",
    },
    { timeoutMs: options.timeoutMs, retry: options.retry, label },
  );
  return parseResponse<T>(response, label);
}

export interface BackendHealth {
  status?: string;
  mode?: string;
  database?: string;
  storage?: string;
  ai?: { live?: boolean; provider?: string; mode?: string };
}

/**
 * Lightweight health check used by the connection banner and the retry button.
 * It never throws. While the browser is online, a failed check starts one
 * bounded wake cycle, so the app recovers without a page refresh.
 */
export async function checkBackendHealth(): Promise<{ ok: boolean; detail?: BackendHealth }> {
  if (!isBackendConfigured || !API_ORIGIN) {
    setConnection("online");
    return { ok: true };
  }
  const probe = await probeHealth();
  if (probe.ok) {
    setConnection("online");
    return { ok: true, detail: probe.detail };
  }
  if (isProbablyOffline()) {
    setConnection("offline", "network");
    return { ok: false };
  }
  // A cross-origin fetch cannot read the asleep 503 (it has no CORS headers),
  // so a failed probe while online may mean the free host is asleep.
  setConnection("offline", "unreachable");
  void wakeBackend();
  return { ok: false };
}

/** Fetch a media file with a bounded timeout (for downloads). */
export async function fetchWithTimeoutResponse(url: string, timeoutMs = 20000): Promise<Response> {
  try {
    return await fetchTimed(url, { cache: "no-store" }, timeoutMs);
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    throw new ApiError(
      aborted ? "The download took too long. Try again." : "The file could not be reached. Check your connection.",
      0,
      aborted ? "timeout" : "network_error",
    );
  }
}

/**
 * Backend status and limits. Returns null when no backend is configured or it
 * does not answer. The studio fusion panel uses this to show the real mode
 * (live AI or mock) and the enforcement limits.
 */
export async function getBackendMeta(): Promise<BackendMeta | null> {
  if (!isBackendConfigured) return null;
  try {
    return await request<BackendMeta>("/meta", undefined, { timeoutMs: 8000 });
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

export async function blendCollabSession(
  code: string,
  options: { variationCount?: number; patternStyle?: string } = {},
): Promise<CollabSession> {
  requireCollabBackend();
  return request<CollabSession>(`/sessions/${encodeURIComponent(code)}/blend`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      variationCount: options.variationCount,
      patternStyle: options.patternStyle,
    }),
  });
}

export async function setCollabFavouriteVariation(
  code: string,
  variationId: string,
): Promise<CollabSession> {
  requireCollabBackend();
  return request<CollabSession>(
    `/sessions/${encodeURIComponent(code)}/variations/${encodeURIComponent(variationId)}/favourite`,
    { method: "POST" },
  );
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
  const label = path.startsWith("/admin") ? "/admin/*" : routeLabel(path);
  const response = await fetchApi(
    `${API_BASE_URL}${path}`,
    {
      ...init,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${clean}`,
        ...(init?.headers ?? {}),
      },
      cache: "no-store",
    },
    { retry: false, timeoutMs: 20000, label },
  );
  return parseResponse<T>(response, label);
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
