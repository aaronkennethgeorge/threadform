"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, Download, Eye, Loader2, RefreshCw, Sparkles, X } from "lucide-react";
import { ApiError, fetchWithTimeoutResponse, getGallery } from "@/lib/api";
import { SafeImage } from "@/components/ui/SafeImage";
import { logSafe } from "@/lib/resilience";
import type { GalleryArtwork } from "@/lib/types";

function errorText(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return fallback;
}

function formatBytes(bytes: number): string {
  if (!bytes) return "PNG";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

async function downloadImage(url: string, filename: string) {
  const response = await fetchWithTimeoutResponse(url, 25000);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(objectUrl);
}

export function CollabGallery() {
  const [items, setItems] = useState<GalleryArtwork[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<GalleryArtwork | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const hasLoadedRef = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await getGallery();
      hasLoadedRef.current = true;
      setItems(next);
    } catch (err) {
      const message = errorText(err, "The gallery could not be loaded.");
      // Keep the last loaded artwork on screen during a temporary outage.
      setError(hasLoadedRef.current ? `${message} Showing the last loaded artwork.` : message);
      logSafe("gallery.load_failed", { status: err instanceof ApiError ? err.status : 0 });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!selected) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelected(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected]);

  const download = async (url: string, filename: string) => {
    setDownloadError(null);
    try {
      await downloadImage(url, filename);
    } catch {
      setDownloadError("Direct download was blocked. Open the image in a new tab instead.");
    }
  };

  return (
    <section className="mx-auto max-w-[1600px] px-5 pb-24 pt-28 md:px-8 md:pt-36">
      <div className="flex flex-col gap-6 border-b border-white/10 pb-8 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-[#c4b5fd]">Gallery · completed artwork</p>
          <h1 className="display mt-4 text-[clamp(2.6rem,6vw,5.5rem)] text-bone">
            Textiles made <span className="italic text-bone-dim">together.</span>
          </h1>
          <p className="mt-4 max-w-2xl text-sm leading-relaxed text-bone-dim">
            Each piece began as many separate marks on one shared canvas. Gemini read the complete composition and
            Cloudflare FLUX turned it into finished 2D textile artwork.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.03] px-4 py-2.5 font-mono text-[10px] uppercase tracking-[0.14em] text-bone-dim transition-colors hover:border-white/40 hover:text-bone disabled:opacity-50"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} aria-hidden="true" />
            Refresh
          </button>
          <Link
            href="/studio/collab"
            className="inline-flex items-center gap-2 rounded-full bg-bone px-4 py-2.5 font-mono text-[10px] uppercase tracking-[0.14em] text-ink transition-colors hover:bg-citron"
          >
            Open shared canvas
            <ArrowUpRight size={13} aria-hidden="true" />
          </Link>
        </div>
      </div>

      {loading && items.length === 0 ? (
        <div className="flex min-h-[40vh] items-center justify-center gap-3 text-sm text-bone-dim">
          <Loader2 size={18} className="animate-spin" aria-hidden="true" />
          Loading completed artwork…
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="mt-10 rounded-2xl border border-[#e0856c]/45 bg-[#e0856c]/[0.08] p-6 text-sm leading-relaxed text-[#f6d3c8]">
          <p>{error}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="mt-4 rounded-full border border-white/20 px-4 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-bone"
          >
            Try again
          </button>
        </div>
      ) : null}
      {!loading && !error && items.length === 0 ? (
        <div className="mt-12 rounded-[28px] border border-dashed border-white/15 bg-white/[0.02] p-10 text-center">
          <Sparkles size={24} aria-hidden="true" className="mx-auto text-[#c4b5fd]" />
          <p className="mt-4 font-serif text-3xl text-bone">The first finished piece is waiting to be made.</p>
          <p className="mx-auto mt-3 max-w-lg text-sm leading-relaxed text-bone-dim">
            Start a shared canvas, invite artists and press BLEND ALL when the composition is ready.
          </p>
          <Link
            href="/studio/collab"
            className="mt-6 inline-flex items-center gap-2 rounded-full bg-bone px-5 py-3 font-mono text-[10px] uppercase tracking-[0.14em] text-ink transition-colors hover:bg-citron"
          >
            Start a canvas
            <ArrowUpRight size={13} aria-hidden="true" />
          </Link>
        </div>
      ) : null}
      {items.length > 0 ? (
        <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => (
            <article
              key={item.id}
              className="group overflow-hidden rounded-[26px] border border-white/10 bg-[#0f0f15] shadow-[0_24px_70px_rgba(0,0,0,0.35)] transition-colors hover:border-white/25"
            >
              <button
                type="button"
                onClick={() => {
                  setSelected(item);
                  setDownloadError(null);
                }}
                className="block w-full text-left"
                aria-label={`Inspect ${item.title}`}
              >
                <div className="relative aspect-[4/5] overflow-hidden bg-paper">
                  <SafeImage
                    src={item.artwork.url}
                    alt={item.title}
                    fallbackLabel="Artwork could not be loaded"
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.03]"
                  />
                  <span className="absolute left-3 top-3 rounded-full border border-white/25 bg-black/50 px-3 py-1 font-mono text-[9px] uppercase tracking-[0.14em] text-white backdrop-blur-sm">
                    Final textile artwork · v{item.version}
                  </span>
                </div>
              </button>
              <div className="p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="truncate font-serif text-2xl text-bone">{item.title}</h2>
                    <p className="mt-1 text-xs leading-relaxed text-bone-dim line-clamp-2">{item.brief || "Collaborative abstract textile artwork"}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelected(item);
                      setDownloadError(null);
                    }}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/15 text-bone-dim transition-colors hover:border-[#8f7bff] hover:text-bone"
                    aria-label={`Open ${item.title}`}
                  >
                    <Eye size={15} aria-hidden="true" />
                  </button>
                </div>
                <div className="mt-4 flex items-center justify-between gap-2 font-mono text-[9px] uppercase tracking-[0.12em] text-bone-faint">
                  <span>{item.contributionCount} layers · {item.participantCount} artists</span>
                  <button
                    type="button"
                    onClick={() => void download(item.artwork.url, `threadform-${item.id}-v${item.version}.png`)}
                    className="inline-flex items-center gap-1.5 text-bone-dim transition-colors hover:text-bone"
                  >
                    <Download size={12} aria-hidden="true" />
                    PNG
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : null}

      {selected ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${selected.title} — original canvas and final artwork`}
          className="fixed inset-0 z-[80] overflow-y-auto bg-black/85 p-4 backdrop-blur-md sm:p-8"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSelected(null);
          }}
        >
          <div className="mx-auto max-w-[1400px] rounded-[28px] border border-white/12 bg-[#0d0d12] p-5 shadow-[0_40px_120px_rgba(0,0,0,0.7)] sm:p-7">
            <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-5">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#c4b5fd]">From canvas to finished textile</p>
                <h2 className="mt-2 font-serif text-4xl text-bone">{selected.title}</h2>
                <p className="mt-2 max-w-2xl text-sm leading-relaxed text-bone-dim">
                  {selected.artwork.artDirection || selected.brief}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/15 text-bone transition-colors hover:border-white/50"
                aria-label="Close"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <div className="mt-6 grid gap-6 lg:grid-cols-2">
              <div>
                <div className="flex items-center justify-between gap-3 pb-3">
                  <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-bone-faint">Original combined canvas</p>
                  {selected.combinedCanvas ? (
                    <button
                      type="button"
                      onClick={() =>
                        void download(selected.combinedCanvas!.url, `threadform-${selected.id}-original-canvas.png`)
                      }
                      className="inline-flex items-center gap-2 rounded-full border border-white/15 px-3 py-2 font-mono text-[9px] uppercase tracking-[0.12em] text-bone-dim hover:border-white/40 hover:text-bone"
                    >
                      <Download size={12} aria-hidden="true" />
                      Download original
                    </button>
                  ) : null}
                </div>
                <div className="overflow-hidden rounded-[22px] border border-white/10 bg-paper">
                  {selected.combinedCanvas ? (
                    <SafeImage
                      src={selected.combinedCanvas.url}
                      alt={`Original combined canvas for ${selected.title}`}
                      fallbackLabel="Original canvas could not be loaded"
                      className="block aspect-[4/5] w-full object-contain"
                    />
                  ) : (
                    <div className="flex aspect-[4/5] items-center justify-center text-sm text-paper-dim">No saved combined canvas.</div>
                  )}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-3 pb-3">
                  <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#d8f26b]">Final AI-generated artwork</p>
                  <button
                    type="button"
                    onClick={() => void download(selected.artwork.url, `threadform-${selected.id}-final-v${selected.version}.png`)}
                    className="inline-flex items-center gap-2 rounded-full border border-[#d8f26b]/40 bg-[#d8f26b]/10 px-3 py-2 font-mono text-[9px] uppercase tracking-[0.12em] text-[#e7f6a6] hover:bg-[#d8f26b]/20"
                  >
                    <Download size={12} aria-hidden="true" />
                    Download PNG
                  </button>
                </div>
                <div className="overflow-hidden rounded-[22px] border border-white/10 bg-[#09090c] p-2">
                  <SafeImage
                    src={selected.artwork.url}
                    alt={`Final artwork for ${selected.title}`}
                    fallbackLabel="Final artwork could not be loaded"
                    className="block aspect-[4/5] w-full rounded-[16px] object-cover"
                  />
                </div>
                <div className="mt-3 flex flex-wrap gap-2 font-mono text-[9px] uppercase tracking-[0.12em] text-bone-faint">
                  <span className="rounded-full border border-white/10 px-3 py-1.5">{selected.artwork.width} × {selected.artwork.height} px</span>
                  <span className="rounded-full border border-white/10 px-3 py-1.5">PNG {formatBytes(selected.artwork.fileSize)}</span>
                  {selected.artwork.model ? <span className="rounded-full border border-white/10 px-3 py-1.5">{selected.artwork.model}</span> : null}
                </div>
              </div>
            </div>

            {downloadError ? <p className="mt-4 text-xs text-[#f0b7a6]" role="status">{downloadError}</p> : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
