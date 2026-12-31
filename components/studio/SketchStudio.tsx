"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  ArrowUpRight,
  Check,
  Circle,
  CircleAlert,
  Download,
  Eraser,
  Loader2,
  Minus,
  Paintbrush,
  Pencil,
  Redo2,
  Send,
  Square,
  Trash2,
  Undo2,
  Upload,
  X,
} from "lucide-react";
import { CategorySelector } from "@/components/upload/CategorySelector";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Loader";
import { SafeImage } from "@/components/ui/SafeImage";
import {
  ApiError,
  getGarmentById,
  getGenerationStatus,
  isBackendConfigured,
  submitStudioSketch,
} from "@/lib/api";
import { UPLOAD_ACCEPT_ATTRIBUTE, UPLOAD_ACCEPTED_TYPES, UPLOAD_MAX_BYTES } from "@/lib/constants";
import { removeDraft, saveDraft, SKETCH_DRAFT_KEY } from "@/lib/local-drafts";
import { backoffDelay, isProbablyOffline, logSafe, safeLocalGet } from "@/lib/resilience";
import type { Garment, GenerationJob, Sketch, SketchAnalysis, SketchCategory } from "@/lib/types";

const CANVAS_WIDTH = 900;
const CANVAS_HEIGHT = 1200;
const PAPER_COLOUR = "#f4f0e8";

type Side = "front" | "back";
type Tool = "pencil" | "brush" | "eraser" | "line" | "rectangle" | "ellipse";
type ShapeTool = "line" | "rectangle" | "ellipse";

interface Point {
  x: number;
  y: number;
  pressure: number;
}

interface StrokeElement {
  kind: "stroke";
  tool: Tool;
  colour: string;
  size: number;
  points: Point[];
}

interface ImageElement {
  kind: "image";
  src: string;
  name: string;
}

type CanvasElement = StrokeElement | ImageElement;

interface SideHistory {
  present: CanvasElement[];
  past: CanvasElement[][];
  future: CanvasElement[][];
}

const SWATCHES = ["#1f1d1b", "#6b6258", "#b98a5e", "#c94f3d", "#3f6b5c", "#3f5f8a", "#8a5a9e", "#d8f26b"];

const TOOLS: { id: Tool; label: string; icon: typeof Pencil }[] = [
  { id: "pencil", label: "Pencil", icon: Pencil },
  { id: "brush", label: "Brush", icon: Paintbrush },
  { id: "eraser", label: "Eraser", icon: Eraser },
  { id: "line", label: "Line", icon: Minus },
  { id: "rectangle", label: "Rectangle", icon: Square },
  { id: "ellipse", label: "Ellipse", icon: Circle },
];

const STAGES: { id: string; label: string; detail: string }[] = [
  { id: "queued", label: "Queued", detail: "Sketch saved; waiting for the pipeline." },
  { id: "analysing", label: "Gemini vision analysis", detail: "Gemini reads the front and back drawings." },
  { id: "designing", label: "Designing garment", detail: "The blueprint is built from both views." },
  { id: "generating_artwork", label: "Generating artwork", detail: "Flat textures for front, back and sleeves." },
  { id: "processing_3d", label: "Blender processing", detail: "Artwork is applied to the UV-mapped template." },
  { id: "uploading", label: "Uploading", detail: "Preview, artwork and garment record are saved." },
  { id: "completed", label: "Completed", detail: "The garment is ready in the design library." },
];
const STAGE_ORDER = STAGES.map((stage) => stage.id);

function emptySide(): SideHistory {
  return { present: [], past: [], future: [] };
}

function isShapeTool(tool: Tool): tool is ShapeTool {
  return tool === "line" || tool === "rectangle" || tool === "ellipse";
}

function isMeaningful(element: StrokeElement): boolean {
  if (isShapeTool(element.tool)) {
    const first = element.points[0];
    const last = element.points[element.points.length - 1];
    if (!first || !last) return false;
    return Math.hypot(last.x - first.x, last.y - first.y) > 2;
  }
  return element.points.length > 0;
}

function drawImageContain(ctx: CanvasRenderingContext2D, image: HTMLImageElement): void {
  const margin = 44;
  const availableWidth = CANVAS_WIDTH - margin * 2;
  const availableHeight = CANVAS_HEIGHT - margin * 2;
  const scale = Math.min(availableWidth / image.naturalWidth, availableHeight / image.naturalHeight);
  const width = image.naturalWidth * scale;
  const height = image.naturalHeight * scale;
  ctx.drawImage(image, (CANVAS_WIDTH - width) / 2, (CANVAS_HEIGHT - height) / 2, width, height);
}

