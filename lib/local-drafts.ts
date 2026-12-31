/**
 * Local draft storage helpers for canvas work.
 *
 * Drafts are stored only in the user's browser. They contain artwork strokes
 * and uploaded image data, never session codes as credentials and never admin
 * tokens. The stored JSON is treated as untrusted on read and validated by the
 * canvas components before use.
 */

import { safeLocalRemove, safeLocalSet, type DraftStorageResult } from "@/lib/resilience";

export const COLLAB_DRAFT_PREFIX = "threadform-collab-draft:";
export const SKETCH_DRAFT_KEY = "threadform-sketch-draft:v1";

export function collabDraftKey(sessionCode: string): string {
  return `${COLLAB_DRAFT_PREFIX}${sessionCode}`;
}

export function saveDraft(key: string, payload: unknown): DraftStorageResult {
  try {
    return safeLocalSet(key, JSON.stringify(payload));
  } catch {
    return "unavailable";
  }
}

export function removeDraft(key: string): void {
  safeLocalRemove(key);
}
