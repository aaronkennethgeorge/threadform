"""Tests for the live Gemini engine without network calls (fake SDK client).

They verify request construction (official google-genai calls, schemas, image
config), response validation, retries, cost estimation and error handling.
"""

from __future__ import annotations

import io
import json
from types import SimpleNamespace

import pytest
from PIL import Image

from app.engines.gemini import GeminiEngine
from app.errors import ProviderError
from tests.conftest import png_bytes
from tests.test_pipeline import _analysis, _design_dict, _sketch


class FakeModels:
    def __init__(self, responses):
        self._responses = list(responses)
        self.calls: list[dict] = []

    def generate_content(self, **kwargs):
        self.calls.append(kwargs)
        item = self._responses.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


class FakeClient:
    def __init__(self, responses):
        self.models = FakeModels(responses)


def text_response(payload: dict | str, *, prompt_tokens: int = 1000, output_tokens: int = 500):
    text = payload if isinstance(payload, str) else json.dumps(payload)
    part = SimpleNamespace(text=text, inline_data=None)
    return SimpleNamespace(
        candidates=[SimpleNamespace(content=SimpleNamespace(parts=[part]))],
        usage_metadata=SimpleNamespace(prompt_token_count=prompt_tokens, candidates_token_count=output_tokens),
    )


def image_response(image_bytes: bytes, *, text: str | None = None):
    parts = []
    if text:
        parts.append(SimpleNamespace(text=text, inline_data=None))
    parts.append(SimpleNamespace(text=None, inline_data=SimpleNamespace(data=image_bytes, mime_type="image/png")))
    return SimpleNamespace(
        candidates=[SimpleNamespace(content=SimpleNamespace(parts=parts))],
        usage_metadata=SimpleNamespace(prompt_token_count=200, candidates_token_count=0),
    )


def live_settings(make_settings):
    return make_settings(
        ai_mode="live",
        gemini_api_key="test-key-not-real",
        gemini_max_retries=1,
        gemini_fallback_text_model=None,
        gemini_text_input_usd_per_mtok=1.0,
        gemini_text_output_usd_per_mtok=2.0,
        gemini_image_usd_per_image=0.04,
    )


async def test_analyse_sketch_builds_request_validates_and_overrides_ids(make_settings):
    settings = live_settings(make_settings)
    sketch = _sketch(1)
    analysis = _analysis(sketch).model_dump()
    # The model returns wrong ids on purpose.
    analysis["sketch_id"] = "hallucinated-id"
    analysis["contributor_id"] = "hallucinated-contributor"
    fake = FakeClient([text_response(analysis)])
    engine = GeminiEngine(settings, client=fake)

    result, usage = await engine.analyse_sketch(sketch)

    call = fake.models.calls[0]
    assert call["model"] == "gemini-3.5-flash-lite"
    assert call["config"].response_mime_type == "application/json"
    assert call["config"].response_json_schema is not None
    assert call["config"].response_json_schema["type"] == "object"
    assert call["config"].system_instruction
    assert call["config"].temperature == 0.2
    assert len(call["contents"]) == 2
    assert call["contents"][1].inline_data.data == sketch.image_bytes
    assert call["contents"][1].inline_data.mime_type == "image/png"
    assert sketch.id in call["contents"][0].text and sketch.contributor_id in call["contents"][0].text

    assert result.sketch_id == sketch.id
    assert result.contributor_id == sketch.contributor_id
    assert result.patterns_motifs == ["stripes", "chevron"]
    assert usage.provider == "gemini" and usage.model == "gemini-3.5-flash-lite"
    assert usage.input_tokens == 1000 and usage.output_tokens == 500
    # 1000/1e6 * 1.0 + 500/1e6 * 2.0
    assert usage.estimated_cost_usd == pytest.approx(0.002)
    assert usage.operation == "analyse_sketch"


