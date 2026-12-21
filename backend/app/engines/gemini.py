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
from app.engines.base import PanelArtwork, SketchInput, Usage
from app.engines.prompts import (
    ANALYSIS_SYSTEM_INSTRUCTION,
    ARTWORK_SYSTEM_INSTRUCTION,
    DESIGN_SYSTEM_INSTRUCTION,
    build_analysis_prompt,
    build_design_prompt,
    build_panel_prompt,
)
from app.errors import ProviderError
from app.schemas import ArtworkPlacement, FusionDesign, GarmentBlueprint, SketchAnalysis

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
        texts = [part.text for part in parts if getattr(part, "text", None)]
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


def _parse_json(text: str) -> Any:
    cleaned = text.strip()
    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
    cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        start, end = cleaned.find("{"), cleaned.rfind("}")
        if start != -1 and end > start:
            return json.loads(cleaned[start : end + 1])
        raise


class GeminiEngine:
    mode = "live"
    provider = "gemini"

    def __init__(self, settings: Settings, client: Any | None = None) -> None:
        self._settings = settings
        self._client = client
        self.text_model = settings.gemini_text_model
        self.image_model = settings.gemini_image_model

    # ----------------------------------------------------------- internals
    def _client_or_raise(self) -> Any:
        if self._client is None:
            from google import genai

            if not self._settings.gemini_api_key:
                raise ProviderError("GEMINI_API_KEY is not configured.", code="missing_credentials")
            self._client = genai.Client(api_key=self._settings.gemini_api_key)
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

        config = types.GenerateContentConfig(
            system_instruction=system_instruction,
            response_mime_type="application/json",
            response_schema=schema,
            temperature=0.2,
            **(extra_config or {}),
        )
        last_error: Exception | None = None
        for attempt in range(self._settings.gemini_max_retries + 1):
            try:
                response = await self._generate(model=model, contents=contents, config=config)
                raw = _extract_text(response)
                if not raw.strip():
                    raise ValueError("the model returned an empty response")
                parsed = schema.model_validate(_parse_json(raw))
                input_tokens, output_tokens = _usage_from_response(response)
                usage = Usage(
                    provider=self.provider,
                    model=model,
                    operation=operation,
                    input_tokens=input_tokens,
                    output_tokens=output_tokens,
                    estimated_cost_usd=self._text_cost(input_tokens, output_tokens),
                )
                return parsed, usage
            except Exception as exc:  # noqa: BLE001 - retry provider and validation errors alike
                last_error = exc
                logger.warning(
                    "Gemini %s failed on attempt %s/%s: %s",
                    operation,
                    attempt + 1,
                    self._settings.gemini_max_retries + 1,
                    str(exc)[:300],
                )
        raise ProviderError(
            f"The AI provider could not complete '{operation}': {str(last_error)[:240]}",
            code="ai_generation_failed",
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
            image_config=types.ImageConfig(aspect_ratio=aspect, output_mime_type="image/png"),
        )
        last_error: str = "no image was returned"
        for attempt in range(self._settings.gemini_max_retries + 1):
            try:
                response = await self._generate(
                    model=self.image_model, contents=contents, config=config
                )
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
            except Exception as exc:  # noqa: BLE001
                last_error = str(exc)[:240]
                logger.warning(
                    "Gemini artwork for %s failed on attempt %s/%s: %s",
                    placement.panel,
                    attempt + 1,
                    self._settings.gemini_max_retries + 1,
                    last_error,
                )
        raise ProviderError(
            f"The image model could not generate the {placement.panel} artwork: {last_error}",
            code="artwork_generation_failed",
        )
