"use client";

import { useCallback, useEffect, useState } from "react";
import { ApiError, getContributors, getSketches } from "@/lib/api";
import type { Contributor, Sketch, SketchQuery } from "@/lib/types";

interface RequestState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Something went wrong while loading data.";
}

/** Load sketches through the data service with loading and error states. */
export function useSketches(query: SketchQuery = {}) {
  const { category, query: search, limit, offset } = query;
  const [state, setState] = useState<RequestState<Sketch[]>>({ data: null, loading: true, error: null });
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let active = true;
    setState((prev) => ({ ...prev, loading: true, error: null }));

    getSketches({ category, query: search, limit, offset })
      .then((data) => {
        if (active) setState({ data, loading: false, error: null });
      })
      .catch((error: unknown) => {
        if (active) setState({ data: null, loading: false, error: errorMessage(error) });
      });

    return () => {
      active = false;
    };
  }, [category, search, limit, offset, reloadToken]);

  const reload = useCallback(() => setReloadToken((n) => n + 1), []);

  return { ...state, reload };
}

/** Load contributor profiles through the data service. */
export function useContributors() {
  const [state, setState] = useState<RequestState<Contributor[]>>({ data: null, loading: true, error: null });
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let active = true;
    getContributors()
      .then((data) => {
        if (active) setState({ data, loading: false, error: null });
      })
      .catch((error: unknown) => {
        if (active) setState({ data: null, loading: false, error: errorMessage(error) });
      });
    return () => {
      active = false;
    };
  }, [reloadToken]);

  const reload = useCallback(() => setReloadToken((n) => n + 1), []);

  return { ...state, reload };
}