async def test_design_fusion_builds_request_and_parses_design(make_settings):
    settings = live_settings(make_settings)
    fake = FakeClient([text_response(_design_dict())])
    engine = GeminiEngine(settings, client=fake)
    inputs = [_sketch(1), _sketch(2), _sketch(3)]
    analyses = [_analysis(s) for s in inputs]

    design, usage = await engine.design_fusion(inputs, analyses, "keep it geometric")

    call = fake.models.calls[0]
    assert call["model"] == settings.gemini_text_model
    assert "gemini-3.1-flash-image" in settings.gemini_image_model
    assert call["config"].response_mime_type == "application/json"
    prompt_text = call["contents"][0]
    assert "keep it geometric" in prompt_text
    assert "sketch-1" in prompt_text and "contributor-1" in prompt_text
    assert "tshirt" in prompt_text and "hoodie" in prompt_text and "jacket" in prompt_text
    assert design.name == "Test Garment" and design.template == "jacket"
    assert usage.operation == "design_fusion"
    assert usage.estimated_cost_usd == pytest.approx(0.002)


async def test_structured_output_retries_once_then_succeeds(make_settings):
    settings = live_settings(make_settings)
    sketch = _sketch(1)
    fake = FakeClient([text_response("not json at all"), text_response(_analysis(sketch).model_dump())])
    engine = GeminiEngine(settings, client=fake)
    result, _ = await engine.analyse_sketch(sketch)
    assert result.sketch_id == sketch.id
    assert len(fake.models.calls) == 2


async def test_structured_output_fails_after_retries(make_settings):
    settings = live_settings(make_settings)
    sketch = _sketch(1)
    invalid = _analysis(sketch).model_dump()
    invalid["confidence"] = 5  # outside 0..1 -> schema validation error
    fake = FakeClient([text_response(invalid), text_response(invalid)])
    engine = GeminiEngine(settings, client=fake)
    with pytest.raises(ProviderError) as excinfo:
        await engine.analyse_sketch(sketch)
    assert excinfo.value.code == "ai_invalid_response"
    assert len(fake.models.calls) == 2


async def test_provider_failure_is_reported_as_request_failure(make_settings):
    settings = live_settings(make_settings)
    fake = FakeClient([RuntimeError("upstream unavailable"), RuntimeError("upstream unavailable")])
    engine = GeminiEngine(settings, client=fake)
    with pytest.raises(ProviderError) as excinfo:
        await engine.analyse_sketch(_sketch(1))
    assert excinfo.value.code == "ai_request_failed"
    assert len(fake.models.calls) == 2


async def test_missing_api_key_is_not_retried(make_settings):
    settings = make_settings(ai_mode="live", gemini_api_key=None)
    engine = GeminiEngine(settings)
    with pytest.raises(ProviderError) as excinfo:
        await engine.analyse_sketch(_sketch(1))
    assert excinfo.value.code == "missing_credentials"
    assert "GEMINI_API_KEY" in excinfo.value.message


async def test_fallback_model_is_used_after_transient_failures(make_settings):
    settings = make_settings(
        ai_mode="live",
        gemini_api_key="test-key-not-real",
        gemini_max_retries=1,
        gemini_fallback_text_model="fallback-model",
    )
    sketch = _sketch(1)
    fake = FakeClient(
        [
            RuntimeError("503 UNAVAILABLE high demand"),
            RuntimeError("503 UNAVAILABLE high demand"),
            text_response(_analysis(sketch).model_dump()),
        ]
    )
    engine = GeminiEngine(settings, client=fake)
    result, usage = await engine.analyse_sketch(sketch)
    assert result.sketch_id == sketch.id
    assert [call["model"] for call in fake.models.calls] == [
        "gemini-3.5-flash-lite",
        "gemini-3.5-flash-lite",
        "fallback-model",
    ]
    assert usage.model == "fallback-model"


async def test_non_transient_request_error_is_not_retried(make_settings):
    settings = live_settings(make_settings)
    fake = FakeClient([RuntimeError("400 INVALID_ARGUMENT"), text_response(_analysis(_sketch(1)).model_dump())])
    engine = GeminiEngine(settings, client=fake)
    with pytest.raises(ProviderError) as excinfo:
        await engine.analyse_sketch(_sketch(1))
    assert excinfo.value.code == "ai_request_failed"
    assert len(fake.models.calls) == 1


