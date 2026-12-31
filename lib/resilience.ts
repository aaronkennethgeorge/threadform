/**
 * Small client-safe helpers for resilient behaviour.
 *
 * Nothing here talks to the network and nothing here logs credentials.
 * Browser storage access is always wrapped so a private/incognito window or a
 * full storage quota never crashes the UI.
 */

const SENSITIVE_KEY = /token|secret|password|authorization|cookie|api[-_]?key|signature/i;

export type DraftStorageResult = "saved" | "unavailable" | "quota";

export function safeLocalGet(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function safeLocalSet(key: string, value: string): DraftStorageResult {
  if (typeof window === "undefined") return "unavailable";
  try {
    window.localStorage.setItem(key, value);
    return "saved";
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED") return "quota";
    return "unavailable";
  }
}

export function safeLocalRemove(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Storage may be unavailable.
  }
}

export function safeSessionGet(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function safeSessionSet(key: string, value: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.sessionStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function safeSessionRemove(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Storage may be unavailable.
  }
}

function sanitizeValue(value: unknown, depth: number): unknown {
  if (depth > 3) return "[depth-limited]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return value.length > 180 ? `${value.slice(0, 180)}…` : value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Error) return { name: value.name, message: value.message };
  if (Array.isArray(value)) return value.slice(0, 10).map((item) => sanitizeValue(item, depth + 1));
  if (typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY.test(key)) {
        result[key] = "[redacted]";
      } else {
        result[key] = sanitizeValue(entry, depth + 1);
      }
    }
    return result;
  }
  return String(value);
}

/**
 * Safe production log. Never pass tokens, headers or response bodies here.
 * The helper also strips any field that looks like a credential as a guard.
 */
export function logSafe(event: string, details?: Record<string, unknown>): void {
  if (typeof console === "undefined") return;
  try {
    const safeDetails = details ? (sanitizeValue(details, 0) as Record<string, unknown>) : undefined;
    if (process.env.NODE_ENV === "production") {
      console.warn(`[threadform] ${event}`, safeDetails ?? "");
    } else {
      console.info(`[threadform] ${event}`, safeDetails ?? "");
    }
  } catch {
    // Logging must never break the UI.
  }
}

/** Bounded retry delay for polling loops. */
export function backoffDelay(attempt: number, baseMs: number, maxMs: number): number {
  const safeAttempt = Math.max(0, Math.min(8, attempt));
  return Math.min(maxMs, baseMs * 2 ** safeAttempt);
}

export function isProbablyOffline(): boolean {
  if (typeof navigator === "undefined") return false;
  return navigator.onLine === false;
}
