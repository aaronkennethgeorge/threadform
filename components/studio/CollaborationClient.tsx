"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  CircleAlert,
  Copy,
  Download,
  Eye,
  Link2,
  Loader2,
  Maximize2,
  Monitor,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Star,
  Users,
  X,
} from "lucide-react";
import { CollabCanvas, type CollabCanvasHandle, type CollabDraftState } from "@/components/studio/CollabCanvas";
import { SharedCanvas } from "@/components/studio/SharedCanvas";
import { Notice } from "@/components/ui/Loader";
import { SafeImage } from "@/components/ui/SafeImage";
import {
  ApiError,
  addCollabContribution,
  blendCollabSession,
  createCollabSession,
  fetchWithTimeoutResponse,
  getCollabSession,
  getCollabSessionPreview,
  joinCollabSession,
  removeCollabContribution,
  setCollabFavouriteVariation,
  updateCollabSettings,
} from "@/lib/api";
import { backoffDelay, isProbablyOffline, logSafe } from "@/lib/resilience";
import type {
  CollabBlendSettings,
  CollabComposition,
  CollabContribution,
  CollabSession,
  CollabSessionPreview,
  CollabSettingsUpdate,
} from "@/lib/types";

const BLEND_STAGES: Record<string, string> = {
  reading: "Warming up the generation…",
  combining: "Combining everyone's drawings into ONE unified artwork…",
  harmonising: "Gemini is reading the combined artwork and planning the variations…",
  generating: "Generating your distinct artistic variations from the combined canvas…",
  finishing: "Preparing the high-resolution print files…",
};

const VARIATION_OPTIONS = [2, 3, 4] as const;

const PATTERN_STYLES: { id: string; label: string }[] = [
  { id: "abstract-geometric", label: "Abstract geometric" },
  { id: "organic-flowing", label: "Organic flowing" },
  { id: "experimental-mixed-media", label: "Experimental mixed-media" },
  { id: "layered-textile", label: "Layered textile-inspired" },
  { id: "asymmetric", label: "Asymmetric compositions" },
  { id: "bold-editorial", label: "Bold editorial" },
  { id: "surreal", label: "Surreal artistic" },
  { id: "minimalist", label: "Minimalist" },
];

function patternStyleLabel(styleId: string | undefined): string {
  return PATTERN_STYLES.find((style) => style.id === styleId)?.label ?? "Abstract geometric";
}

const COMPOSITIONS: { id: CollabComposition; label: string; detail: string }[] = [
  { id: "balanced", label: "Balanced", detail: "Clean overlap" },
  { id: "layered", label: "Layered", detail: "Echoes + depth" },
  { id: "bold", label: "Bold", detail: "Larger shapes" },
  { id: "airy", label: "Airy", detail: "More breathing room" },
];

const BLEND_STAGE_ORDER = ["reading", "combining", "harmonising", "generating", "finishing"];

function errorText(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return fallback;
}

