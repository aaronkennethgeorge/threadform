"""Cloudflare Workers AI FLUX.2 [klein] image-edit tests without network calls."""

from __future__ import annotations

import base64
import json

import httpx
import pytest

from app.engines.cloudflare import generate_cloudflare_collage_artwork
from app.engines.gemini import GeminiEngine
from app.errors import ProviderError
from app.schemas import CollageDirection
from tests.conftest import png_bytes


def cloudflare_settings(make_settings):
    return make_settings(
        ai_mode="live",
        gemini_api_key="test-key-not-real",
        cloudflare_account_id="acct-test-123",
        cloudflare_api_token="cf-token-not-real",
    )


def direction() -> CollageDirection:
    return CollageDirection.model_construct(
        title="Tidal Garden",
        art_direction="Soft overlapping shapes.",
        palette=[],
        composition="balanced",
        motifs=[],
        texture_notes=[],
        harmony_notes=[],
        layer_instructions=[],
    )


async def test_cloudflare_429_is_not_retried_and_uses_quota_code(make_settings):
    settings = cloudflare_settings(make_settings)
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(
            429,
            json={"success": False, "errors": [{"code": 3040, "message": "Daily free allocation of 10,000 Neurons exhausted."}]},
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        with pytest.raises(ProviderError) as excinfo:
            await generate_cloudflare_collage_artwork(
                settings, prompt="test prompt", combined_canvas=png_bytes(32, 40), client=client
            )

    assert len(calls) == 1
    assert excinfo.value.code == "image_quota_exhausted"
    assert "quota" in excinfo.value.message.lower() or "allowance" in excinfo.value.message.lower()
    assert "No retry was sent" in excinfo.value.message
    assert "saved" in excinfo.value.message.lower()
    assert "placeholder" in excinfo.value.message.lower()


async def test_cloudflare_returns_real_image_from_multipart_request(make_settings):
    settings = cloudflare_settings(make_settings)
    image_bytes = png_bytes(64, 80)
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(
            200,
            json={"success": True, "result": {"image": base64.b64encode(image_bytes).decode("ascii")}},
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        artwork = await generate_cloudflare_collage_artwork(
            settings,
            prompt="Make a flat 2D abstract textile artwork from image 1.",
            combined_canvas=png_bytes(1440, 1800),
            client=client,
        )

    assert len(calls) == 1
    request = calls[0]
    assert request.method == "POST"
    assert request.url.path.endswith("/accounts/acct-test-123/ai/run/@cf/black-forest-labs/flux-2-klein-4b")
    assert request.headers["authorization"] == "Bearer cf-token-not-real"
    body = request.content
    assert b'name="input_image_0"' in body
    assert b'name="prompt"' in body
    assert b'name="width"' in body and b"1024" in body
    assert b'name="height"' in body and b"1280" in body
    assert artwork.data == image_bytes
    assert artwork.mime_type == "image/png"
    assert artwork.usage.provider == "cloudflare"
    assert artwork.usage.model == "@cf/black-forest-labs/flux-2-klein-4b"
    assert artwork.usage.images == 1
    assert artwork.usage.estimated_cost_usd == 0.0


async def test_cloudflare_success_body_is_never_treated_as_quota(make_settings):
    settings = cloudflare_settings(make_settings)
    image_bytes = png_bytes(64, 80)
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(
            200,
            json={
                "success": True,
                "result": {"image": base64.b64encode(image_bytes).decode("ascii")},
                "messages": [{"message": "429 quota neurons should not matter on success"}],
                "errors": [],
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        artwork = await generate_cloudflare_collage_artwork(
            settings, prompt="test prompt", combined_canvas=png_bytes(32, 40), client=client
        )

    assert len(calls) == 1
    assert artwork.data == image_bytes
    assert artwork.usage.provider == "cloudflare"


async def test_gemini_engine_uses_cloudflare_only_for_collage_image(make_settings, monkeypatch):
    settings = cloudflare_settings(make_settings)
    assert settings.collage_image_provider == "cloudflare"
    assert settings.collage_image_backend == "cloudflare"

    captured: dict[str, object] = {}

    async def fake_cloudflare(settings_arg, *, prompt, combined_canvas, seed=None, client=None):
        captured["settings"] = settings_arg
        captured["prompt"] = prompt
        captured["canvas"] = combined_canvas
        from app.engines.base import PanelArtwork, Usage

        return PanelArtwork(
            data=png_bytes(64, 80),
            mime_type="image/png",
            usage=Usage(
                provider="cloudflare",
                model=settings_arg.cloudflare_image_model,
                operation="generate_collage_artwork",
                images=1,
                estimated_cost_usd=0.0,
            ),
        )

    import app.engines.gemini as gemini_module

    monkeypatch.setattr(gemini_module, "generate_cloudflare_collage_artwork", fake_cloudflare)

    class ShouldNotCall:
        def generate_content(self, **kwargs):  # pragma: no cover - must not be used
            raise AssertionError("Gemini image endpoint must never be called by BLEND ALL")

    engine = GeminiEngine(settings, client=type("Client", (), {"models": ShouldNotCall()})())
    canvas = png_bytes(64, 80)
    artwork = await engine.generate_collage_artwork(canvas, direction(), "Tidal Garden", {})

    assert captured["canvas"] == canvas
    prompt = str(captured["prompt"])
    assert "Tidal Garden" in prompt
    assert "Soft overlapping shapes." in prompt  # Gemini art direction is sent to Cloudflare
    assert "COMPLETE combined canvas" in prompt
    assert "2D abstract textile" in prompt
    assert artwork.usage.provider == "cloudflare"
    assert engine.collage_image_model == "@cf/black-forest-labs/flux-2-klein-4b"


async def test_cloudflare_is_default_and_missing_credentials_never_calls_gemini(make_settings):
    settings = make_settings(ai_mode="live", gemini_api_key="test-key-not-real")
    assert settings.collage_image_provider == "cloudflare"
    assert settings.collage_image_backend == "cloudflare"
    with pytest.raises(ProviderError) as excinfo:
        await generate_cloudflare_collage_artwork(
            settings, prompt="x", combined_canvas=png_bytes(16, 20)
        )
    assert excinfo.value.code == "missing_credentials"
    assert "CLOUDFLARE" in excinfo.value.message
