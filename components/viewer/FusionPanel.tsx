"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Check, CircleAlert, Loader2, Shuffle, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Loader";
import { SafeImage } from "@/components/ui/SafeImage";
import { backoffDelay, isProbablyOffline, logSafe } from "@/lib/resilience";
import {
  ApiError,
  getBackendMeta,
  getGenerationStatus,
  isBackendConfigured,
  startFusion,
} from "@/lib/api";
import type { BackendMeta, GenerationJob, Sketch } from "@/lib/types";

const STAGES: { id: string; label: string; detail: string }[] = [
  { id: "queued", label: "Queued", detail: "Job saved; waiting for a worker." },
  { id: "analysing", label: "Analysing sketches", detail: "The vision engine reads each drawing." },
  { id: "designing", label: "Designing", detail: "The reasoning agent combines ideas into a blueprint." },
  { id: "generating_artwork", label: "Generating artwork", detail: "Flat textures for front, back, sleeves and trim." },
  { id: "processing_3d", label: "Processing 3D", detail: "Blender applies artwork to the UV-mapped template." },
  { id: "uploading", label: "Uploading", detail: "Model, preview, artwork and garment record are saved." },
  { id: "completed", label: "Completed", detail: "Ready in the design library." },
];
const STAGE_ORDER = STAGES.map((stage) => stage.id);
const POLL_MS = 1500;

function isFinal(status: GenerationJob["status"]): boolean {
  return status === "completed" || status === "failed";
}

function statusLabel(status: GenerationJob["status"]): string {
  return status.replace(/_/g, " ");
}

function stageIndex(id: string | null | undefined): number {
  return id ? STAGE_ORDER.indexOf(id) : -1;
}

function pickRandom(ids: string[], count: number): string[] {
  const pool = [...ids];
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const keep = pool[i] as string;
    pool[i] = pool[j] as string;
    pool[j] = keep;
  }
  return pool.slice(0, Math.min(count, pool.length));
}

interface FusionPanelProps {
  sketches: Sketch[];
}

/**
 * Fusion studio: pick 3–5 sketches (or shuffle), start a backend generation
 * job, watch each pipeline stage and open the finished garment.
 *
 * Without `NEXT_PUBLIC_API_BASE_URL` this panel is disabled and says so: the
 * frontend-only prototype never pretends to generate a garment.
 */
