"""Live AI engine backed by the official google-genai SDK.

Verified against google-genai 3.12.0 (December 2026):
  - text/vision: client.models.generate_content(..., config=GenerateContentConfig(
        response_mime_type="application/json", response_schema=PydanticModel))
  - images: generate_content(model="gemini-3.1-flash-image", contents=[...],
        config=GenerateContentConfig(response_modalities=["IMAGE"],
        image_config=ImageConfig(aspect_ratio=...)))
Official docs: https://ai.google.dev/gemini-api/docs/image-generation and
https://ai.google.dev/gemini-api/docs/structured-output
"""

from __future__ import annotations

import asyncio
import io
import json
import logging
import re
from typing import Any, TypeVar

from PIL import Image
from pydantic import BaseModel

from app.config import Settings
from app.engines.base import CollageInput, PanelArtwork, SketchInput, Usage
from app.engines.prompts import (
    ANALYSIS_SYSTEM_INSTRUCTION,
    ARTWORK_SYSTEM_INSTRUCTION,
    COLLAGE_ARTWORK_SYSTEM_INSTRUCTION,
    COLLAGE_SYSTEM_INSTRUCTION,
    DESIGN_SYSTEM_INSTRUCTION,
    build_analysis_prompt,
    build_collage_artwork_prompt,
    build_collage_prompt,
    build_design_prompt,
    build_panel_prompt,
)
from app.engines.cloudflare import generate_cloudflare_collage_artwork
from app.engines.quota import (
    GEMINI_IMAGE_QUOTA_MESSAGE,
    GEMINI_TEXT_QUOTA_MESSAGE,
    is_quota_or_rate_limit,
)
from app.errors import ProviderError
from app.schemas import ArtworkPlacement, CollageDirection, FusionDesign, GarmentBlueprint, SketchAnalysis

logger = logging.getLogger("threadform.gemini")

SchemaT = TypeVar("SchemaT", bound=BaseModel)

ASPECT_RATIOS = {
    "front": "3:4",
    "back": "3:4",
    "left_sleeve": "1:1",
    "right_sleeve": "1:1",
    "extra": "4:1",
}


def _extract_text(response: Any) -> str:
    candidates = getattr(response, "candidates", None) or []
    for candidate in candidates:
        content = getattr(candidate, "content", None)
        parts = getattr(content, "parts", None) or []
        texts = [
            part.text
            for part in parts
            if getattr(part, "text", None) and not getattr(part, "thought", False)
        ]
        if texts:
            return "\n".join(texts)
    text = getattr(response, "text", None)
    return text if isinstance(text, str) else ""


def _extract_images(response: Any) -> list[tuple[bytes, str]]:
    images: list[tuple[bytes, str]] = []
    candidates = getattr(response, "candidates", None) or []
    for candidate in candidates:
        content = getattr(candidate, "content", None)
        parts = getattr(content, "parts", None) or []
        for part in parts:
            if getattr(part, "thought", False):
                continue
            blob = getattr(part, "inline_data", None)
            if blob is None:
                continue
            data = getattr(blob, "data", None)
            mime = getattr(blob, "mime_type", None) or "image/png"
            if isinstance(data, (bytes, bytearray)) and data:
                images.append((bytes(data), mime))
    return images


def _usage_from_response(response: Any) -> tuple[int | None, int | None]:
    usage = getattr(response, "usage_metadata", None)
    if usage is None:
        return None, None
    input_tokens = getattr(usage, "prompt_token_count", None)
    output_tokens = getattr(usage, "candidates_token_count", None)
    return (
        int(input_tokens) if input_tokens is not None else None,
        int(output_tokens) if output_tokens is not None else None,
    )


def _is_transient_error(exc: Exception) -> bool:
    """True for overload and timeouts that are worth retrying.

    429 and quota errors are handled separately: they are never retried.
    """
    text = str(exc).lower()
    markers = (
        "unavailable",
        "503",
        "deadline",
        "504",
        "500",
        "502",
        "timed out",
        "timeout",
        "connection",
        "temporar",
        "overloaded",
    )
    return any(marker in text for marker in markers)


def _parse_json(text: str) -> Any:
    cleaned = text.strip()
    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
    cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        return json.loads(cleaned, strict=False)
    except json.JSONDecodeError:
        start, end = cleaned.find("{"), cleaned.rfind("}")
        if start != -1 and end > start:
            return json.loads(cleaned[start : end + 1], strict=False)
        raise


