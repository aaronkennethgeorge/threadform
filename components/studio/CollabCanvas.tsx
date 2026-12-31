"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  Brush,
  Circle,
  Download,
  Eraser,
  Minus,
  Move,
  Redo2,
  Shuffle,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Upload,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { UPLOAD_ACCEPT_ATTRIBUTE, UPLOAD_ACCEPTED_TYPES, UPLOAD_MAX_BYTES } from "@/lib/constants";
import { collabDraftKey, removeDraft, saveDraft } from "@/lib/local-drafts";
import { logSafe, safeLocalGet, type DraftStorageResult } from "@/lib/resilience";

const CANVAS_WIDTH = 900;
const CANVAS_HEIGHT = 1125;

type Mode = "patterns" | "draw";
type Tool = "brush" | "eraser" | "line" | "rectangle" | "ellipse" | "texture";
type TextureId = "grain" | "weave" | "speckle" | "threads";

interface Point {
  x: number;
  y: number;
}

interface StrokeElement {
  kind: "stroke";
  tool: Tool;
  colour: string;
  size: number;
  opacity: number;
  mirror: number;
  texture?: TextureId;
  points: Point[];
  seed: number;
}

interface ImageElement {
  kind: "image";
  src: string;
  name: string;
}

type CanvasElement = StrokeElement | ImageElement;

interface HistoryState {
  past: CanvasElement[][];
  present: CanvasElement[];
  future: CanvasElement[][];
}

interface PatternParams {
  hue: number;
  symmetry: number;
  seed: number;
  shape: number;
  complexity: number;
}

export interface CollabCanvasHandle {
  exportPng: () => Promise<File | null>;
  clearCanvas: () => void;
  /** Clear the working layer after the server confirmed the save. */
  markLayerSaved: () => void;
  hasContent: () => boolean;
}

export interface CollabDraftState {
  hasLocalDraft: boolean;
  savedLocally: boolean;
  restored: boolean;
  storage: DraftStorageResult | "idle";
}

interface CollabCanvasProps {
  /** Session code used for the browser-only draft key. */
  persistKey?: string;
  onDraftStateChange?: (state: CollabDraftState) => void;
}

const DEFAULT_PATTERN_PARAMS: PatternParams = {
  hue: 262,
  symmetry: 6,
  seed: 20,
  shape: 1,
  complexity: 4,
};

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validate a stored draft before using it; storage content is untrusted input. */
function parseStoredDraft(raw: string): {
  mode: Mode;
  patternParams: PatternParams;
  elements: CanvasElement[];
} | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(data) || data.version !== 1) return null;
  const mode: Mode = data.mode === "patterns" ? "patterns" : "draw";
  const params = isRecord(data.patternParams) ? data.patternParams : {};
  const patternParams: PatternParams = {
    hue: clampNumber(params.hue, 0, 360, DEFAULT_PATTERN_PARAMS.hue),
    symmetry: Math.round(clampNumber(params.symmetry, 1, 12, DEFAULT_PATTERN_PARAMS.symmetry)),
    seed: Math.round(clampNumber(params.seed, 1, 999, DEFAULT_PATTERN_PARAMS.seed)),
    shape: Math.round(clampNumber(params.shape, 0, PATTERN_SHAPES.length - 1, DEFAULT_PATTERN_PARAMS.shape)),
    complexity: Math.round(clampNumber(params.complexity, 1, 8, DEFAULT_PATTERN_PARAMS.complexity)),
  };
  const rawElements = Array.isArray(data.elements) ? data.elements.slice(0, 300) : [];
  const tools: Tool[] = ["brush", "eraser", "line", "rectangle", "ellipse", "texture"];
  const textures: TextureId[] = ["grain", "weave", "speckle", "threads"];
  const elements: CanvasElement[] = [];
  for (const entry of rawElements) {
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
    const tool = tools.includes(entry.tool as Tool) ? (entry.tool as Tool) : "brush";
    const rawPoints = Array.isArray(entry.points) ? entry.points.slice(0, 5000) : [];
    const points: Point[] = [];
    for (const point of rawPoints) {
      if (!isRecord(point)) continue;
      if (typeof point.x !== "number" || typeof point.y !== "number") continue;
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
      points.push({ x: point.x, y: point.y });
    }
    if (points.length === 0) continue;
    const texture = textures.includes(entry.texture as TextureId) ? (entry.texture as TextureId) : undefined;
    elements.push({
      kind: "stroke",
      tool,
      colour: typeof entry.colour === "string" ? entry.colour.slice(0, 32) : "#1f1d1b",
      size: clampNumber(entry.size, 1, 300, 16),
      opacity: clampNumber(entry.opacity, 0, 1, 1),
      mirror: Math.round(clampNumber(entry.mirror, 1, 12, 1)),
      texture: tool === "texture" ? (texture ?? "grain") : undefined,
      points,
      seed: Math.round(clampNumber(entry.seed, 1, 2_000_000, 1)),
    });
  }
  return { mode, patternParams, elements };
}

const SWATCHES = [
  "#1f1d1b",
  "#6a4cff",
  "#c4b5fd",
  "#d8f26b",
  "#c94f3d",
  "#e85d9a",
  "#f0a83a",
  "#3f6b5c",
  "#3f5f8a",
  "#b98a5e",
  "#ffffff",
];

const DRAW_TOOLS: { id: Tool; label: string; icon: typeof Brush }[] = [
  { id: "brush", label: "Brush", icon: Brush },
  { id: "eraser", label: "Eraser", icon: Eraser },
  { id: "line", label: "Line", icon: Minus },
  { id: "rectangle", label: "Box", icon: Square },
  { id: "ellipse", label: "Circle", icon: Circle },
];

