"""Collaborative BLEND ALL keeps the canvas on quota failure and can retry."""

from __future__ import annotations

from app.context import build_context, initialise_context
from app.engines.base import PanelArtwork, Usage
from app.errors import ProviderError
from app.schemas import (
    CollageDirection,
    CollageLayerInstruction,
    CollagePaletteColour,
)
from app.services.collaboration import run_session_blend, session_public
from tests.conftest import png_bytes


def valid_direction() -> CollageDirection:
    return CollageDirection(
        title="Tidal Garden",
        art_direction="Flat abstract textile artwork with soft layered marks.",
        palette=[
            CollagePaletteColour(name="Clay", hex="#b86a4b", role="accent"),
            CollagePaletteColour(name="Ink", hex="#2c2a26", role="line"),
            CollagePaletteColour(name="Paper", hex="#e8dfd1", role="ground"),
        ],
        composition="Balanced layers across the full canvas.",
        motifs=["wave"],
        texture_notes=["woven ground"],
        harmony_notes=["kept all marks"],
        layer_instructions=[
            CollageLayerInstruction(
                contribution_id="complete-canvas",
                role="complete combined canvas",
                scale=1.0,
                rotation=0,
                offset_x=0.0,
                offset_y=0.0,
                blend_mode="normal",
                opacity=0.9,
                intensity=1.0,
                notes="Complete canvas containing every participant layer.",
            )
        ],
    )


class QuotaThenSuccessEngine:
    mode = "live"
    provider = "gemini"
    text_model = "gemini-3.5-flash-lite"
    image_model = "gemini-3.1-flash-image"
    collage_image_model = "@cf/black-forest-labs/flux-2-klein-4b"

    def __init__(self) -> None:
        self.fail_image = True
        self.image_calls = 0

    async def harmonise_collage(self, inputs, theme, controls):
        return valid_direction(), Usage(
            provider="gemini",
            model=self.text_model,
            operation="harmonise_collage",
            input_tokens=10,
            output_tokens=5,
            estimated_cost_usd=0.0,
        )

    async def generate_collage_artwork(self, combined_canvas, direction, theme, controls):
        self.image_calls += 1
        if self.fail_image:
            raise ProviderError(
                "Gemini image generation is unavailable: quota reached (429). No retry was sent. "
                "Your layers and the complete combined canvas are saved.",
                code="image_quota_exhausted",
            )
        return PanelArtwork(
            data=png_bytes(96, 120),
            mime_type="image/png",
            usage=Usage(
                provider="cloudflare",
                model=self.collage_image_model,
                operation="generate_collage_artwork",
                images=1,
                estimated_cost_usd=0.0,
            ),
        )


async def test_blend_quota_failure_keeps_combined_canvas_and_retry_succeeds(make_settings):
    engine = QuotaThenSuccessEngine()
    settings = make_settings()
    context = build_context(settings, engine=engine)  # type: ignore[arg-type]
    await initialise_context(context)

    layer_path = "sketches/collages/TEST01/layer-1.png"
    layer_bytes = png_bytes(240, 300, (180, 90, 60))
    layer_url = await context.storage.put_bytes(layer_path, layer_bytes, "image/png")
    code = "TEST01"
    await context.repo.create_session(
        {
            "code": code,
            "ownerKey": "owner-1",
            "ownerName": "Owner",
            "title": "Tidal Garden",
            "brief": "Soft waves",
            "status": "collecting",
            "mode": "live",
            "participants": [],
            "contributions": [
                {
                    "id": "layer-1",
                    "actorKey": "owner-1",
                    "participantName": "Owner",
                    "imagePath": layer_path,
                    "imageUrl": layer_url,
                    "mimeType": "image/png",
                    "width": 240,
                    "height": 300,
                    "note": "",
                    "opacity": 100,
                    "intensity": 100,
                }
            ],
            "blendSettings": {"intensity": 65, "opacity": 80, "composition": "balanced"},
            "createdAt": "2026-12-22T00:00:00Z",
            "updatedAt": "2026-12-22T00:00:00Z",
        }
    )

    await run_session_blend(context, code)
    failed = await context.repo.get_session_by_code(code)
    assert failed is not None
    assert failed["status"] == "collecting"
    assert failed["blendErrorCode"] == "image_quota_exhausted"
    assert "saved" in failed["blendError"].lower()
    assert failed.get("finalArtwork") is None  # never a placeholder artwork
    assert engine.image_calls == 1  # one attempt only
    assert failed["combinedCanvas"]["imagePath"].startswith("sketches/collages/TEST01/combined-v1-")
    saved_canvas = await context.storage.get_bytes(failed["combinedCanvas"]["imagePath"])
    assert saved_canvas[:8] == b"\x89PNG\r\n\x1a\n"
    assert failed["harmonisation"]["title"] == "Tidal Garden"
    assert len(failed["contributions"]) == 1  # original layers are untouched

    public_failed = session_public(failed)
    assert public_failed["combinedCanvas"] is not None
    assert public_failed["blendErrorCode"] == "image_quota_exhausted"
    assert public_failed["finalArtwork"] is None

    # Quota resets; retry uses the saved layers/canvas and creates real artwork.
    engine.fail_image = False
    await run_session_blend(context, code)
    succeeded = await context.repo.get_session_by_code(code)
    assert succeeded is not None
    assert succeeded["status"] == "ready"
    assert succeeded["blendError"] is None
    assert succeeded["blendErrorCode"] is None
    retry_canvas = await context.storage.get_bytes(succeeded["combinedCanvas"]["imagePath"])
    assert retry_canvas[:8] == b"\x89PNG\r\n\x1a\n"
    final = succeeded["finalArtwork"]
    assert final is not None
    assert final["model"] == "@cf/black-forest-labs/flux-2-klein-4b"
    assert final["harmonisationMode"] == "gemini+cloudflare"
    assert engine.image_calls == 2
