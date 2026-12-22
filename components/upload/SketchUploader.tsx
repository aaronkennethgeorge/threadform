"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState, type DragEvent, type FormEvent } from "react";
import { ArrowUpRight, FileImage, ImageUp, Trash2, Upload } from "lucide-react";
import { CategorySelector } from "@/components/upload/CategorySelector";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Loader";
import { isBackendConfigured, uploadSketch } from "@/lib/api";
import { CATEGORY_LABEL, UPLOAD_ACCEPT_ATTRIBUTE, UPLOAD_ACCEPTED_TYPES, UPLOAD_MAX_BYTES } from "@/lib/constants";
import type { SketchCategory, SketchSubmissionResult } from "@/lib/types";

type SubmitState = "idle" | "submitting" | "success" | "error";

function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isAcceptedType(type: string): boolean {
  return (UPLOAD_ACCEPTED_TYPES as readonly string[]).includes(type);
}

const DESCRIPTION_MAX = 280;

/**
 * Sketch upload interface.
 *
 * The UI only validates and previews locally. On submit it calls
 * `uploadSketch()` from lib/api.ts, which is a mock until a backend URL is
 * configured. The UI never talks to the network directly, so swapping the
 * mock for the real API needs no change in this component.
 */
export function SketchUploader() {
  const inputId = useId();
  const descriptionId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [category, setCategory] = useState<SketchCategory | "">("");
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [contributorName, setContributorName] = useState("");
  const [description, setDescription] = useState("");
  const [dragActive, setDragActive] = useState(false);
  const [status, setStatus] = useState<SubmitState>("idle");
  const [result, setResult] = useState<SketchSubmissionResult | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const backendConnected = isBackendConfigured;

  // Local preview. The object URL is revoked when the file changes or unmounts.
  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const acceptFile = useCallback(
    (candidate: File | undefined | null) => {
      if (!candidate) return;
      if (!isAcceptedType(candidate.type)) {
        setFileError("That file type is not supported. Use a PNG, JPG or WEBP image.");
        return;
      }
      if (candidate.size > UPLOAD_MAX_BYTES) {
        setFileError("That image is larger than 5 MB. Choose a smaller file.");
        return;
      }
      setFileError(null);
      setSubmitError(null);
      setFile(candidate);
      if (status === "success" || status === "error") {
        setStatus("idle");
        setResult(null);
      }
    },
    [status],
  );

  const openPicker = useCallback(() => inputRef.current?.click(), []);

  const clearFile = useCallback(() => {
    setFile(null);
    setFileError(null);
    if (inputRef.current) inputRef.current.value = "";
  }, []);

  const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(true);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    setDragActive(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    const dropped = event.dataTransfer?.files?.[0];
    acceptFile(dropped);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    let valid = true;

    if (!file) {
      setFileError("Add a sketch image before submitting.");
      valid = false;
    }
    if (!category) {
      setCategoryError("Choose a category for the sketch.");
      valid = false;
    } else {
      setCategoryError(null);
    }
    if (!valid || !file || !category) return;

    setStatus("submitting");
    setSubmitError(null);
    setResult(null);

    try {
      const submission = await uploadSketch({
        file,
        category,
        title: title.trim() || undefined,
        description: description.trim() || undefined,
        contributorName: contributorName.trim() || undefined,
      });
      setResult(submission);
      setStatus("success");
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "The submission failed. Try again.");
      setStatus("error");
    }
  };

  const resetAll = () => {
    setFile(null);
    setPreviewUrl(null);
    setFileError(null);
    setCategory("");
    setCategoryError(null);
    setTitle("");
    setContributorName("");
    setDescription("");
    setResult(null);
    setSubmitError(null);
    setStatus("idle");
    if (inputRef.current) inputRef.current.value = "";
  };

  /* ------------------------------ Success view ----------------------------- */

  if (status === "success" && result) {
    return (
      <div className="border border-citron/40 bg-citron/[0.04] p-6 md:p-10" role="status">
        <p className="eyebrow text-citron">{result.persisted ? "Stored on the server" : "Preview result · not saved"}</p>
        <h2 className="display mt-4 max-w-2xl text-4xl text-bone md:text-5xl">
          {result.persisted ? (
            <>
              Sketch received{" "}
              <span className="italic text-bone-dim">{result.mock ? "in mock mode." : "and queued for analysis."}</span>
            </>
          ) : (
            <>
              Sketch received <span className="italic text-bone-dim">in mock mode.</span>
            </>
          )}
        </h2>
        <p className="mt-5 max-w-2xl text-base leading-relaxed text-bone-dim">{result.notice}</p>

        <div className="mt-9 grid gap-8 border-t border-line pt-8 sm:grid-cols-[auto_1fr] sm:gap-10">
          {previewUrl ? (
            <div className="w-40 bg-paper p-2">
              {/* Blob preview from the visitor's own file; next/image cannot optimise blob URLs. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={previewUrl}
                alt={`Preview of ${result.sketch.title}`}
                className="aspect-[3/4] w-full object-cover"
              />
            </div>
          ) : null}

          <div>
            <dl className="grid gap-6 sm:grid-cols-3">
              <div>
                <dt className="eyebrow text-bone-faint">Sketch</dt>
                <dd className="mt-2 text-sm text-bone">{result.sketch.title}</dd>
              </div>
              <div>
                <dt className="eyebrow text-bone-faint">Category</dt>
                <dd className="mt-2 text-sm text-bone">{CATEGORY_LABEL[result.sketch.category]}</dd>
              </div>
              <div>
                <dt className="eyebrow text-bone-faint">{result.persisted ? "Analysis job" : "Mock job"}</dt>
                <dd className="mt-2 break-all font-mono text-xs text-bone">{result.job.id}</dd>
                <dd className="mt-1 font-mono text-[10px] uppercase tracking-[0.14em] text-bone-faint">
                  {result.job.status} · {result.job.progress}% ·{" "}
                  {result.persisted
                    ? result.job.mode === "mock"
                      ? "mock pipeline"
                      : "vision analysis queued"
                    : "nothing running"}
                </dd>
              </div>
            </dl>

            <div className="mt-7">
              <div
                className="h-1 w-full bg-bone/10"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={result.job.progress}
                aria-label="Analysis job progress"
              >
                <div className="h-full bg-citron" style={{ width: `${result.job.progress}%` }} />
              </div>
              <p className="mt-2 text-xs leading-relaxed text-bone-faint">
                {result.persisted ? (
                  <>
                    This sketch is now in the gallery and can be chosen in the studio fusion panel. Its vision reading is
                    tracked by job id via <code className="font-mono text-[11px] text-bone-dim">getGenerationStatus()</code>.{" "}
                    {result.job.mode === "mock"
                      ? "Backend mock mode: the reading is a local heuristic, not AI."
                      : "Live mode: the reading is produced by the configured AI provider."}
                  </>
                ) : (
                  <>
                    A connected backend would return a stored sketch and job id here, and the studio would show its
                    progress from <code className="font-mono text-[11px] text-bone-dim">getGenerationStatus()</code>. No job
                    is running in this frontend-only prototype.
                  </>
                )}
              </p>
            </div>
          </div>
        </div>

        <div className="mt-9 flex flex-col gap-3 border-t border-line pt-8 sm:flex-row">
          <Button type="button" variant="primary" size="md" onClick={resetAll}>
            Submit another sketch
          </Button>
          <Link href="/studio" className={buttonClasses("secondary", "md")}>
            <span>Open the sketch studio</span>
            <ArrowUpRight size={14} aria-hidden="true" />
          </Link>
        </div>
      </div>
    );
  }

  /* --------------------------------- Form --------------------------------- */

  return (
    <form noValidate onSubmit={handleSubmit} className="grid gap-12 lg:grid-cols-12 lg:gap-14">
      {/* Left: the image and its story */}
      <div className="lg:col-span-7">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="font-serif text-2xl text-bone">The sketch</h2>
          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-bone-faint">PNG · JPG · WEBP · max 5 MB</p>
        </div>

        <div
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`mt-5 border border-dashed p-4 transition-colors sm:p-6 ${
            dragActive ? "border-citron bg-citron/[0.05]" : "border-bone/25 bg-ink-soft"
          }`}
        >
          <input
            ref={inputRef}
            id={inputId}
            type="file"
            accept={UPLOAD_ACCEPT_ATTRIBUTE}
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => acceptFile(event.target.files?.[0])}
          />

          {!previewUrl ? (
            <button
              type="button"
              onClick={openPicker}
              className="flex w-full flex-col items-center justify-center gap-5 px-4 py-14 text-center transition-colors hover:bg-bone/[0.02] sm:py-20"
            >
              <span
                aria-hidden="true"
                className="flex h-14 w-14 items-center justify-center rounded-full border border-bone/20 text-bone"
              >
                <ImageUp size={22} />
              </span>
              <span className="display text-3xl text-bone">Drop your sketch here</span>
              <span className="max-w-xs text-sm leading-relaxed text-bone-dim">
                or click to choose a PNG, JPG or WEBP file from your device
              </span>
            </button>
          ) : (
            <div className="grid gap-6 sm:grid-cols-[minmax(0,1fr)_210px] sm:items-start">
              <div className="flex items-center justify-center bg-paper p-3">
                {/* Blob preview from the visitor's own file; next/image cannot optimise blob URLs. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={previewUrl}
                  alt={`Preview of ${file?.name ?? "the selected sketch"}`}
                  className="max-h-[440px] w-auto max-w-full object-contain"
                />
              </div>

              <div className="sm:pt-1">
                <p className="break-words text-sm text-bone">{file?.name}</p>
                <p className="mt-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-bone-faint">
                  {formatBytes(file?.size)} · {file?.type.replace("image/", "").toUpperCase()}
                </p>
                <div className="mt-6 flex flex-col items-stretch gap-2">
                  <Button type="button" variant="secondary" size="sm" onClick={openPicker} iconAfter={<FileImage size={13} />}>
                    Replace image
                  </Button>
                  <button
                    type="button"
                    onClick={clearFile}
                    className="inline-flex items-center justify-center gap-2 py-3 font-mono text-[10px] uppercase tracking-[0.16em] text-bone-dim underline decoration-bone/30 underline-offset-4 transition-colors hover:text-bone"
                  >
                    <Trash2 size={13} aria-hidden="true" />
                    Remove image
                  </button>
                </div>
                <p className="mt-5 text-xs leading-relaxed text-bone-faint">
                  {backendConnected
                    ? "This preview stays in your browser. The image is sent to the THREADFORM service only when you press submit. You can also drop a new file on this area to replace it."
                    : "This preview stays in your browser. The image is not uploaded anywhere. You can also drop a new file on this area to replace it."}
                </p>
              </div>
            </div>
          )}
        </div>

        {fileError ? (
          <Notice tone="error" className="mt-4">
            {fileError}
          </Notice>
        ) : null}

        <p className="mt-3 text-xs leading-relaxed text-bone-faint">
          If your drawing is a photograph, keep the whole page in frame and the lines easy to see. Plain backgrounds
          help the future vision stage read the sketch.
        </p>

        <div className="mt-10 grid gap-8">
          <div>
            <label htmlFor="sketch-title" className="field-label">
              Title <span className="normal-case tracking-normal text-bone-faint">(optional)</span>
            </label>
            <input
              id="sketch-title"
              type="text"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={80}
              placeholder="e.g. Belted trench with a soft shoulder"
              className="field-input"
              autoComplete="off"
            />
          </div>

          <div>
            <div className="flex items-baseline justify-between gap-4">
              <label htmlFor={descriptionId} className="field-label">
                Description <span className="normal-case tracking-normal text-bone-faint">(optional)</span>
              </label>
              <span className="font-mono text-[10px] tabular-nums tracking-[0.12em] text-bone-faint">
                {description.length}/{DESCRIPTION_MAX}
              </span>
            </div>
            <textarea
              id={descriptionId}
              value={description}
              onChange={(event) => setDescription(event.target.value.slice(0, DESCRIPTION_MAX))}
              rows={4}
              placeholder="What were you thinking about? Fabric, mood, the person who wears it…"
              className="field-input resize-y"
            />
          </div>
        </div>
      </div>

      {/* Right: details and submit */}
      <div className="lg:col-span-5">
        <h2 className="font-serif text-2xl text-bone">The details</h2>

        <div className="mt-5 space-y-9">
          <CategorySelector
            value={category}
            onChange={(next) => {
              setCategory(next);
              setCategoryError(null);
            }}
            error={categoryError}
          />

          <div>
            <label htmlFor="contributor-name" className="field-label">
              Your name or handle <span className="normal-case tracking-normal text-bone-faint">(optional)</span>
            </label>
            <input
              id="contributor-name"
              type="text"
              value={contributorName}
              onChange={(event) => setContributorName(event.target.value)}
              maxLength={60}
              placeholder="e.g. Mara Lindqvist"
              className="field-input"
              autoComplete="name"
            />
          </div>

          <div className="border border-bone/15 p-5">
            <p className="eyebrow text-bone-dim">What happens when you press submit</p>
            <ul className="mt-4 space-y-3 text-sm leading-relaxed text-bone-dim">
              <li className="flex gap-3">
                <span aria-hidden="true" className="mt-2 h-1 w-1 shrink-0 bg-citron" />
                Your file is checked in the browser: type, size and preview.
              </li>
              {backendConnected ? (
                <>
                  <li className="flex gap-3">
                    <span aria-hidden="true" className="mt-2 h-1 w-1 shrink-0 bg-citron" />
                    The image is sent to the FastAPI backend, stored, and recorded as a sketch and a vision-analysis job.
                  </li>
                  <li className="flex gap-3">
                    <span aria-hidden="true" className="mt-2 h-1 w-1 shrink-0 bg-bone/40" />
                    No live AI calls are made when the backend runs in mock mode; mock results are labelled mock.
                  </li>
                </>
              ) : (
                <>
                  <li className="flex gap-3">
                    <span aria-hidden="true" className="mt-2 h-1 w-1 shrink-0 bg-citron" />
                    The page calls <code className="font-mono text-[12px] text-bone">uploadSketch()</code>, which is a mock
                    handler in this frontend-only prototype.
                  </li>
                  <li className="flex gap-3">
                    <span aria-hidden="true" className="mt-2 h-1 w-1 shrink-0 bg-bone/40" />
                    Nothing is sent, saved or analysed. No backend is connected on this site.
                  </li>
                </>
              )}
            </ul>
          </div>

          {submitError ? <Notice tone="error">{submitError}</Notice> : null}

          <div>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="w-full"
              disabled={status === "submitting"}
              iconAfter={status === "submitting" ? undefined : <Upload size={14} />}
            >
              {status === "submitting" ? (backendConnected ? "Submitting…" : "Submitting (mock)…") : "Submit sketch"}
            </Button>
            <p className="mt-4 text-xs leading-relaxed text-bone-faint">
              {backendConnected
                ? "Prototype: no account is needed. Uploads are validated again on the server: PNG, JPG or WEBP, up to 5 MB."
                : "Prototype only. No account is needed, and no sketch is stored anywhere."}
            </p>
          </div>
        </div>
      </div>
    </form>
  );
}