const TEXTURES: { id: TextureId; label: string }[] = [
  { id: "grain", label: "Grain" },
  { id: "weave", label: "Weave" },
  { id: "speckle", label: "Speckle" },
  { id: "threads", label: "Threads" },
];

const PATTERN_SHAPES = ["Circles", "Petals", "Triangles", "Waves", "Diamonds", "Arcs"];

function isShape(tool: Tool): boolean {
  return tool === "line" || tool === "rectangle" || tool === "ellipse";
}

function makeRng(seed: number) {
  let state = Math.max(1, Math.floor(seed) % 2147483647);
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

function rotatePoint(point: Point, angle: number, cx: number, cy: number): Point {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = point.x - cx;
  const dy = point.y - cy;
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
}

function buildPatternCanvas(params: PatternParams): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = CANVAS_WIDTH;
  canvas.height = CANVAS_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const size = Math.min(CANVAS_WIDTH, CANVAS_HEIGHT);
  const cx = CANVAS_WIDTH / 2;
  const cy = CANVAS_HEIGHT / 2;
  const symmetry = Math.max(3, Math.min(12, Math.round(params.symmetry)));
  const layers = Math.max(1, Math.min(8, Math.round(params.complexity)));
  const rnd = makeRng(params.seed * 7919 + params.hue * 131 + params.shape * 17 + 11);
  for (let i = 0; i < 7; i += 1) rnd();

  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // Soft translucent colour fields give the pattern body without hiding the paper.
  for (let i = 0; i < Math.min(3, layers); i += 1) {
    const hue = (params.hue + i * 34) % 360;
    const radius = size * (0.26 + rnd() * 0.22);
    const ox = cx + (rnd() - 0.5) * size * 0.16;
    const oy = cy + (rnd() - 0.5) * size * 0.16;
    const grad = ctx.createRadialGradient(ox, oy, radius * 0.05, ox, oy, radius);
    grad.addColorStop(0, `hsla(${hue}, 88%, 62%, 0.24)`);
    grad.addColorStop(0.65, `hsla(${(hue + 40) % 360}, 85%, 56%, 0.12)`);
    grad.addColorStop(1, `hsla(${hue}, 85%, 56%, 0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(ox, oy, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  for (let layer = 0; layer < layers; layer += 1) {
    const radius = size * (0.055 + rnd() * 0.41);
    const motif = size * (0.032 + rnd() * 0.125);
    const offset = rnd() * Math.PI * 2;
    const hue = (params.hue + rnd() * 125 + layer * 17) % 360;
    const light = 42 + rnd() * 30;
    const alpha = 0.58 + rnd() * 0.34;
    const colour = `hsla(${hue}, 88%, ${light}%, ${alpha})`;
    ctx.fillStyle = colour;
    ctx.strokeStyle = colour;
    ctx.lineWidth = Math.max(2, size * (0.006 + rnd() * 0.012));

    for (let i = 0; i < symmetry; i += 1) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(offset + (i * Math.PI * 2) / symmetry);
      ctx.beginPath();
      if (params.shape === 0) {
        ctx.arc(radius, 0, motif / 2, 0, Math.PI * 2);
        ctx.fill();
      } else if (params.shape === 1) {
        ctx.ellipse(radius, 0, motif, motif * 0.36, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (params.shape === 2) {
        ctx.moveTo(radius + motif, 0);
        ctx.lineTo(radius - motif * 0.5, motif * 0.68);
        ctx.lineTo(radius - motif * 0.5, -motif * 0.68);
        ctx.closePath();
        ctx.fill();
      } else if (params.shape === 3) {
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(radius, motif * 2.2, radius + motif, 0);
        ctx.stroke();
      } else if (params.shape === 4) {
        ctx.moveTo(radius + motif, 0);
        ctx.lineTo(radius, motif * 0.62);
        ctx.lineTo(radius - motif, 0);
        ctx.lineTo(radius, -motif * 0.62);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.arc(radius, 0, motif * 0.72, 0.25, Math.PI * 1.35);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(radius, 0, motif * 0.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    if (layer % 2 === 0) {
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = `hsla(${(hue + 25) % 360}, 82%, 48%, 0.3)`;
      ctx.lineWidth = Math.max(1.5, size * 0.0045);
      ctx.stroke();
    }
  }

  // Centre medallion keeps the radial pattern anchored.
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = `hsla(${params.hue}, 85%, 48%, 0.6)`;
  ctx.fillStyle = `hsla(${(params.hue + 45) % 360}, 90%, 58%, 0.35)`;
  ctx.lineWidth = Math.max(2, size * 0.007);
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.045, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  for (let i = 0; i < symmetry; i += 1) {
    ctx.save();
    ctx.rotate((i * Math.PI * 2) / symmetry);
    ctx.beginPath();
    ctx.arc(0, -size * 0.055, Math.max(2, size * 0.012), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
  return canvas;
}

function drawTexture(ctx: CanvasRenderingContext2D, element: StrokeElement, points: Point[]) {
  const rnd = makeRng(element.seed + 3);
  const texture = element.texture ?? "grain";
  const scale = Math.max(0.6, element.size / 22);
  const baseAlpha = element.opacity ?? 1;
  ctx.save();
  ctx.fillStyle = element.colour;
  ctx.strokeStyle = element.colour;
  ctx.lineCap = "round";
  const spacing = Math.max(4, 18 - element.size * 0.12);
  let lastUsed: Point | null = null;
  points.forEach((point, index) => {
    if (lastUsed && index < points.length - 1) {
      if (Math.hypot(point.x - lastUsed.x, point.y - lastUsed.y) < spacing) return;
    }
    lastUsed = point;
    if (texture === "grain") {
      for (let i = 0; i < 4; i += 1) {
        const ox = (rnd() - 0.5) * element.size * 3.4;
        const oy = (rnd() - 0.5) * element.size * 3.4;
        ctx.globalAlpha = (0.22 + rnd() * 0.55) * baseAlpha;
        ctx.beginPath();
        ctx.arc(point.x + ox, point.y + oy, Math.max(0.8, (0.9 + rnd() * 2.4) * scale), 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (texture === "weave") {
      const count = 3;
      for (let i = 0; i < count; i += 1) {
        const len = (8 + rnd() * 22) * scale;
        const angle = (rnd() * Math.PI) / 2 + (index % 2 ? Math.PI / 2 : 0);
        ctx.globalAlpha = (0.22 + rnd() * 0.4) * baseAlpha;
        ctx.lineWidth = Math.max(0.9, (1 + rnd() * 2.2) * scale);
        ctx.beginPath();
        ctx.moveTo(point.x - Math.cos(angle) * len, point.y - Math.sin(angle) * len);
        ctx.lineTo(point.x + Math.cos(angle) * len, point.y + Math.sin(angle) * len);
        ctx.stroke();
      }
    } else if (texture === "speckle") {
      for (let i = 0; i < 5; i += 1) {
        const angle = rnd() * Math.PI * 2;
        const dist = rnd() * element.size * 2.4;
        ctx.globalAlpha = (0.25 + rnd() * 0.6) * baseAlpha;
        const w = Math.max(1, (1.5 + rnd() * 5) * scale);
        ctx.beginPath();
        ctx.ellipse(
          point.x + Math.cos(angle) * dist,
          point.y + Math.sin(angle) * dist,
          w,
          w * (0.3 + rnd() * 0.6),
          angle,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
    } else {
      ctx.globalAlpha = (0.32 + rnd() * 0.36) * baseAlpha;
      ctx.lineWidth = Math.max(1, (1.2 + rnd() * 2) * scale);
      const length = element.size * (1.8 + rnd() * 2.2);
      ctx.beginPath();
      ctx.moveTo(point.x - length, point.y + (rnd() - 0.5) * element.size);
      ctx.bezierCurveTo(
        point.x - length * 0.4,
        point.y - element.size * (rnd() * 1.5),
        point.x + length * 0.4,
        point.y + element.size * (rnd() * 1.5),
        point.x + length,
        point.y + (rnd() - 0.5) * element.size,
      );
      ctx.stroke();
    }
  });
  ctx.restore();
}

function drawStroke(ctx: CanvasRenderingContext2D, element: StrokeElement) {
  const first = element.points[0];
  if (!first) return;
  const mirror = Math.max(1, Math.min(12, Math.round(element.mirror)));
  const cx = CANVAS_WIDTH / 2;
  const cy = CANVAS_HEIGHT / 2;
  const isEraser = element.tool === "eraser";

  for (let copy = 0; copy < mirror; copy += 1) {
    const angle = (copy * Math.PI * 2) / mirror;
    const pts = element.points.map((point) => rotatePoint(point, angle, cx, cy));
    if (!pts.length) continue;
    ctx.save();
    if (isEraser) {
      ctx.globalCompositeOperation = "destination-out";
      ctx.strokeStyle = "rgba(0,0,0,1)";
      ctx.fillStyle = "rgba(0,0,0,1)";
      ctx.lineWidth = Math.max(2, element.size * 1.3);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
    } else {
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = element.opacity ?? 1;
      ctx.strokeStyle = element.colour;
      ctx.fillStyle = element.colour;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
    }

    if (element.tool === "texture") {
      ctx.restore();
      if (!isEraser) drawTexture(ctx, { ...element, mirror: 1, points: pts }, pts);
      continue;
    }

    const start = pts[0];
    if (!start) {
      ctx.restore();
      continue;
    }
    const end = pts[pts.length - 1] ?? start;

    if (element.tool === "line" || element.tool === "rectangle" || element.tool === "ellipse") {
      const width = Math.max(2, element.size * 0.55);
      ctx.lineWidth = width;
      ctx.beginPath();
      if (element.tool === "line") {
        ctx.moveTo(start.x, start.y);
        ctx.lineTo(end.x, end.y);
      } else if (element.tool === "rectangle") {
        const corners = rotatePoint({ x: start.x, y: start.y }, -angle, cx, cy);
        const opposite = rotatePoint({ x: end.x, y: end.y }, -angle, cx, cy);
        const rawCorners = [
          { x: corners.x, y: corners.y },
          { x: opposite.x, y: corners.y },
          { x: opposite.x, y: opposite.y },
          { x: corners.x, y: opposite.y },
        ];
        rawCorners.forEach((corner, index) => {
          const rotated = rotatePoint(corner, angle, cx, cy);
          if (index === 0) ctx.moveTo(rotated.x, rotated.y);
          else ctx.lineTo(rotated.x, rotated.y);
        });
        ctx.closePath();
      } else {
        const mx = (start.x + end.x) / 2;
        const my = (start.y + end.y) / 2;
        const rx = Math.abs(end.x - start.x) / 2;
        const ry = Math.abs(end.y - start.y) / 2;
        if (rx > 0.5 && ry > 0.5) ctx.ellipse(mx, my, rx, ry, 0, 0, Math.PI * 2);
      }
      ctx.stroke();
      ctx.restore();
      continue;
    }

    ctx.lineWidth = Math.max(1.5, element.size);
    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(start.x, start.y, Math.max(0.8, element.size / 2), 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      for (let i = 1; i < pts.length; i += 1) {
        const point = pts[i];
        if (point) ctx.lineTo(point.x, point.y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawImageContain(ctx: CanvasRenderingContext2D, image: HTMLImageElement) {
  const margin = 28;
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
) {
  if (element.kind === "image") {
    const image = images.get(element.src);
    if (image) drawImageContain(ctx, image);
    return;
  }
  drawStroke(ctx, element);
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

function renderToCanvas(
  canvas: HTMLCanvasElement,
  elements: CanvasElement[],
  images: Map<string, HTMLImageElement>,
  patternCanvas?: HTMLCanvasElement | null,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (const element of elements) drawElement(ctx, element, images);
  if (patternCanvas) ctx.drawImage(patternCanvas, 0, 0);
}

export const CollabCanvas = forwardRef<CollabCanvasHandle, CollabCanvasProps>(function CollabCanvas(props, ref) {
  const { persistKey, onDraftStateChange } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const activePointerRef = useRef<number | null>(null);
  const draftRef = useRef<StrokeElement | null>(null);
  const panRef = useRef<{ pointerId: number; startX: number; startY: number; originX: number; originY: number } | null>(null);
  const restoredRef = useRef(false);
  const skipPersistRef = useRef(false);
  const draftCallbackRef = useRef<CollabCanvasProps["onDraftStateChange"]>(onDraftStateChange);
  draftCallbackRef.current = onDraftStateChange;
  const [restoredLocal, setRestoredLocal] = useState(false);

  const [mode, setMode] = useState<Mode>("patterns");
  const [history, setHistory] = useState<HistoryState>({ past: [], present: [], future: [] });
  const [draft, setDraft] = useState<StrokeElement | null>(null);
  const [tool, setTool] = useState<Tool>("brush");
  const [colour, setColour] = useState("#6a4cff");
  const [size, setSize] = useState(16);
  const [opacity, setOpacity] = useState(100);
  const [mirror, setMirror] = useState(1);
  const [panMode, setPanMode] = useState(false);
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 });
  const [texture, setTexture] = useState<TextureId>("grain");
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [patternParams, setPatternParams] = useState<PatternParams>({
    hue: 262,
    symmetry: 6,
    seed: 20,
    shape: 1,
    complexity: 4,
  });

  const commitElement = useCallback((element: CanvasElement) => {
    skipPersistRef.current = false;
    setHistory((prev) => ({
      past: [...prev.past, prev.present],
      present: [...prev.present, element],
      future: [],
    }));
  }, []);

  // Redraw the working layer whenever the drawing, draft, pattern or mode changes.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const patternCanvas = mode === "patterns" ? buildPatternCanvas(patternParams) : null;
    const elements = draft ? [...history.present, draft] : history.present;
    renderToCanvas(canvas, elements, imageCacheRef.current, patternCanvas);
  }, [history.present, draft, mode, patternParams]);

  // Restore an unsaved local layer after a reload or a backend outage.
  useEffect(() => {
    if (!persistKey) {
      restoredRef.current = true;
      return;
    }
    const key = collabDraftKey(persistKey);
    const raw = safeLocalGet(key);
    if (!raw) {
      restoredRef.current = true;
      setRestoredLocal(false);
      return;
    }
    const parsed = parseStoredDraft(raw);
    if (!parsed) {
      removeDraft(key);
      restoredRef.current = true;
      return;
    }
    let cancelled = false;
    const restore = async () => {
      for (const element of parsed.elements) {
        if (element.kind !== "image") continue;
        try {
          const image = await loadImage(element.src);
          if (!cancelled) imageCacheRef.current.set(element.src, image);
        } catch {
          // A corrupt embedded image is skipped; the remaining draft still loads.
        }
      }
      if (cancelled) return;
      restoredRef.current = true;
      setMode(parsed.mode);
      setPatternParams(parsed.patternParams);
      setHistory({ past: [], present: parsed.elements, future: [] });
      setRestoredLocal(
        parsed.elements.length > 0 ||
          (parsed.mode === "patterns" &&
            JSON.stringify(parsed.patternParams) !== JSON.stringify(DEFAULT_PATTERN_PARAMS)),
      );
      logSafe("collab.draft_restored", { elements: parsed.elements.length, mode: parsed.mode });
    };
    void restore();
    return () => {
      cancelled = true;
    };
  }, [persistKey]);

  // Keep unsaved work in this browser only. Nothing is sent to the server here.
  useEffect(() => {
    if (!persistKey || !restoredRef.current) return;
    const key = collabDraftKey(persistKey);
    if (skipPersistRef.current) {
      skipPersistRef.current = false;
      removeDraft(key);
      draftCallbackRef.current?.({
        hasLocalDraft: false,
        savedLocally: false,
        restored: false,
        storage: "idle",
      });
      return;
    }
    const hasContentNow =
      history.present.length > 0 ||
      (mode === "patterns" && JSON.stringify(patternParams) !== JSON.stringify(DEFAULT_PATTERN_PARAMS));
    if (!hasContentNow) {
      removeDraft(key);
      draftCallbackRef.current?.({
        hasLocalDraft: false,
        savedLocally: false,
        restored: restoredLocal,
        storage: "idle",
      });
      return;
    }
    const timer = window.setTimeout(() => {
      const result = saveDraft(key, {
        version: 1,
        mode,
        patternParams,
        elements: history.present,
      });
      if (result !== "saved") {
        logSafe("collab.draft_storage_limited", { result, elements: history.present.length });
      }
      draftCallbackRef.current?.({
        hasLocalDraft: true,
        savedLocally: result === "saved",
        restored: restoredLocal,
        storage: result,
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [persistKey, history.present, mode, patternParams, restoredLocal]);

  const exportFile = useCallback(async (): Promise<File | null> => {
    const hasCommitted = history.present.length > 0;
    const hasPatternPreview = mode === "patterns";
    if (!hasCommitted && !hasPatternPreview) return null;
    const exportCanvas = document.createElement("canvas");
    exportCanvas.width = CANVAS_WIDTH;
    exportCanvas.height = CANVAS_HEIGHT;
    const patternCanvas = hasPatternPreview ? buildPatternCanvas(patternParams) : null;
    renderToCanvas(exportCanvas, history.present, imageCacheRef.current, patternCanvas);
    const blob = await new Promise<Blob | null>((resolve) => exportCanvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("Your layer could not be prepared.");
    if (blob.size > UPLOAD_MAX_BYTES) {
      throw new Error("Your layer is larger than 5 MB. Clear some detail and try again.");
    }
    return new File([blob], `threadform-layer-${Date.now()}.png`, { type: "image/png" });
  }, [history.present, mode, patternParams]);

  const clearCurrent = useCallback(() => {
    setHistory((prev) => {
      if (prev.present.length === 0) return prev;
      return { past: [...prev.past, prev.present], present: [], future: [] };
    });
    if (mode === "draw") {
      activePointerRef.current = null;
      draftRef.current = null;
      setDraft(null);
    }
  }, [mode]);

  const markLayerSaved = useCallback(() => {
    clearCurrent();
    setMode("draw");
    setRestoredLocal(false);
    if (persistKey) removeDraft(collabDraftKey(persistKey));
    draftCallbackRef.current?.({
      hasLocalDraft: false,
      savedLocally: false,
      restored: false,
      storage: "idle",
    });
  }, [clearCurrent, persistKey]);

  useImperativeHandle(
    ref,
    () => ({
      exportPng: exportFile,
      clearCanvas: clearCurrent,
      markLayerSaved,
      hasContent: () => history.present.length > 0 || mode === "patterns",
    }),
    [exportFile, clearCurrent, markLayerSaved, history.present.length, mode],
  );

  const clampZoom = (value: number) => Math.min(4, Math.max(0.5, Math.round(value * 100) / 100));

  const changeZoom = (delta: number) => {
    setView((prev) => {
      const zoom = clampZoom(prev.zoom + delta);
      return zoom === 1 ? { zoom, x: 0, y: 0 } : { ...prev, zoom };
    });
  };

  const resetView = () => {
    setView({ zoom: 1, x: 0, y: 0 });
    setPanMode(false);
  };

  const pointerPoint = useCallback((event: ReactPointerEvent<HTMLCanvasElement>): Point => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * CANVAS_WIDTH,
      y: ((event.clientY - rect.top) / rect.height) * CANVAS_HEIGHT,
    };
  }, []);

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (panMode) {
      if (event.pointerType === "mouse" && event.button !== 0 && event.button !== 1) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      panRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: view.x,
        originY: view.y,
      };
      return;
    }
    if (mode !== "draw") return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    const point = pointerPoint(event);
    event.currentTarget.setPointerCapture(event.pointerId);
    activePointerRef.current = event.pointerId;
    const element: StrokeElement = {
      kind: "stroke",
      tool,
      colour: tool === "eraser" ? "#000000" : colour,
      size,
      opacity: tool === "eraser" ? 1 : opacity / 100,
      mirror,
      texture: tool === "texture" ? texture : undefined,
      points: isShape(tool) ? [point, point] : [point],
      seed: Math.floor(Math.random() * 1_000_000) + 1,
    };
    draftRef.current = element;
    setDraft(element);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const pan = panRef.current;
    if (pan && pan.pointerId === event.pointerId) {
      event.preventDefault();
      setView((prev) => ({
        ...prev,
        x: pan.originX + (event.clientX - pan.startX),
        y: pan.originY + (event.clientY - pan.startY),
      }));
      return;
    }
    if (mode !== "draw" || activePointerRef.current !== event.pointerId) return;
    const previous = draftRef.current;
    if (!previous) return;
    event.preventDefault();
    const point = pointerPoint(event);
    let next: StrokeElement;
    if (isShape(previous.tool)) {
      next = { ...previous, points: [previous.points[0] ?? point, point] };
    } else {
      const last = previous.points[previous.points.length - 1];
      if (last && Math.hypot(point.x - last.x, point.y - last.y) < 2.5) return;
      next = { ...previous, points: [...previous.points, point] };
    }
    draftRef.current = next;
    setDraft(next);
  };

  const finishPointer = (event: ReactPointerEvent<HTMLCanvasElement>, commit: boolean) => {
    if (panRef.current && panRef.current.pointerId === event.pointerId) {
      panRef.current = null;
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Pointer capture may already be released.
      }
      return;
    }
    if (activePointerRef.current !== event.pointerId) return;
    activePointerRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Pointer capture may already be released.
    }
    const finished = draftRef.current;
    draftRef.current = null;
    setDraft(null);
    if (!commit || !finished) return;
    if (isShape(finished.tool)) {
      const first = finished.points[0];
      const last = finished.points[finished.points.length - 1];
      if (!first || !last || Math.hypot(last.x - first.x, last.y - first.y) <= 2) return;
    }
    commitElement(finished);
  };

  const undo = () => {
    setDraft(null);
    draftRef.current = null;
    setHistory((prev) => {
      const previous = prev.past[prev.past.length - 1];
      if (previous === undefined) return prev;
      return {
        past: prev.past.slice(0, -1),
        present: previous,
        future: [prev.present, ...prev.future],
      };
    });
  };

  const redo = () => {
    setDraft(null);
    draftRef.current = null;
    setHistory((prev) => {
      const next = prev.future[0];
      if (next === undefined) return prev;
      return {
        past: [...prev.past, prev.present],
        present: next,
        future: prev.future.slice(1),
      };
    });
  };

  const surpriseMe = () => {
    setPatternParams({
      hue: Math.floor(Math.random() * 360),
      symmetry: 3 + Math.floor(Math.random() * 10),
      seed: 1 + Math.floor(Math.random() * 99),
      shape: Math.floor(Math.random() * PATTERN_SHAPES.length),
      complexity: 1 + Math.floor(Math.random() * 8),
    });
  };

  const addPatternToLayer = async () => {
    try {
      const patternCanvas = buildPatternCanvas(patternParams);
      const dataUrl = patternCanvas.toDataURL("image/png");
      const image = await loadImage(dataUrl);
      imageCacheRef.current.set(dataUrl, image);
      const element: ImageElement = { kind: "image", src: dataUrl, name: "Symmetry pattern" };
      commitElement(element);
      setMode("draw");
    } catch {
      setUploadError("The pattern could not be added. Try Surprise me for a new pattern.");
    }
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
      commitElement({ kind: "image", src: dataUrl, name: file.name });
      setMode("draw");
      setUploadError(null);
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "The image could not be uploaded.");
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const downloadLayer = () => {
    void exportFile()
      .then((file) => {
        if (!file) return;
        const url = URL.createObjectURL(file);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = file.name;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
      })
      .catch(() => {
        setUploadError("Your layer could not be downloaded.");
      });
  };

  const canUndo = history.past.length > 0;
  const canRedo = history.future.length > 0;

  return (
    <div className="overflow-hidden rounded-[28px] border border-white/10 bg-[#0d0d12] shadow-[0_30px_90px_rgba(0,0,0,0.45)]">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 px-5 py-4 sm:px-6">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#a99bff]">Your layer</p>
          <h3 className="mt-1 font-serif text-3xl text-bone">Make it yours.</h3>
        </div>
        <div className="flex rounded-full border border-white/15 bg-white/[0.04] p-1" role="tablist" aria-label="Layer tools">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "patterns"}
            onClick={() => setMode("patterns")}
            className={`rounded-full px-4 py-2 font-mono text-[10px] uppercase tracking-[0.16em] transition-all ${
              mode === "patterns" ? "bg-[#8f7bff] text-[#0b0b0c]" : "text-bone-dim hover:text-bone"
            }`}
          >
            Patterns
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "draw"}
            onClick={() => setMode("draw")}
            className={`rounded-full px-4 py-2 font-mono text-[10px] uppercase tracking-[0.16em] transition-all ${
              mode === "draw" ? "bg-[#8f7bff] text-[#0b0b0c]" : "text-bone-dim hover:text-bone"
            }`}
          >
            Draw
          </button>
        </div>
      </div>

      <div className="px-4 pt-5 sm:px-6">
        <div
          className="relative mx-auto w-full max-w-[760px] overflow-hidden rounded-[22px] border border-white/15 shadow-[0_20px_50px_rgba(0,0,0,0.35)]"
          style={{
            aspectRatio: "4 / 5",
            backgroundColor: "#efe9dc",
            backgroundImage:
              "radial-gradient(circle at 1px 1px, rgba(31,29,27,0.12) 1px, transparent 0), linear-gradient(135deg, rgba(143,123,255,0.07), rgba(216,242,107,0.08))",
            backgroundSize: "18px 18px, 100% 100%",
          }}
        >
          <canvas
            ref={canvasRef}
            width={CANVAS_WIDTH}
            height={CANVAS_HEIGHT}
            role="img"
            aria-label="Your collaborative artwork layer canvas. Draw with the pointer, touch or stylus. Use Zoom and Move controls to inspect detail."
            className={`block h-full w-full touch-none select-none ${
              panMode ? "cursor-grab active:cursor-grabbing" : mode === "draw" ? "cursor-crosshair" : "cursor-default"
            }`}
            style={{
              transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
              transformOrigin: "center center",
              willChange: "transform",
            }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={(event) => finishPointer(event, true)}
            onPointerCancel={(event) => finishPointer(event, false)}
          />
          <div className="absolute right-2.5 top-2.5 flex items-center gap-1 rounded-full border border-black/15 bg-white/85 p-1 shadow-sm backdrop-blur-sm">
            <button
              type="button"
              onClick={() => changeZoom(-0.25)}
              disabled={view.zoom <= 0.5}
              aria-label="Zoom out"
              title="Zoom out"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#2a2438] transition-colors hover:bg-black/10 disabled:opacity-30"
            >
              <ZoomOut size={14} aria-hidden="true" />
            </button>
            <span className="w-10 text-center font-mono text-[9px] text-[#2a2438]" aria-live="polite">{Math.round(view.zoom * 100)}%</span>
            <button
              type="button"
              onClick={() => changeZoom(0.25)}
              disabled={view.zoom >= 4}
              aria-label="Zoom in"
              title="Zoom in"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#2a2438] transition-colors hover:bg-black/10 disabled:opacity-30"
            >
              <ZoomIn size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setPanMode((prev) => !prev)}
              aria-pressed={panMode}
              aria-label="Pan tool: drag to move around the zoomed canvas"
              title="Pan tool"
              className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
                panMode ? "bg-[#6a4cff] text-white" : "text-[#2a2438] hover:bg-black/10"
              }`}
            >
              <Move size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={resetView}
              aria-label="Reset zoom and pan"
              title="Reset view"
              className="inline-flex h-8 items-center justify-center rounded-full px-2 font-mono text-[8px] uppercase tracking-[0.1em] text-[#2a2438] transition-colors hover:bg-black/10"
            >
              Reset view
            </button>
          </div>
          {mode === "patterns" ? (
            <span className="pointer-events-none absolute left-3 top-3 rounded-full border border-black/10 bg-white/75 px-3 py-1 font-mono text-[9px] uppercase tracking-[0.16em] text-[#2a2438] backdrop-blur-sm">
              Live pattern preview
            </span>
          ) : null}
          {history.present.length === 0 && draft === null && mode === "draw" ? (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-8 text-center">
              <p className="max-w-[240px] text-sm leading-relaxed text-[#5f584f]">
                Draw, stamp textures or add a pattern. Your marks stay as a transparent layer for everyone to see.
              </p>
            </div>
          ) : null}
        </div>
      </div>

      <div className="mt-5 border-t border-white/10 px-5 pb-5 pt-5 sm:px-6">
        {mode === "patterns" ? (
          <div className="space-y-4">
            <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
              <label className="grid grid-cols-[6.5rem_1fr] items-center gap-3 text-xs text-bone-dim">
                <span className="font-mono text-[10px] uppercase tracking-[0.14em]">Colour</span>
                <input
                  type="range"
                  min={0}
                  max={359}
                  value={patternParams.hue}
                  onChange={(event) => setPatternParams((prev) => ({ ...prev, hue: Number(event.target.value) }))}
                  className="h-1.5 w-full accent-[#8f7bff]"
                  aria-label="Pattern colour hue"
                />
              </label>
              <label className="grid grid-cols-[6.5rem_1fr] items-center gap-3 text-xs text-bone-dim">
                <span className="font-mono text-[10px] uppercase tracking-[0.14em]">Symmetry</span>
                <input
                  type="range"
                  min={3}
                  max={12}
                  value={patternParams.symmetry}
                  onChange={(event) =>
                    setPatternParams((prev) => ({ ...prev, symmetry: Number(event.target.value) }))
                  }
                  className="h-1.5 w-full accent-[#8f7bff]"
                  aria-label="Pattern symmetry"
                />
              </label>
              <label className="grid grid-cols-[6.5rem_1fr] items-center gap-3 text-xs text-bone-dim">
                <span className="font-mono text-[10px] uppercase tracking-[0.14em]">Pattern</span>
                <input
                  type="range"
                  min={1}
                  max={99}
                  value={patternParams.seed}
                  onChange={(event) => setPatternParams((prev) => ({ ...prev, seed: Number(event.target.value) }))}
                  className="h-1.5 w-full accent-[#8f7bff]"
                  aria-label="Pattern seed"
                />
              </label>
              <label className="grid grid-cols-[6.5rem_1fr] items-center gap-3 text-xs text-bone-dim">
                <span className="font-mono text-[10px] uppercase tracking-[0.14em]">Complexity</span>
                <input
                  type="range"
                  min={1}
                  max={8}
                  value={patternParams.complexity}
                  onChange={(event) =>
                    setPatternParams((prev) => ({ ...prev, complexity: Number(event.target.value) }))
                  }
                  className="h-1.5 w-full accent-[#8f7bff]"
                  aria-label="Pattern complexity"
                />
              </label>
              <label className="grid grid-cols-[6.5rem_1fr] items-center gap-3 text-xs text-bone-dim">
                <span className="font-mono text-[10px] uppercase tracking-[0.14em]">Shape</span>
                <select
                  value={patternParams.shape}
                  onChange={(event) => setPatternParams((prev) => ({ ...prev, shape: Number(event.target.value) }))}
                  className="rounded-lg border border-white/15 bg-white/[0.05] px-3 py-2 text-sm text-bone outline-none focus:border-[#8f7bff]"
                  aria-label="Pattern shape"
                >
                  {PATTERN_SHAPES.map((label, index) => (
                    <option key={label} value={index} className="bg-[#16161d]">
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={surpriseMe}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#8f7bff]/60 px-4 py-2.5 font-mono text-[10px] uppercase tracking-[0.16em] text-bone transition-colors hover:bg-[#8f7bff]/15"
                >
                  <Shuffle size={14} aria-hidden="true" />
                  Surprise me
                </button>
              </div>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={() => void addPatternToLayer()}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/[0.04] px-4 py-3 font-mono text-[10px] uppercase tracking-[0.16em] text-bone transition-colors hover:border-[#8f7bff] hover:bg-[#8f7bff]/10"
              >
                <Sparkles size={14} aria-hidden="true" />
                Add pattern to layer, then draw over it
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2" role="group" aria-label="Drawing tools">
              {DRAW_TOOLS.map((item) => {
                const Icon = item.icon;
                const active = tool === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setTool(item.id);
                      setPanMode(false);
                    }}
                    className={`inline-flex items-center justify-center gap-2 rounded-lg border px-3 py-2.5 font-mono text-[10px] uppercase tracking-[0.12em] transition-all ${
                      active
                        ? "border-[#8f7bff] bg-[#8f7bff] text-[#0b0b0c]"
                        : "border-white/15 text-bone-dim hover:border-[#8f7bff]/60 hover:text-bone"
                    }`}
                  >
                    <Icon size={14} aria-hidden="true" />
                    {item.label}
                  </button>
                );
              })}
              <button
                type="button"
                aria-pressed={tool === "texture"}
                onClick={() => {
                  setTool("texture");
                  setPanMode(false);
                }}
                className={`inline-flex items-center justify-center gap-2 rounded-lg border px-3 py-2.5 font-mono text-[10px] uppercase tracking-[0.12em] transition-all ${
                  tool === "texture"
                    ? "border-[#8f7bff] bg-[#8f7bff] text-[#0b0b0c]"
                    : "border-white/15 text-bone-dim hover:border-[#8f7bff]/60 hover:text-bone"
                }`}
              >
                <Sparkles size={14} aria-hidden="true" />
                Texture
              </button>
            </div>

            {tool === "texture" ? (
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Texture types">
                <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-bone-faint">Texture</span>
                {TEXTURES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={texture === item.id}
                    onClick={() => setTexture(item.id)}
                    className={`rounded-full border px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.12em] transition-colors ${
                      texture === item.id
                        ? "border-[#8f7bff] bg-[#8f7bff]/20 text-bone"
                        : "border-white/15 text-bone-dim hover:text-bone"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            ) : null}

            <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
              <label className="grid grid-cols-[6.5rem_1fr] items-center gap-3 text-xs text-bone-dim">
                <span className="font-mono text-[10px] uppercase tracking-[0.14em]">Colour</span>
                <span className="flex items-center gap-2">
                  <input
                    type="color"
                    value={tool === "eraser" ? "#ffffff" : colour}
                    onChange={(event) => {
                      setColour(event.target.value);
                      if (tool === "eraser") setTool("brush");
                    }}
                    className="h-8 w-10 cursor-pointer rounded border border-white/20 bg-transparent p-0"
                    aria-label="Choose drawing colour"
                  />
                  <span className="flex flex-wrap items-center gap-1.5">
                    {SWATCHES.map((swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        aria-label={`Use colour ${swatch}`}
                        title={swatch}
                        onClick={() => {
                          setColour(swatch);
                          if (tool === "eraser") setTool("brush");
                        }}
                        className={`h-5 w-5 rounded-full border transition-transform hover:scale-110 ${
                          colour.toLowerCase() === swatch ? "border-[#d8f26b] ring-1 ring-[#d8f26b]" : "border-white/30"
                        }`}
                        style={{ backgroundColor: swatch }}
                      />
                    ))}
                  </span>
                </span>
              </label>
              <label className="grid grid-cols-[6.5rem_1fr] items-center gap-3 text-xs text-bone-dim">
                <span className="font-mono text-[10px] uppercase tracking-[0.14em]">Size</span>
                <span className="flex items-center gap-3">
                  <input
                    type="range"
                    min={2}
                    max={80}
                    value={size}
                    onChange={(event) => setSize(Number(event.target.value))}
                    className="h-1.5 w-full accent-[#8f7bff]"
                    aria-label="Brush size"
                  />
                  <span className="w-7 text-right font-mono text-[10px] text-bone-dim">{size}</span>
                </span>
              </label>
              <label className="grid grid-cols-[6.5rem_1fr] items-center gap-3 text-xs text-bone-dim">
                <span className="font-mono text-[10px] uppercase tracking-[0.14em]">Opacity</span>
                <span className="flex items-center gap-3">
                  <input
                    type="range"
                    min={5}
                    max={100}
                    value={opacity}
                    onChange={(event) => setOpacity(Number(event.target.value))}
                    disabled={tool === "eraser"}
                    className="h-1.5 w-full accent-[#8f7bff] disabled:opacity-40"
                    aria-label="Brush opacity"
                  />
                  <span className="w-9 text-right font-mono text-[10px] text-bone-dim">{opacity}%</span>
                </span>
              </label>
              <label className="grid grid-cols-[6.5rem_1fr] items-center gap-3 text-xs text-bone-dim">
                <span className="font-mono text-[10px] uppercase tracking-[0.14em]">Mirror</span>
                <span className="flex items-center gap-3">
                  <input
                    type="range"
                    min={1}
                    max={12}
                    value={mirror}
                    onChange={(event) => setMirror(Number(event.target.value))}
                    className="h-1.5 w-full accent-[#8f7bff]"
                    aria-label="Rotational mirror symmetry"
                  />
                  <span className="w-7 text-right font-mono text-[10px] text-bone-dim">{mirror}</span>
                </span>
              </label>
              <div className="flex items-end justify-end gap-2">
                <button
                  type="button"
                  onClick={undo}
                  disabled={!canUndo}
                  aria-label="Undo"
                  title="Undo"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-white/15 text-bone-dim transition-colors hover:border-white/40 hover:text-bone disabled:opacity-30"
                >
                  <Undo2 size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={redo}
                  disabled={!canRedo}
                  aria-label="Redo"
                  title="Redo"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-white/15 text-bone-dim transition-colors hover:border-white/40 hover:text-bone disabled:opacity-30"
                >
                  <Redo2 size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={clearCurrent}
                  disabled={history.present.length === 0}
                  className="inline-flex h-10 items-center gap-2 rounded-lg border border-white/15 px-3 font-mono text-[10px] uppercase tracking-[0.12em] text-bone-dim transition-colors hover:border-white/40 hover:text-bone disabled:opacity-30"
                >
                  <Trash2 size={14} aria-hidden="true" />
                  Clear
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/10 pt-4">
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
            className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.12em] text-bone-dim transition-colors hover:border-white/40 hover:text-bone"
          >
            <Upload size={13} aria-hidden="true" />
            Upload image
          </button>
          <button
            type="button"
            onClick={downloadLayer}
            className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.12em] text-bone-dim transition-colors hover:border-white/40 hover:text-bone"
          >
            <Download size={13} aria-hidden="true" />
            Download layer
          </button>
          <p className="ml-auto font-mono text-[9px] uppercase tracking-[0.14em] text-bone-faint">
            {mode === "patterns" ? "Pattern preview" : `${history.present.length} marks`}
          </p>
        </div>
        {uploadError ? <p className="mt-3 text-xs text-[#f0b7a6]">{uploadError}</p> : null}
      </div>
    </div>
  );
});