async def test_thought_parts_are_ignored_in_structured_output(make_settings):
    settings = live_settings(make_settings)
    sketch = _sketch(1)
    thought = SimpleNamespace(text="Let me think about this sketch.", thought=True, inline_data=None)
    answer = SimpleNamespace(text=json.dumps(_analysis(sketch).model_dump()), thought=False, inline_data=None)
    response = SimpleNamespace(
        candidates=[SimpleNamespace(content=SimpleNamespace(parts=[thought, answer]))],
        usage_metadata=None,
    )
    fake = FakeClient([response])
    engine = GeminiEngine(settings, client=fake)
    result, _ = await engine.analyse_sketch(sketch)
    assert result.sketch_id == sketch.id


async def test_structured_output_handles_provider_exception_then_success(make_settings):
    settings = live_settings(make_settings)
    sketch = _sketch(1)
    fake = FakeClient([RuntimeError("temporary upstream error"), text_response(_analysis(sketch).model_dump())])
    engine = GeminiEngine(settings, client=fake)
    result, _ = await engine.analyse_sketch(sketch)
    assert result.sketch_id == sketch.id


async def test_generate_panel_uses_image_config_and_returns_image(make_settings):
    settings = live_settings(make_settings)
    inputs = [_sketch(1), _sketch(2), _sketch(3), _sketch(4)]
    design = _design_dict()
    from app.schemas import FusionDesign

    from app.services.pipeline import _sanitise_design, build_blueprint

    analyses = [_analysis(s) for s in inputs]
    blueprint = build_blueprint(
        _sanitise_design(FusionDesign.model_validate(design), inputs, analyses),
        inputs,
        mode="live",
        provider="gemini",
        model=settings.gemini_text_model,
    )
    placement = blueprint.artwork_placement[0]
    fake = FakeClient([image_response(png_bytes(64, 64))])
    engine = GeminiEngine(settings, client=fake)

    artwork = await engine.generate_panel(blueprint, placement, inputs)

    call = fake.models.calls[0]
    assert call["model"] == "gemini-3.1-flash-image"
    assert call["config"].response_modalities == ["IMAGE"]
    assert call["config"].image_config.aspect_ratio == "3:4"
    # Prompt + at most three reference sketches.
    assert len(call["contents"]) == 4
    assert "Test Garment" in call["contents"][0].text
    assert "PANEL TEXTURE" in call["contents"][0].text
    assert artwork.data[:8] == b"\x89PNG\r\n\x1a\n"
    assert artwork.mime_type == "image/png"
    assert artwork.usage.provider == "gemini" and artwork.usage.images == 1
    assert artwork.usage.estimated_cost_usd == pytest.approx(0.04)


async def test_generate_panel_without_image_raises_and_retries(make_settings):
    settings = live_settings(make_settings)
    inputs = [_sketch(1)]
    from app.schemas import FusionDesign

    from app.services.pipeline import _sanitise_design, build_blueprint

    analyses = [_analysis(s) for s in inputs]
    design = _design_dict()
    design["contribution_map"] = [{"sketch_id": inputs[0].id, "contribution": "x"}]
    blueprint = build_blueprint(
        _sanitise_design(FusionDesign.model_validate(design), inputs, analyses),
        inputs,
        mode="live",
        provider="gemini",
        model=settings.gemini_text_model,
    )
    placement = blueprint.artwork_placement[0]
    refusal = text_response("I cannot create that image.")
    bad_bytes = image_response(b"this is not an image")
    fake = FakeClient([refusal, bad_bytes])
    engine = GeminiEngine(settings, client=fake)
    with pytest.raises(ProviderError) as excinfo:
        await engine.generate_panel(blueprint, placement, inputs)
    assert excinfo.value.code == "artwork_generation_failed"
    assert len(fake.models.calls) == 2


