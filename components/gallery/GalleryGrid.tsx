"use client";

import { useEffect, useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { SketchCard } from "@/components/gallery/SketchCard";
import { Button } from "@/components/ui/Button";
import { getGuestId, isBackendConfigured, toggleSketchVote } from "@/lib/api";
import { SKETCH_CATEGORIES } from "@/lib/constants";
import { useExploreStore, type CategoryFilter } from "@/lib/store";
import type { Sketch } from "@/lib/types";

const PAGE_SIZE = 6;

interface FilterChipProps {
  active: boolean;
  label: string;
  count: number;
  onClick: () => void;
}

function FilterChip({ active, label, count, onClick }: FilterChipProps) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`inline-flex items-center gap-2 border px-3.5 py-2.5 font-mono text-[10px] uppercase tracking-[0.16em] transition-colors ${
        active ? "border-citron bg-citron text-ink" : "border-bone/15 text-bone-dim hover:border-bone/45 hover:text-bone"
      }`}
    >
      {label}
      <span className={`tabular-nums ${active ? "text-ink/60" : "text-bone-faint"}`}>{count}</span>
    </button>
  );
}

interface GalleryGridProps {
  /** All sketches, loaded on the server through the data service. */
  sketches: Sketch[];
}

/**
 * Filterable, searchable sketch gallery.
 * Filters and likes live in the shared explore store; likes persist in this
 * browser and are also sent to the backend votes table when connected.
 * Six sketches render at first; more load on request.
 */
export function GalleryGrid({ sketches }: GalleryGridProps) {
  const query = useExploreStore((state) => state.query);
  const category = useExploreStore((state) => state.category);
  const likedIds = useExploreStore((state) => state.likedIds);
  const setQuery = useExploreStore((state) => state.setQuery);
  const setCategory = useExploreStore((state) => state.setCategory);
  const toggleLike = useExploreStore((state) => state.toggleLike);
  const resetFilters = useExploreStore((state) => state.resetFilters);
  const backendConnected = isBackendConfigured;

  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const handleToggleLike = (sketchId: string) => {
    toggleLike(sketchId);
    if (backendConnected) {
      // Fire-and-forget: the local like updates at once, the vote row follows.
      void toggleSketchVote(sketchId, getGuestId());
    }
  };

  // Load saved likes after mount so server and client markup match.
  useEffect(() => {
    void useExploreStore.persist.rehydrate();
  }, []);

  // Start from the first page whenever the filters change.
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [query, category]);

  const counts = useMemo(() => {
    const map = new Map<CategoryFilter, number>();
    map.set("all", sketches.length);
    for (const sketch of sketches) {
      map.set(sketch.category, (map.get(sketch.category) ?? 0) + 1);
    }
    return map;
  }, [sketches]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sketches.filter((sketch) => {
      if (category !== "all" && sketch.category !== category) return false;
      if (!q) return true;
      return [sketch.title, sketch.description, sketch.contributorName, ...sketch.tags].some((value) =>
        value.toLowerCase().includes(q),
      );
    });
  }, [sketches, category, query]);

  const visible = filtered.slice(0, visibleCount);
  const likedSet = useMemo(() => new Set(likedIds), [likedIds]);
  const hasFilters = query.trim().length > 0 || category !== "all";

  return (
    <div>
      {/* Toolbar */}
      <div className="grid gap-8 border-y border-line py-8 lg:grid-cols-12 lg:items-center">
        <div className="lg:col-span-4">
          <label htmlFor="gallery-search" className="sr-only">
            Search sketches by title, tag or contributor
          </label>
          <div className="relative">
            <Search
              size={15}
              aria-hidden="true"
              className="pointer-events-none absolute left-0 top-1/2 -translate-y-1/2 text-bone-faint"
            />
            <input
              id="gallery-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search title, tag or contributor"
              autoComplete="off"
              className="field-input pl-6 pr-8 [&::-webkit-search-cancel-button]:hidden"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear search"
                className="absolute right-0 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center text-bone-faint transition-colors hover:text-bone"
              >
                <X size={15} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>

        <div role="group" aria-label="Filter sketches by category" className="flex flex-wrap gap-2 lg:col-span-8 lg:justify-end">
          <FilterChip active={category === "all"} label="All" count={counts.get("all") ?? 0} onClick={() => setCategory("all")} />
          {SKETCH_CATEGORIES.map((option) => (
            <FilterChip
              key={option.id}
              active={category === option.id}
              label={option.label}
              count={counts.get(option.id) ?? 0}
              onClick={() => setCategory(option.id)}
            />
          ))}
        </div>
      </div>

      {/* Result summary */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <p aria-live="polite" className="eyebrow text-bone-faint">
          Showing {visible.length} of {filtered.length} {filtered.length === 1 ? "sketch" : "sketches"}
          {hasFilters ? " · filtered" : ""}
        </p>
        <div className="flex items-center gap-5">
          <p className="hidden text-xs text-bone-faint sm:block">
            {backendConnected
              ? "Likes are saved in this browser and recorded on the backend."
              : "Your likes are saved in this browser only."}
          </p>
          {hasFilters ? (
            <button
              type="button"
              onClick={resetFilters}
              className="font-mono text-[10px] uppercase tracking-[0.16em] text-bone-dim underline decoration-bone/30 underline-offset-4 transition-colors hover:text-citron"
            >
              Reset filters
            </button>
          ) : null}
        </div>
      </div>

      {/* Grid or empty state */}
      {visible.length === 0 ? (
        <div className="mt-10 border border-dashed border-bone/20 px-6 py-20 text-center">
          <p className="font-serif text-3xl text-bone">No sketches match that search.</p>
          <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-bone-dim">
            Try a different word, or clear the filters to see all {sketches.length} sketches again.
          </p>
          <Button type="button" variant="secondary" size="sm" className="mt-7" onClick={resetFilters}>
            Reset filters
          </Button>
        </div>
      ) : (
        <>
          <ul className="mt-10 grid grid-cols-1 gap-x-6 gap-y-14 sm:grid-cols-2 lg:grid-cols-3 lg:gap-x-8">
            {visible.map((sketch) => (
              <li key={sketch.id}>
                <SketchCard sketch={sketch} liked={likedSet.has(sketch.id)} onToggleLike={handleToggleLike} />
              </li>
            ))}
          </ul>

          {filtered.length > visibleCount ? (
            <div className="mt-16 flex flex-col items-center gap-4 border-t border-line pt-10">
              <Button type="button" variant="secondary" size="md" onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}>
                Show more sketches
              </Button>
              <p className="text-xs text-bone-faint">
                {visibleCount} of {filtered.length} shown. More images load only when you ask for them.
              </p>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
