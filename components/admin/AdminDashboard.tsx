"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  Eye,
  Image as ImageIcon,
  Layers,
  Loader2,
  LockKeyhole,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import {
  ApiError,
  fetchWithTimeoutResponse,
  getAdminMe,
  getAdminOverview,
  getAdminSessionDetail,
  getAdminSessions,
} from "@/lib/api";
import { SafeImage } from "@/components/ui/SafeImage";
import { logSafe } from "@/lib/resilience";
import type {
  AdminMe,
  AdminOverview,
  AdminSessionDetail,
  AdminSessionSummary,
} from "@/lib/types";

const TOKEN_KEY = "threadform-admin-token";

function errorText(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return fallback;
}

function formatBytes(bytes: number): string {
  if (!bytes) return "—";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function formatDate(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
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

export function AdminDashboard() {
  const [token, setToken] = useState("");
  const [savedToken, setSavedToken] = useState("");
  const [me, setMe] = useState<AdminMe | null>(null);
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [sessions, setSessions] = useState<AdminSessionSummary[]>([]);
  const [totalSessions, setTotalSessions] = useState(0);
  const [filter, setFilter] = useState("");
  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminSessionDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ url: string; title: string } | null>(null);

  const authed = Boolean(me && savedToken);

  const clearSession = useCallback(() => {
    try {
      window.sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      // Storage may be unavailable.
    }
    setMe(null);
    setOverview(null);
    setSessions([]);
    setDetail(null);
    setSelectedCode(null);
    setSavedToken("");
    setError(null);
    setDetailError(null);
  }, []);

  const loadDashboard = useCallback(async (activeToken: string, activeFilter = "") => {
    setLoading(true);
    setError(null);
    try {
      const [meData, overviewData, list] = await Promise.all([
        getAdminMe(activeToken),
        getAdminOverview(activeToken),
        getAdminSessions(activeToken, { status: activeFilter || undefined, limit: 200 }),
      ]);
      setMe(meData);
      setOverview(overviewData);
      setSessions(list.items);
      setTotalSessions(list.total);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403 || err.status === 429)) {
        clearSession();
      }
      logSafe("admin.dashboard_load_failed", {
        status: err instanceof ApiError ? err.status : 0,
        code: err instanceof ApiError ? err.code : "unknown",
      });
      setError(
        err instanceof ApiError && (err.code === "network_error" || err.code === "timeout")
          ? "The admin service could not be reached. Your previous dashboard data stays visible. Use Refresh to try again."
          : errorText(err, "The admin dashboard could not be loaded."),
      );
    } finally {
      setLoading(false);
    }
  }, [clearSession]);

  useEffect(() => {
    let stored = "";
    try {
      stored = window.sessionStorage.getItem(TOKEN_KEY) || "";
    } catch {
      stored = "";
    }
    if (stored) {
      setSavedToken(stored);
      setToken(stored);
      void loadDashboard(stored);
    }
  }, [loadDashboard]);

  useEffect(() => {
    if (!preview) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPreview(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [preview]);

  const handleLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    const clean = token.trim();
    if (!clean) {
      setError("Enter the administrator access token.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const meData = await getAdminMe(clean);
      try {
        window.sessionStorage.setItem(TOKEN_KEY, clean);
      } catch {
        // Session-only login still works until refresh if storage is unavailable.
      }
      setSavedToken(clean);
      setMe(meData);
      await loadDashboard(clean, filter);
    } catch (err) {
      setMe(null);
      setSavedToken("");
      setError(errorText(err, "Administrator sign-in failed."));
      setLoading(false);
    }
  };

  const handleLogout = () => {
    clearSession();
    setToken("");
  };

  const handleFilter = async (next: string) => {
    setFilter(next);
    if (!savedToken) return;
    setLoading(true);
    setError(null);
    try {
      const list = await getAdminSessions(savedToken, { status: next || undefined, limit: 200 });
      setSessions(list.items);
      setTotalSessions(list.total);
    } catch (err) {
      setError(errorText(err, "The session list could not be refreshed."));
    } finally {
      setLoading(false);
    }
  };

  const openSession = async (code: string) => {
    if (!savedToken) return;
    setSelectedCode(code);
    setDetail(null);
    setDetailError(null);
    setDownloadError(null);
    setDetailLoading(true);
    try {
      setDetail(await getAdminSessionDetail(code, savedToken));
    } catch (err) {
      setDetailError(errorText(err, "The session details could not be loaded."));
    } finally {
      setDetailLoading(false);
    }
  };

  const download = async (url: string, filename: string) => {
    setDownloadError(null);
    try {
      await downloadImage(url, filename);
    } catch {
      setDownloadError("Direct download was blocked. Open the image in a new tab instead.");
    }
  };

  const counts = overview?.counts;
  const system = overview?.system;

  const filterButtons = useMemo(
    () => [
      { id: "", label: "All" },
      { id: "ready", label: "Ready" },
      { id: "collecting", label: "Collecting" },
      { id: "blending", label: "Blending" },
    ],
    [],
  );

  if (!authed) {
    return (
      <section className="mx-auto flex min-h-[78vh] max-w-xl flex-col justify-center px-5 pb-24 pt-28 md:pt-36">
        <div className="rounded-[30px] border border-white/10 bg-[#0f0f15] p-7 shadow-[0_35px_100px_rgba(0,0,0,0.4)] sm:p-9">
          <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl border border-[#8f7bff]/40 bg-[#8f7bff]/15 text-[#c4b5fd]">
            <LockKeyhole size={22} aria-hidden="true" />
          </span>
          <p className="mt-6 font-mono text-[10px] uppercase tracking-[0.22em] text-[#c4b5fd]">Restricted area</p>
          <h1 className="display mt-3 text-5xl text-bone">Admin dashboard</h1>
          <p className="mt-4 text-sm leading-relaxed text-bone-dim">
            Administrator access is checked by the backend on every request. Enter the server-side admin token, or a
            Supabase administrator access token when Supabase Auth is configured.
          </p>
          <form onSubmit={(event) => void handleLogin(event)} className="mt-7 space-y-5">
            <div>
              <label htmlFor="admin-token" className="field-label">
                Administrator access token
              </label>
              <input
                id="admin-token"
                type="password"
                value={token}
                onChange={(event) => setToken(event.target.value)}
                autoComplete="off"
                spellCheck={false}
                className="field-input font-mono text-sm"
                placeholder="Paste administrator token"
              />
            </div>
            {error ? (
              <p role="alert" className="rounded-xl border border-[#e0856c]/45 bg-[#e0856c]/[0.08] p-3 text-xs leading-relaxed text-[#f6d3c8]">
                {error}
              </p>
            ) : null}
            <button
              type="submit"
              disabled={loading}
              className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-bone px-6 py-4 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-ink transition-colors hover:bg-citron disabled:opacity-60"
            >
              {loading ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <ShieldCheck size={16} aria-hidden="true" />}
              {loading ? "Checking access…" : "Unlock dashboard"}
            </button>
          </form>
          <p className="mt-5 text-[11px] leading-relaxed text-bone-faint">
            The token is kept only in this browser tab. It is never included in the page source or stored in the public
            bundle.
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-[1700px] px-5 pb-24 pt-28 md:px-8 md:pt-32">
      <div className="flex flex-col gap-5 border-b border-white/10 pb-7 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#c4b5fd]">THREADFORM · administration</p>
          <h1 className="display mt-3 text-[clamp(2.4rem,5vw,4.4rem)] text-bone">Workflow dashboard</h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-bone-dim">
            Inspect the complete journey from every original contribution, through the combined canvas and Gemini's
            analysis, to the final Cloudflare FLUX artwork and its version history.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadDashboard(savedToken, filter)}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.03] px-4 py-2.5 font-mono text-[10px] uppercase tracking-[0.14em] text-bone-dim transition-colors hover:border-white/40 hover:text-bone disabled:opacity-50"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} aria-hidden="true" />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-2 rounded-full border border-[#e0856c]/45 bg-[#e0856c]/[0.08] px-4 py-2.5 font-mono text-[10px] uppercase tracking-[0.14em] text-[#f0b7a6] transition-colors hover:bg-[#e0856c]/15"
          >
            <LogOut size={13} aria-hidden="true" />
            Secure logout
          </button>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3 text-xs text-bone-dim">
        <span className="inline-flex items-center gap-2 rounded-full border border-[#d8f26b]/35 bg-[#d8f26b]/[0.06] px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-[#e7f6a6]">
          <ShieldCheck size={12} aria-hidden="true" />
          Signed in as {me?.displayName} · {me?.authMethod === "supabase" ? "Supabase admin" : "server admin token"}
        </span>
        {me?.email ? <span>{me.email}</span> : null}
        {overview ? <span>Snapshot {formatDate(overview.generatedAt)}</span> : null}
      </div>

      {error ? (
        <div role="alert" className="mt-6 flex flex-col gap-3 rounded-2xl border border-[#e0856c]/45 bg-[#e0856c]/[0.08] p-4 text-sm leading-relaxed text-[#f6d3c8] sm:flex-row sm:items-center sm:justify-between">
          <span>{error}</span>
          {savedToken ? (
            <button
              type="button"
              onClick={() => void loadDashboard(savedToken, filter)}
              disabled={loading}
              className="inline-flex shrink-0 items-center gap-2 rounded-full border border-white/20 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.12em] text-bone transition-colors hover:border-white/50 disabled:opacity-50"
            >
              <RefreshCw size={12} className={loading ? "animate-spin" : ""} aria-hidden="true" />
              Retry
            </button>
          ) : null}
        </div>
      ) : null}

      {overview && system ? (
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: "Shared canvases", value: counts?.sessions ?? 0, detail: `${counts?.collecting ?? 0} collecting · ${counts?.blending ?? 0} blending` },
            { label: "Finished artworks", value: counts?.readyArtworks ?? 0, detail: `${counts?.contributions ?? 0} total original layers` },
            { label: "AI pipeline", value: system.mode, detail: `${system.aiProvider} · ${system.textModel}` },
            { label: "Image provider", value: "Cloudflare FLUX", detail: system.collageImageModel },
          ].map((card) => (
            <div key={card.label} className="rounded-[22px] border border-white/10 bg-[#0f0f15] p-5">
              <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-bone-faint">{card.label}</p>
              <p className="mt-3 font-serif text-3xl capitalize text-bone">{card.value}</p>
              <p className="mt-2 break-words text-[11px] leading-relaxed text-bone-dim">{card.detail}</p>
            </div>
          ))}
          <div className="rounded-[22px] border border-white/10 bg-[#0f0f15] p-5 sm:col-span-2 lg:col-span-4">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[11px] text-bone-dim">
              <span className="font-mono text-[9px] uppercase tracking-[0.16em] text-bone-faint">Runtime</span>
              <span>Database: <strong className="font-medium text-bone">{system.database}</strong></span>
              <span>Storage: <strong className="font-medium text-bone">{system.storage}</strong></span>
              <span>Supabase: <strong className="font-medium text-bone">{system.supabaseConfigured ? "configured" : "not configured"}</strong></span>
              <span>Solo image model: <strong className="font-medium text-bone">{system.soloImageModel}</strong></span>
              {counts?.sessionsWithErrors ? (
                <span className="inline-flex items-center gap-1.5 text-[#f0b7a6]">
                  <AlertTriangle size={12} aria-hidden="true" />
                  {counts.sessionsWithErrors} session{counts.sessionsWithErrors === 1 ? "" : "s"} with recorded errors
                </span>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      <div className="mt-10 grid gap-8 xl:grid-cols-12">
        <div className={`${selectedCode ? "xl:col-span-4" : "xl:col-span-12"} min-w-0`}>
          <div className="rounded-[26px] border border-white/10 bg-[#0f0f15] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#c4b5fd]">Sessions</p>
                <h2 className="mt-1 font-serif text-3xl text-bone">{totalSessions} shared canvases</h2>
              </div>
              <div className="flex flex-wrap gap-1 rounded-full border border-white/10 p-1">
                {filterButtons.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => void handleFilter(option.id)}
                    aria-pressed={filter === option.id}
                    className={`rounded-full px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.12em] transition-colors ${
                      filter === option.id ? "bg-bone text-ink" : "text-bone-dim hover:text-bone"
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-5 space-y-2">
              {loading && sessions.length === 0 ? (
                <div className="flex items-center gap-2 p-4 text-sm text-bone-dim">
                  <Loader2 size={16} className="animate-spin" aria-hidden="true" /> Loading sessions…
                </div>
              ) : sessions.length === 0 ? (
                <p className="rounded-xl border border-dashed border-white/10 p-5 text-sm text-bone-dim">No sessions match this filter.</p>
              ) : (
                sessions.map((session) => (
                  <button
                    key={session.code}
                    type="button"
                    onClick={() => void openSession(session.code)}
                    className={`flex w-full items-center gap-4 rounded-2xl border p-3 text-left transition-colors ${
                      selectedCode === session.code
                        ? "border-[#8f7bff]/60 bg-[#8f7bff]/10"
                        : "border-white/8 bg-white/[0.02] hover:border-white/25"
                    }`}
                  >
                    <div className="h-16 w-14 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-paper">
                      {session.finalArtworkUrl ? (
                        <SafeImage src={session.finalArtworkUrl} alt="Final artwork thumbnail" className="h-full w-full object-cover" />
                      ) : session.combinedCanvasUrl ? (
                        <SafeImage src={session.combinedCanvasUrl} alt="Combined canvas thumbnail" className="h-full w-full object-cover opacity-80" />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-paper-dim">
                          <ImageIcon size={16} aria-hidden="true" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-medium text-bone">{session.title}</span>
                        <span className="rounded-full border border-white/12 px-2 py-0.5 font-mono text-[8px] uppercase tracking-[0.12em] text-bone-dim">
                          {session.status}
                        </span>
                        {session.blendErrorCode ? (
                          <span className="rounded-full border border-[#e0856c]/40 px-2 py-0.5 font-mono text-[8px] uppercase tracking-[0.1em] text-[#f0b7a6]">
                            {session.blendErrorCode}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 truncate font-mono text-[9px] uppercase tracking-[0.12em] text-bone-faint">
                        {session.code} · {session.contributionCount} layers · {session.participantCount} artists · {formatDate(session.updatedAt)}
                      </p>
                      <p className="mt-1 truncate text-[11px] text-bone-dim">
                        {session.artworkTitle || session.brief || "No artwork title yet"}
                      </p>
                    </div>
                    <Eye size={15} aria-hidden="true" className="shrink-0 text-bone-faint" />
                  </button>
                ))
              )}
            </div>
          </div>
        </div>

        {selectedCode ? (
          <div className="min-w-0 xl:col-span-8">
            <div className="rounded-[26px] border border-white/10 bg-[#0f0f15] p-5 sm:p-7">
              <button
                type="button"
                onClick={() => {
                  setSelectedCode(null);
                  setDetail(null);
                  setDetailError(null);
                }}
                className="inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-bone-dim hover:text-bone"
              >
                <ArrowLeft size={13} aria-hidden="true" />
                Back to all sessions
              </button>

              {detailLoading ? (
                <div className="flex min-h-[30vh] items-center justify-center gap-3 text-sm text-bone-dim">
                  <Loader2 size={18} className="animate-spin" aria-hidden="true" /> Opening complete session journey…
                </div>
              ) : detailError ? (
                <div role="alert" className="mt-5 rounded-xl border border-[#e0856c]/45 bg-[#e0856c]/[0.08] p-4 text-sm text-[#f6d3c8]">
                  {detailError}
                </div>
              ) : detail ? (
                <div className="mt-5">
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/10 pb-5">
                    <div>
                      <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-[#c4b5fd]">Session {detail.code}</p>
                      <h2 className="mt-1 font-serif text-4xl text-bone">{detail.title}</h2>
                      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-bone-dim">{detail.brief || "No brief provided."}</p>
                    </div>
                    <div className="flex flex-col items-start gap-1 font-mono text-[9px] uppercase tracking-[0.12em] text-bone-faint sm:items-end">
                      <span>Status: {detail.status}</span>
                      <span>Owner: {detail.ownerName}</span>
                      <span>Created: {formatDate(detail.createdAt)}</span>
                      <span>Updated: {formatDate(detail.updatedAt)}</span>
                    </div>
                  </div>

                  {/* A. Original contributions */}
                  <section className="mt-7">
                    <div className="flex items-center gap-2">
                      <Layers size={16} aria-hidden="true" className="text-[#c4b5fd]" />
                      <h3 className="font-mono text-[10px] uppercase tracking-[0.18em] text-bone">A. Original contributions</h3>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-bone-dim">
                      {detail.contributionCount} individual layers from {detail.participantCount} participants. Each layer is stored separately and keeps its contributor name, dimensions, note and blend controls.
                    </p>
                    {detail.contributions.length === 0 ? (
                      <p className="mt-4 rounded-xl border border-dashed border-white/10 p-4 text-sm text-bone-dim">No layers have been added yet.</p>
                    ) : (
                      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        {detail.contributions.map((item) => (
                          <article key={item.id} className="overflow-hidden rounded-2xl border border-white/10 bg-white/[0.02]">
                            <button
                              type="button"
                              onClick={() => setPreview({ url: item.imageUrl, title: `Contribution ${item.number} — ${item.participantName}` })}
                              className="block w-full bg-[#111116]"
                              aria-label={`Preview contribution ${item.number} by ${item.participantName}`}
                            >
                              <SafeImage src={item.imageUrl} alt={`Contribution ${item.number} by ${item.participantName}`} fallbackLabel="Layer image unavailable" className="block aspect-[4/5] w-full object-contain" />
                            </button>
                            <div className="p-3">
                              <div className="flex items-center justify-between gap-2">
                                <p className="truncate text-sm text-bone">#{item.number} · {item.participantName}</p>
                                <button
                                  type="button"
                                  onClick={() => void download(item.imageUrl, `threadform-${detail.code}-layer-${item.number}.png`)}
                                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/15 text-bone-dim hover:text-bone"
                                  aria-label={`Download layer ${item.number}`}
                                >
                                  <Download size={12} aria-hidden="true" />
                                </button>
                              </div>
                              <p className="mt-1 font-mono text-[9px] uppercase tracking-[0.1em] text-bone-faint">
                                {item.width} × {item.height} px · opacity {item.opacity}% · intensity {item.intensity}%
                              </p>
                              {item.note ? <p className="mt-2 text-xs leading-relaxed text-bone-dim">{item.note}</p> : null}
                              <p className="mt-2 font-mono text-[9px] text-bone-faint">{formatDate(item.createdAt)}</p>
                            </div>
                          </article>
                        ))}
                      </div>
                    )}
                    <div className="mt-4 flex flex-wrap gap-2">
                      {detail.participants.map((participant) => (
                        <span key={participant.id} className="rounded-full border border-white/10 bg-white/[0.02] px-3 py-1.5 text-[11px] text-bone-dim">
                          {participant.name} · {participant.role} · {participant.contributionCount} {participant.contributionCount === 1 ? "layer" : "layers"}
                          {participant.online ? " · online" : ""}
                        </span>
                      ))}
                    </div>
                  </section>

                  {/* B. Combined canvas */}
                  <section className="mt-9 border-t border-white/10 pt-7">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="font-mono text-[10px] uppercase tracking-[0.18em] text-bone">B. Complete combined canvas</h3>
                        <p className="mt-2 text-xs leading-relaxed text-bone-dim">All merged contributions flattened before Gemini analysis and image generation.</p>
                      </div>
                      {detail.combinedCanvas ? (
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setPreview({ url: detail.combinedCanvas!.url, title: `${detail.title} — complete combined canvas` })}
                            className="inline-flex items-center gap-2 rounded-full border border-white/15 px-3 py-2 font-mono text-[9px] uppercase tracking-[0.12em] text-bone-dim hover:text-bone"
                          >
                            <Eye size={12} aria-hidden="true" /> View full
                          </button>
                          <button
                            type="button"
                            onClick={() => void download(detail.combinedCanvas!.url, `threadform-${detail.code}-combined-v${detail.combinedCanvas!.version}.png`)}
                            className="inline-flex items-center gap-2 rounded-full border border-white/15 px-3 py-2 font-mono text-[9px] uppercase tracking-[0.12em] text-bone-dim hover:text-bone"
                          >
                            <Download size={12} aria-hidden="true" /> Download original
                          </button>
                        </div>
                      ) : null}
                    </div>
                    {detail.combinedCanvas ? (
                      <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,280px)_1fr] sm:items-start">
                        <div className="overflow-hidden rounded-2xl border border-white/10 bg-paper">
                          <SafeImage src={detail.combinedCanvas.url} alt={`Complete combined canvas for ${detail.title}`} fallbackLabel="Combined canvas unavailable" className="block aspect-[4/5] w-full object-contain" />
                        </div>
                        <dl className="grid gap-2 rounded-2xl border border-white/10 bg-white/[0.02] p-4 text-xs text-bone-dim">
                          <div className="flex justify-between gap-3"><dt>Version</dt><dd className="text-bone">v{detail.combinedCanvas.version}</dd></div>
                          <div className="flex justify-between gap-3"><dt>Size</dt><dd className="text-bone">{detail.combinedCanvas.width} × {detail.combinedCanvas.height} px</dd></div>
                          <div className="flex justify-between gap-3"><dt>Saved</dt><dd className="text-bone">{formatDate(detail.combinedCanvas.createdAt)}</dd></div>
                          <div className="flex justify-between gap-3"><dt>AI state</dt><dd className="text-bone">{detail.blendStage || (detail.finalArtwork ? "finished" : "waiting")}</dd></div>
                          {detail.blendError ? (
                            <div className="mt-2 rounded-xl border border-[#e0856c]/40 bg-[#e0856c]/[0.08] p-3 text-[#f6d3c8]">
                              <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-[#f0b7a6]">AI error {detail.blendErrorCode ? `(${detail.blendErrorCode})` : ""}</p>
                              <p className="mt-1 break-words text-xs leading-relaxed">{detail.blendError}</p>
                            </div>
                          ) : (
                            <div className="mt-1 inline-flex items-center gap-1.5 text-[#a9d7b0]">
                              <CheckCircle2 size={12} aria-hidden="true" /> No active blend error
                            </div>
                          )}
                        </dl>
                      </div>
                    ) : (
                      <p className="mt-4 rounded-xl border border-dashed border-white/10 p-4 text-sm text-bone-dim">No combined canvas has been saved for this session yet.</p>
                    )}
                  </section>

                  {/* C. Gemini analysis */}
                  <section className="mt-9 border-t border-white/10 pt-7">
                    <div className="flex items-center gap-2">
                      <Sparkles size={16} aria-hidden="true" className="text-[#c4b5fd]" />
                      <h3 className="font-mono text-[10px] uppercase tracking-[0.18em] text-bone">C. Gemini vision analysis and art direction</h3>
                    </div>
                    {detail.geminiAnalysis ? (
                      <div className="mt-4 space-y-5">
                        <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-4">
                          <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-bone-faint">Artwork title</p>
                          <p className="mt-1 font-serif text-2xl text-bone">{detail.geminiAnalysis.title}</p>
                          {detail.geminiAnalysis.visual_analysis ? (
                            <>
                              <p className="mt-4 font-mono text-[9px] uppercase tracking-[0.14em] text-bone-faint">Canvas reading</p>
                              <p className="mt-1 text-sm leading-relaxed text-bone-dim">{detail.geminiAnalysis.visual_analysis}</p>
                            </>
                          ) : null}
                          {detail.geminiAnalysis.colour_analysis ? (
                            <>
                              <p className="mt-4 font-mono text-[9px] uppercase tracking-[0.14em] text-bone-faint">Colour analysis</p>
                              <p className="mt-1 text-sm leading-relaxed text-bone-dim">{detail.geminiAnalysis.colour_analysis}</p>
                            </>
                          ) : null}
                          <p className="mt-4 font-mono text-[9px] uppercase tracking-[0.14em] text-bone-faint">Art direction</p>
                          <p className="mt-1 text-sm leading-relaxed text-bone">{detail.geminiAnalysis.art_direction}</p>
                          <p className="mt-4 font-mono text-[9px] uppercase tracking-[0.14em] text-bone-faint">Composition</p>
                          <p className="mt-1 text-sm leading-relaxed text-bone-dim">{detail.geminiAnalysis.composition}</p>
                          <p className="mt-4 font-mono text-[9px] uppercase tracking-[0.14em] text-bone-faint">
                            Text model: {detail.geminiAnalysis.analysisModel || "—"} · Image model: {detail.geminiAnalysis.artworkModel || "—"}
                          </p>
                        </div>

                        {detail.geminiAnalysis.palette?.length ? (
                          <div>
                            <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-bone-faint">Colour palette</p>
                            <ul className="mt-2 flex flex-wrap gap-2">
                              {detail.geminiAnalysis.palette.map((entry) => (
                                <li key={`${entry.name}-${entry.hex}`} className="inline-flex items-center gap-2 rounded-full border border-white/10 px-2.5 py-1.5 font-mono text-[9px] uppercase tracking-[0.1em] text-bone-dim">
                                  <span aria-hidden="true" className="h-3 w-3 rounded-full border border-white/25" style={{ backgroundColor: entry.hex }} />
                                  {entry.name} <span className="text-bone-faint">{entry.hex}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}

                        <div className="grid gap-5 sm:grid-cols-2">
                          {detail.geminiAnalysis.motifs?.length ? (
                            <div>
                              <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-bone-faint">Motifs</p>
                              <p className="mt-2 text-xs leading-relaxed text-bone-dim">{detail.geminiAnalysis.motifs.join(" · ")}</p>
                            </div>
                          ) : null}
                          {detail.geminiAnalysis.harmony_notes?.length ? (
                            <div>
                              <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-bone-faint">Harmony choices</p>
                              <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-bone-dim">
                                {detail.geminiAnalysis.harmony_notes.map((note) => <li key={note}>· {note}</li>)}
                              </ul>
                            </div>
                          ) : null}
                          {detail.geminiAnalysis.texture_notes?.length ? (
                            <div>
                              <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-bone-faint">Texture notes</p>
                              <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-bone-dim">
                                {detail.geminiAnalysis.texture_notes.map((note) => <li key={note}>· {note}</li>)}
                              </ul>
                            </div>
                          ) : null}
                          {detail.geminiAnalysis.texture_plan?.length ? (
                            <div>
                              <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-bone-faint">Textile surface plan</p>
                              <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-bone-dim">
                                {detail.geminiAnalysis.texture_plan.map((note) => <li key={note}>· {note}</li>)}
                              </ul>
                            </div>
                          ) : null}
                          {detail.geminiAnalysis.design_direction?.length ? (
                            <div>
                              <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-bone-faint">Design decisions</p>
                              <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-bone-dim">
                                {detail.geminiAnalysis.design_direction.map((note) => <li key={note}>· {note}</li>)}
                              </ul>
                            </div>
                          ) : null}
                        </div>

                        {detail.geminiAnalysis.layer_instructions?.length ? (
                          <div>
                            <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-bone-faint">Layer direction</p>
                            <div className="mt-2 grid gap-2 sm:grid-cols-2">
                              {detail.geminiAnalysis.layer_instructions.map((layer) => (
                                <div key={layer.contribution_id} className="rounded-xl border border-white/8 bg-white/[0.02] p-3 text-xs leading-relaxed text-bone-dim">
                                  <p className="font-mono text-[9px] uppercase tracking-[0.1em] text-bone">{layer.role}</p>
                                  <p className="mt-1">{layer.notes}</p>
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : null}
                      </div>
                    ) : (
                      <p className="mt-4 rounded-xl border border-dashed border-white/10 p-4 text-sm text-bone-dim">
                        Gemini has not analysed this canvas yet. The analysis is saved when BLEND ALL runs.
                      </p>
                    )}
                  </section>

                  {/* D. Final artwork */}
                  <section className="mt-9 border-t border-white/10 pt-7">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="font-mono text-[10px] uppercase tracking-[0.18em] text-bone">D. Final AI-generated artwork</h3>
                        <p className="mt-2 text-xs leading-relaxed text-bone-dim">The actual high-resolution output from Cloudflare Workers AI FLUX, with complete generation metadata and previous versions.</p>
                      </div>
                      {detail.finalArtwork ? (
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setPreview({ url: detail.finalArtwork!.url, title: detail.finalArtwork!.title || detail.title })}
                            className="inline-flex items-center gap-2 rounded-full border border-white/15 px-3 py-2 font-mono text-[9px] uppercase tracking-[0.12em] text-bone-dim hover:text-bone"
                          >
                            <Eye size={12} aria-hidden="true" /> View full
                          </button>
                          <button
                            type="button"
                            onClick={() => void download(detail.finalArtwork!.url, `threadform-${detail.code}-final-v${detail.finalArtwork!.version}.png`)}
                            className="inline-flex items-center gap-2 rounded-full border border-[#d8f26b]/40 bg-[#d8f26b]/10 px-3 py-2 font-mono text-[9px] uppercase tracking-[0.12em] text-[#e7f6a6]"
                          >
                            <Download size={12} aria-hidden="true" /> Download PNG
                          </button>
                        </div>
                      ) : null}
                    </div>

                    {detail.finalArtwork ? (
                      <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,340px)_1fr]">
                        <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#09090c] p-2">
                          <SafeImage src={detail.finalArtwork.url} alt={detail.finalArtwork.title || "Final textile artwork"} fallbackLabel="Final artwork unavailable" className="block aspect-[4/5] w-full rounded-[16px] object-cover" />
                        </div>
                        <dl className="grid content-start gap-3 rounded-2xl border border-white/10 bg-white/[0.02] p-4 text-xs text-bone-dim">
                          <div className="flex justify-between gap-3"><dt>Title</dt><dd className="text-right text-bone">{detail.finalArtwork.title || detail.title}</dd></div>
                          <div className="flex justify-between gap-3"><dt>Version</dt><dd className="text-bone">v{detail.finalArtwork.version}</dd></div>
                          <div className="flex justify-between gap-3"><dt>Provider / model</dt><dd className="break-all text-right text-bone">{detail.finalArtwork.harmonisationMode || "—"} · {detail.finalArtwork.model || "—"}</dd></div>
                          <div className="flex justify-between gap-3"><dt>Resolution</dt><dd className="text-bone">{detail.finalArtwork.width} × {detail.finalArtwork.height} px</dd></div>
                          <div className="flex justify-between gap-3"><dt>File</dt><dd className="text-bone">{detail.finalArtwork.mimeType} · {formatBytes(detail.finalArtwork.fileSize)}</dd></div>
                          <div className="flex justify-between gap-3"><dt>Generated</dt><dd className="text-right text-bone">{formatDate(detail.finalArtwork.createdAt)}</dd></div>
                          <div className="flex justify-between gap-3"><dt>Status</dt><dd className="text-bone">{detail.artworkStale ? "Canvas changed since this version" : "Current"}</dd></div>
                          {detail.blendedAt ? <div className="flex justify-between gap-3"><dt>Blend finished</dt><dd className="text-bone">{formatDate(detail.blendedAt)}</dd></div> : null}
                          {detail.finalArtwork.harmonisationError ? (
                            <div className="rounded-xl border border-[#e0856c]/40 p-3 text-[#f6d3c8]">{detail.finalArtwork.harmonisationError}</div>
                          ) : null}
                        </dl>
                      </div>
                    ) : (
                      <p className="mt-4 rounded-xl border border-dashed border-white/10 p-4 text-sm text-bone-dim">
                        No final artwork exists for this session yet. Run BLEND ALL from the shared canvas.
                      </p>
                    )}

                    {detail.artworkHistory.length > 0 ? (
                      <div className="mt-6">
                        <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-bone-faint">Previous generations and version history ({detail.artworkHistory.length})</p>
                        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                          {[...detail.artworkHistory].reverse().map((entry) => (
                            <div key={`${entry.version}-${entry.imageUrl}`} className="flex gap-3 rounded-2xl border border-white/10 bg-white/[0.02] p-3">
                              <button
                                type="button"
                                onClick={() => setPreview({ url: entry.imageUrl, title: `${entry.title || "Textile artwork"} — version ${entry.version}` })}
                                className="h-24 w-20 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-paper"
                                aria-label={`Preview version ${entry.version}`}
                              >
                                <SafeImage src={entry.imageUrl} alt={`Version ${entry.version}`} fallbackLabel="Unavailable" className="h-full w-full object-cover" />
                              </button>
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm text-bone">v{entry.version} · {entry.title || "Untitled"}</p>
                                <p className="mt-1 font-mono text-[8px] uppercase tracking-[0.1em] text-bone-faint">{formatDate(entry.createdAt)}</p>
                                <p className="mt-1 break-all text-[10px] text-bone-dim">{entry.model || entry.harmonisationMode}</p>
                                <button
                                  type="button"
                                  onClick={() => void download(entry.imageUrl, `threadform-${detail.code}-v${entry.version}.png`)}
                                  className="mt-2 inline-flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.1em] text-bone-dim hover:text-bone"
                                >
                                  <Download size={11} aria-hidden="true" /> Download
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </section>

                  {downloadError ? <p className="mt-4 text-xs text-[#f0b7a6]" role="status">{downloadError}</p> : null}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      {preview ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={preview.title}
          className="fixed inset-0 z-[90] flex items-center justify-center overflow-y-auto bg-black/90 p-4 backdrop-blur-md sm:p-8"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPreview(null);
          }}
        >
          <div className="relative max-h-[92vh] w-full max-w-5xl">
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="absolute right-3 top-3 z-10 inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-black/60 text-white hover:border-white"
              aria-label="Close preview"
            >
              <X size={18} aria-hidden="true" />
            </button>
            <div className="overflow-hidden rounded-2xl border border-white/15 bg-[#09090c] p-2">
              <SafeImage src={preview.url} alt={preview.title} fallbackLabel="Image could not be loaded" className="mx-auto max-h-[84vh] min-h-[40vh] w-auto min-w-[240px] max-w-full object-contain" />
            </div>
            <p className="mt-3 text-center font-mono text-[10px] uppercase tracking-[0.14em] text-bone-dim">{preview.title}</p>
          </div>
        </div>
      ) : null}
    </section>
  );
}
