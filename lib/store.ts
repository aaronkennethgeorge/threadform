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