export function FusionPanel({ sketches }: FusionPanelProps) {
  const backendConnected = isBackendConfigured;
  const [meta, setMeta] = useState<BackendMeta | null>(null);
  const [metaChecked, setMetaChecked] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [job, setJob] = useState<GenerationJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pollNonce, setPollNonce] = useState(0);
  const [pollStalled, setPollStalled] = useState(false);
  const startLockRef = useRef(false);

  const minCount = meta?.limits.minSketchesPerFusion ?? 3;
  const maxCount = meta?.limits.maxSketchesPerFusion ?? 5;

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const running = job !== null && !isFinal(job.status) && !pollStalled;

  // Default choice: three random sketches, once the list is available.
  useEffect(() => {
    if (sketches.length === 0) return;
    setSelected((prev) => (prev.length > 0 ? prev : pickRandom(sketches.map((s) => s.id), Math.min(3, sketches.length))));
  }, [sketches]);

  // Backend mode and limits (live AI or mock pipeline).
  useEffect(() => {
    if (!backendConnected) {
      setMetaChecked(true);
      return;
    }
    let active = true;
    getBackendMeta().then((result) => {
      if (!active) return;
      setMeta(result);
      setMetaChecked(true);
      if (result) {
        setSelected((prev) => prev.slice(0, result.limits.maxSketchesPerFusion));
      }
    });
    return () => {
      active = false;
    };
  }, [backendConnected]);

  // Poll the job until it completes or fails. Repeated failures stop the
  // spinner and offer a manual retry instead of polling forever.
  useEffect(() => {
    if (!job || isFinal(job.status)) return;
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
        schedule(POLL_MS);
      } catch (err) {
        if (cancelled) return;
        failures += 1;
        if (failures >= 4) {
          setPollStalled(true);
          setError(
            "Lost contact with the backend while checking job progress. The job may still be running. Press Retry progress to check again.",
          );
          logSafe("fusion.poll_stalled", { status: err instanceof ApiError ? err.status : 0 });
          return;
        }
        schedule(backoffDelay(failures, POLL_MS, 6000));
      }
    }

    schedule(POLL_MS);
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [job?.id, job?.status, pollNonce]);

  const toggleSketch = useCallback(
    (id: string) => {
      setError(null);
      if (selected.includes(id)) {
        setSelected(selected.filter((item) => item !== id));
        return;
      }
      if (selected.length >= maxCount) {
        setError(`Choose at most ${maxCount} sketches for one fusion.`);
        return;
      }
      setSelected([...selected, id]);
    },
    [selected, maxCount],
  );

  const shuffle = useCallback(() => {
    setError(null);
    const count = Math.min(sketches.length, minCount + Math.floor(Math.random() * (maxCount - minCount + 1)));
    setSelected(pickRandom(sketches.map((s) => s.id), count));
  }, [sketches, minCount, maxCount]);

  const handleStart = async () => {
    if (!backendConnected || running || busy || startLockRef.current) return;
    if (selected.length < minCount || selected.length > maxCount) {
      setError(`Choose between ${minCount} and ${maxCount} sketches to fuse.`);
      return;
    }
    if (isProbablyOffline()) {
      setError("You are offline. Reconnect before starting a generation. Nothing was sent.");
      return;
    }
    startLockRef.current = true;
    setBusy(true);
    setError(null);
    setJob(null);
    setPollStalled(false);
    try {
      const created = await startFusion({ sketchIds: selected, prompt: prompt.trim() || undefined });
      setJob(created);
    } catch (err) {
      logSafe("fusion.start_failed", {
        status: err instanceof ApiError ? err.status : 0,
        code: err instanceof ApiError ? err.code : "unknown",
      });
      setError(
        err instanceof ApiError
          ? err.message
          : "The generation could not be started. Check that the backend is running and try again.",
      );
    } finally {
      startLockRef.current = false;
      setBusy(false);
    }
  };

  const jobMode = job?.mode ?? meta?.ai.mode ?? null;
  const activeIndex = job
    ? job.status === "failed"
      ? Math.max(0, stageIndex(job.stage))
      : stageIndex(job.stage ?? job.status)
    : -1;
  const failedIndex = job?.status === "failed" ? Math.max(0, stageIndex(job.stage)) : -1;
  const progress = Math.max(0, Math.min(100, job?.progress ?? 0));

  return (
    <section id="fusion" aria-labelledby="fusion-heading" className="mt-10 scroll-mt-24 border border-line bg-ink-soft p-6 md:p-8">
      <div className="grid gap-6 lg:grid-cols-12 lg:items-end">
        <div className="lg:col-span-8">
          <p className="eyebrow text-bone-dim">Fusion studio — combine sketches</p>
          <h2 id="fusion-heading" className="display mt-4 text-4xl text-bone md:text-5xl">
            Fuse sketches into a <span className="italic text-bone-dim">new garment.</span>
          </h2>
          <p className="mt-4 max-w-2xl text-sm leading-relaxed text-bone-dim">
            Choose {minCount} to {maxCount} sketches. The backend reads each drawing, designs one garment, paints its
            panel artwork, applies it to a UV-mapped template in Blender and adds the result to the design library. Each
            sketch keeps its contributor credit.
          </p>
        </div>
        <div className="lg:col-span-4 lg:justify-self-end">
          <span
            className={`inline-flex items-center gap-2 border px-3 py-2 font-mono text-[10px] uppercase tracking-[0.14em] ${
              !backendConnected ? "border-bone/20 text-bone-faint" : meta?.ai.live ? "border-citron/60 text-citron" : "border-bone/30 text-bone-dim"
            }`}
          >
            <span aria-hidden="true" className={`h-1.5 w-1.5 ${!backendConnected ? "bg-bone/30" : meta?.ai.live ? "bg-citron" : "bg-bone/50"}`} />
            {!backendConnected
              ? "Frontend only · no backend"
              : meta?.ai.live
                ? "Backend connected · live AI"
                : meta
                  ? "Backend connected · mock pipeline"
                  : "Backend connected"}
          </span>
        </div>
      </div>

      {!backendConnected ? (
        <Notice tone="accent" className="mt-6">
          <span className="text-bone">Generation is off in frontend-only mode.</span> Start the FastAPI service in{" "}
          <code className="font-mono text-[12px]">backend/</code> and set{" "}
          <code className="font-mono text-[12px]">NEXT_PUBLIC_API_BASE_URL</code> (for example{" "}
          <code className="font-mono text-[12px]">http://localhost:8000/api/v1</code>) to enable sketch fusion. No AI is
          called from this page.
        </Notice>
      ) : meta ? (
        <Notice tone={meta.ai.live ? "success" : "accent"} className="mt-6">
          {meta.ai.live ? (
            <>
              <span className="text-bone">Live AI mode.</span> Provider {meta.ai.provider} · text {meta.ai.textModel} ·
              image {meta.ai.imageModel}. Generation uses paid API calls and is limited to {meta.limits.maxFusionsPerHour} garments
              per hour and {meta.limits.maxActiveJobsPerUser} running job per visitor.
            </>
          ) : (
            <>
              <span className="text-bone">Mock pipeline.</span> The backend runs every stage locally without paid AI
              calls: readings and artwork come from deterministic rules and the result is labelled{" "}
              <span className="text-bone">mock</span>, never AI-generated. Blender still builds a real GLB.
            </>
          )}
        </Notice>
      ) : metaChecked ? (
        <Notice tone="error" className="mt-6">
          The backend did not answer <code className="font-mono text-[12px]">/meta</code>. Check that the API is
          running and that <code className="font-mono text-[12px]">CORS_ORIGINS</code> allows this site.
        </Notice>
      ) : null}

      <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
        <p className="eyebrow text-bone-faint">
          Select sketches · {selected.length} of {maxCount} chosen
        </p>
        <button
          type="button"
          onClick={shuffle}
          disabled={!backendConnected || running || sketches.length === 0}
          className="inline-flex items-center gap-2 border border-bone/20 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.16em] text-bone-dim transition-colors hover:border-bone/50 hover:text-bone disabled:pointer-events-none disabled:opacity-40"
        >
          <Shuffle size={13} aria-hidden="true" />
          Random selection
        </button>
      </div>

      <fieldset className="mt-4" disabled={!backendConnected || running || busy}>
        <legend className="sr-only">Choose {minCount} to {maxCount} sketches to fuse</legend>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
          {sketches.map((sketch) => {
            const checked = selectedSet.has(sketch.id);
            const full = !checked && selected.length >= maxCount;
            return (
              <li key={sketch.id}>
                <label
                  className={`group relative block cursor-pointer border transition-colors ${
                    checked ? "border-citron" : full ? "border-bone/10 opacity-50" : "border-bone/15 hover:border-bone/45"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleSketch(sketch.id)}
                    className="peer sr-only"
                  />
                  <span className="relative block aspect-[3/4] overflow-hidden bg-paper">
                    <SafeImage
                      src={sketch.imageUrl}
                      alt={`Sketch: ${sketch.title}`}
                      fallbackLabel="Sketch unavailable"
                      loading="lazy"
                      className="absolute inset-0 h-full w-full object-cover"
                    />
                    <span
                      aria-hidden="true"
                      className={`absolute right-2 top-2 flex h-6 w-6 items-center justify-center border ${
                        checked ? "border-citron bg-citron text-ink" : "border-bone/40 bg-ink/60 text-transparent"
                      }`}
                    >
                      <Check size={13} />
                    </span>
                  </span>
                  <span className="block p-2.5 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-citron">
                    <span className={`block truncate text-xs ${checked ? "text-bone" : "text-bone-dim"}`}>{sketch.title}</span>
                    <span className="mt-0.5 block truncate font-mono text-[9px] uppercase tracking-[0.12em] text-bone-faint">
                      {sketch.contributorName}
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>

      <div className="mt-6 grid gap-4 lg:grid-cols-12 lg:items-end">
        <div className="lg:col-span-8">
          <label htmlFor="fusion-prompt" className="field-label">
            Optional direction <span className="normal-case tracking-normal text-bone-faint">(sent to the reasoning step)</span>
          </label>
          <input
            id="fusion-prompt"
            type="text"
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            maxLength={600}
            disabled={!backendConnected || running || busy}
            placeholder="e.g. keep the structured shoulder, muted palette, large back print"
            className="field-input"
            autoComplete="off"
          />
        </div>
        <div className="lg:col-span-4">
          <Button
            type="button"
            variant="primary"
            size="md"
            className="w-full"
            onClick={handleStart}
            disabled={!backendConnected || running || busy || sketches.length < minCount}
            iconAfter={busy || running ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Sparkles size={14} aria-hidden="true" />}
          >
            {busy ? "Starting…" : running ? "Generating…" : "Start fusion"}
          </Button>
          <p className="mt-3 text-xs leading-relaxed text-bone-faint">
            {meta?.ai.live
              ? "Live mode: each artwork panel is a paid image-generation call."
              : "Mock mode: no paid API calls. Output stays labelled mock."}
          </p>
        </div>
      </div>

      {error ? (
        <div className="mt-5">
          <Notice tone="error">{error}</Notice>
          {pollStalled && job ? (
            <button
              type="button"
              onClick={() => {
                setPollStalled(false);
                setError(null);
                setPollNonce((value) => value + 1);
              }}
              className="mt-3 inline-flex items-center gap-2 border border-bone/25 px-4 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-bone transition-colors hover:border-bone"
            >
              <Loader2 size={12} aria-hidden="true" />
              Retry progress check
            </button>
          ) : null}
        </div>
      ) : null}

      {job ? (
        <div className="mt-8 border-t border-line pt-7" aria-live="polite">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <p className="eyebrow text-bone-dim">
              Job <span className="break-all font-mono text-[10px] normal-case tracking-normal text-bone-faint">{job.id}</span>
            </p>
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-bone-dim">
              {statusLabel(job.status)} · {progress}%
              {jobMode ? ` · ${jobMode === "live" ? "live AI" : "mock (no AI)"}` : ""}
            </p>
          </div>

          <div
            className="mt-4 h-1 w-full bg-bone/10"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
            aria-label="Generation progress"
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
                    {failed ? <X size={11} /> : done ? <Check size={11} /> : active ? <Loader2 size={11} className="animate-spin" /> : index + 1}
                  </span>
                  <span className="min-w-0">
                    <span className={`block text-xs ${done || active || failed ? "text-bone" : "text-bone-faint"}`}>{stage.label}</span>
                    <span className="mt-0.5 block text-[11px] leading-relaxed text-bone-faint">{stage.detail}</span>
                  </span>
                </li>
              );
            })}
          </ol>

          {job.status === "failed" ? (
            <Notice tone="error" className="mt-5">
              This job stopped at <span className="font-mono text-[12px]">{job.stage ?? "an unknown stage"}</span>. No
              garment was published for it. Fix the cause shown above, then start a new fusion.
            </Notice>
          ) : null}

          {job.status === "completed" && job.garmentId ? (
            <div className="mt-6 border border-citron/40 bg-citron/[0.04] p-5 md:p-6">
              <p className="eyebrow text-citron">
                {job.blueprint?.mode === "mock"
                  ? "Completed · mock pipeline (no AI)"
                  : job.artworkMode === "procedural"
                    ? "Completed · AI design · procedural artwork"
                    : "Completed · AI generated"}
              </p>
              <h3 className="display mt-2 text-3xl text-bone md:text-4xl">
                {job.blueprint?.garment_name ?? "New garment"} <span className="italic text-bone-dim">is in the studio.</span>
              </h3>
              {job.blueprint?.contributors?.length ? (
                <ul className="mt-4 space-y-1.5 text-sm leading-relaxed text-bone-dim">
                  {job.blueprint.contributors.map((contributor) => (
                    <li key={contributor.contributor_id}>
                      <span className="text-bone">{contributor.name}</span> — {contributor.attribution}
                    </li>
                  ))}
                </ul>
              ) : null}
              {job.blueprint?.mode !== "mock" && job.artworkMode === "procedural" ? (
                <p className="mt-3 text-xs leading-relaxed text-bone-dim">
                  Gemini read the sketches and designed this garment from your direction. The image model was unavailable,
                  so the panel artwork uses the local procedural fallback (no AI image generation). Blender built the 3D
                  preview from that artwork.
                </p>
              ) : null}
              {typeof job.estimatedCostUsd === "number" && job.estimatedCostUsd > 0 ? (
                <p className="mt-3 font-mono text-[10px] uppercase tracking-[0.14em] text-bone-faint">
                  Estimated AI cost for this job: ${job.estimatedCostUsd.toFixed(4)}
                </p>
              ) : null}
              <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center">
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  onClick={() => {
                    window.location.assign(`/studio?garment=${encodeURIComponent(job.garmentId ?? "")}#designs`);
                  }}
                  iconAfter={<ArrowUpRight size={14} aria-hidden="true" />}
                >
                  Open in the design library
                </Button>
                <p className="max-w-md text-xs leading-relaxed text-bone-faint">
                  The Blender preview is a template-based visual, not a manufacturing-ready garment. Its GLB is kept for
                  projection mapping.
                </p>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