function drawElement(
  ctx: CanvasRenderingContext2D,
  element: CanvasElement,
  images: Map<string, HTMLImageElement>,
): void {
  if (element.kind === "image") {
    const image = images.get(element.src);
    if (image) drawImageContain(ctx, image);
    return;
  }

  const { tool, colour, size, points } = element;
  const factor =
    tool === "pencil" ? 0.55 : tool === "brush" ? 1.65 : tool === "eraser" ? 2.4 : 0.65;
  const width = Math.max(1, size * factor);
  const strokeColour = tool === "eraser" ? PAPER_COLOUR : colour;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = width;
  ctx.strokeStyle = strokeColour;
  ctx.fillStyle = strokeColour;

  const first = points[0];
  if (!first) {
    ctx.restore();
    return;
  }

  if (tool === "line" || tool === "rectangle" || tool === "ellipse") {
    const last = points[points.length - 1] ?? first;
    if (tool === "line") {
      ctx.beginPath();
      ctx.moveTo(first.x, first.y);
      ctx.lineTo(last.x, last.y);
      ctx.stroke();
    } else if (tool === "rectangle") {
      ctx.beginPath();
      ctx.rect(first.x, first.y, last.x - first.x, last.y - first.y);
      ctx.stroke();
    } else {
      const cx = (first.x + last.x) / 2;
      const cy = (first.y + last.y) / 2;
      const rx = Math.abs(last.x - first.x) / 2;
      const ry = Math.abs(last.y - first.y) / 2;
      if (rx > 0.5 && ry > 0.5) {
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
    return;
  }

  if (points.length === 1) {
    ctx.beginPath();
    ctx.arc(first.x, first.y, Math.max(0.6, width / 2), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (let index = 1; index < points.length; index += 1) {
    const point = points[index];
    if (!point) continue;
    ctx.lineTo(point.x, point.y);
  }
  ctx.stroke();
  ctx.restore();
}

function renderCanvas(
  canvas: HTMLCanvasElement,
  elements: CanvasElement[],
  images: Map<string, HTMLImageElement>,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
  ctx.fillStyle = PAPER_COLOUR;
  ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
  for (const element of elements) drawElement(ctx, element, images);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("The image could not be read."));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The image could not be opened. Use a PNG, JPG or WEBP file."));
    image.src = src;
  });
}

function stageIndex(id: string | null | undefined): number {
  return id ? STAGE_ORDER.indexOf(id) : -1;
}

function isFinal(status: GenerationJob["status"]): boolean {
  return status === "completed" || status === "failed";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

interface ParsedSketchDraft {
  front: CanvasElement[];
  back: CanvasElement[];
  title: string;
  category: SketchCategory | "";
  prompt: string;
  contributorName: string;
}

const SKETCH_CATEGORIES_SAFE: SketchCategory[] = [
  "outerwear",
  "dresses",
  "knitwear",
  "tailoring",
  "bottoms",
  "accessories",
];

function parseElements(raw: unknown): CanvasElement[] {
  if (!Array.isArray(raw)) return [];
  const tools: Tool[] = ["pencil", "brush", "eraser", "line", "rectangle", "ellipse"];
  const elements: CanvasElement[] = [];
  for (const entry of raw.slice(0, 300)) {
    if (!isRecord(entry)) continue;
    if (entry.kind === "image") {
      const src = typeof entry.src === "string" ? entry.src : "";
      if (!src.startsWith("data:image/") || src.length > 6_000_000) continue;
      elements.push({
        kind: "image",
        src,
        name: typeof entry.name === "string" ? entry.name.slice(0, 120) : "Uploaded image",
      });
      continue;
    }
    if (entry.kind !== "stroke") continue;
    const tool = tools.includes(entry.tool as Tool) ? (entry.tool as Tool) : "pencil";
    const rawPoints = Array.isArray(entry.points) ? entry.points.slice(0, 5000) : [];
    const points: Point[] = [];
    for (const point of rawPoints) {
      if (!isRecord(point)) continue;
      if (typeof point.x !== "number" || typeof point.y !== "number") continue;
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
      points.push({
        x: point.x,
        y: point.y,
        pressure: clampNumber(point.pressure, 0, 1, 0.5),
      });
    }
    if (points.length === 0) continue;
    elements.push({
      kind: "stroke",
      tool,
      colour: typeof entry.colour === "string" ? entry.colour.slice(0, 32) : "#1f1d1b",
      size: clampNumber(entry.size, 1, 200, 6),
      points,
    });
  }
  return elements;
}

/** Validate a stored sketch draft before use; browser storage is untrusted input. */
function parseSketchDraft(raw: string): ParsedSketchDraft | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(data) || data.version !== 1) return null;
  const category = SKETCH_CATEGORIES_SAFE.includes(data.category as SketchCategory)
    ? (data.category as SketchCategory)
    : "";
  return {
    front: parseElements(data.front),
    back: parseElements(data.back),
    title: typeof data.title === "string" ? data.title.slice(0, 200) : "",
    category,
    prompt: typeof data.prompt === "string" ? data.prompt.slice(0, 600) : "",
    contributorName: typeof data.contributorName === "string" ? data.contributorName.slice(0, 60) : "",
  };
}

function artworkLabel(blueprintMode: string | null | undefined, artworkMode: string | null | undefined): string {
  if (blueprintMode === "mock") return "Mock pipeline · no AI";
  if (artworkMode === "procedural") return "AI design · procedural artwork";
  return "AI generated";
}

interface SketchStudioProps {
  onGarmentReady?: (garment: Garment) => void;
  onSketchesReady?: (sketches: Sketch[]) => void;
  onOpenDesign?: (garmentId: string) => void;
}

