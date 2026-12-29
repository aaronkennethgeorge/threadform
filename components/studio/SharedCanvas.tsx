"use client";

import { useEffect, useRef } from "react";
import type { CollabBlendSettings, CollabContribution, CollabComposition } from "@/lib/types";

const CANVAS_WIDTH = 1200;
const CANVAS_HEIGHT = 1500;
const PAPER = "#efe9dc";

const BLEND_MODES: Record<string, GlobalCompositeOperation> = {
  normal: "source-over",
  multiply: "multiply",
  screen: "screen",
  overlay: "overlay",
  soft_light: "soft-light",
  hard_light: "hard-light",
  lighten: "lighten",
  darken: "darken",
};
const MODE_ORDER = ["normal", "multiply", "screen", "overlay", "soft_light", "hard_light", "lighten", "darken"];

function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

function drawWovenGround(ctx: CanvasRenderingContext2D) {
  ctx.save();
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
  const gradient = ctx.createLinearGradient(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
  gradient.addColorStop(0, "rgba(255,255,255,0.22)");
  gradient.addColorStop(0.5, "rgba(255,255,255,0)");
  gradient.addColorStop(1, "rgba(34,28,22,0.08)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
  ctx.lineWidth = 1;
  for (let x = 0; x < CANVAS_WIDTH; x += 6) {
    ctx.strokeStyle = "rgba(255,252,244,0.18)";
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, CANVAS_HEIGHT);
    ctx.stroke();
    ctx.strokeStyle = "rgba(40,34,28,0.035)";
    ctx.beginPath();
    ctx.moveTo(x + 2, 0);
    ctx.lineTo(x + 2, CANVAS_HEIGHT);
    ctx.stroke();
  }
  for (let y = 0; y < CANVAS_HEIGHT; y += 6) {
    ctx.strokeStyle = "rgba(255,252,244,0.16)";
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(CANVAS_WIDTH, y);
    ctx.stroke();
    ctx.strokeStyle = "rgba(34,28,22,0.03)";
    ctx.beginPath();
    ctx.moveTo(0, y + 2);
    ctx.lineTo(CANVAS_WIDTH, y + 2);
    ctx.stroke();
  }
  ctx.restore();
}

function buildLayer(
  image: HTMLImageElement,
  width: number,
  height: number,
  intensity: number,
): HTMLCanvasElement {
  const layer = document.createElement("canvas");
  layer.width = width;
  layer.height = height;
  const ctx = layer.getContext("2d");
  if (!ctx) return layer;
  const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight);
  const drawW = image.naturalWidth * scale;
  const drawH = image.naturalHeight * scale;
  ctx.filter = `saturate(${Math.min(1.45, 0.78 + intensity * 0.42)}) contrast(${Math.min(1.25, 0.9 + intensity * 0.2)})`;
  ctx.drawImage(image, (width - drawW) / 2, (height - drawH) / 2, drawW, drawH);
  return layer;
}

function drawContribution(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  index: number,
  total: number,
  settings: CollabBlendSettings,
  contribution: CollabContribution,
  echo: boolean,
) {
  const composition: CollabComposition = settings.composition;
  const compScale = { balanced: 1, layered: 1.08, bold: 1.25, airy: 0.86 }[composition] ?? 1;
  const seed = hashString(contribution.id);
  const angle = (((seed % 25) - 12) + (echo ? 18 : 0)) * (Math.PI / 180) * (echo ? -1 : 1);
  const maxW = CANVAS_WIDTH * 0.64 * compScale;
  const maxH = CANVAS_HEIGHT * 0.68 * compScale;
  const factor = Math.min(maxW / image.naturalWidth, maxH / image.naturalHeight) * (0.9 + (seed % 20) / 100);
  const w = Math.max(40, image.naturalWidth * factor);
  const h = Math.max(40, image.naturalHeight * factor);
  const layerCanvas = buildLayer(image, Math.round(w), Math.round(h), (contribution.intensity / 100) * (settings.intensity / 100));

  const globalOpacity = settings.opacity / 100;
  let alpha =
    globalOpacity *
    (contribution.opacity / 100) *
    (0.58 + 0.42 * (settings.intensity / 100));
  if (echo) alpha *= 0.46;

  const offsetScale = composition === "airy" ? 1.22 : 1;
  const columns = Math.max(2, Math.round(Math.sqrt(Math.max(1, total))));
  const gridX = ((index % columns) - (columns - 1) / 2) / Math.max(1, columns);
  const gridY = (Math.floor(index / columns) - Math.max(0, Math.floor((total - 1) / columns)) / 2) / Math.max(1, columns);
  const jitterX = (((seed >> 4) % 100) / 100 - 0.5) * 0.07 * CANVAS_WIDTH;
  const jitterY = (((seed >> 9) % 100) / 100 - 0.5) * 0.06 * CANVAS_HEIGHT;
  const cx = CANVAS_WIDTH / 2 + (gridX * 1.15) * CANVAS_WIDTH * offsetScale + jitterX;
  const cy = CANVAS_HEIGHT / 2 + (gridY * 1.05) * CANVAS_HEIGHT * offsetScale + jitterY;

  let mode = MODE_ORDER[(seed + index) % MODE_ORDER.length] ?? "normal";
  if (echo) mode = mode === "soft_light" ? "screen" : "soft_light";

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  if (echo) ctx.scale(-1, 1);
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.globalCompositeOperation = BLEND_MODES[mode] ?? "source-over";
  ctx.drawImage(layerCanvas, -w / 2, -h / 2, w, h);
  ctx.restore();
}

interface SharedCanvasProps {
  contributions: CollabContribution[];
  settings: CollabBlendSettings;
  className?: string;
  ariaLabel?: string;
}

/**
 * Live preview of the ONE shared canvas. This is a faithful layered composite
 * of every participant's contribution. Gemini transforms the complete combined
 * canvas into the final textile artwork after BLEND ALL.
 */
export function SharedCanvas({ contributions, settings, className, ariaLabel }: SharedCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    drawWovenGround(ctx);

    const load = async () => {
      const sorted = [...contributions].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const images = await Promise.all(sorted.map((item) => loadImage(item.imageUrl)));
      if (cancelled) return;
      ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
      drawWovenGround(ctx);
      images.forEach((image, index) => {
        if (!image) return;
        const item = sorted[index];
        if (!item) return;
        drawContribution(ctx, image, index, images.length, settings, item, false);
        if (settings.composition === "layered" && images.length <= 12) {
          drawContribution(ctx, image, index, images.length, settings, item, true);
        }
      });
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [contributions, settings]);

  return (
    <canvas
      ref={canvasRef}
      width={CANVAS_WIDTH}
      height={CANVAS_HEIGHT}
      role="img"
      aria-label={ariaLabel ?? "Live shared canvas combining all participant contributions"}
      className={className ?? "block aspect-[4/5] w-full"}
    />
  );
}