function formatBytes(bytes: number): string {
  if (!bytes) return "";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function stageProgress(stage: string | null): number {
  const index = BLEND_STAGE_ORDER.indexOf(stage ?? "reading");
  return Math.min(96, 12 + Math.max(0, index) * 21);
}

function isQuotaError(code?: string | null, message?: string | null): boolean {
  const codeText = (code || "").toLowerCase();
  if (codeText.includes("quota") || codeText.includes("rate_limit")) return true;
  return /(429|quota|resource_exhausted|limit: 0|allowance|rate limit)/i.test(message || "");
}

interface ArtworkPreviewState {
  url: string;
  title: string;
  version: number;
}

interface CollaborationClientProps {
  initialCode: string;
}

export function CollaborationClient({ initialCode }: CollaborationClientProps) {
  const router = useRouter();
  const canvasRef = useRef<CollabCanvasHandle>(null);
  const lightboxRef = useRef<HTMLDivElement>(null);
  const settingsTimerRef = useRef<number | null>(null);
  const settingsDirtyUntilRef = useRef(0);
  const blendRequestedRef = useRef(false);
  const wasBlendingRef = useRef(false);
  const addLayerLockRef = useRef(false);
  const blendLockRef = useRef(false);

  const [code, setCode] = useState(initialCode);
  const [reloadKey, setReloadKey] = useState(0);
  const [pollNonce, setPollNonce] = useState(0);
  const [pollExpired, setPollExpired] = useState(false);
  const [draftState, setDraftState] = useState<CollabDraftState | null>(null);
  const [session, setSession] = useState<CollabSession | null>(null);
  const [preview, setPreview] = useState<CollabSessionPreview | null>(null);
  const [loading, setLoading] = useState(Boolean(initialCode));
  const [needJoin, setNeedJoin] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);

  const [variationCount, setVariationCount] = useState(2);
  const [patternStyle, setPatternStyle] = useState("abstract-geometric");
  const [favouriteBusy, setFavouriteBusy] = useState<string | null>(null);
  const optionsSyncedRef = useRef("");
  const [artistName, setArtistName] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [newBrief, setNewBrief] = useState("");
  const [joinCode, setJoinCode] = useState(initialCode);
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);

  const [layerNote, setLayerNote] = useState("");
  const [addingLayer, setAddingLayer] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [addSuccess, setAddSuccess] = useState(false);
  const [blendingLocal, setBlendingLocal] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [origin, setOrigin] = useState("");
  const [lightbox, setLightbox] = useState<ArtworkPreviewState | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [revealVersion, setRevealVersion] = useState(0);

  useEffect(() => {
    setOrigin(window.location.origin);
    try {
      const saved = window.localStorage.getItem("threadform-artist-name");
      if (saved) setArtistName(saved);
    } catch {
      // Storage may be unavailable.
    }
  }, []);

  useEffect(() => {
    setJoinCode(initialCode);
  }, [initialCode]);

  // Load the saved variation count and pattern style once per session.
  useEffect(() => {
    if (!session || optionsSyncedRef.current === session.code) return;
    optionsSyncedRef.current = session.code;
    if (session.variationCount >= 2 && session.variationCount <= 4) {
      setVariationCount(session.variationCount);
    }
    if (PATTERN_STYLES.some((style) => style.id === session.patternStyle)) {
      setPatternStyle(session.patternStyle);
    }
  }, [session]);

  // Enter an invited session or request a display name.
  useEffect(() => {
    if (!code) {
      setLoading(false);
      setSession(null);
      setNeedJoin(false);
      setNotFound(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setNotFound(false);
    setNeedJoin(false);
    setPollExpired(false);
    getCollabSession(code)
      .then((next) => {
        if (cancelled) return;
        setSession(next);
        setCode(next.code);
      })
      .catch(async (err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && (err.status === 403 || err.code === "not_a_participant")) {
          setNeedJoin(true);
          try {
            const info = await getCollabSessionPreview(code);
            if (!cancelled) setPreview(info);
          } catch {
            if (!cancelled) setPreview(null);
          }
        } else if (err instanceof ApiError && err.status === 404) {
          setNotFound(true);
        } else {
          setError(errorText(err, "The session could not be opened."));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [code, reloadKey]);

  // Poll the session for new layers, control changes, presence and blend status.
  // Failures use bounded exponential backoff and never replace the last known
  // session, so saved artwork and controls stay visible while offline.
  useEffect(() => {
    const sessionCode = session?.code;
    if (!sessionCode) return;
    let cancelled = false;
    let failures = 0;
    let timer: number | null = null;

    const schedule = (ms: number) => {
      if (cancelled) return;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => void tick(), ms);
    };

    const tick = async () => {
      if (cancelled) return;
      if (typeof document !== "undefined" && document.hidden) {
        schedule(5000);
        return;
      }
      if (isProbablyOffline()) {
        failures += 1;
        setPollError("You are offline. Your canvas work stays saved on this device. Reconnecting automatically…");
        schedule(backoffDelay(failures - 1, 5000, 30000));
        return;
      }
      try {
        const next = await getCollabSession(sessionCode);
        if (cancelled) return;
        failures = 0;
        setPollError(null);
        setPollExpired(false);
        setSession((prev) => {
          if (!prev || prev.code !== next.code) return next;
          if (Date.now() < settingsDirtyUntilRef.current) {
            return {
              ...next,
              blendSettings: prev.blendSettings,
              contributions: next.contributions.map((item) => {
                const local = prev.contributions.find((entry) => entry.id === item.id);
                return local ? { ...item, opacity: local.opacity, intensity: local.intensity } : item;
              }),
            };
          }
          return next;
        });
        schedule(1800);
      } catch (err) {
        if (cancelled) return;
        failures += 1;
        if (err instanceof ApiError && err.status === 404) {
          setPollError("This session no longer exists.");
          return;
        }
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          setPollExpired(true);
          setPollError(
            "Your access to this session expired. Rejoin to continue. The last saved canvas stays on screen.",
          );
          return;
        }
        logSafe("collab.poll_failed", {
          attempt: failures,
          status: err instanceof ApiError ? err.status : 0,
        });
        setPollError(
          "Connection interrupted. Showing the last saved canvas. Retrying automatically…",
        );
        schedule(backoffDelay(failures, 1800, 20000));
      }
    };

    void tick();
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [session?.code, pollNonce]);

  // When BLEND ALL completes, reveal the final artwork and bring it into view.
  useEffect(() => {
    const status = session?.status;
    const finalVersion = session?.finalArtwork?.version ?? 0;
    if (wasBlendingRef.current && status === "ready" && finalVersion > 0) {
      setRevealVersion(finalVersion);
      if (blendRequestedRef.current) {
        blendRequestedRef.current = false;
        window.setTimeout(() => {
          document.getElementById("final-artwork")?.scrollIntoView({ behavior: "smooth", block: "start" });
        }, 120);
      }
      if (session?.code) {
        router.replace(`/studio/collab?session=${encodeURIComponent(session.code)}`, { scroll: false });
      }
    }
    wasBlendingRef.current = status === "blending";
  }, [session?.status, session?.finalArtwork?.version, session?.code, router]);

  useEffect(() => {
    return () => {
      if (settingsTimerRef.current) window.clearTimeout(settingsTimerRef.current);
    };
  }, []);

  const inviteLink = useMemo(() => {
    if (!session?.code) return "";
    return `${origin || "https://threadform-csyrcz.freebuff.site"}/studio/collab?session=${session.code}`;
  }, [origin, session?.code]);

  const displayLink = useMemo(() => {
    if (!session?.code) return "";
    return `/studio/collab?session=${session.code}&view=display`;
  }, [session?.code]);

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      window.setTimeout(() => setCopied((current) => (current === label ? null : current)), 1800);
    } catch {
      setActionError("Copy failed. Select the code or link and copy it by hand.");
    }
  };

  const enterSession = (next: CollabSession) => {
    setSession(next);
    setCode(next.code);
    setNeedJoin(false);
    setNotFound(false);
    setError(null);
    setPreview(null);
    router.replace(`/studio/collab?session=${encodeURIComponent(next.code)}`, { scroll: false });
  };

  const handleCreate = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (creating) return;
    const name = artistName.trim();
    if (!name) {
      setError("Enter your name so people know who made each layer.");
      return;
    }
    setCreating(true);
    setError(null);
    try {
      window.localStorage.setItem("threadform-artist-name", name);
    } catch {
      // Storage may be unavailable.
    }
    try {
      const next = await createCollabSession({
        ownerName: name,
        title: newTitle.trim() || undefined,
        brief: newBrief.trim() || undefined,
      });
      enterSession(next);
    } catch (err) {
      setError(errorText(err, "The shared canvas could not be created."));
    } finally {
      setCreating(false);
    }
  };

  const handleJoin = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (joining) return;
    const name = artistName.trim();
    const target = (preview?.code || joinCode || initialCode || "").trim().toUpperCase();
    if (!target) {
      setError("Enter the session code from your invitation.");
      return;
    }
    if (!name) {
      setError("Enter your name before joining the canvas.");
      return;
    }
    setJoining(true);
    setError(null);
    try {
      window.localStorage.setItem("threadform-artist-name", name);
    } catch {
      // Storage may be unavailable.
    }
    try {
      const next = await joinCollabSession(target, name);
      enterSession(next);
    } catch (err) {
      setError(errorText(err, "The session could not be joined. Check the code and try again."));
    } finally {
      setJoining(false);
    }
  };

  const buildSettingsPayload = (source: CollabSession): CollabSettingsUpdate => ({
    intensity: source.blendSettings.intensity,
    opacity: source.blendSettings.opacity,
    composition: source.blendSettings.composition,
    contributionSettings: source.contributions.map((item) => ({
      id: item.id,
      opacity: item.opacity,
      intensity: item.intensity,
    })),
  });

  const queueSettingsSave = useCallback((next: CollabSession) => {
    if (!next.code) return;
    settingsDirtyUntilRef.current = Date.now() + 2000;
    setSession(next);
    if (settingsTimerRef.current) window.clearTimeout(settingsTimerRef.current);
    const payload = buildSettingsPayload(next);
    settingsTimerRef.current = window.setTimeout(async () => {
      try {
        const updated = await updateCollabSettings(next.code, payload);
        settingsDirtyUntilRef.current = 0;
        setSettingsError(null);
        setSession(updated);
      } catch (err) {
        // Keep the local slider values for a short time so a poll does not
        // overwrite them before the next save attempt.
        settingsDirtyUntilRef.current = Date.now() + 4000;
        setSettingsError(
          isProbablyOffline()
            ? "You are offline. These control changes are kept in this tab, not saved yet. Move a control again after reconnecting."
            : errorText(err, "The blend controls could not be saved. They stay in this tab; move a control to retry."),
        );
      }
    }, 260);
  }, []);

  const updateGlobalSetting = <K extends keyof CollabBlendSettings>(key: K, value: CollabBlendSettings[K]) => {
    if (!session) return;
    const next: CollabSession = {
      ...session,
      blendSettings: { ...session.blendSettings, [key]: value },
      artworkStale: session.finalArtwork ? true : session.artworkStale,
    };
    queueSettingsSave(next);
  };

  const updateContributionSetting = (id: string, key: "opacity" | "intensity", value: number) => {
    if (!session) return;
    const next: CollabSession = {
      ...session,
      contributions: session.contributions.map((item) =>
        item.id === id ? { ...item, [key]: value } : item,
      ),
      artworkStale: session.finalArtwork ? true : session.artworkStale,
    };
    queueSettingsSave(next);
  };

  const handleAddLayer = async () => {
    if (!session || addingLayer || addLayerLockRef.current) return;
    if (session.status === "blending") {
      setAddError("A blend is running. Wait for Gemini to finish before adding another layer.");
      return;
    }
    if (isProbablyOffline()) {
      setAddError("You are offline. Your layer stays saved on this device. Reconnect, then press Retry adding layer.");
      return;
    }
    // Lock synchronously so a double click cannot submit two layers.
    addLayerLockRef.current = true;
    setAddingLayer(true);
    setAddError(null);
    setAddSuccess(false);
    try {
      const file = await canvasRef.current?.exportPng();
      if (!file) {
        setAddError("Draw something, add a pattern, or upload an image first.");
        return;
      }
      const updated = await addCollabContribution(session.code, {
        file,
        note: layerNote.trim() || undefined,
      });
      setSession(updated);
      setLayerNote("");
      // Only clear the local draft after the server confirmed the save.
      canvasRef.current?.markLayerSaved();
      setDraftState(null);
      setAddSuccess(true);
      logSafe("collab.layer_saved", { contributions: updated.contributionCount });
      window.setTimeout(() => setAddSuccess(false), 4200);
      window.setTimeout(() => {
        document.getElementById("shared-canvas")?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 80);
    } catch (err) {
      const message = errorText(err, "Your layer could not be added to the shared canvas.");
      setAddError(
        err instanceof ApiError && (err.code === "network_error" || err.code === "timeout")
          ? `${message} Your layer is still saved on this device. It may not have reached the server. Check the shared canvas before retrying.`
          : message,
      );
      logSafe("collab.layer_save_failed", {
        status: err instanceof ApiError ? err.status : 0,
        code: err instanceof ApiError ? err.code : "unknown",
      });
    } finally {
      addLayerLockRef.current = false;
      setAddingLayer(false);
    }
  };

  const handleRemoveContribution = async (contributionId: string) => {
    if (!session) return;
    if (!window.confirm("Remove this layer from the shared canvas?")) return;
    setActionError(null);
    try {
      const updated = await removeCollabContribution(session.code, contributionId);
      setSession(updated);
    } catch (err) {
      setActionError(errorText(err, "The layer could not be removed."));
    }
  };

  const handleBlendAll = async () => {
    if (!session || blendingLocal || session.status === "blending" || blendLockRef.current) return;
    if (session.contributionCount === 0) {
      setActionError("Add at least one artwork layer before pressing BLEND ALL.");
      return;
    }
    if (isProbablyOffline()) {
      setActionError("You are offline. Reconnect before pressing BLEND ALL. Your layers and saved artwork are safe.");
      return;
    }
    // Lock synchronously to prevent duplicate generation requests.
    blendLockRef.current = true;
    setBlendingLocal(true);
    setActionError(null);
    blendRequestedRef.current = true;
    try {
      const updated = await blendCollabSession(session.code, { variationCount, patternStyle });
      setSession(updated);
    } catch (err) {
      blendRequestedRef.current = false;
      setActionError(
        err instanceof ApiError && (err.code === "network_error" || err.code === "timeout")
          ? `${errorText(err, "BLEND ALL could not start.")} Your existing artwork and layers were not changed. Press Retry BLEND ALL to try again.`
          : errorText(err, "BLEND ALL could not start."),
      );
      logSafe("collab.blend_request_failed", {
        status: err instanceof ApiError ? err.status : 0,
        code: err instanceof ApiError ? err.code : "unknown",
      });
    } finally {
      blendLockRef.current = false;
      setBlendingLocal(false);
    }
  };

  const handleFavourite = async (variationId: string) => {
    if (!session || favouriteBusy) return;
    setFavouriteBusy(variationId);
    setActionError(null);
    try {
      const updated = await setCollabFavouriteVariation(session.code, variationId);
      setSession(updated);
    } catch (err) {
      setActionError(errorText(err, "The favourite variation could not be saved. Try again."));
    } finally {
      setFavouriteBusy(null);
    }
  };

  const downloadArtwork = async (url: string, filename: string) => {
    setDownloadError(null);
    try {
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
    } catch {
      setDownloadError("Direct download was blocked. The artwork opened in a new tab instead.");
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  const openFullscreen = (art: ArtworkPreviewState) => {
    setLightbox(art);
    setDownloadError(null);
    window.setTimeout(() => {
      const node = lightboxRef.current;
      if (node?.requestFullscreen) {
        void node.requestFullscreen().catch(() => undefined);
      }
    }, 60);
  };

  const closeLightbox = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    setLightbox(null);
  };

  /* ---------------------------------------------------------------------- */
  /* Lobby and join screens                                                 */
  /* ---------------------------------------------------------------------- */

  if (loading && !session) {
    return (
      <section className="mx-auto flex min-h-[70vh] max-w-[1600px] items-center justify-center px-5 pt-28 md:px-10">
        <div className="flex items-center gap-3 text-bone-dim">
          <Loader2 size={18} className="animate-spin" aria-hidden="true" />
          <span className="font-mono text-[11px] uppercase tracking-[0.18em]">Opening the shared canvas…</span>
        </div>
      </section>
    );
  }

  if (!session) {
    const inviteCode = (preview?.code || initialCode || joinCode || "").toUpperCase();
    const showInvite = needJoin || Boolean(initialCode);
    return (
      <section className="relative mx-auto max-w-[1500px] overflow-hidden px-5 pb-24 pt-28 md:px-10 md:pt-36">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[680px] opacity-80"
          style={{
            background:
              "radial-gradient(ellipse at 18% 12%, rgba(143,123,255,0.25), transparent 48%), radial-gradient(ellipse at 82% 22%, rgba(216,242,107,0.14), transparent 42%), radial-gradient(ellipse at 55% 85%, rgba(232,93,154,0.12), transparent 45%)",
          }}
        />
        <div className="max-w-4xl">
          <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#c4b5fd]">
            Collaborative textile studio — one shared canvas
          </p>
          <h1 className="display mt-5 text-[2.9rem] text-bone sm:text-6xl lg:text-7xl">
            One canvas. <span className="italic text-bone-dim">Many hands.</span>
          </h1>
          <p className="mt-6 max-w-2xl text-base leading-relaxed text-bone-dim">
            Draw, stamp patterns, layer textures and add colour on the same shared canvas with other people. When the
            group is ready, <span className="text-bone">BLEND ALL</span> sends the complete canvas to Gemini, which
            transforms it into premium 2D abstract textile artwork for fabric printing and projection mapping.
          </p>
          <p className="mt-3 max-w-2xl text-xs leading-relaxed text-bone-faint">
            This is abstract textile art, not garment construction. No hoodies, shirts, jackets or mannequins.
          </p>
        </div>

        {notFound ? (
          <div className="mt-10 max-w-xl rounded-2xl border border-[#e0856c]/50 bg-[#e0856c]/[0.06] p-6">
            <p className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.16em] text-[#f0b7a6]">
              <CircleAlert size={15} aria-hidden="true" />
              Session not found
            </p>
            <p className="mt-3 text-sm leading-relaxed text-bone-dim">
              No session uses the code <span className="font-mono text-bone">{code}</span>. Check the invitation link or
              start a new shared canvas.
            </p>
            <button
              type="button"
              onClick={() => {
                setCode("");
                setNotFound(false);
                setInitialRoute();
              }}
              className="mt-5 inline-flex items-center gap-2 rounded-xl border border-bone/30 px-4 py-2.5 font-mono text-[10px] uppercase tracking-[0.14em] text-bone transition-colors hover:border-bone"
            >
              Back to the lobby
            </button>
          </div>
        ) : showInvite ? (
          <div className="mt-12 grid gap-6 lg:grid-cols-12">
            <div className="rounded-[28px] border border-[#8f7bff]/35 bg-[#111117] p-6 shadow-[0_30px_80px_rgba(0,0,0,0.35)] sm:p-8 lg:col-span-7">
              <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#c4b5fd]">You are invited</p>
              <h2 className="mt-3 font-serif text-4xl text-bone">
                {preview?.title || `Join session ${inviteCode}`}
              </h2>
              {preview ? (
                <div className="mt-4 space-y-2 text-sm leading-relaxed text-bone-dim">
                  {preview.brief ? <p>{preview.brief}</p> : null}
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-bone-faint">
                    Hosted by {preview.ownerName} · {preview.participantCount}{" "}
                    {preview.participantCount === 1 ? "artist" : "artists"} · {preview.contributionCount}{" "}
                    {preview.contributionCount === 1 ? "layer" : "layers"}
                  </p>
                </div>
              ) : null}
              {error ? (
                <div className="mt-5">
                  <Notice tone="error">{error}</Notice>
                  <button
                    type="button"
                    onClick={() => setReloadKey((value) => value + 1)}
                    className="mt-3 inline-flex items-center gap-2 rounded-xl border border-white/20 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.12em] text-bone transition-colors hover:border-white/50"
                  >
                    <RefreshCw size={12} aria-hidden="true" />
                    Retry opening session
                  </button>
                </div>
              ) : null}
              <form onSubmit={handleJoin} className="mt-7 space-y-5">
                <div>
                  <label htmlFor="join-name" className="field-label">
                    Your name
                  </label>
                  <input
                    id="join-name"
                    type="text"
                    value={artistName}
                    onChange={(event) => setArtistName(event.target.value)}
                    maxLength={60}
                    placeholder="e.g. Noor"
                    className="field-input"
                    autoComplete="name"
                    required
                  />
                </div>
                {!preview ? (
                  <div>
                    <label htmlFor="invite-code" className="field-label">
                      Session code
                    </label>
                    <input
                      id="invite-code"
                      type="text"
                      value={joinCode}
                      onChange={(event) => setJoinCode(event.target.value.toUpperCase())}
                      maxLength={8}
                      placeholder="ABC123"
                      className="field-input font-mono uppercase tracking-[0.2em]"
                      autoComplete="off"
                    />
                  </div>
                ) : null}
                <button
                  type="submit"
                  disabled={joining}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#8f7bff] to-[#b9a7ff] px-6 py-4 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-[#0b0b0c] transition-transform hover:-translate-y-0.5 disabled:opacity-60"
                >
                  {joining ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <ArrowUpRight size={16} aria-hidden="true" />}
                  {joining ? "Joining…" : "Join the shared canvas"}
                </button>
              </form>
            </div>
            <div className="rounded-[28px] border border-line bg-ink-soft p-6 sm:p-8 lg:col-span-5">
              <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-bone-faint">How it works</p>
              <ol className="mt-5 space-y-5 text-sm leading-relaxed text-bone-dim">
                <li className="flex gap-3">
                  <span className="font-mono text-[10px] text-[#c4b5fd]">01</span>
                  <span>Everyone adds drawings, patterns, textures and colours to the same canvas.</span>
                </li>
                <li className="flex gap-3">
                  <span className="font-mono text-[10px] text-[#c4b5fd]">02</span>
                  <span>Adjust intensity, opacity and composition until the group likes the balance.</span>
                </li>
                <li className="flex gap-3">
                  <span className="font-mono text-[10px] text-[#c4b5fd]">03</span>
                  <span>Press <span className="text-bone">BLEND ALL</span>. Gemini turns the complete canvas into premium abstract textile artwork.</span>
                </li>
              </ol>
              <Link
                href="/studio"
                className="mt-8 inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-bone-dim transition-colors hover:text-bone"
              >
                Back to solo sketch studio
                <ArrowUpRight size={13} aria-hidden="true" />
              </Link>
            </div>
          </div>
        ) : (
          <div className="mt-12 grid gap-6 lg:grid-cols-2">
            <form
              onSubmit={handleCreate}
              className="rounded-[28px] border border-[#8f7bff]/35 bg-[#111117] p-6 shadow-[0_30px_80px_rgba(0,0,0,0.35)] sm:p-8"
            >
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#c4b5fd]">New session</p>
                  <h2 className="mt-2 font-serif text-4xl text-bone">Start a shared canvas</h2>
                </div>
                <span className="flex h-11 w-11 items-center justify-center rounded-full border border-[#8f7bff]/40 text-[#c4b5fd]">
                  <Sparkles size={19} aria-hidden="true" />
                </span>
              </div>
              <div className="mt-6 space-y-5">
                <div>
                  <label htmlFor="create-name" className="field-label">
                    Your name
                  </label>
                  <input
                    id="create-name"
                    type="text"
                    value={artistName}
                    onChange={(event) => setArtistName(event.target.value)}
                    maxLength={60}
                    placeholder="e.g. Maya"
                    className="field-input"
                    autoComplete="name"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="create-title" className="field-label">
                    Artwork title <span className="normal-case tracking-normal text-bone-faint">(optional)</span>
                  </label>
                  <input
                    id="create-title"
                    type="text"
                    value={newTitle}
                    onChange={(event) => setNewTitle(event.target.value)}
                    maxLength={80}
                    placeholder="e.g. Tidal Garden"
                    className="field-input"
                    autoComplete="off"
                  />
                </div>
                <div>
                  <label htmlFor="create-brief" className="field-label">
                    Theme or direction <span className="normal-case tracking-normal text-bone-faint">(optional)</span>
                  </label>
                  <textarea
                    id="create-brief"
                    value={newBrief}
                    onChange={(event) => setNewBrief(event.target.value)}
                    rows={3}
                    maxLength={600}
                    placeholder="e.g. warm botanicals, deep violet, woven light"
                    className="field-input resize-y"
                  />
                </div>
              </div>
              {error ? (
                <Notice tone="error" className="mt-5">
                  {error}
                </Notice>
              ) : null}
              <button
                type="submit"
                disabled={creating}
                className="mt-7 inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#8f7bff] via-[#b9a7ff] to-[#d8f26b] px-6 py-4 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-[#0b0b0c] transition-transform hover:-translate-y-0.5 disabled:opacity-60"
              >
                {creating ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
                {creating ? "Creating…" : "Create shared canvas"}
              </button>
            </form>

            <form
              onSubmit={handleJoin}
              className="rounded-[28px] border border-line bg-ink-soft p-6 shadow-[0_30px_80px_rgba(0,0,0,0.25)] sm:p-8"
            >
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-bone-faint">Join with a code</p>
                  <h2 className="mt-2 font-serif text-4xl text-bone">Join a shared canvas</h2>
                </div>
                <span className="flex h-11 w-11 items-center justify-center rounded-full border border-bone/20 text-bone-dim">
                  <Users size={19} aria-hidden="true" />
                </span>
              </div>
              <div className="mt-6 space-y-5">
                <div>
                  <label htmlFor="lobby-code" className="field-label">
                    Session code
                  </label>
                  <input
                    id="lobby-code"
                    type="text"
                    value={joinCode}
                    onChange={(event) => setJoinCode(event.target.value.toUpperCase())}
                    maxLength={8}
                    placeholder="ABC123"
                    className="field-input font-mono text-lg uppercase tracking-[0.28em]"
                    autoComplete="off"
                  />
                </div>
                <div>
                  <label htmlFor="lobby-name" className="field-label">
                    Your name
                  </label>
                  <input
                    id="lobby-name"
                    type="text"
                    value={artistName}
                    onChange={(event) => setArtistName(event.target.value)}
                    maxLength={60}
                    placeholder="e.g. Noor"
                    className="field-input"
                    autoComplete="name"
                  />
                </div>
              </div>
              {error ? (
                <Notice tone="error" className="mt-5">
                  {error}
                </Notice>
              ) : null}
              <button
                type="submit"
                disabled={joining}
                className="mt-7 inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-bone/25 bg-bone/[0.04] px-6 py-4 font-mono text-[11px] uppercase tracking-[0.18em] text-bone transition-colors hover:border-[#8f7bff] hover:bg-[#8f7bff]/15 disabled:opacity-60"
              >
                {joining ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <ArrowUpRight size={16} aria-hidden="true" />}
                {joining ? "Checking code…" : "Join shared canvas"}
              </button>
              <p className="mt-4 text-xs leading-relaxed text-bone-faint">
                Invitation links open this join screen with the code already filled in. Session codes are unique to each
                canvas.
              </p>
            </form>
          </div>
        )}
        <div className="mt-8">
          <Link
            href="/studio"
            className="inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-bone-dim transition-colors hover:text-bone"
          >
            Back to solo sketch studio
            <ArrowUpRight size={13} aria-hidden="true" />
          </Link>
        </div>
      </section>
    );
  }

  /* ---------------------------------------------------------------------- */
  /* Active shared studio                                                   */
  /* ---------------------------------------------------------------------- */

  const isBlending = session.status === "blending" || blendingLocal;
  const canBlend = session.contributionCount > 0 && !isBlending;
  const finalArtwork = session.finalArtwork;
  const harmonisation = session.harmonisation;
  const blendError = session.blendError || actionError;
  const quotaError = isQuotaError(session.blendErrorCode, blendError);
  const imageQuotaError =
    quotaError &&
    ((session.blendErrorCode || "").toLowerCase().includes("image_quota") ||
      /image generation|image model|textile artwork/i.test(blendError || ""));
  const savedCombinedCanvas = session.combinedCanvas;
  const shareUrl = inviteLink || `${origin}/studio/collab?session=${session.code}`;
  const resultVariations =
    session.variations.length > 0
      ? session.variations
      : finalArtwork
        ? [
            {
              id: "legacy-final",
              number: 1,
              url: finalArtwork.url,
              width: finalArtwork.width,
              height: finalArtwork.height,
              mimeType: finalArtwork.mimeType,
              fileSize: finalArtwork.fileSize,
              version: finalArtwork.version,
              title: finalArtwork.title,
              patternStyleLabel: patternStyleLabel(session.patternStyle),
              isFavourite: true,
            },
          ]
        : [];
  const canPickFavourite = session.variations.length > 1;
  const activeVariationCount = session.variationCount || variationCount;
  const activePatternStyle = session.patternStyle || patternStyle;

  return (
    <section className="mx-auto max-w-[1600px] px-5 pb-24 pt-28 md:px-10 md:pt-36">
      {/* Session header */}
      <div
        className="relative overflow-hidden rounded-[32px] border border-white/10 bg-[#0f0f15] p-6 sm:p-8 lg:p-10"
        style={{
          backgroundImage:
            "radial-gradient(ellipse at 90% 0%, rgba(143,123,255,0.25), transparent 45%), radial-gradient(ellipse at 0% 100%, rgba(216,242,107,0.12), transparent 40%)",
        }}
      >
        <div className="grid gap-8 lg:grid-cols-12 lg:items-end">
          <div className="lg:col-span-7">
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#c4b5fd]">
              Collaborative textile studio · one shared canvas
            </p>
            <h1 className="display mt-4 text-[2.6rem] text-bone sm:text-5xl lg:text-6xl">{session.title}</h1>
            {session.brief ? (
              <p className="mt-4 max-w-2xl text-sm leading-relaxed text-bone-dim">{session.brief}</p>
            ) : (
              <p className="mt-4 max-w-2xl text-sm leading-relaxed text-bone-dim">
                Add drawings, patterns, textures and colour to the shared canvas. When the group is ready, BLEND ALL
                sends the complete canvas to Gemini for premium abstract textile artwork.
              </p>
            )}
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-bone-dim">
                <Users size={12} aria-hidden="true" />
                {session.participants.length} {session.participants.length === 1 ? "artist" : "artists"}
              </span>
              <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-bone-dim">
                <Sparkles size={12} aria-hidden="true" />
                {session.contributionCount} {session.contributionCount === 1 ? "layer" : "layers"}
              </span>
              <span
                className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.12em] ${
                  isBlending
                    ? "border-[#8f7bff]/60 bg-[#8f7bff]/15 text-[#d9d0ff]"
                    : finalArtwork
                      ? "border-[#d8f26b]/50 bg-[#d8f26b]/10 text-[#e7f6a6]"
                      : "border-white/15 bg-white/[0.04] text-bone-dim"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 rounded-full ${
                    isBlending ? "animate-pulse bg-[#b9a7ff]" : finalArtwork ? "bg-[#d8f26b]" : "bg-bone-faint"
                  }`}
                />
                {isBlending
                  ? "Blending with Gemini"
                  : finalArtwork
                    ? session.artworkStale
                      ? "Canvas changed · blend again"
                      : "Textile artwork ready"
                    : "Collecting layers"}
              </span>
              <span
                className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.12em] ${
                  session.mode === "live"
                    ? "border-[#d8f26b]/35 text-[#e7f6a6]"
                    : "border-[#e0856c]/40 text-[#f0b7a6]"
                }`}
              >
                {session.mode === "live" ? "Live Gemini" : "Mock mode · no AI"}
              </span>
            </div>
          </div>

          <div className="rounded-2xl border border-white/12 bg-black/25 p-4 backdrop-blur-sm lg:col-span-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-bone-faint">Session code</p>
                <p className="mt-1 font-mono text-3xl uppercase tracking-[0.28em] text-bone">{session.code}</p>
              </div>
              <button
                type="button"
                onClick={() => void copyText("code", session.code)}
                className="inline-flex items-center gap-2 rounded-full border border-white/20 px-3 py-2 font-mono text-[9px] uppercase tracking-[0.14em] text-bone-dim transition-colors hover:border-[#8f7bff] hover:text-bone"
              >
                {copied === "code" ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                {copied === "code" ? "Copied" : "Copy"}
              </button>
            </div>
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2">
              <Link2 size={13} aria-hidden="true" className="shrink-0 text-bone-faint" />
              <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-bone-dim" title={shareUrl}>
                {shareUrl}
              </span>
              <button
                type="button"
                onClick={() => void copyText("link", shareUrl)}
                className="shrink-0 rounded-lg border border-white/15 px-2.5 py-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-bone-dim transition-colors hover:border-[#8f7bff] hover:text-bone"
              >
                {copied === "link" ? "Copied" : "Copy link"}
              </button>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <a
                href={displayLink}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 rounded-full border border-white/15 px-3 py-2 font-mono text-[9px] uppercase tracking-[0.14em] text-bone-dim transition-colors hover:border-[#8f7bff] hover:text-bone"
              >
                <Monitor size={12} aria-hidden="true" />
                Projection display
              </a>
              <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-bone-faint">
                Drawn as {session.me?.name || "guest"}
              </span>
            </div>
          </div>
        </div>

        {/* Participants */}
        <div className="mt-8 border-t border-white/10 pt-5">
          <div className="flex flex-wrap gap-2">
            {session.participants.map((participant) => (
              <div
                key={participant.id}
                className={`inline-flex items-center gap-2.5 rounded-full border px-3 py-1.5 ${
                  participant.isMe ? "border-[#8f7bff]/60 bg-[#8f7bff]/10" : "border-white/12 bg-white/[0.03]"
                }`}
              >
                <span className="relative flex h-2 w-2" aria-hidden="true">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      participant.online ? "bg-[#d8f26b]" : "bg-bone-faint/50"
                    }`}
                  />
                </span>
                <span className="text-xs text-bone">
                  {participant.name}
                  {participant.isMe ? <span className="text-bone-faint"> (you)</span> : null}
                </span>
                {participant.role === "owner" ? (
                  <span className="font-mono text-[8px] uppercase tracking-[0.14em] text-[#c4b5fd]">Host</span>
                ) : null}
                <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-bone-faint">
                  {participant.contributionCount > 0
                    ? `${participant.contributionCount} ${participant.contributionCount === 1 ? "layer" : "layers"}`
                    : "No layer yet"}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {pollError ? (
        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <Notice tone="accent" className="flex-1">
            {pollError}
          </Notice>
          {!pollError.startsWith("This session no longer exists") ? (
            <button
              type="button"
              onClick={() => {
                if (pollExpired) {
                  setSession(null);
                  setReloadKey((value) => value + 1);
                } else {
                  setPollNonce((value) => value + 1);
                }
              }}
              className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-white/20 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.12em] text-bone transition-colors hover:border-white/50"
            >
              <RefreshCw size={12} aria-hidden="true" />
              {pollExpired ? "Rejoin session" : "Reconnect now"}
            </button>
          ) : null}
        </div>
      ) : null}

      {session.mode !== "live" ? (
        <Notice tone="accent" className="mt-4">
          The backend is in mock mode. BLEND ALL needs live Gemini and will show the API error instead of fake or
          procedural artwork.
        </Notice>
      ) : null}

      {/* Shared canvas + controls */}
      <div id="shared-canvas" className="mt-8 grid scroll-mt-24 gap-8 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <div className="relative overflow-hidden rounded-[30px] border border-white/10 bg-[#0d0d12] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 px-1 pb-4">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#c4b5fd]">The shared canvas</p>
                <p className="mt-1 text-sm text-bone-dim">
                  {session.contributionCount === 0
                    ? "Your group's combined canvas starts here."
                    : `${session.contributionCount} ${session.contributionCount === 1 ? "layer" : "layers"} layered live by ${session.participants.filter((p) => p.contributionCount > 0).length} ${session.participants.filter((p) => p.contributionCount > 0).length === 1 ? "artist" : "artists"}`}
                </p>
              </div>
              <span className="rounded-full border border-white/15 px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-bone-dim">
                Raw canvas · sent for AI blending
              </span>
            </div>
            <div className="relative aspect-[4/5] w-full overflow-hidden rounded-[22px] border border-white/15 bg-paper shadow-[0_24px_60px_rgba(0,0,0,0.4)]">
              <SharedCanvas
                contributions={session.contributions}
                settings={session.blendSettings}
                className="block h-full w-full"
              />
              <span className="pointer-events-none absolute left-3 top-3 rounded-full border border-white/20 bg-black/45 px-3 py-1 font-mono text-[9px] uppercase tracking-[0.16em] text-white backdrop-blur-sm">
                One shared canvas
              </span>
              {session.contributionCount === 0 ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/35 p-8 text-center backdrop-blur-[2px]">
                  <span className="flex h-12 w-12 items-center justify-center rounded-full border border-white/25 bg-black/30 text-white">
                    <Plus size={20} aria-hidden="true" />
                  </span>
                  <p className="max-w-xs font-serif text-2xl text-white">Add the first layer</p>
                  <p className="max-w-xs text-xs leading-relaxed text-white/75">
                    Draw, generate a pattern or upload an image. Every layer joins this one shared canvas.
                  </p>
                  <a
                    href="#contribute"
                    className="mt-1 inline-flex items-center gap-2 rounded-full border border-white/30 bg-white/10 px-4 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-white backdrop-blur-sm transition-colors hover:bg-white/20"
                  >
                    Open the drawing studio
                    <ArrowUpRight size={13} aria-hidden="true" />
                  </a>
                </div>
              ) : null}
              {isBlending ? (
                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-5 bg-[#0b0b0c]/75 p-8 text-center backdrop-blur-md" aria-live="polite">
                  <div className="relative flex h-24 w-24 items-center justify-center">
                    <span className="absolute inset-0 animate-spin rounded-full border-2 border-transparent border-t-[#d8f26b] border-r-[#8f7bff]" />
                    <span className="absolute inset-3 animate-[spin_2.4s_linear_infinite_reverse] rounded-full border-2 border-transparent border-b-[#8f7bff] border-l-[#d8f26b]" />
                    <Sparkles size={30} aria-hidden="true" className="text-[#d8f26b]" />
                  </div>
                  <div>
                    <p className="font-serif text-3xl text-bone">Blending with AI</p>
                    <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-bone-dim">
                      {BLEND_STAGES[session.blendStage || "reading"] || BLEND_STAGES.reading}
                    </p>
                    <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.14em] text-[#c4b5fd]">
                      {activeVariationCount} variations · {patternStyleLabel(activePatternStyle)}
                    </p>
                  </div>
                  <div className="h-1 w-56 overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#8f7bff] via-[#b9a7ff] to-[#d8f26b] transition-[width] duration-700"
                      style={{ width: `${stageProgress(session.blendStage)}%` }}
                    />
                  </div>
                </div>
              ) : null}
            </div>

            {/* Central BLEND ALL action */}
            <div className="mt-5 px-1 pb-1">
              <div className="relative rounded-[24px] border border-[#8f7bff]/35 bg-gradient-to-br from-[#8f7bff]/15 via-[#16151f] to-[#d8f26b]/10 p-4 sm:p-5">
                <div className="mb-4 grid gap-4 border-b border-white/10 pb-4 sm:grid-cols-2">
                  <div>
                    <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-bone-dim">
                      Number of variations
                    </span>
                    <div className="mt-2 flex gap-2" role="group" aria-label="Number of variations">
                      {VARIATION_OPTIONS.map((count) => {
                        const active = variationCount === count;
                        return (
                          <button
                            key={count}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setVariationCount(count)}
                            disabled={isBlending}
                            className={`min-w-[64px] flex-1 rounded-xl border px-3 py-2.5 font-mono text-sm font-semibold transition-colors disabled:opacity-50 ${
                              active
                                ? "border-[#d8f26b] bg-[#d8f26b]/20 text-[#e7f6a6]"
                                : "border-white/15 bg-white/[0.03] text-bone-dim hover:border-white/40 hover:text-bone"
                            }`}
                          >
                            {count}
                          </button>
                        );
                      })}
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-bone-faint">
                      Each variation uses the same combined collaborative artwork.
                    </p>
                  </div>
                  <div>
                    <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-bone-dim">
                      Pattern style
                    </span>
                    <div className="mt-2 grid grid-cols-2 gap-1.5" role="group" aria-label="Pattern style">
                      {PATTERN_STYLES.map((style) => {
                        const active = patternStyle === style.id;
                        return (
                          <button
                            key={style.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setPatternStyle(style.id)}
                            disabled={isBlending}
                            className={`rounded-lg border px-2.5 py-2 text-left text-[11px] leading-tight transition-colors disabled:opacity-50 ${
                              active
                                ? "border-[#8f7bff] bg-[#8f7bff]/25 text-bone"
                                : "border-white/12 bg-white/[0.02] text-bone-dim hover:border-white/35 hover:text-bone"
                            }`}
                          >
                            {style.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#d8f26b]">Generate artwork</p>
                    <p className="mt-1 text-sm leading-relaxed text-bone-dim">
                      All drawings combine into ONE artwork. Press Generate to receive {variationCount} distinct{" "}
                      {patternStyleLabel(patternStyle).toLowerCase()} interpretations of that same combined work.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleBlendAll()}
                    disabled={!canBlend}
                    className={`blend-all-button relative inline-flex shrink-0 items-center justify-center gap-3 rounded-2xl px-7 py-5 font-mono text-sm font-bold uppercase tracking-[0.2em] transition-all sm:min-w-[260px] ${
                      canBlend
                        ? "bg-gradient-to-r from-[#8f7bff] via-[#b9a7ff] to-[#d8f26b] text-[#0b0b0c] shadow-[0_0_40px_rgba(143,123,255,0.4)] hover:-translate-y-0.5 hover:shadow-[0_0_55px_rgba(143,123,255,0.6)]"
                        : "cursor-not-allowed border border-white/15 bg-white/[0.05] text-bone-faint"
                    }`}
                  >
                    {isBlending ? (
                      <Loader2 size={20} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Sparkles size={20} aria-hidden="true" />
                    )}
                    {isBlending ? "Generating…" : blendError ? "Retry generate" : "Generate"}
                  </button>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] leading-relaxed text-bone-faint">
                  <span>
                    {session.contributionCount === 0
                      ? "Add at least one layer to unlock Generate."
                      : isBlending
                        ? BLEND_STAGES[session.blendStage || "reading"] || BLEND_STAGES.reading
                        : session.artworkStale
                          ? "The canvas changed since the last generation. Press Generate to create new variations."
                          : "Gemini reads the complete combined artwork, then the image model creates the selected variations. If the image allowance is used up, your complete canvas is saved and no placeholder artwork is shown."}
                  </span>
                </div>
              </div>

              {blendError ? (
                <div
                  role="alert"
                  className="mt-4 flex flex-col gap-2 rounded-2xl border border-[#e0856c]/55 bg-[#e0856c]/[0.08] p-4"
                >
                  <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-[#f0b7a6]">
                    <CircleAlert size={15} aria-hidden="true" />
                    {imageQuotaError
                      ? "Image-generation quota reached"
                      : quotaError
                        ? "Gemini quota reached"
                        : "Blend error"}
                  </p>
                  <p className="break-words text-sm leading-relaxed text-[#f6d3c8]">{blendError}</p>
                  <p className="text-[11px] leading-relaxed text-bone-faint">
                    {quotaError
                      ? "Your layers and the complete combined canvas are saved. Do not redraw them. Press Retry BLEND ALL after the quota resets."
                      : "No mock or procedural artwork was substituted. Your layers and combined canvas are saved. Fix the issue, then press Retry BLEND ALL."}
                  </p>
                  {savedCombinedCanvas ? (
                    <p className="text-[11px] leading-relaxed text-bone-dim">
                      Saved complete raw canvas: version {savedCombinedCanvas.version} (see below). It is not AI artwork.
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </div>

        <div className="space-y-6 lg:col-span-4">
          {/* Blending controls */}
          <div className="rounded-[30px] border border-white/10 bg-[#0f0f15] p-6 sm:p-7">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#c4b5fd]">Blending controls</p>
                <h2 className="mt-2 font-serif text-3xl text-bone">Shape the balance.</h2>
              </div>
              <SlidersHorizontal size={20} aria-hidden="true" className="text-bone-faint" />
            </div>
            <p className="mt-3 text-xs leading-relaxed text-bone-faint">
              Changes sync to everyone in the session. They shape the complete canvas sent to Gemini and Cloudflare FLUX.
            </p>

            <div className="mt-6 space-y-5">
              <label className="block">
                <span className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.14em] text-bone-dim">
                  Contribution intensity
                  <span className="text-bone">{session.blendSettings.intensity}</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={session.blendSettings.intensity}
                  onChange={(event) => updateGlobalSetting("intensity", Number(event.target.value))}
                  disabled={isBlending}
                  className="mt-3 h-1.5 w-full accent-[#8f7bff]"
                  aria-label="Contribution intensity"
                />
                <span className="mt-1.5 block text-[11px] leading-relaxed text-bone-faint">
                  Controls how strongly colours, contrast and texture come through.
                </span>
              </label>

              <label className="block">
                <span className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.14em] text-bone-dim">
                  Overall opacity
                  <span className="text-bone">{session.blendSettings.opacity}</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={session.blendSettings.opacity}
                  onChange={(event) => updateGlobalSetting("opacity", Number(event.target.value))}
                  disabled={isBlending}
                  className="mt-3 h-1.5 w-full accent-[#8f7bff]"
                  aria-label="Overall opacity"
                />
                <span className="mt-1.5 block text-[11px] leading-relaxed text-bone-faint">
                  Sets how solid the overlapping layers feel over the woven ground.
                </span>
              </label>

              <div>
                <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-bone-dim">Composition</span>
                <div className="mt-3 grid grid-cols-2 gap-2" role="group" aria-label="Overall composition">
                  {COMPOSITIONS.map((option) => {
                    const active = session.blendSettings.composition === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => updateGlobalSetting("composition", option.id)}
                        disabled={isBlending}
                        className={`rounded-xl border px-3 py-2.5 text-left transition-all ${
                          active
                            ? "border-[#8f7bff] bg-[#8f7bff]/20 text-bone"
                            : "border-white/12 bg-white/[0.02] text-bone-dim hover:border-white/30 hover:text-bone"
                        }`}
                      >
                        <span className="block font-mono text-[10px] uppercase tracking-[0.12em]">{option.label}</span>
                        <span className="mt-0.5 block text-[11px] text-bone-faint">{option.detail}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            {settingsError ? (
              <p className="mt-4 text-xs text-[#f0b7a6]" role="status">
                {settingsError}
              </p>
            ) : null}
          </div>

          <div className="rounded-[30px] border border-white/10 bg-ink-soft p-6 sm:p-7">
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-bone-faint">How BLEND ALL works</p>
            <ol className="mt-4 space-y-4 text-sm leading-relaxed text-bone-dim">
              <li className="flex gap-3">
                <span className="font-mono text-[10px] text-[#c4b5fd]">01</span>
                <span>Everyone adds layers to the same shared canvas.</span>
              </li>
              <li className="flex gap-3">
                <span className="font-mono text-[10px] text-[#c4b5fd]">02</span>
                <span>The complete combined canvas is flattened with the current blend controls.</span>
              </li>
              <li className="flex gap-3">
                <span className="font-mono text-[10px] text-[#c4b5fd]">03</span>
                <span>Gemini analyses the composition and writes the art direction. Cloudflare FLUX creates the final abstract textile artwork.</span>
              </li>
              <li className="flex gap-3">
                <span className="font-mono text-[10px] text-[#c4b5fd]">04</span>
                <span>Preview, download, fullscreen and projection display controls are ready below.</span>
              </li>
            </ol>
          </div>
        </div>
      </div>

      {/* Final artwork */}
      {finalArtwork ? (
        <div id="final-artwork" className="mt-14 scroll-mt-24">
          <div className="flex flex-col gap-5 border-b border-line pb-6 md:flex-row md:items-end md:justify-between">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#c4b5fd]">
                Final textile artwork · version {finalArtwork.version}
              </p>
              <h2 className="display mt-3 max-w-3xl text-4xl text-bone md:text-5xl">
                {finalArtwork.title || harmonisation?.title || "Untitled textile artwork"}
              </h2>
              <p className="mt-3 max-w-2xl text-sm leading-relaxed text-bone-dim">
                A flat, print-ready abstract textile composition generated by Cloudflare FLUX from Gemini's art
                direction and the complete combined canvas. No garment mockup, no mannequin, no 3D model.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {session.artworkStale ? (
                <span className="rounded-full border border-[#e0856c]/50 bg-[#e0856c]/10 px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-[#f0b7a6]">
                  Previous version · canvas changed
                </span>
              ) : null}
              <span className="rounded-full border border-[#d8f26b]/40 bg-[#d8f26b]/10 px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-[#e7f6a6]">
                {finalArtwork.width} × {finalArtwork.height} px
              </span>
              <span className="rounded-full border border-white/15 px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-bone-dim">
                PNG {formatBytes(finalArtwork.fileSize)}
              </span>
            </div>
          </div>

          {resultVariations.length > 0 ? (
            <div className="mt-8">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 px-1">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-bone-dim">
                  Results · {resultVariations.length} {resultVariations.length === 1 ? "variation" : "variations"} from one combined artwork
                </p>
                <span className="rounded-full border border-white/15 px-3 py-1 font-mono text-[9px] uppercase tracking-[0.12em] text-bone-dim">
                  {patternStyleLabel(session.patternStyle)}
                </span>
              </div>
              <div
                className={`grid gap-4 ${
                  resultVariations.length >= 3 ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-2"
                }`}
              >
                {resultVariations.map((variation) => {
                  const isFavourite = session.variations.length > 0 ? variation.isFavourite : true;
                  return (
                    <article
                      key={variation.id}
                      className={`overflow-hidden rounded-[24px] border bg-[#0f0f15] transition-colors ${
                        isFavourite ? "border-[#d8f26b]/70" : "border-white/12"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setLightbox({
                            url: variation.url,
                            title: variation.title || `Variation ${variation.number}`,
                            version: variation.version,
                          })
                        }
                        className="relative block aspect-[4/5] w-full overflow-hidden bg-[#0d0d12]"
                      >
                        <SafeImage
                          src={variation.url}
                          alt={`Variation ${variation.number}: ${variation.title || "Textile artwork"}`}
                          fallbackLabel="Variation could not be loaded"
                          className="block h-full w-full object-cover"
                        />
                        <span className="pointer-events-none absolute left-3 top-3 rounded-full border border-white/20 bg-black/55 px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.12em] text-white backdrop-blur-sm">
                          Variation {variation.number}
                        </span>
                        {isFavourite ? (
                          <span className="pointer-events-none absolute right-3 top-3 inline-flex items-center gap-1 rounded-full border border-[#d8f26b]/60 bg-black/60 px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.12em] text-[#e7f6a6] backdrop-blur-sm">
                            <Star size={10} aria-hidden="true" />
                            Favourite
                          </span>
                        ) : null}
                      </button>
                      <div className="p-3">
                        <p className="truncate text-sm text-bone">{variation.title || "Untitled variation"}</p>
                        <p className="mt-0.5 truncate font-mono text-[9px] uppercase tracking-[0.12em] text-bone-faint">
                          {variation.patternStyleLabel || patternStyleLabel(session.patternStyle)}
                        </p>
                        {canPickFavourite ? (
                          <button
                            type="button"
                            onClick={() => void handleFavourite(variation.id)}
                            disabled={isFavourite || favouriteBusy !== null}
                            className={`mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl border px-3 py-2.5 font-mono text-[10px] uppercase tracking-[0.12em] transition-colors ${
                              isFavourite
                                ? "border-[#d8f26b]/50 bg-[#d8f26b]/10 text-[#e7f6a6]"
                                : "border-white/20 text-bone-dim hover:border-[#8f7bff] hover:text-bone disabled:opacity-50"
                            }`}
                          >
                            {favouriteBusy === variation.id ? (
                              <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                            ) : (
                              <Star size={12} aria-hidden="true" />
                            )}
                            {isFavourite ? "Favourite selected" : "Choose as favourite"}
                          </button>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div className="mt-8 grid gap-8 lg:grid-cols-12 lg:gap-10">
            <div className="lg:col-span-8">
              <div className="grid gap-5 sm:grid-cols-2">
                <div>
                  <div className="mb-3 flex items-center justify-between gap-2 px-1">
                    <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-bone-dim">Original combined canvas</p>
                    <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-bone-faint">Saved separately</span>
                  </div>
                  {savedCombinedCanvas ? (
                    <>
                      <div className="relative overflow-hidden rounded-[24px] border border-white/10 bg-paper p-2 shadow-[0_28px_70px_rgba(0,0,0,0.4)]">
                        <SafeImage
                          src={savedCombinedCanvas.url}
                          alt={`Original combined canvas, version ${savedCombinedCanvas.version}`}
                          fallbackLabel="Original canvas could not be loaded"
                          className="block aspect-[4/5] w-full rounded-[18px] object-contain"
                        />
                        <span className="pointer-events-none absolute left-4 top-4 rounded-full border border-black/15 bg-white/85 px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-[#2a2438] backdrop-blur-sm">
                          Original canvas · v{savedCombinedCanvas.version}
                        </span>
                      </div>
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setLightbox({
                              url: savedCombinedCanvas.url,
                              title: `${session.title} — original combined canvas`,
                              version: savedCombinedCanvas.version,
                            })
                          }
                          className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/[0.03] px-3 py-3 font-mono text-[10px] uppercase tracking-[0.12em] text-bone transition-colors hover:border-[#8f7bff] hover:bg-[#8f7bff]/10"
                        >
                          <Maximize2 size={14} aria-hidden="true" />
                          Fullscreen
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void downloadArtwork(
                              savedCombinedCanvas.url,
                              `threadform-${session.code}-original-canvas-v${savedCombinedCanvas.version}.png`,
                            )
                          }
                          className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/[0.03] px-3 py-3 font-mono text-[10px] uppercase tracking-[0.12em] text-bone transition-colors hover:border-[#d8f26b] hover:bg-[#d8f26b]/10"
                        >
                          <Download size={14} aria-hidden="true" />
                          Download original
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="flex aspect-[4/5] items-center justify-center rounded-[24px] border border-dashed border-white/15 bg-white/[0.02] p-6 text-center text-sm text-bone-dim">
                      The combined canvas is saved automatically when BLEND ALL runs.
                    </div>
                  )}
                </div>

                <div>
                  <div className="mb-3 flex items-center justify-between gap-2 px-1">
                    <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#d8f26b]">Final AI textile artwork</p>
                    <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-bone-faint">Cloudflare FLUX</span>
                  </div>
              <div
                key={revealVersion || finalArtwork.version}
                className="collage-reveal relative overflow-hidden rounded-[28px] border border-white/10 bg-[#0d0d12] p-3 shadow-[0_35px_90px_rgba(0,0,0,0.45)] sm:p-4"
              >
                <SafeImage
                  src={finalArtwork.url}
                  alt={`${finalArtwork.title || "Final abstract textile artwork"} by the collaborative group`}
                  fallbackLabel="Final artwork could not be loaded"
                  className="block aspect-[4/5] w-full rounded-[20px] object-cover"
                />
                <span className="pointer-events-none absolute left-5 top-5 rounded-full border border-white/25 bg-black/45 px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.16em] text-white backdrop-blur-sm sm:left-7 sm:top-7">
                  Final artwork · v{finalArtwork.version}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setLightbox({
                      url: finalArtwork.url,
                      title: finalArtwork.title || harmonisation?.title || "Final textile artwork",
                      version: finalArtwork.version,
                    })
                  }
                  className="absolute bottom-5 right-5 inline-flex items-center gap-2 rounded-full border border-white/25 bg-black/55 px-3 py-2 font-mono text-[9px] uppercase tracking-[0.14em] text-white backdrop-blur-sm transition-colors hover:bg-black/75 sm:bottom-7 sm:right-7"
                >
                  <Eye size={13} aria-hidden="true" />
                  Preview
                </button>
              </div>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <button
                  type="button"
                  onClick={() =>
                    setLightbox({
                      url: finalArtwork.url,
                      title: finalArtwork.title || harmonisation?.title || "Final textile artwork",
                      version: finalArtwork.version,
                    })
                  }
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/[0.03] px-3 py-3 font-mono text-[10px] uppercase tracking-[0.12em] text-bone transition-colors hover:border-[#8f7bff] hover:bg-[#8f7bff]/10"
                >
                  <Eye size={14} aria-hidden="true" />
                  Preview
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void downloadArtwork(
                      finalArtwork.url,
                      `threadform-textile-${session.code}-v${finalArtwork.version}.png`,
                    )
                  }
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/[0.03] px-3 py-3 font-mono text-[10px] uppercase tracking-[0.12em] text-bone transition-colors hover:border-[#d8f26b] hover:bg-[#d8f26b]/10"
                >
                  <Download size={14} aria-hidden="true" />
                  Download PNG
                </button>
                <button
                  type="button"
                  onClick={() =>
                    openFullscreen({
                      url: finalArtwork.url,
                      title: finalArtwork.title || harmonisation?.title || "Final textile artwork",
                      version: finalArtwork.version,
                    })
                  }
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/[0.03] px-3 py-3 font-mono text-[10px] uppercase tracking-[0.12em] text-bone transition-colors hover:border-[#8f7bff] hover:bg-[#8f7bff]/10"
                >
                  <Maximize2 size={14} aria-hidden="true" />
                  Fullscreen
                </button>
                <a
                  href={displayLink}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/[0.03] px-3 py-3 font-mono text-[10px] uppercase tracking-[0.12em] text-bone transition-colors hover:border-[#d8f26b] hover:bg-[#d8f26b]/10"
                >
                  <Monitor size={14} aria-hidden="true" />
                  Projection
                </a>
              </div>
              {downloadError ? (
                <p className="mt-3 text-xs leading-relaxed text-[#f0b7a6]" role="status">
                  {downloadError}
                </p>
              ) : null}

              {session.artworkHistory.length > 1 ? (
                <div className="mt-7">
                  <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-bone-faint">
                    Previous blends
                  </p>
                  <div className="mt-3 flex flex-wrap gap-3">
                    {[...session.artworkHistory].reverse().map((entry) => (
                      <button
                        key={`${entry.version}-${entry.imageUrl}`}
                        type="button"
                        onClick={() =>
                          setLightbox({
                            url: entry.imageUrl,
                            title: entry.title || "Textile artwork",
                            version: entry.version,
                          })
                        }
                        className="group relative w-24 overflow-hidden rounded-xl border border-white/15 transition-colors hover:border-[#8f7bff]"
                        title={`Version ${entry.version}`}
                      >
                        <SafeImage
                          src={entry.imageUrl}
                          alt={`Version ${entry.version} of the abstract textile artwork`}
                          fallbackLabel="Version unavailable"
                          className="block aspect-[4/5] w-full object-cover"
                        />
                        <span className="absolute bottom-1 left-1 rounded bg-black/65 px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.1em] text-white">
                          v{entry.version}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>

            <div className="lg:col-span-4">
              <div className="rounded-[28px] border border-white/10 bg-[#0f0f15] p-6 sm:p-7">
                <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#c4b5fd]">Art direction</p>
                <h3 className="mt-2 font-serif text-3xl text-bone">
                  {harmonisation?.title || finalArtwork.title || "Textile artwork"}
                </h3>
                <p className="mt-4 text-sm leading-relaxed text-bone-dim">
                  {harmonisation?.art_direction || finalArtwork.artDirection}
                </p>
                {harmonisation?.visual_analysis ? (
                  <div className="mt-5 rounded-xl border border-white/10 bg-white/[0.02] p-4">
                    <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-bone-faint">Gemini canvas reading</p>
                    <p className="mt-2 text-xs leading-relaxed text-bone-dim">{harmonisation.visual_analysis}</p>
                  </div>
                ) : null}
                {harmonisation?.design_direction?.length ? (
                  <div className="mt-5">
                    <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-bone-faint">Design direction</p>
                    <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-bone-dim">
                      {harmonisation.design_direction.slice(0, 5).map((note) => (
                        <li key={note} className="flex gap-2">
                          <span aria-hidden="true" className="mt-1.5 h-1 w-1 shrink-0 bg-[#8f7bff]" />
                          {note}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {harmonisation?.palette?.length ? (
                  <div className="mt-6">
                    <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-bone-faint">Palette</p>
                    <ul className="mt-3 flex flex-wrap gap-2">
                      {harmonisation.palette.map((entry) => (
                        <li
                          key={`${entry.name}-${entry.hex}`}
                          className="inline-flex items-center gap-2 rounded-full border border-white/12 px-2.5 py-1.5 font-mono text-[9px] uppercase tracking-[0.1em] text-bone-dim"
                        >
                          <span
                            aria-hidden="true"
                            className="h-3 w-3 rounded-full border border-white/25"
                            style={{ backgroundColor: entry.hex }}
                          />
                          {entry.name}
                          <span className="text-bone-faint">{entry.hex}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                <div className="mt-6 grid gap-5 sm:grid-cols-2">
                  {harmonisation?.harmony_notes?.length ? (
                    <div>
                      <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-bone-faint">
                        Harmony choices
                      </p>
                      <ul className="mt-2 space-y-2 text-xs leading-relaxed text-bone-dim">
                        {harmonisation.harmony_notes.slice(0, 5).map((note) => (
                          <li key={note} className="flex gap-2">
                            <span aria-hidden="true" className="mt-1.5 h-1 w-1 shrink-0 bg-[#8f7bff]" />
                            {note}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {harmonisation?.texture_notes?.length ? (
                    <div>
                      <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-bone-faint">
                        Texture and finishing
                      </p>
                      <ul className="mt-2 space-y-2 text-xs leading-relaxed text-bone-dim">
                        {harmonisation.texture_notes.slice(0, 5).map((note) => (
                          <li key={note} className="flex gap-2">
                            <span aria-hidden="true" className="mt-1.5 h-1 w-1 shrink-0 bg-[#d8f26b]" />
                            {note}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>

                {harmonisation?.motifs?.length ? (
                  <div className="mt-6">
                    <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-bone-faint">
                      Preserved motifs
                    </p>
                    <p className="mt-2 text-xs leading-relaxed text-bone-dim">
                      {harmonisation.motifs.join(" · ")}
                    </p>
                  </div>
                ) : null}

                <div className="mt-6 border-t border-white/10 pt-4 font-mono text-[9px] uppercase tracking-[0.14em] text-bone-faint">
                  <p>
                    Text model: {harmonisation?.analysisModel || "Gemini"} · Image model:{" "}
                    {harmonisation?.artworkModel || finalArtwork.model || "Gemini"}
                  </p>
                  <p className="mt-1">Flat 2D print artwork · suitable for fabric printing and projection mapping</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-10 rounded-[28px] border border-dashed border-white/15 bg-white/[0.02] p-7 text-center">
          <Sparkles size={22} aria-hidden="true" className="mx-auto text-[#c4b5fd]" />
          <p className="mt-3 font-serif text-2xl text-bone">
            {savedCombinedCanvas ? "Your complete canvas is safe." : "Your final textile artwork will appear here."}
          </p>
          {savedCombinedCanvas ? (
            <>
              <p className="mx-auto mt-2 max-w-2xl text-sm leading-relaxed text-bone-dim">
                {blendError
                  ? "The last AI image-generation attempt did not complete. Your layers and the complete combined canvas are saved. This is the raw combined canvas, not final AI artwork. Retry BLEND ALL when quota is available."
                  : "This is the complete combined canvas saved before AI generation. It is the raw canvas, not final AI artwork. Press BLEND ALL to create the final textile artwork."}
              </p>
              <div className="mx-auto mt-6 max-w-md overflow-hidden rounded-[22px] border border-white/15 bg-[#0d0d12] p-3 text-left">
                <SafeImage
                  src={savedCombinedCanvas.url}
                  alt={`Saved complete raw combined canvas, version ${savedCombinedCanvas.version}`}
                  fallbackLabel="Saved canvas could not be loaded"
                  className="block aspect-[4/5] w-full rounded-xl object-cover"
                />
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 px-1 pb-1">
                  <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-bone-dim">
                    Saved raw canvas · v{savedCombinedCanvas.version} · {savedCombinedCanvas.width} × {savedCombinedCanvas.height} px
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setLightbox({
                          url: savedCombinedCanvas.url,
                          title: "Saved complete raw canvas",
                          version: savedCombinedCanvas.version,
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-2.5 py-2 font-mono text-[9px] uppercase tracking-[0.12em] text-bone hover:border-[#8f7bff]"
                    >
                      <Eye size={12} aria-hidden="true" />
                      Preview
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void downloadArtwork(
                          savedCombinedCanvas.url,
                          `threadform-combined-canvas-${session.code}-v${savedCombinedCanvas.version}.png`,
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-2.5 py-2 font-mono text-[9px] uppercase tracking-[0.12em] text-bone hover:border-[#d8f26b]"
                    >
                      <Download size={12} aria-hidden="true" />
                      Download canvas
                    </button>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <p className="mx-auto mt-2 max-w-xl text-sm leading-relaxed text-bone-dim">
              Press <span className="text-bone">BLEND ALL</span> when the shared canvas is ready. Gemini will analyse
              the complete combined canvas and the image model will create a high-resolution abstract textile print.
            </p>
          )}
        </div>
      )}

      {/* Individual contribution drawing interface */}
      <div id="contribute" className="mt-16 scroll-mt-24">
        <div className="grid gap-6 border-b border-line pb-6 md:grid-cols-12 md:items-end">
          <div className="md:col-span-8">
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#c4b5fd]">
              Add to the shared canvas
            </p>
            <h2 className="display mt-3 max-w-3xl text-4xl text-bone md:text-5xl">
              Draw your layer. <span className="italic text-bone-dim">Add it to the whole.</span>
            </h2>
          </div>
          <p className="max-w-md text-sm leading-relaxed text-bone-dim md:col-span-4">
            Your marks become a transparent layer on the one shared canvas. Add as many layers as you like — patterns,
            textures, shapes and freehand drawing all live together.
          </p>
        </div>

        <div className="mt-8 grid gap-8 lg:grid-cols-12">
          <div className="lg:col-span-8">
            <CollabCanvas ref={canvasRef} persistKey={session.code} onDraftStateChange={setDraftState} />
          </div>
          <div className="lg:col-span-4">
            <div className="sticky top-24 rounded-[28px] border border-[#8f7bff]/30 bg-gradient-to-b from-[#15141f] to-[#0f0f15] p-6">
              <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#c4b5fd]">Add your work</p>
              <h3 className="mt-2 font-serif text-3xl text-bone">Join the shared canvas.</h3>
              <p className="mt-3 text-sm leading-relaxed text-bone-dim">
                You are drawing as <span className="text-bone">{session.me?.name || "guest"}</span>. When you add your
                layer, everyone sees it on the shared canvas.
              </p>

              <div className="mt-6">
                <label htmlFor="layer-note" className="field-label">
                  Layer note <span className="normal-case tracking-normal text-bone-faint">(optional)</span>
                </label>
                <input
                  id="layer-note"
                  type="text"
                  value={layerNote}
                  onChange={(event) => setLayerNote(event.target.value)}
                  maxLength={180}
                  placeholder="e.g. violet petals + citron grain"
                  className="field-input"
                  autoComplete="off"
                />
              </div>

              {session.status === "blending" ? (
                <Notice tone="accent" className="mt-5">
                  A blend is running. Wait for Gemini to finish, then add more layers if you want.
                </Notice>
              ) : null}
              {addSuccess ? (
                <div className="mt-5 flex items-start gap-2 rounded-xl border border-[#d8f26b]/40 bg-[#d8f26b]/[0.06] p-3 text-xs leading-relaxed text-[#e7f6a6]" role="status">
                  <Check size={15} aria-hidden="true" className="mt-0.5 shrink-0" />
                  Your layer is on the shared canvas. Everyone can see it now.
                </div>
              ) : null}
              {addError ? (
                <Notice tone="error" className="mt-5">
                  {addError}
                </Notice>
              ) : null}
              {draftState?.hasLocalDraft ? (
                <div
                  role="status"
                  className="mt-4 rounded-xl border border-[#8f7bff]/35 bg-[#8f7bff]/10 p-3 text-xs leading-relaxed text-[#d9d0ff]"
                >
                  {draftState.restored
                    ? "Restored your unsaved layer from this device. It is not on the server yet."
                    : draftState.savedLocally
                      ? "Saved on this device — not yet added to the shared canvas."
                      : "This browser could not save a local copy (storage is full or blocked). Keep this tab open until you add your layer."}
                </div>
              ) : null}

              <button
                type="button"
                onClick={() => void handleAddLayer()}
                disabled={addingLayer || isBlending}
                className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#8f7bff] to-[#b9a7ff] px-5 py-4 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-[#0b0b0c] transition-transform hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {addingLayer ? <Loader2 size={17} className="animate-spin" aria-hidden="true" /> : <Plus size={17} aria-hidden="true" />}
                {addingLayer ? "Adding layer…" : addError ? "Retry adding layer" : "Add to shared canvas"}
              </button>
              <p className="mt-3 text-xs leading-relaxed text-bone-faint">
                Your work is exported as a transparent PNG layer, up to 5 MB. You can remove your own layer later. Unsaved
                work stays in this browser until the server confirms your layer.
              </p>

              <div className="mt-6 border-t border-white/10 pt-4">
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-bone-faint">Your layers</p>
                <p className="mt-2 font-serif text-2xl text-bone">
                  {session.contributions.filter((item) => item.isMe).length}
                </p>
                <a
                  href="#contributions"
                  className="mt-2 inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-bone-dim transition-colors hover:text-bone"
                >
                  See all contributions
                  <ArrowUpRight size={12} aria-hidden="true" />
                </a>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Individual contributions */}
      <div id="contributions" className="mt-16 scroll-mt-24">
        <div className="flex flex-col gap-3 border-b border-line pb-5 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-bone-faint">
              Individual contributions
            </p>
            <h2 className="display mt-3 text-4xl text-bone md:text-5xl">
              Every mark, <span className="italic text-bone-dim">credited.</span>
            </h2>
          </div>
          <p className="max-w-sm text-sm leading-relaxed text-bone-dim">
            Adjust each layer's opacity and intensity. All layers stay visible in the shared canvas and in the final
            Gemini artwork.
          </p>
        </div>

        {actionError && !session.blendError ? (
          <Notice tone="error" className="mt-5">
            {actionError}
          </Notice>
        ) : null}

        {session.contributions.length === 0 ? (
          <div className="mt-8 rounded-[28px] border border-dashed border-white/15 bg-white/[0.02] p-8 text-center">
            <p className="font-serif text-2xl text-bone">No contributions yet.</p>
            <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-bone-dim">
              Add the first layer using the drawing studio above. Every participant's work appears here with their name.
            </p>
          </div>
        ) : (
          <div className="mt-8 grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
            {session.contributions.map((item) => (
              <ContributionCard
                key={item.id}
                item={item}
                disabled={isBlending}
                onOpacity={(value) => updateContributionSetting(item.id, "opacity", value)}
                onIntensity={(value) => updateContributionSetting(item.id, "intensity", value)}
                onRemove={() => void handleRemoveContribution(item.id)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Fullscreen / preview lightbox */}
      {lightbox ? (
        <div
          ref={lightboxRef}
          role="dialog"
          aria-modal="true"
          aria-label={`${lightbox.title} preview`}
          className="fixed inset-0 z-[100] flex flex-col bg-[#070709]/95 backdrop-blur-md"
        >
          <div className="flex items-center justify-between gap-4 border-b border-white/10 px-5 py-4">
            <div className="min-w-0">
              <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-[#c4b5fd]">
                Textile artwork · version {lightbox.version}
              </p>
              <p className="truncate font-serif text-2xl text-bone">{lightbox.title}</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  void downloadArtwork(
                    lightbox.url,
                    `threadform-textile-${session.code}-v${lightbox.version}.png`,
                  )
                }
                className="inline-flex items-center gap-2 rounded-full border border-white/20 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.12em] text-bone-dim transition-colors hover:border-white hover:text-bone"
              >
                <Download size={13} aria-hidden="true" />
                <span className="hidden sm:inline">Download</span>
              </button>
              <button
                type="button"
                onClick={() => openFullscreen(lightbox)}
                className="inline-flex items-center gap-2 rounded-full border border-white/20 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.12em] text-bone-dim transition-colors hover:border-white hover:text-bone"
              >
                <Maximize2 size={13} aria-hidden="true" />
                <span className="hidden sm:inline">Fullscreen</span>
              </button>
              <button
                type="button"
                onClick={closeLightbox}
                aria-label="Close preview"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/20 text-bone transition-colors hover:border-white"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center p-4 sm:p-8">
            <SafeImage
              src={lightbox.url}
              alt={lightbox.title}
              fallbackLabel="This artwork could not be loaded"
              className="max-h-full min-h-[40vh] max-w-full min-w-[240px] rounded-xl object-contain shadow-[0_30px_90px_rgba(0,0,0,0.6)]"
            />
          </div>
        </div>
      ) : null}
    </section>
  );
}

function setInitialRoute() {
  if (typeof window !== "undefined") {
    window.history.replaceState(null, "", "/studio/collab");
  }
}

interface ContributionCardProps {
  item: CollabContribution;
  disabled: boolean;
  onOpacity: (value: number) => void;
  onIntensity: (value: number) => void;
  onRemove: () => void;
}

function ContributionCard({ item, disabled, onOpacity, onIntensity, onRemove }: ContributionCardProps) {
  return (
    <article className="overflow-hidden rounded-[24px] border border-white/10 bg-[#0f0f15]">
      <div
        className="relative aspect-[4/5] overflow-hidden border-b border-white/10"
        style={{ backgroundColor: "#efe9dc" }}
      >
        <SafeImage
          src={item.imageUrl}
          alt={`Contribution ${item.number} by ${item.participantName}`}
          fallbackLabel="Layer image unavailable"
          loading="lazy"
          className="block h-full w-full object-contain"
        />
        <span className="absolute left-3 top-3 rounded-full border border-white/20 bg-black/50 px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.12em] text-white backdrop-blur-sm">
          Layer {String(item.number).padStart(2, "0")}
        </span>
        {item.isMe ? (
          <button
            type="button"
            onClick={onRemove}
            disabled={disabled}
            className="absolute right-3 top-3 rounded-full border border-white/25 bg-black/55 px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.12em] text-white backdrop-blur-sm transition-colors hover:border-[#e0856c] hover:text-[#f0b7a6] disabled:opacity-40"
          >
            Remove
          </button>
        ) : null}
      </div>
      <div className="p-4">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#8f7bff]/25 font-mono text-[10px] uppercase text-[#d9d0ff]">
            {item.participantName.slice(0, 1).toUpperCase()}
          </span>
          <p className="min-w-0 truncate text-sm text-bone">
            {item.participantName}
            {item.isMe ? <span className="text-bone-faint"> (you)</span> : null}
          </p>
        </div>
        {item.note ? (
          <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-bone-dim">{item.note}</p>
        ) : (
          <p className="mt-2 text-xs italic text-bone-faint">No layer note.</p>
        )}
        <div className="mt-4 space-y-3">
          <label className="block">
            <span className="flex items-center justify-between font-mono text-[9px] uppercase tracking-[0.12em] text-bone-faint">
              Opacity
              <span className="text-bone-dim">{item.opacity}</span>
            </span>
            <input
              type="range"
              min={0}
              max={100}
              value={item.opacity}
              onChange={(event) => onOpacity(Number(event.target.value))}
              disabled={disabled}
              className="mt-1.5 h-1 w-full accent-[#8f7bff]"
              aria-label={`Opacity for ${item.participantName}'s layer ${item.number}`}
            />
          </label>
          <label className="block">
            <span className="flex items-center justify-between font-mono text-[9px] uppercase tracking-[0.12em] text-bone-faint">
              Intensity
              <span className="text-bone-dim">{item.intensity}</span>
            </span>
            <input
              type="range"
              min={0}
              max={100}
              value={item.intensity}
              onChange={(event) => onIntensity(Number(event.target.value))}
              disabled={disabled}
              className="mt-1.5 h-1 w-full accent-[#d8f26b]"
              aria-label={`Intensity for ${item.participantName}'s layer ${item.number}`}
            />
          </label>
        </div>
      </div>
    </article>
  );
}