export function SketchStudio({ onGarmentReady, onSketchesReady, onOpenDesign }: SketchStudioProps) {
  const backendConnected = isBackendConfigured;

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const activePointerRef = useRef<number | null>(null);
  const draftRef = useRef<StrokeElement | null>(null);

  const [activeSide, setActiveSide] = useState<Side>("front");
  const [sides, setSides] = useState<Record<Side, SideHistory>>({ front: emptySide(), back: emptySide() });
  const [tool, setTool] = useState<Tool>("pencil");
  const [colour, setColour] = useState("#1f1d1b");
  const [size, setSize] = useState(6);
  const [draft, setDraft] = useState<StrokeElement | null>(null);

  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<SketchCategory | "">("");
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [contributorName, setContributorName] = useState("");

  const [uploadError, setUploadError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submissionPersisted, setSubmissionPersisted] = useState(false);
  const [mockNotice, setMockNotice] = useState<string | null>(null);
  const [submittedSketches, setSubmittedSketches] = useState<Sketch[]>([]);
  const [job, setJob] = useState<GenerationJob | null>(null);
  const [resultGarment, setResultGarment] = useState<Garment | null>(null);
  const [draftStatus, setDraftStatus] = useState<"idle" | "saved" | "quota" | "unavailable">("idle");
  const [draftRestored, setDraftRestored] = useState(false);
  const [pollNonce, setPollNonce] = useState(0);
  const [pollStalled, setPollStalled] = useState(false);
  const sketchRestoredRef = useRef(false);

  const current = sides[activeSide];
  const currentCount = current.present.length;
  const hasFront = sides.front.present.length > 0;
  const hasBack = sides.back.present.length > 0;

  const sketchTitleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const sketch of submittedSketches) {
      map.set(sketch.id, sketch.title.replace(/ — (front|back) view$/i, ""));
    }
    return map;
  }, [submittedSketches]);

  // Redraw the active canvas whenever its history, side or live draft changes.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const elements = draft ? [...current.present, draft] : current.present;
    renderCanvas(canvas, elements, imageCacheRef.current);
  }, [current.present, draft]);

  // Restore an unsaved solo sketch after a reload or backend outage.
  useEffect(() => {
    const raw = safeLocalGet(SKETCH_DRAFT_KEY);
    if (!raw) {
      sketchRestoredRef.current = true;
      return;
    }
    const parsed = parseSketchDraft(raw);
    if (!parsed) {
      removeDraft(SKETCH_DRAFT_KEY);
      sketchRestoredRef.current = true;
      return;
    }
    let cancelled = false;
    const restore = async () => {
      for (const element of [...parsed.front, ...parsed.back]) {
        if (element.kind !== "image") continue;
        try {
          const image = await loadImage(element.src);
          if (!cancelled) imageCacheRef.current.set(element.src, image);
        } catch {
          // Skip a corrupt embedded image; keep the rest of the draft.
        }
      }
      if (cancelled) return;
      sketchRestoredRef.current = true;
      setSides({
        front: { past: [], present: parsed.front, future: [] },
        back: { past: [], present: parsed.back, future: [] },
      });
      setTitle(parsed.title);
      setCategory(parsed.category);
      setPrompt(parsed.prompt);
      setContributorName(parsed.contributorName);
      setDraftRestored(parsed.front.length + parsed.back.length > 0 || Boolean(parsed.title || parsed.prompt));
      logSafe("sketch.draft_restored", { front: parsed.front.length, back: parsed.back.length });
    };
    void restore();
    return () => {
      cancelled = true;
    };
  }, []);

  // Save unsaved drawing work in this browser only. The server only receives a
  // sketch when the user presses Submit Sketch and the request succeeds.
  useEffect(() => {
    if (!sketchRestoredRef.current) return;
    const hasContent = sides.front.present.length > 0 || sides.back.present.length > 0;
    const hasMeta = Boolean(title.trim() || category || prompt.trim() || contributorName.trim());
    if (!hasContent && !hasMeta) {
      removeDraft(SKETCH_DRAFT_KEY);
      setDraftStatus("idle");
      return;
    }
    const timer = window.setTimeout(() => {
      const result = saveDraft(SKETCH_DRAFT_KEY, {
        version: 1,
        front: sides.front.present,
        back: sides.back.present,
        title,
        category,
        prompt,
        contributorName,
      });
      if (result === "saved") {
        setDraftStatus("saved");
      } else {
        setDraftStatus(result === "quota" ? "quota" : "unavailable");
        logSafe("sketch.draft_storage_limited", { result });
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [sides, title, category, prompt, contributorName]);

  // Poll the submitted job until it completes or fails. Polling backs off and
  // stops after repeated failures so the UI never spins forever.
  useEffect(() => {
    if (!job || !submissionPersisted || isFinal(job.status)) return;
    const jobId = job.id;
    let cancelled = false;
    let failures = 0;
    let timer: number | null = null;
    setPollStalled(false);

    function schedule(ms: number) {
      if (cancelled) return;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => void poll(), ms);
    }

    async function poll() {
      if (cancelled) return;
      if (typeof document !== "undefined" && document.hidden) {
        schedule(5000);
        return;
      }
      try {
        const next = await getGenerationStatus(jobId);
        if (cancelled) return;
        failures = 0;
        setJob(next);
        schedule(1500);
      } catch (err) {
        if (cancelled) return;
        failures += 1;
        if (failures >= 4) {
          setPollStalled(true);
          setSubmitError(
            "Lost contact with the backend while checking progress. The job may still be running. Press Retry progress to check again.",
          );
          logSafe("sketch.poll_stalled", { status: err instanceof ApiError ? err.status : 0 });
          return;
        }
        schedule(backoffDelay(failures, 1500, 6000));
      }
    }

    schedule(1500);
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [job?.id, job?.status, submissionPersisted, pollNonce]);

  // Once the job completes, load the new garment preview and analysis record.
  useEffect(() => {
    if (job?.status !== "completed" || !job.garmentId || !submissionPersisted) return;
    let active = true;
    getGarmentById(job.garmentId)
      .then((garment) => {
        if (!active || !garment) return;
        setResultGarment(garment);
        onGarmentReady?.(garment);
      })
      .catch(() => {
        // The job still shows its blueprint; only the preview card is unavailable.
      });
    return () => {
      active = false;
    };
  }, [job?.status, job?.garmentId, submissionPersisted, onGarmentReady]);

  const commitElement = useCallback(
    (element: CanvasElement) => {
      setSides((prev) => {
        const side = prev[activeSide];
        return {
          ...prev,
          [activeSide]: {
            past: [...side.past, side.present],
            present: [...side.present, element],
            future: [],
          },
        };
      });
    },
    [activeSide],
  );

  const pointerPoint = useCallback((event: ReactPointerEvent<HTMLCanvasElement>): Point => {
    const canvas = event.currentTarget;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * CANVAS_WIDTH,
      y: ((event.clientY - rect.top) / rect.height) * CANVAS_HEIGHT,
      pressure: event.pressure,
    };
  }, []);

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    const point = pointerPoint(event);
    event.currentTarget.setPointerCapture(event.pointerId);
    activePointerRef.current = event.pointerId;
    const element: StrokeElement = {
      kind: "stroke",
      tool,
      colour,
      size,
      points: isShapeTool(tool) ? [point, point] : [point],
    };
    draftRef.current = element;
    setDraft(element);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (activePointerRef.current !== event.pointerId) return;
    const previous = draftRef.current;
    if (!previous) return;
    event.preventDefault();
    const point = pointerPoint(event);
    let next: StrokeElement;
    if (isShapeTool(previous.tool)) {
      next = { ...previous, points: [previous.points[0] ?? point, point] };
    } else {
      next = { ...previous, points: [...previous.points, point] };
    }
    draftRef.current = next;
    setDraft(next);
  };

  const finishPointer = (event: ReactPointerEvent<HTMLCanvasElement>, commit: boolean) => {
    if (activePointerRef.current !== event.pointerId) return;
    activePointerRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Pointer capture may already be released by the browser.
    }
    const finished = draftRef.current;
    draftRef.current = null;
    setDraft(null);
    if (commit && finished && isMeaningful(finished)) commitElement(finished);
  };

  const switchSide = (side: Side) => {
    if (side === activeSide) return;
    activePointerRef.current = null;
    draftRef.current = null;
    setDraft(null);
    setUploadError(null);
    setActiveSide(side);
  };

  const undo = () => {
    setSides((prev) => {
      const side = prev[activeSide];
      const previous = side.past[side.past.length - 1];
      if (previous === undefined) return prev;
      return {
        ...prev,
        [activeSide]: {
          past: side.past.slice(0, -1),
          present: previous,
          future: [side.present, ...side.future],
        },
      };
    });
  };

  const redo = () => {
    setSides((prev) => {
      const side = prev[activeSide];
      const next = side.future[0];
      if (next === undefined) return prev;
      return {
        ...prev,
        [activeSide]: {
          past: [...side.past, side.present],
          present: next,
          future: side.future.slice(1),
        },
      };
    });
  };

  const clearSide = () => {
    if (current.present.length === 0) return;
    setSides((prev) => {
      const side = prev[activeSide];
      return {
        ...prev,
        [activeSide]: {
          past: [...side.past, side.present],
          present: [],
          future: [],
        },
      };
    });
  };

  const handleUpload = async (file: File | undefined | null) => {
    if (!file) return;
    if (!(UPLOAD_ACCEPTED_TYPES as readonly string[]).includes(file.type)) {
      setUploadError("Use a PNG, JPG or WEBP image.");
      return;
    }
    if (file.size > UPLOAD_MAX_BYTES) {
      setUploadError("That image is larger than 5 MB. Choose a smaller file.");
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const image = await loadImage(dataUrl);
      imageCacheRef.current.set(dataUrl, image);
      const element: ImageElement = { kind: "image", src: dataUrl, name: file.name };
      setSides((prev) => {
        const side = prev[activeSide];
        return {
          ...prev,
          [activeSide]: {
            past: [...side.past, side.present],
            present: [element, ...side.present],
            future: [],
          },
        };
      });
      setUploadError(null);
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "The image could not be uploaded.");
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const downloadPng = () => {
    if (current.present.length === 0) return;
    const exportCanvas = document.createElement("canvas");
    exportCanvas.width = CANVAS_WIDTH;
    exportCanvas.height = CANVAS_HEIGHT;
    renderCanvas(exportCanvas, current.present, imageCacheRef.current);
    exportCanvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      const base = title.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "threadform";
      anchor.href = url;
      anchor.download = `${base}-${activeSide}-sketch.png`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    }, "image/png");
  };

  const exportSideFile = async (side: Side): Promise<File> => {
    const sideState = sides[side];
    const exportCanvas = document.createElement("canvas");
    exportCanvas.width = CANVAS_WIDTH;
    exportCanvas.height = CANVAS_HEIGHT;
    renderCanvas(exportCanvas, sideState.present, imageCacheRef.current);
    const blob = await new Promise<Blob | null>((resolve) => exportCanvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error(`The ${side} sketch could not be prepared.`);
    if (blob.size > UPLOAD_MAX_BYTES) {
      throw new Error(`The ${side} sketch is larger than 5 MB. Clear some detail or upload a smaller image.`);
    }
    const base = title.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "threadform";
    return new File([blob], `${base}-${side}.png`, { type: "image/png" });
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    if (!hasFront && !hasBack) {
      setSubmitError("Draw at least a front or back sketch before submitting.");
      return;
    }
    if (!category) {
      setCategoryError("Choose a category for the garment.");
      return;
    }

    if (backendConnected && isProbablyOffline()) {
      setSubmitError("You are offline. Your sketch is saved on this device. Reconnect and press Submit Sketch again.");
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    setMockNotice(null);
    setCategoryError(null);
    setJob(null);
    setResultGarment(null);
    setSubmittedSketches([]);
    setSubmissionPersisted(false);
    setPollStalled(false);

    try {
      const frontFile = hasFront ? await exportSideFile("front") : undefined;
      const backFile = hasBack ? await exportSideFile("back") : undefined;
      const submission = await submitStudioSketch({
        front: frontFile,
        back: backFile,
        category,
        title: title.trim() || undefined,
        description: prompt.trim() || undefined,
        prompt: prompt.trim() || undefined,
        contributorName: contributorName.trim() || undefined,
      });
      setSubmittedSketches(submission.sketches);
      onSketchesReady?.(submission.sketches);
      setJob(submission.job);
      setSubmissionPersisted(submission.persisted);
      if (submission.persisted) {
        // Server confirmed the save: the local draft is no longer pending.
        removeDraft(SKETCH_DRAFT_KEY);
        setDraftRestored(false);
        setDraftStatus("idle");
        logSafe("sketch.submitted", { sketches: submission.sketches.length, mock: submission.mock });
      } else {
        setMockNotice(submission.notice);
      }
    } catch (error) {
      logSafe("sketch.submit_failed", {
        status: error instanceof ApiError ? error.status : 0,
        code: error instanceof ApiError ? error.code : "unknown",
      });
      setSubmitError(
        error instanceof ApiError
          ? error.code === "network_error" || error.code === "timeout"
            ? `${error.message} Your sketch is still saved on this device.`
            : error.message
          : error instanceof Error
            ? error.message
            : "The sketch could not be submitted. Try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const jobMode = job?.mode ?? null;
  const activeIndex = job
    ? job.status === "failed"
      ? Math.max(0, stageIndex(job.stage))
      : stageIndex(job.stage ?? job.status)
    : -1;
  const failedIndex = job?.status === "failed" ? Math.max(0, stageIndex(job.stage)) : -1;
  const progress = Math.max(0, Math.min(100, job?.progress ?? 0));
  const running = job !== null && submissionPersisted && !isFinal(job.status) && !pollStalled;
  const canUndo = current.past.length > 0;
  const canRedo = current.future.length > 0;
  const analyses: SketchAnalysis[] = job?.analyses ?? [];

  return (
    <section id="sketch-studio" aria-labelledby="sketch-studio-heading" className="scroll-mt-24">
      <div className="border border-line bg-ink-soft">
        <div className="border-b border-line p-5 md:p-8">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="eyebrow text-bone-dim">Fashion sketch studio — draw, analyse, design</p>
              <h2 id="sketch-studio-heading" className="display mt-3 text-4xl text-bone md:text-5xl">
                Draw it. <span className="italic text-bone-dim">Let the studio read it.</span>
              </h2>
            </div>
            <p className="max-w-md text-sm leading-relaxed text-bone-dim">
              Use a mouse, touchscreen or stylus. Draw separate front and back views, then submit them together.
              Gemini reads each view, designs one garment blueprint, and Blender builds the preview.
            </p>
          </div>
        </div>

        <form noValidate onSubmit={handleSubmit}>
          <div className="grid lg:grid-cols-12">
            {/* Drawing workspace */}
            <div className="border-b border-line p-4 sm:p-5 md:p-6 lg:col-span-8 lg:border-b-0 lg:border-r">
              {/* Front / back tabs */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-stretch border border-line" role="tablist" aria-label="Sketch views">
                  {(["front", "back"] as const).map((side) => {
                    const active = side === activeSide;
                    const hasContent = sides[side].present.length > 0;
                    return (
                      <button
                        key={side}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => switchSide(side)}
                        className={`inline-flex items-center gap-2 px-4 py-2.5 font-mono text-[10px] uppercase tracking-[0.16em] transition-colors ${
                          active ? "bg-bone text-ink" : "text-bone-dim hover:bg-bone/[0.05] hover:text-bone"
                        }`}
                      >
                        {side === "front" ? "Front view" : "Back view"}
                        <span
                          aria-hidden="true"
                          className={`h-1.5 w-1.5 rounded-full ${
                            hasContent ? (active ? "bg-ink" : "bg-citron") : active ? "bg-ink/25" : "bg-bone/20"
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-bone-faint">
                  {hasFront && hasBack
                    ? "Front + back ready"
                    : hasFront
                      ? "Front ready · add a back view for full coverage"
                      : hasBack
                        ? "Back ready · add a front view for full coverage"
                        : "New sketch · draw a front or back view"}
                </p>
              </div>

              {/* Toolbar */}
              <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-3 border border-line bg-ink p-2">
                <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Drawing tools">
                  {TOOLS.map((item) => {
                    const Icon = item.icon;
                    const active = tool === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setTool(item.id)}
                        aria-pressed={active}
                        aria-label={item.label}
                        title={item.label}
                        className={`inline-flex h-9 items-center gap-1.5 border px-2.5 font-mono text-[10px] uppercase tracking-[0.1em] transition-colors ${
                          active
                            ? "border-citron bg-citron text-ink"
                            : "border-transparent text-bone-dim hover:border-bone/25 hover:text-bone"
                        }`}
                      >
                        <Icon size={14} aria-hidden="true" />
                        <span className="hidden xl:inline">{item.label}</span>
                      </button>
                    );
                  })}
                </div>

                <span aria-hidden="true" className="hidden h-7 w-px bg-line sm:block" />

                <div className="flex items-center gap-2" role="group" aria-label="Colour">
                  <label className="relative inline-flex h-9 w-9 cursor-pointer items-center justify-center overflow-hidden border border-bone/25 bg-ink-raised" title="Colour picker">
                    <span className="sr-only">Choose drawing colour</span>
                    <input
                      type="color"
                      value={colour}
                      onChange={(event) => {
                        setColour(event.target.value);
                        if (tool === "eraser") setTool("pencil");
                      }}
                      className="h-12 w-12 cursor-pointer border-0 bg-transparent p-0"
                      aria-label="Choose drawing colour"
                    />
                  </label>
                  <div className="flex items-center gap-1" role="group" aria-label="Colour swatches">
                    {SWATCHES.map((swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        aria-label={`Use colour ${swatch}`}
                        title={swatch}
                        onClick={() => {
                          setColour(swatch);
                          if (tool === "eraser") setTool("pencil");
                        }}
                        className={`h-5 w-5 border transition-transform hover:scale-110 ${
                          colour.toLowerCase() === swatch ? "border-citron" : "border-bone/25"
                        }`}
                        style={{ backgroundColor: swatch }}
                      />
                    ))}
                  </div>
                </div>

                <span aria-hidden="true" className="hidden h-7 w-px bg-line sm:block" />

                <label className="flex items-center gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-bone-faint">Size</span>
                  <input
                    type="range"
                    min={1}
                    max={40}
                    value={size}
                    onChange={(event) => setSize(Number(event.target.value))}
                    className="h-1 w-20 accent-[#d8f26b]"
                    aria-label="Brush size"
                  />
                  <span className="w-5 text-right font-mono text-[10px] text-bone-dim">{size}</span>
                </label>

                <span aria-hidden="true" className="hidden h-7 w-px bg-line sm:block" />

                <div className="flex items-center gap-1" role="group" aria-label="History">
                  <button
                    type="button"
                    onClick={undo}
                    disabled={!canUndo}
                    aria-label="Undo"
                    title="Undo"
                    className="inline-flex h-9 w-9 items-center justify-center border border-transparent text-bone-dim transition-colors hover:border-bone/25 hover:text-bone disabled:pointer-events-none disabled:opacity-30"
                  >
                    <Undo2 size={15} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={redo}
                    disabled={!canRedo}
                    aria-label="Redo"
                    title="Redo"
                    className="inline-flex h-9 w-9 items-center justify-center border border-transparent text-bone-dim transition-colors hover:border-bone/25 hover:text-bone disabled:pointer-events-none disabled:opacity-30"
                  >
                    <Redo2 size={15} aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Canvas */}
              <div className="mt-4 flex flex-col items-center">
                <div className="relative w-full max-w-[620px] border border-line bg-paper shadow-[0_24px_60px_rgba(0,0,0,0.28)]">
                  <canvas
                    ref={canvasRef}
                    width={CANVAS_WIDTH}
                    height={CANVAS_HEIGHT}
                    role="img"
                    aria-label={`${activeSide === "front" ? "Front" : "Back"} garment sketch canvas. Draw with the pointer, touch or stylus.`}
                    className="block aspect-[3/4] w-full touch-none select-none"
                    style={{ cursor: tool === "eraser" ? "cell" : "crosshair" }}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={(event) => finishPointer(event, true)}
                    onPointerCancel={(event) => finishPointer(event, false)}
                  />
                  {currentCount === 0 ? (
                    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center text-[#7b7469]">
                      <span className="font-serif text-2xl text-[#3a352e]">
                        {activeSide === "front" ? "Front view" : "Back view"}
                      </span>
                      <span className="max-w-xs text-xs leading-relaxed">
                        Draw the garment silhouette, seams and details here. Use the tools above, or upload an existing
                        sketch.
                      </span>
                    </div>
                  ) : null}
                </div>
              </div>

              {/* Canvas actions */}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={UPLOAD_ACCEPT_ATTRIBUTE}
                    className="sr-only"
                    tabIndex={-1}
                    aria-hidden="true"
                    onChange={(event) => void handleUpload(event.target.files?.[0])}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 border border-bone/20 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-bone-dim transition-colors hover:border-bone/50 hover:text-bone"
                  >
                    <Upload size={13} aria-hidden="true" />
                    Upload sketch
                  </button>
                  <button
                    type="button"
                    onClick={downloadPng}
                    disabled={currentCount === 0}
                    className="inline-flex items-center gap-2 border border-bone/20 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-bone-dim transition-colors hover:border-bone/50 hover:text-bone disabled:pointer-events-none disabled:opacity-35"
                  >
                    <Download size={13} aria-hidden="true" />
                    Download PNG
                  </button>
                  <button
                    type="button"
                    onClick={clearSide}
                    disabled={currentCount === 0}
                    className="inline-flex items-center gap-2 border border-bone/20 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-bone-dim transition-colors hover:border-bone/50 hover:text-bone disabled:pointer-events-none disabled:opacity-35"
                  >
                    <Trash2 size={13} aria-hidden="true" />
                    Clear canvas
                  </button>
                </div>
                <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-bone-faint">
                  {activeSide} · {currentCount} {currentCount === 1 ? "item" : "items"}
                </p>
              </div>

              {uploadError ? (
                <Notice tone="error" className="mt-4">
                  {uploadError}
                </Notice>
              ) : null}
              <p className="mt-3 text-xs leading-relaxed text-bone-faint">
                Tip: press Undo to restore a cleared drawing. Uploaded sketches sit under your strokes; clear the canvas
                first to start from the uploaded image alone.
              </p>
            </div>

            {/* Details and submit */}
            <div className="flex flex-col gap-5 p-5 sm:p-6 lg:col-span-4">
              <div>
                <p className="eyebrow text-bone-dim">Sketch details</p>
                <p className="mt-2 text-xs leading-relaxed text-bone-faint">
                  Front and back are sent as separate sketches to the same Gemini vision API. The resulting blueprint
                  goes into the existing Blender pipeline.
                </p>
              </div>

              <div>
                <label htmlFor="studio-title" className="field-label">
                  Garment title <span className="normal-case tracking-normal text-bone-faint">(optional)</span>
                </label>
                <input
                  id="studio-title"
                  type="text"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  maxLength={60}
                  placeholder="e.g. Belted utility coat"
                  className="field-input"
                  autoComplete="off"
                />
              </div>

              <CategorySelector
                value={category}
                onChange={(next) => {
                  setCategory(next);
                  setCategoryError(null);
                }}
                error={categoryError}
              />

              <div>
                <label htmlFor="studio-prompt" className="field-label">
                  Direction for the AI <span className="normal-case tracking-normal text-bone-faint">(optional)</span>
                </label>
                <textarea
                  id="studio-prompt"
                  value={prompt}
                  onChange={(event) => setPrompt(event.target.value)}
                  rows={3}
                  maxLength={600}
                  placeholder="e.g. keep the high collar and add a large back print"
                  className="field-input resize-y"
                />
              </div>

              <div>
                <label htmlFor="studio-name" className="field-label">
                  Your name or handle <span className="normal-case tracking-normal text-bone-faint">(optional)</span>
                </label>
                <input
                  id="studio-name"
                  type="text"
                  value={contributorName}
                  onChange={(event) => setContributorName(event.target.value)}
                  maxLength={60}
                  placeholder="e.g. Mara Lindqvist"
                  className="field-input"
                  autoComplete="name"
                />
              </div>

              {!backendConnected ? (
                <Notice tone="accent">
                  Frontend-only mode. Submit shows a local preview only. No sketch is uploaded and no AI or Blender job
                  runs until the backend is connected.
                </Notice>
              ) : null}

              {mockNotice ? <Notice tone="accent">{mockNotice}</Notice> : null}
              {draftRestored ? (
                <Notice tone="accent">
                  Restored your unsaved sketch draft from this device. It is not on the server yet. Press Submit Sketch
                  to send it.
                </Notice>
              ) : null}
              {draftStatus === "saved" ? (
                <p role="status" className="font-mono text-[9px] uppercase tracking-[0.14em] text-bone-faint">
                  Draft saved on this device · not yet submitted
                </p>
              ) : draftStatus === "quota" || draftStatus === "unavailable" ? (
                <Notice tone="accent">
                  This browser could not save a local draft (storage is full or blocked). Keep this tab open until you
                  submit your sketch.
                </Notice>
              ) : null}
              {submitError ? <Notice tone="error">{submitError}</Notice> : null}
              {pollStalled ? (
                <button
                  type="button"
                  onClick={() => {
                    setPollStalled(false);
                    setSubmitError(null);
                    setPollNonce((value) => value + 1);
                  }}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/20 px-4 py-3 font-mono text-[10px] uppercase tracking-[0.14em] text-bone transition-colors hover:border-white/50"
                >
                  <Loader2 size={13} aria-hidden="true" />
                  Retry progress check
                </button>
              ) : null}

              <div className="mt-auto border-t border-line pt-5">
                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  className="w-full"
                  disabled={submitting || running || (!hasFront && !hasBack)}
                  iconAfter={
                    submitting || running ? (
                      <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Send size={15} aria-hidden="true" />
                    )
                  }
                >
                  {submitting
                    ? "Preparing sketch…"
                    : running
                      ? "Analysing & building…"
                      : "Submit Sketch"}
                </Button>
                <p className="mt-3 text-xs leading-relaxed text-bone-faint">
                  {backendConnected
                    ? "One active job per visitor. Live AI calls run on the server; mock mode is always labelled."
                    : "No backend connected. Nothing leaves this browser."}
                </p>
              </div>
            </div>
          </div>
        </form>

        {/* Job progress and AI result */}
        {job || submissionPersisted ? (
          <div className="border-t border-line p-5 md:p-8" aria-live="polite">
            {job ? (
              <>
                <div className="flex flex-wrap items-baseline justify-between gap-3">
                  <p className="eyebrow text-bone-dim">
                    Sketch job{" "}
                    <span className="break-all font-mono text-[10px] normal-case tracking-normal text-bone-faint">
                      {job.id}
                    </span>
                  </p>
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-bone-dim">
                    {job.status.replace(/_/g, " ")} · {progress}%
                    {jobMode ? ` · ${jobMode === "live" ? "live AI" : "mock (no AI)"}` : ""}
                  </p>
                </div>

                <div
                  className="mt-4 h-1 w-full bg-bone/10"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progress}
                  aria-label="Sketch generation progress"
                >
                  <div
                    className={`h-full transition-[width] duration-500 ${job.status === "failed" ? "bg-[#e0856c]" : "bg-citron"}`}
                    style={{ width: `${progress}%` }}
                  />
                </div>

                {job.message ? (
                  <p className={`mt-4 text-sm leading-relaxed ${job.status === "failed" ? "text-[#f0b7a6]" : "text-bone-dim"}`}>
                    {job.status === "failed" && <CircleAlert size={14} aria-hidden="true" className="mr-1.5 inline align-[-2px]" />}
                    {job.message}
                  </p>
                ) : null}
                {job.error ? (
                  <p className="mt-2 break-words font-mono text-[11px] leading-relaxed text-bone-faint">{job.error}</p>
                ) : null}

                {submissionPersisted ? (
                  <ol className="mt-6 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    {STAGES.map((stage, index) => {
                      const done = job.status === "completed" || (failedIndex !== -1 ? index < failedIndex : index < activeIndex);
                      const active = !isFinal(job.status) && index === activeIndex;
                      const failed = job.status === "failed" && index === failedIndex;
                      return (
                        <li
                          key={stage.id}
                          className={`flex items-start gap-3 border p-3 ${
                            failed
                              ? "border-[#e0856c]/50 bg-[#e0856c]/[0.06]"
                              : active
                                ? "border-citron/60 bg-citron/[0.05]"
                                : done
                                  ? "border-bone/20"
                                  : "border-bone/10"
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center border font-mono text-[9px] ${
                              failed
                                ? "border-[#e0856c] text-[#f0b7a6]"
                                : done
                                  ? "border-citron bg-citron text-ink"
                                  : active
                                    ? "border-citron text-citron"
                                    : "border-bone/25 text-bone-faint"
                            }`}
                          >
                            {failed ? (
                              <X size={11} />
                            ) : done ? (
                              <Check size={11} />
                            ) : active ? (
                              <Loader2 size={11} className="animate-spin" />
                            ) : (
                              index + 1
                            )}
                          </span>
                          <span className="min-w-0">
                            <span className={`block text-xs ${done || active || failed ? "text-bone" : "text-bone-faint"}`}>
                              {stage.label}
                            </span>
                            <span className="mt-0.5 block text-[11px] leading-relaxed text-bone-faint">{stage.detail}</span>
                          </span>
                        </li>
                      );
                    })}
                  </ol>
                ) : null}

                {job.status === "failed" ? (
                  <Notice tone="error" className="mt-5">
                    This job stopped at <span className="font-mono text-[12px]">{job.stage ?? "an unknown stage"}</span>.
                    No garment was published for it. Fix the cause shown above, then submit again.
                  </Notice>
                ) : null}

                {analyses.length > 0 ? (
                  <div className="mt-7">
                    <p className="eyebrow text-bone-dim">Gemini vision analysis</p>
                    <div className="mt-3 grid gap-3 md:grid-cols-2">
                      {analyses.map((analysis) => (
                        <article key={analysis.sketch_id} className="border border-bone/15 bg-ink p-4">
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <h3 className="font-serif text-2xl text-bone">
                              {sketchTitleById.get(analysis.sketch_id) ?? "Sketch reading"}
                            </h3>
                            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-bone-faint">
                              Confidence {Math.round(analysis.confidence * 100)}%
                            </span>
                          </div>
                          <p className="mt-3 text-sm leading-relaxed text-bone-dim">{analysis.summary}</p>
                          <dl className="mt-4 grid gap-3 text-xs leading-relaxed sm:grid-cols-2">
                            {analysis.shapes_objects.length > 0 ? (
                              <div>
                                <dt className="eyebrow text-bone-faint">Shapes</dt>
                                <dd className="mt-1 text-bone-dim">{analysis.shapes_objects.slice(0, 4).join(", ")}</dd>
                              </div>
                            ) : null}
                            {analysis.patterns_motifs.length > 0 ? (
                              <div>
                                <dt className="eyebrow text-bone-faint">Motifs</dt>
                                <dd className="mt-1 text-bone-dim">{analysis.patterns_motifs.slice(0, 4).join(", ")}</dd>
                              </div>
                            ) : null}
                            {analysis.dominant_colours.length > 0 ? (
                              <div>
                                <dt className="eyebrow text-bone-faint">Colours</dt>
                                <dd className="mt-1 text-bone-dim">{analysis.dominant_colours.slice(0, 4).join(", ")}</dd>
                              </div>
                            ) : null}
                            {analysis.decorative_details.length > 0 ? (
                              <div>
                                <dt className="eyebrow text-bone-faint">Details</dt>
                                <dd className="mt-1 text-bone-dim">{analysis.decorative_details.slice(0, 4).join(", ")}</dd>
                              </div>
                            ) : null}
                          </dl>
                          {analysis.uncertain_elements.length > 0 ? (
                            <p className="mt-3 border-t border-line pt-3 text-[11px] leading-relaxed text-bone-faint">
                              Unclear: {analysis.uncertain_elements.slice(0, 3).join("; ")}
                            </p>
                          ) : null}
                        </article>
                      ))}
                    </div>
                  </div>
                ) : null}

                {job.blueprint ? (
                  <div className="mt-7 border border-citron/40 bg-citron/[0.04] p-5 md:p-6">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="eyebrow text-citron">
                        {artworkLabel(job.blueprint.mode, job.artworkMode)}
                      </p>
                      {job.blueprint.template ? (
                        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-bone-faint">
                          Blender template · {job.blueprint.template}
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-4 grid gap-6 lg:grid-cols-12">
                      {resultGarment?.conceptImageUrl ? (
                        <div className="lg:col-span-4">
                          <div className="relative aspect-[4/5] overflow-hidden border border-line bg-ink">
                            {/* Backend preview image; next/image cannot optimise unknown remote hosts at runtime. */}
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <SafeImage
                              src={resultGarment.conceptImageUrl}
                              alt={`Blender preview for ${job.blueprint.garment_name}`}
                              fallbackLabel="Preview unavailable"
                              className="h-full w-full object-cover"
                            />
                          </div>
                          <p className="mt-2 text-[11px] leading-relaxed text-bone-faint">
                            Blender template preview. Not manufacturing-ready.
                          </p>
                        </div>
                      ) : null}
                      <div className={resultGarment?.conceptImageUrl ? "lg:col-span-8" : "lg:col-span-12"}>
                        <h3 className="display text-3xl text-bone md:text-4xl">{job.blueprint.garment_name}</h3>
                        <p className="mt-1 text-sm text-bone-dim">
                          {job.blueprint.garment_category} · {job.blueprint.style}
                        </p>
                        <p className="mt-4 max-w-3xl text-sm leading-relaxed text-bone/90">
                          {job.blueprint.design_description}
                        </p>
                        {job.blueprint.colour_palette?.length ? (
                          <ul className="mt-4 flex flex-wrap gap-2" aria-label="Blueprint palette">
                            {job.blueprint.colour_palette.map((entry) => (
                              <li
                                key={`${entry.name}-${entry.hex}`}
                                className="inline-flex items-center gap-2 border border-bone/15 px-2 py-1 font-mono text-[10px] uppercase tracking-[0.12em] text-bone-dim"
                              >
                                <span
                                  aria-hidden="true"
                                  className="h-3 w-3 border border-bone/25"
                                  style={{ backgroundColor: entry.hex }}
                                />
                                {entry.name}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        {job.blueprint.construction_details?.length ? (
                          <ul className="mt-4 space-y-1.5 text-xs leading-relaxed text-bone-dim">
                            {job.blueprint.construction_details.slice(0, 4).map((detail) => (
                              <li key={detail} className="flex gap-2.5">
                                <span aria-hidden="true" className="mt-1.5 h-1 w-1 shrink-0 bg-citron" />
                                {detail}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        {job.blueprint.mode !== "mock" && job.artworkMode === "procedural" ? (
                          <p className="mt-4 text-xs leading-relaxed text-bone-faint">
                            Gemini read the sketches and designed this garment. The image model was unavailable, so the
                            panel artwork uses the local procedural fallback (no AI image generation). Blender built
                            the preview from that artwork.
                          </p>
                        ) : null}
                        {job.status === "completed" && job.garmentId ? (
                          <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center">
                            <Button
                              type="button"
                              variant="primary"
                              size="md"
                              onClick={() => onOpenDesign?.(job.garmentId ?? "")}
                              iconAfter={<ArrowUpRight size={14} aria-hidden="true" />}
                            >
                              View design details
                            </Button>
                            <p className="max-w-sm text-xs leading-relaxed text-bone-faint">
                              The new blueprint and preview are added to the design library below.
                            </p>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