async def test_collage_image_quota_429_is_not_retried(make_settings):
    settings = make_settings(
        ai_mode="live",
        gemini_api_key="test-key-not-real",
        gemini_max_retries=3,
        gemini_fallback_text_model="fallback-model",
        collage_image_provider="gemini",
    )
    from app.schemas import CollageDirection

    direction = CollageDirection.model_construct(
        title="Quota test",
        art_direction="x",
        palette=[],
        composition="x",
        motifs=[],
        texture_notes=[],
        harmony_notes=[],
        layer_instructions=[],
    )
    quota_error = RuntimeError(
        "429 RESOURCE_EXHAUSTED: Quota exceeded for metric generate_content_free_tier_requests, limit: 0"
    )
    fake = FakeClient([quota_error, image_response(png_bytes(64, 80))])
    engine = GeminiEngine(settings, client=fake)

    with pytest.raises(ProviderError) as excinfo:
        await engine.generate_collage_artwork(png_bytes(64, 80), direction, "Tidal Garden", {})

    assert len(fake.models.calls) == 1  # 429 is never retried
    assert excinfo.value.code == "image_quota_exhausted"
    assert "quota" in excinfo.value.message.lower()
    assert "No retry was sent" in excinfo.value.message
    assert "placeholder" in excinfo.value.message.lower()


async def test_text_quota_429_is_not_retried_and_skips_fallback_model(make_settings):
    settings = make_settings(
        ai_mode="live",
        gemini_api_key="test-key-not-real",
        gemini_max_retries=3,
        gemini_fallback_text_model="fallback-model",
    )
    quota_error = RuntimeError("429 RESOURCE_EXHAUSTED: quota exceeded, limit: 0")
    fake = FakeClient([quota_error, text_response(_analysis(_sketch(1)).model_dump())])
    engine = GeminiEngine(settings, client=fake)

    with pytest.raises(ProviderError) as excinfo:
        await engine.analyse_sketch(_sketch(1))

    assert len(fake.models.calls) == 1  # no retry and no fallback model call
    assert excinfo.value.code == "gemini_quota_exhausted"


async def test_generate_panel_quota_429_is_not_retried(make_settings):
    settings = live_settings(make_settings)
    settings.gemini_max_retries = 3
    inputs = [_sketch(1)]
    from app.schemas import FusionDesign

    from app.services.pipeline import _sanitise_design, build_blueprint

    analyses = [_analysis(s) for s in inputs]
    design = _design_dict()
    design["contribution_map"] = [{"sketch_id": inputs[0].id, "contribution": "x"}]
    blueprint = build_blueprint(
        _sanitise_design(FusionDesign.model_validate(design), inputs, analyses),
        inputs,
        mode="live",
        provider="gemini",
        model=settings.gemini_text_model,
    )
    placement = blueprint.artwork_placement[0]
    fake = FakeClient([RuntimeError("429 RESOURCE_EXHAUSTED quota limit: 0"), image_response(png_bytes(64, 64))])
    engine = GeminiEngine(settings, client=fake)
    with pytest.raises(ProviderError) as excinfo:
        await engine.generate_panel(blueprint, placement, inputs)
    assert len(fake.models.calls) == 1
    assert excinfo.value.code == "image_quota_exhausted"


async def test_generate_panel_rejects_corrupt_image_bytes(make_settings):
    settings = make_settings(
        ai_mode="live", gemini_api_key="test-key-not-real", gemini_max_retries=0
    )
    inputs = [_sketch(1)]
    from app.schemas import FusionDesign

    from app.services.pipeline import _sanitise_design, build_blueprint

    analyses = [_analysis(s) for s in inputs]
    design = _design_dict()
    design["contribution_map"] = [{"sketch_id": inputs[0].id, "contribution": "x"}]
    blueprint = build_blueprint(
        _sanitise_design(FusionDesign.model_validate(design), inputs, analyses),
        inputs,
        mode="live",
        provider="gemini",
        model=settings.gemini_text_model,
    )
    fake = FakeClient([image_response(b"definitely not an image")])
    engine = GeminiEngine(settings, client=fake)
    with pytest.raises(ProviderError):
        await engine.generate_panel(blueprint, blueprint.artwork_placement[0], inputs)

    # A generated image keeps its aspect ratio when converted to JPEG by the pipeline.
    good = FakeClient([image_response(png_bytes(300, 400))])
    good_engine = GeminiEngine(settings, client=good)
    artwork = await good_engine.generate_panel(blueprint, blueprint.artwork_placement[0], inputs)
    with Image.open(io.BytesIO(artwork.data)) as image:
        assert image.size == (300, 400)
