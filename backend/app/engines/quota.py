"""Shared quota and rate-limit helpers for AI image and text providers.

A 429 or quota error is not retried automatically. Retrying burns requests,
can extend a quota lockout and makes the user wait for a failure that will not
change until quota resets or billing is added.
"""

from __future__ import annotations

import re

QUOTA_MARKERS = (
    "429",
    "resource_exhausted",
    "resource exhausted",
    "quota",
    "limit: 0",
    "billing",
    "insufficient_quota",
    "exceeded your current quota",
    "daily free allocation",
    "neurons",
)

GEMINI_IMAGE_QUOTA_MESSAGE = (
    "Gemini image generation is unavailable: this API key has reached its image quota or rate limit (429). "
    "No retry was sent. Your layers and the complete combined canvas are saved. "
    "Wait for the quota to reset, or add Gemini image billing, then retry BLEND ALL. "
    "No placeholder or procedural artwork was created."
)

GEMINI_TEXT_QUOTA_MESSAGE = (
    "Gemini analysis is unavailable: this API key has reached its quota or rate limit (429). "
    "No retry was sent. Your layers and the complete combined canvas are saved. "
    "Wait for the quota to reset, or add billing, then retry BLEND ALL. "
    "No placeholder or procedural artwork was created."
)

CLOUDFLARE_IMAGE_QUOTA_MESSAGE = (
    "Cloudflare Workers AI image generation is unavailable: the free daily image allowance is used up or rate-limited (429). "
    "No retry was sent. Your layers and the complete combined canvas are saved. "
    "Wait for the allowance to reset at 00:00 UTC, then retry BLEND ALL. "
    "No placeholder or procedural artwork was created."
)


def error_text(value: object) -> str:
    return str(value or "").lower()


def is_quota_or_rate_limit(value: object, status_code: int | None = None) -> bool:
    """True for HTTP 429 and provider quota/billing errors.

    These must stop immediately: no automatic retries and no fallback model call.
    """
    if status_code == 429:
        return True
    text = error_text(value)
    return any(marker in text for marker in QUOTA_MARKERS)


def is_image_quota_exhausted(error_code: str | None, message: str | None) -> bool:
    code = (error_code or "").lower()
    if "quota" in code or "rate_limit" in code:
        return True
    return is_quota_or_rate_limit(message or "")


def extract_error_detail(raw: str, fallback: str = "") -> str:
    """Return a short single-line detail from an API error body."""
    cleaned = re.sub(r"\s+", " ", raw or "").strip()
    if not cleaned:
        return fallback
    return cleaned[:280]