class GeminiEngine:
    mode = "live"
    provider = "gemini"

    def __init__(self, settings: Settings, client: Any | None = None) -> None:
        self._settings = settings
        self._client = client
        self.text_model = settings.gemini_text_model
        self.image_model = settings.gemini_image_model
        self.collage_image_model = (
            settings.cloudflare_image_model
            if settings.collage_image_backend == "cloudflare"
            else self.image_model
        )

    # ----------------------------------------------------------- internals
    def _client_or_raise(self) -> Any:
        if self._client is None:
            from google import genai
            from google.genai import types

            if not (self._settings.gemini_api_key or "").strip():
                raise ProviderError(
                    "GEMINI_API_KEY is not configured. Set it in the backend environment to use live AI.",
                    code="missing_credentials",
                )
            timeout_ms = max(1, int(self._settings.gemini_timeout_seconds)) * 1000
            self._client = genai.Client(
                api_key=self._settings.gemini_api_key.strip(),
                http_options=types.HttpOptions(timeout=timeout_ms),
            )
        return self._client

    async def _generate(self, **kwargs: Any) -> Any:
        client = self._client_or_raise()
        return await asyncio.to_thread(client.models.generate_content, **kwargs)

    def _text_cost(self, input_tokens: int | None, output_tokens: int | None) -> float:
        s = self._settings
        return (
            (input_tokens or 0) / 1_000_000 * s.gemini_text_input_usd_per_mtok
            + (output_tokens or 0) / 1_000_000 * s.gemini_text_output_usd_per_mtok
        )

    def _image_cost(self, images: int) -> float:
        return images * self._settings.gemini_image_usd_per_image

    async def _structured(
        self,
        *,
        model: str,
        contents: list[Any],
        system_instruction: str,
        schema: type[SchemaT],
        operation: str,
        extra_config: dict[str, Any] | None = None,
    ) -> tuple[SchemaT, Usage]:
        from google.genai import types

        # Pass JSON Schema instead of the Pydantic class: the Gemini API rejects
        # the additionalProperties field that Pydantic's strict models add to
        # response_schema. The server still validates the answer with Pydantic.
        config = types.GenerateContentConfig(
            system_instruction=system_instruction,
            response_mime_type="application/json",
            response_json_schema=schema.model_json_schema(),
            temperature=0.2,
            thinking_config=types.ThinkingConfig(thinking_level=self._settings.gemini_thinking_level),
            **(extra_config or {}),
        )
        primary_attempts = self._settings.gemini_max_retries + 1
        model_plan: list[tuple[str, int]] = [(model, primary_attempts)]
        fallback_model = self._settings.gemini_fallback_text_model
        if fallback_model and fallback_model != model:
            model_plan.append((fallback_model, 1))

        last_error: Exception | None = None
        last_kind = "request"
        quota_exhausted = False
        for model_name, attempts in model_plan:
            for attempt in range(attempts):
                if attempt:
                    await asyncio.sleep(min(2 * attempt, 8))
                try:
                    response = await self._generate(
                        model=model_name, contents=contents, config=config
                    )
                except ProviderError:
                    raise  # missing credentials are not retryable
                except Exception as exc:  # noqa: BLE001 - classify network and API failures
                    last_error, last_kind = exc, "request"
                    logger.warning(
                        "Gemini %s request on %s failed on attempt %s/%s: %s",
                        operation,
                        model_name,
                        attempt + 1,
                        attempts,
                        str(exc)[:300],
                    )
                    if is_quota_or_rate_limit(exc):
                        quota_exhausted = True
                        break  # 429/quota: never retry, and skip the fallback model
                    if not _is_transient_error(exc):
                        break
                    continue
                try:
                    raw = _extract_text(response)
                    if not raw.strip():
                        raise ValueError("the model returned an empty response")
                    parsed = schema.model_validate(_parse_json(raw))
                except Exception as exc:  # noqa: BLE001 - JSON or schema validation failures are retried
                    last_error, last_kind = exc, "invalid"
                    logger.warning(
                        "Gemini %s on %s returned an invalid response on attempt %s/%s: %s",
                        operation,
                        model_name,
                        attempt + 1,
                        attempts,
                        str(exc)[:300],
                    )
                    continue
                input_tokens, output_tokens = _usage_from_response(response)
                usage = Usage(
                    provider=self.provider,
                    model=model_name,
                    operation=operation,
                    input_tokens=input_tokens,
                    output_tokens=output_tokens,
                    estimated_cost_usd=self._text_cost(input_tokens, output_tokens),
                )
                return parsed, usage
            if quota_exhausted:
                break
        if quota_exhausted:
            raise ProviderError(GEMINI_TEXT_QUOTA_MESSAGE, code="gemini_quota_exhausted")
        if last_kind == "invalid":
            raise ProviderError(
                f"The AI provider returned an invalid '{operation}' response: {str(last_error)[:240]}",
                code="ai_invalid_response",
            )
        raise ProviderError(
            f"The AI provider request failed for '{operation}': {str(last_error)[:240]}",
            code="ai_request_failed",
        )

    # --------------------------------------------------------- public API
    async def analyse_sketch(self, sketch: SketchInput) -> tuple[SketchAnalysis, Usage]:
        from google.genai import types

        contents = [
            types.Part.from_text(text=build_analysis_prompt(sketch)),
            types.Part.from_bytes(data=sketch.image_bytes, mime_type=sketch.mime_type),
        ]
        analysis, usage = await self._structured(
            model=self.text_model,
            contents=contents,
            system_instruction=ANALYSIS_SYSTEM_INSTRUCTION,
            schema=SketchAnalysis,
            operation=f"analyse:{sketch.id}",
        )
        usage.operation = "analyse_sketch"
        # The server, not the model, owns identity fields.
        analysis = analysis.model_copy(
            update={"sketch_id": sketch.id, "contributor_id": sketch.contributor_id}
        )
        return analysis, usage

    async def design_fusion(
        self,
        sketches: list[SketchInput],
        analyses: list[SketchAnalysis],
        prompt: str | None,
    ) -> tuple[FusionDesign, Usage]:
        design, usage = await self._structured(
            model=self.text_model,
            contents=[build_design_prompt(sketches, analyses, prompt)],
            system_instruction=DESIGN_SYSTEM_INSTRUCTION,
            schema=FusionDesign,
            operation="design_fusion",
        )
        return design, usage

    async def harmonise_collage(
        self,
        inputs: list[CollageInput],
        theme: str | None,
        controls: dict,
    ) -> tuple[CollageDirection, Usage]:
        from google.genai import types

        contents: list[Any] = [types.Part.from_text(text=build_collage_prompt(inputs, theme, controls))]
        for item in inputs[:12]:
            contents.append(
                types.Part.from_text(
                    text=f"Contribution id: {item.id} | participant: {item.contributor_name} | note: {item.note or 'none'}"
                )
            )
            contents.append(types.Part.from_bytes(data=item.image_bytes, mime_type=item.mime_type))
        direction, usage = await self._structured(
            model=self.text_model,
            contents=contents,
            system_instruction=COLLAGE_SYSTEM_INSTRUCTION,
            schema=CollageDirection,
            operation="harmonise_collage",
        )
        usage.operation = "harmonise_collage"
        return direction, usage

    async def generate_collage_artwork(
        self,
        combined_canvas: bytes,
        direction: CollageDirection,
        theme: str | None,
        controls: dict,
    ) -> PanelArtwork:
        """Send the COMPLETE combined canvas to Gemini and return premium textile art.

        There is no procedural or mock fallback here: if Gemini fails, the
        caller receives a ProviderError with the API message.
        """
        from google.genai import types

        prompt = build_collage_artwork_prompt(direction.model_dump(), theme, controls)
        instruction = (
            f"{COLLAGE_ARTWORK_SYSTEM_INSTRUCTION}\n\n{prompt}\n"
            "The attached image is the COMPLETE combined canvas made by the participants. "
            "Use it as the source of their ideas and marks, then create the finished artwork."
        )

        # Free alternative for the final image: Cloudflare Workers AI image edit.
        # Gemini still did the analysis above; the complete canvas is the input image.
        if self._settings.collage_image_backend == "cloudflare":
            artwork = await generate_cloudflare_collage_artwork(
                self._settings,
                prompt=(
                    f"{instruction}\n"
                    "Image 1 is the complete combined canvas. Transform it into one finished, "
                    "portrait 4:5 2D abstract textile artwork. Do not draw clothing or a person."
                ),
                combined_canvas=combined_canvas,
            )
            artwork.usage.operation = "generate_collage_artwork"
            logger.info("Collaborative artwork generated with Cloudflare %s", artwork.usage.model)
            return artwork

        contents: list[Any] = [
            types.Part.from_text(text=instruction),
            types.Part.from_bytes(data=combined_canvas, mime_type="image/png"),
        ]
        config = types.GenerateContentConfig(
            response_modalities=["IMAGE"],
            image_config=types.ImageConfig(aspect_ratio="4:5", image_size="2K"),
        )
        last_error = "no image was returned"
        last_code = "collage_generation_failed"
        quota_exhausted = False
        for attempt in range(self._settings.gemini_max_retries + 1):
            if attempt:
                await asyncio.sleep(min(2 * attempt, 8))
            try:
                response = await self._generate(
                    model=self.image_model, contents=contents, config=config
                )
            except ProviderError:
                raise
            except Exception as exc:  # noqa: BLE001
                last_error = str(exc)[:400]
                logger.warning(
                    "Gemini collage artwork request failed on attempt %s/%s: %s",
                    attempt + 1,
                    self._settings.gemini_max_retries + 1,
                    last_error,
                )
                if is_quota_or_rate_limit(exc):
                    # 429/quota: stop at once. No second request.
                    quota_exhausted = True
                    break
                error_text = last_error.lower()
                if any(marker in error_text for marker in ("401", "403", "api key", "permission")):
                    last_code = "gemini_api_error"
                    break
                if not _is_transient_error(exc):
                    break
                continue
            try:
                images = _extract_images(response)
                if not images:
                    text = _extract_text(response).strip()
                    raise ValueError(
                        "Gemini returned no image" + (f" (text: {text[:200]})" if text else "")
                    )
                data, mime = images[0]
                with Image.open(io.BytesIO(data)) as image:
                    image.verify()
                input_tokens, output_tokens = _usage_from_response(response)
                usage = Usage(
                    provider=self.provider,
                    model=self.image_model,
                    operation="generate_collage_artwork",
                    input_tokens=input_tokens,
                    output_tokens=output_tokens,
                    images=1,
                    estimated_cost_usd=self._image_cost(1),
                )
                return PanelArtwork(data=data, mime_type=mime, usage=usage)
            except Exception as exc:  # noqa: BLE001
                last_error = str(exc)[:400]
                last_code = "gemini_api_error"
                logger.warning(
                    "Gemini collage artwork returned an invalid image on attempt %s/%s: %s",
                    attempt + 1,
                    self._settings.gemini_max_retries + 1,
                    last_error,
                )
                continue
        if quota_exhausted:
            raise ProviderError(GEMINI_IMAGE_QUOTA_MESSAGE, code="image_quota_exhausted")
        raise ProviderError(
            f"Gemini could not create the textile artwork: {last_error}",
            code=last_code,
        )

    async def generate_panel(
        self,
        blueprint: GarmentBlueprint,
        placement: ArtworkPlacement,
        references: list[SketchInput],
    ) -> PanelArtwork:
        from google.genai import types

        prompt = build_panel_prompt(blueprint, placement)
        contents: list[Any] = [
            types.Part.from_text(
                text=(
                    f"{ARTWORK_SYSTEM_INSTRUCTION}\n\n{prompt}\n"
                    "The reference sketches are attached only as inspiration for shapes and motifs."
                )
            )
        ]
        for reference in references[:3]:
            contents.append(types.Part.from_bytes(data=reference.image_bytes, mime_type=reference.mime_type))

        aspect = ASPECT_RATIOS.get(placement.panel, "1:1")
        config = types.GenerateContentConfig(
            response_modalities=["IMAGE"],
            image_config=types.ImageConfig(aspect_ratio=aspect),
        )
        last_error: str = "no image was returned"
        quota_exhausted = False
        for attempt in range(self._settings.gemini_max_retries + 1):
            if attempt:
                await asyncio.sleep(min(2 * attempt, 8))
            try:
                response = await self._generate(
                    model=self.image_model, contents=contents, config=config
                )
            except ProviderError:
                raise  # missing credentials are not retryable
            except Exception as exc:  # noqa: BLE001 - request/API failures
                last_error = str(exc)[:240]
                logger.warning(
                    "Gemini artwork request for %s failed on attempt %s/%s: %s",
                    placement.panel,
                    attempt + 1,
                    self._settings.gemini_max_retries + 1,
                    last_error,
                )
                if is_quota_or_rate_limit(exc):
                    quota_exhausted = True
                    break  # 429/quota: never retry
                error_text = str(exc).lower()
                if not _is_transient_error(exc) or "limit: 0" in error_text or "billing" in error_text:
                    break  # bad requests will not improve with retries
                continue
            try:
                images = _extract_images(response)
                if not images:
                    text = _extract_text(response).strip()
                    raise ValueError(
                        "the image model returned no image" + (f" (text: {text[:160]})" if text else "")
                    )
                data, mime = images[0]
                # Validate the bytes are a real raster image before they reach Blender.
                with Image.open(io.BytesIO(data)) as image:
                    image.verify()
                with Image.open(io.BytesIO(data)) as image:
                    mime = Image.MIME.get(image.format or "PNG", mime)
            except Exception as exc:  # noqa: BLE001 - empty or invalid image responses are retried
                last_error = str(exc)[:240]
                logger.warning(
                    "Gemini artwork for %s returned an invalid image on attempt %s/%s: %s",
                    placement.panel,
                    attempt + 1,
                    self._settings.gemini_max_retries + 1,
                    last_error,
                )
                continue
            input_tokens, output_tokens = _usage_from_response(response)
            usage = Usage(
                provider=self.provider,
                model=self.image_model,
                operation="generate_artwork",
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                images=1,
                estimated_cost_usd=self._image_cost(1),
                extra={"panel": placement.panel},
            )
            return PanelArtwork(data=data, mime_type=mime, usage=usage)
        if quota_exhausted:
            raise ProviderError(GEMINI_IMAGE_QUOTA_MESSAGE, code="image_quota_exhausted")
        raise ProviderError(
            f"The image model could not generate the {placement.panel} artwork: {last_error}",
            code="artwork_generation_failed",
        )
