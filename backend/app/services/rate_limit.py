"""Small in-process rate limiter for sensitive API routes.

This is a single-process guard that complements the per-actor database limits.
It slows brute-force attempts against admin auth and session codes. It is not a
replacement for an edge/WAF rate limit in a multi-instance deployment.
"""

from __future__ import annotations

import threading
import time
from collections import deque

from app.errors import RateLimitError

_lock = threading.Lock()
_buckets: dict[str, deque[float]] = {}
MAX_BUCKETS = 20_000


def _prune(bucket: deque[float], now: float, window: float) -> None:
    cutoff = now - window
    while bucket and bucket[0] <= cutoff:
        bucket.popleft()


def _bucket(key: str, now: float, window: float) -> deque[float]:
    bucket = _buckets.get(key)
    if bucket is None:
        if len(_buckets) >= MAX_BUCKETS:
            # Bound memory: drop stale buckets before adding a new one.
            for old_key in list(_buckets)[: MAX_BUCKETS // 4]:
                old = _buckets.get(old_key)
                if old is not None:
                    _prune(old, now, max(window, 300.0))
                    if not old:
                        _buckets.pop(old_key, None)
        bucket = deque()
        _buckets[key] = bucket
    _prune(bucket, now, window)
    return bucket


def hit(key: str, *, limit: int, window_seconds: float, message: str | None = None) -> None:
    """Record one event and raise RateLimitError when the limit is exceeded."""
    now = time.monotonic()
    with _lock:
        bucket = _bucket(key, now, window_seconds)
        if len(bucket) >= limit:
            raise RateLimitError(
                message or "Too many requests. Wait a moment and try again.",
                code="rate_limited",
            )
        bucket.append(now)


def is_blocked(key: str, *, limit: int, window_seconds: float) -> bool:
    now = time.monotonic()
    with _lock:
        bucket = _buckets.get(key)
        if bucket is None:
            return False
        _prune(bucket, now, window_seconds)
        return len(bucket) >= limit


def record(key: str, *, window_seconds: float) -> None:
    now = time.monotonic()
    with _lock:
        bucket = _bucket(key, now, window_seconds)
        bucket.append(now)


def reset() -> None:
    """Clear all buckets (used by tests)."""
    with _lock:
        _buckets.clear()


def client_ip(request) -> str:
    """Return a stable client identifier for throttling.

    The production host sits behind Cloudflare, which sets and overwrites
    CF-Connecting-IP. Use that first. Otherwise use the right-most value in
    X-Forwarded-For (the address added by the closest trusted proxy). The
    left-most value can be invented by the caller and would let a client bypass
    IP throttles. Forwarded values are only a throttling hint, never used for
    authorization.
    """
    headers = getattr(request, "headers", {}) or {}
    cf_ip = (headers.get("cf-connecting-ip") or "").strip()
    if cf_ip:
        return cf_ip[:80]
    forwarded = [part.strip() for part in (headers.get("x-forwarded-for") or "").split(",") if part.strip()]
    if forwarded:
        return forwarded[-1][:80]
    client = getattr(request, "client", None)
    host = getattr(client, "host", None)
    return str(host or "unknown")[:80]
