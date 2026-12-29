"""Optional free image generation with Cloudflare Workers AI.

FLUX.2 [klein] 4B supports image-to-image edits through the Workers AI REST
API. It accepts the complete combined canvas as ``input_image_0`` and returns a
real AI-generated image as base64.

Free plan: 10,000 Neurons per day, reset at 00:00 UTC. The model costs about
5.37 Neurons per input 512x512 tile and 26.05 Neurons per output 512x512 tile,
so a 1024x1280 artwork costs about 130 Neurons. After the daily allowance is
used, Workers AI returns 429. We never retry that automatically.

This module only generates the final collaborative textile artwork. Gemini
still performs the text/vision art direction and structured analysis.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import io
import json
import logging
import re
from typing import Any

import httpx
from PIL import Image

from app.config import Settings
from app.engines.base import PanelArtwork, Usage
from app.engines.quota import (
    CLOUDFLARE_IMAGE_QUOTA_MESSAGE,
    extract_error_detail,
    is_quota_or_rate_limit,
)
from app.errors import ProviderError

logger = logging.getLogger("threadform.cloudflare")

CLOUDFLARE_API_ROOT = "https://api.cloudflare.com/client/v4"


def _model_url(account_id: str, model: str) -> str:
    return f"{CLOUDFLARE_API_ROOT}/accounts/{account_id}/ai/run/{model}"


def _extract_image_b64(payload: Any) -> str | None:
    """Read the image field from the documented Workers AI REST shapes."""
    result = payload.get("result") if isinstance(payload, dict) else None
    if isinstance(result, str):
        return result
    if isinstance(result, dict):
        for key in ("image", "image_b64", "b64_json", "output"):
            value = result.get(key)
            if isinstance(value, str) and value.strip():
                return value
        images = result.get("images")
        if isinstance(images, list) and images and isinstance(images[0], str):
            return images[0]
    return None


def _cloudflare_error_detail(payload: Any, raw: str) -> str:
    if isinstance(payload, dict):
        errors = payload.get("errors")
        parts: list[str] = []
        if isinstance(errors, list):
            for item in errors:
                if isinstance(item, dict):
                    message = item.get("message") or item.get("code")
                    if message is not None:
                        parts.append(str(message))
                elif item:
                    parts.append(str(item))
        if parts:
            return extract_error_detail("; ".join(parts))
        message = payload.get("message")
        if message:
            return extract_error_detail(str(message))
    return extract_error_detail(raw, "Cloudflare Workers AI returned no detail")


def _decode_image(value: str) -> tuple[bytes, str]:
    cleaned = value.strip()
    if cleaned.startswith("data:"):
        cleaned = cleaned.split(",", 1)[1] if "," in cleaned else ""
    cleaned = re.sub(r"\s+", "", cleaned)
    if not cleaned:
        raise ValueError("empty image data")
    try:
        data = base64.b64decode(cleaned, validate=False)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("invalid base64 image data") from exc
    if not data:
        raise ValueError("empty image data")
    with Image.open(io.BytesIO(data)) as image:
        image.verify()
        mime = Image.MIME.get(image.format or "PNG", "image/png")
    return data, mime


async def generate_cloudflare_collage_artwork(
    settings: Settings,
    *,
    prompt: str,
    combined_canvas: bytes,
    seed: int | None = None,
    client: httpx.AsyncClient | None = None,
) -> PanelArtwork:
    """Generate one 4:5 textile artwork from the complete combined canvas.

    Raises ``ProviderError`` with code ``image_quota_exhausted`` on HTTP 429.
    A 429 is never retried. No procedural image is made here.
    """
    account_id = (settings.cloudflare_account_id or "").strip()
    api_token = (settings.cloudflare_api_token or "").strip()
    model = (settings.cloudflare_image_model or "").strip() or "@cf/black-forest-labs/flux-2-klein-4b"
    if not account_id or not api_token:
        raise ProviderError(
            "Cloudflare Workers AI image generation is selected, but CLOUDFLARE_ACCOUNT_ID or "
            "CLOUDFLARE_API_TOKEN is missing on the server. No placeholder artwork was created.",
            code="missing_credentials",
        )

    url = _model_url(account_id, model)
    data: dict[str, str] = {
        "prompt": prompt,
        "width": "1024",
        "height": "1280",
    }
    if seed is not None:
        data["seed"] = str(seed)
    files = {
        "input_image_0": ("combined-canvas.png", combined_canvas, "image/png"),
    }
    headers = {"Authorization": f"Bearer {api_token}"}
    timeout = httpx.Timeout(float(settings.cloudflare_timeout_seconds), connect=15.0)

    owns_client = client is None
    http_client = client or httpx.AsyncClient(timeout=timeout)
    try:
        response: httpx.Response | None = None
        for attempt in range(2):
            try:
                response = await http_client.post(url, headers=headers, data=data, files=files)
            except httpx.TimeoutException as exc:
                if attempt == 0:
                    await asyncio.sleep(2.0)
                    continue
                raise ProviderError(
                    "Cloudflare Workers AI timed out while creating the textile artwork. "
                    "Your layers and combined canvas are saved. Retry BLEND ALL when ready.",
                    code="image_timeout",
                ) from exc
            except httpx.HTTPError as exc:
                if attempt == 0:
                    await asyncio.sleep(2.0)
                    continue
                raise ProviderError(
                    f"Cloudflare Workers AI could not be reached: {str(exc)[:160]}. "
                    "Your layers and combined canvas are saved. Retry BLEND ALL when ready.",
                    code="image_request_failed",
                ) from exc
            # Retry only temporary server failures with a short backoff. HTTP 429
            # is never retried: it means the daily allowance is exhausted.
            if response.status_code in (500, 502, 503, 504) and attempt == 0:
                await asyncio.sleep(2.0)
                continue
            break
        if response is None:
            raise ProviderError(
                "Cloudflare Workers AI did not return a response. Your layers and combined canvas are saved.",
                code="image_request_failed",
            )
    finally:
        if owns_client:
            await http_client.aclose()

    raw = response.text or ""
    try:
        payload: Any = response.json() if raw else {}
    except (json.JSONDecodeError, ValueError):
        payload = {}

    # Only inspect provider error text, never the successful base64 image body.
    # Base64 image data can accidentally contain strings like "429" or "quota".
    provider_error_detail = _cloudflare_error_detail(payload, raw) if (
        response.status_code >= 400 or (isinstance(payload, dict) and payload.get("success") is False)
    ) else ""
    if response.status_code == 429 or (
        response.status_code >= 400 and is_quota_or_rate_limit(provider_error_detail, response.status_code)
    ):
        logger.warning(
            "Cloudflare Workers AI collage artwork quota/rate limit reached: status=%s body=%s",
            response.status_code,
            provider_error_detail[:300],
        )
        raise ProviderError(CLOUDFLARE_IMAGE_QUOTA_MESSAGE, code="image_quota_exhausted")

    if response.status_code >= 400 or (isinstance(payload, dict) and payload.get("success") is False):
        detail = provider_error_detail or "Cloudflare Workers AI returned an error"
        logger.warning(
            "Cloudflare Workers AI collage artwork request failed: status=%s detail=%s",
            response.status_code,
            detail,
        )
        if response.status_code == 401 or response.status_code == 403:
            message = (
                "Cloudflare Workers AI rejected the server credentials "
                f"({response.status_code}). Check CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN. "
                "Your combined canvas is saved. No placeholder artwork was created."
            )
            code = "image_auth_failed"
        else:
            message = (
                f"Cloudflare Workers AI could not create the textile artwork: {detail}. "
                "Your combined canvas is saved. Retry BLEND ALL when ready."
            )
            code = "image_generation_failed"
        raise ProviderError(message, code=code)

    image_b64 = _extract_image_b64(payload)
    if not image_b64:
        raise ProviderError(
            "Cloudflare Workers AI returned no image. Your combined canvas is saved. Retry BLEND ALL when ready. "
            "No placeholder artwork was created.",
            code="image_generation_failed",
        )
    try:
        decoded = _decode_image(image_b64)
    except Exception as exc:  # noqa: BLE001 - corrupt images are reported, never replaced
        logger.warning("Cloudflare Workers AI returned an invalid image: %s", str(exc)[:200])
        raise ProviderError(
            "Cloudflare Workers AI returned an unreadable image. Your combined canvas is saved. "
            "Retry BLEND ALL when ready. No placeholder artwork was created.",
            code="image_generation_failed",
        ) from exc
    image_bytes, mime = decoded
    usage = Usage(
        provider="cloudflare",
        model=model,
        operation="generate_collage_artwork",
        images=1,
        estimated_cost_usd=0.0,
    )
    return PanelArtwork(data=image_bytes, mime_type=mime, usage=usage)
