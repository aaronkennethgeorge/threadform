import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { SketchCategory } from "@/lib/types";

/* -------------------------------------------------------------------------- */
/* Explore gallery state                                                      */
/* -------------------------------------------------------------------------- */

export type CategoryFilter = SketchCategory | "all";

interface ExploreState {
  query: string;
  category: CategoryFilter;
  likedIds: string[];
  setQuery: (query: string) => void;
  setCategory: (category: CategoryFilter) => void;
  toggleLike: (sketchId: string) => void;
  resetFilters: () => void;
}

/**
 * Gallery filters and local likes.
 * Filter state is not persisted; liked sketch ids are kept in localStorage.
 */
export const useExploreStore = create<ExploreState>()(
  persist(
    (set) => ({
      query: "",
      category: "all",
      likedIds: [],
      setQuery: (query) => set({ query }),
      setCategory: (category) => set({ category }),
      toggleLike: (sketchId) =>
        set((state) => ({
          likedIds: state.likedIds.includes(sketchId)
            ? state.likedIds.filter((id) => id !== sketchId)
            : [...state.likedIds, sketchId],
        })),
      resetFilters: () => set({ query: "", category: "all" }),
    }),
    {
      name: "threadform-explore",
      partialize: (state) => ({ likedIds: state.likedIds }),
      // Rehydrate after mount so server and client HTML match.
      skipHydration: true,
    },
  ),
);

/* -------------------------------------------------------------------------- */
/* 3D studio viewer state                                                     */
/* -------------------------------------------------------------------------- */

export type ViewAngle = "front" | "three-quarter" | "side" | "back" | "detail" | "free";

interface StudioState {
  autoRotate: boolean;
  angle: ViewAngle;
  /** Incremented on every explicit angle or reset request. */
  viewNonce: number;
  zoomDirection: "in" | "out";
  zoomNonce: number;
  setAutoRotate: (value: boolean) => void;
  toggleAutoRotate: () => void;
  setAngle: (angle: ViewAngle) => void;
  zoom: (direction: "in" | "out") => void;
  resetView: () => void;
}

/**
 * Shared viewer preferences. `ViewerControls` (outside the canvas) writes to
 * this store; the camera rig inside the canvas reads it. `angle: "free"` means
 * the visitor has taken manual control with the pointer.
 */
export const useStudioStore = create<StudioState>()((set) => ({
  autoRotate: true,
  angle: "front",
  viewNonce: 0,
  zoomDirection: "in",
  zoomNonce: 0,
  setAutoRotate: (autoRotate) => set({ autoRotate }),
  toggleAutoRotate: () => set((state) => ({ autoRotate: !state.autoRotate })),
  setAngle: (angle) =>
    set((state) => ({
      angle,
      viewNonce: state.viewNonce + 1,
      autoRotate: angle === "free" ? state.autoRotate : false,
    })),
  zoom: (direction) =>
    set((state) => ({ zoomDirection: direction, zoomNonce: state.zoomNonce + 1 })),
  resetView: () =>
    set((state) => ({
      angle: "front",
      viewNonce: state.viewNonce + 1,
      zoomNonce: state.zoomNonce,
    })),
}));
