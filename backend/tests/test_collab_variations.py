"""Collaborative generation: ONE combined canvas and distinct pattern variations."""

from __future__ import annotations

import asyncio
import io
import uuid

import httpx
import pytest
from PIL import Image

from app.context import build_context, initialise_context, set_context
from app.engines.base import PanelArtwork, Usage
from app.main import create_app
from app.schemas import (
    CollageDirection,
    CollageLayerInstruction,
    CollagePaletteColour,
)
from app.services.collaboration import (
    PATTERN_STYLES,
    flatten_shared_canvas,
    run_session_blend,
    session_public,
)
from tests.conftest import png_bytes


def direction(title: str = "Tidal Garden") -> CollageDirection:
    return CollageDirection(
        title=title,
        art_direction="Flat abstract textile artwork with soft layered marks.",
        palette=[
            CollagePaletteColour(name="Clay", hex="#b86a4b", role="accent"),
            CollagePaletteColour(name="Ink", hex="#2c2a26", role="line"),
            CollagePaletteColour(name="Paper", hex="#e8dfd1", role="ground"),
        ],
        composition="Balanced overlap across the full canvas.",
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


class RecordingEngine:
    mode = "live"
    provider = "gemini"
    text_model = "gemini-3.5-flash-lite"
    image_model = "gemini-3.1-flash-image"
    collage_image_model = "@cf/black-forest-labs/flux-2-klein-4b"

    def __init__(self) -> None:
        self.harmonise_calls: list[dict] = []
        self.image_calls: list[dict] = []

    async def harmonise_collage(self, inputs, theme, controls):
        self.harmonise_calls.append(
            {"inputs": inputs, "theme": theme, "controls": dict(controls)}
        )
        return direction(f"Variation {int(controls.get('variationIndex', 0)) + 1}"), Usage(
            provider="gemini",
            model=self.text_model,
            operation="harmonise_collage",
            input_tokens=10,
            output_tokens=5,
        )

    async def generate_collage_artwork(self, combined_canvas, direction_obj, theme, controls):
        self.image_calls.append(
            {
                "canvas": combined_canvas,
                "direction": direction_obj,
                "theme": theme,
                "controls": dict(controls),
            }
        )
        index = int(controls.get("variationIndex", 0))
        colour = [(200, 60, 60), (40, 150, 90), (50, 80, 200), (210, 160, 40)][index % 4]
        return PanelArtwork(
            data=png_bytes(120, 150, colour),
            mime_type="image/png",
            usage=Usage(
                provider="cloudflare",
                model=self.collage_image_model,
                operation="generate_collage_artwork",
                images=1,
            ),
        )


def _storage_png(prefix: str) -> bytes:
    buffer = io.BytesIO()
    image = Image.new("RGBA", (300, 300), (0, 0, 0, 0))
    for x in range(40, 260):
        for y in range(40, 260):
            image.putpixel((x, y), (prefix[0], prefix[1], prefix[2], 255))
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def test_flatten_shared_canvas_keeps_every_layer_in_one_artwork():
    from app.engines.base import CollageInput

    layers = []
    colours = [(220, 40, 40), (40, 170, 70), (40, 70, 220)]
    for index, colour in enumerate(colours):
        layers.append(
            CollageInput(
                id=f"layer-{index}",
                contributor_name=f"Artist {index}",
                note="",
                image_bytes=_storage_png(colour),
                mime_type="image/png",
            )
        )
    png = flatten_shared_canvas(
        layers, {"intensity": 65, "opacity": 80, "composition": "balanced"}, seed="test-seed"
    )
    image = Image.open(io.BytesIO(png)).convert("RGB")
    assert image.size == (1440, 1800)
    pixels = list(image.getdata())
    for colour in colours:
        close = sum(
            1
            for pixel in pixels
            if sum(abs(int(a) - b) for a, b in zip(pixel, colour)) < 150
        )
        assert close > 500, f"colour {colour} is missing from the combined artwork"


@pytest.mark.parametrize("count", [2, 3, 4])
async def test_blend_generates_exact_distinct_variations_from_one_canvas(make_settings, count):
    engine = RecordingEngine()
    context = build_context(make_settings(), engine=engine)
    await initialise_context(context)
    code = f"VAR{count:03d}"
    contributions = []
    for index, colour in enumerate([(220, 40, 40), (40, 170, 70), (40, 70, 220)]):
        path = f"sketches/collages/{code}/layer-{index}.png"
        data = _storage_png(colour)
        url = await context.storage.put_bytes(path, data, "image/png")
        contributions.append(
            {
                "id": f"layer-{index}",
                "actorKey": "owner-1",
                "participantName": f"Artist {index}",
                "imagePath": path,
                "imageUrl": url,
                "mimeType": "image/png",
                "width": 300,
                "height": 300,
                "note": "",
                "opacity": 100,
                "intensity": 100,
            }
        )
    await context.repo.create_session(
        {
            "code": code,
            "ownerKey": "owner-1",
            "ownerName": "Owner",
            "title": "Tidal Garden",
            "brief": "Three drawings",
            "status": "collecting",
            "mode": "live",
            "participants": [],
            "contributions": contributions,
            "blendSettings": {"intensity": 65, "opacity": 80, "composition": "balanced"},
            "variationCount": count,
            "patternStyle": "surreal",
            "variations": [],
            "createdAt": "2026-12-22T00:00:00Z",
            "updatedAt": "2026-12-22T00:00:00Z",
        }
    )

    await run_session_blend(context, code)
    session = await context.repo.get_session_by_code(code)
    assert session is not None
    assert session["status"] == "ready"
    assert session["blendError"] is None

    combined_bytes = await context.storage.get_bytes(session["combinedCanvas"]["imagePath"])
    assert len(engine.image_calls) == count
    assert len(engine.harmonise_calls) == count
    # Every variation uses the SAME combined collaborative artwork as input.
    for call in engine.image_calls:
        assert call["canvas"] == combined_bytes
        assert call["controls"]["variationCount"] == count
        assert call["controls"]["patternStyle"] == "surreal"
    for call in engine.harmonise_calls:
        assert call["inputs"][0].image_bytes == combined_bytes
        assert call["inputs"][0].id == "complete-canvas"
    # Distinct variation index, seed and directive for each variation.
    assert [c["controls"]["variationIndex"] for c in engine.image_calls] == list(range(count))
    assert len({c["controls"]["variationSeed"] for c in engine.image_calls}) == count
    assert len({c["controls"]["variationDirective"] for c in engine.image_calls}) == count

    variations = session["variations"]
    assert len(variations) == count
    assert len({v["url"] for v in variations}) == count
    assert len({v["imagePath"] for v in variations}) == count
    assert len({await context.storage.get_bytes(v["imagePath"]) for v in variations}) == count
    assert all(v["patternStyle"] == "surreal" for v in variations)
    assert sum(1 for v in variations if v["isFavourite"]) == 1

    public = session_public(session)
    assert public["variationCount"] == count
    assert public["patternStyle"] == "surreal"
    assert public["patternStyleLabel"] == PATTERN_STYLES["surreal"]["label"]
    assert len(public["variations"]) == count
    assert public["finalArtwork"]["url"] == public["variations"][0]["url"]
    assert "imagePath" not in public["variations"][0]


async def _live_app(make_settings, engine):
    context = build_context(make_settings(), engine=engine)  # type: ignore[arg-type]
    await initialise_context(context)
    set_context(context)
    app = create_app(context)
    transport = httpx.ASGITransport(app=app)
    client = httpx.AsyncClient(
        transport=transport,
        base_url="http://testserver",
        headers={"X-Guest-Id": "guest-owner-0001"},
        timeout=60,
    )
    return context, client


async def test_blend_options_favourite_guard_and_validation(make_settings):
    engine = RecordingEngine()
    context, client = await _live_app(make_settings, engine)
    try:
        created = await client.post("/api/v1/sessions", json={"ownerName": "Maya"})
        assert created.status_code == 201, created.text
        code = created.json()["code"]
        assert created.json()["variationCount"] == 2

        for index, colour in enumerate([(220, 40, 40), (40, 170, 70), (40, 70, 220)]):
            uploaded = await client.post(
                f"/api/v1/sessions/{code}/contributions",
                files={"file": (f"layer{index}.png", _storage_png(colour), "image/png")},
            )
            assert uploaded.status_code == 201, uploaded.text

        assert (
            await client.post(
                f"/api/v1/sessions/{code}/blend", json={"variationCount": 3, "patternStyle": "nonsense"}
            )
        ).status_code in (400, 422)
        assert (
            await client.post(
                f"/api/v1/sessions/{code}/blend", json={"variationCount": 5, "patternStyle": "minimalist"}
            )
        ).status_code in (400, 422)

        started = await client.post(
            f"/api/v1/sessions/{code}/blend",
            json={"variationCount": 3, "patternStyle": "layered-textile"},
        )
        assert started.status_code == 202, started.text
        assert started.json()["variationCount"] == 3
        assert started.json()["patternStyle"] == "layered-textile"

        # A second request while the first is still running is rejected.
        duplicate = await client.post(
            f"/api/v1/sessions/{code}/blend",
            json={"variationCount": 3, "patternStyle": "layered-textile"},
        )
        assert duplicate.status_code == 409
        assert duplicate.json()["code"] == "session_blending"

        deadline = asyncio.get_running_loop().time() + 30
        session = None
        while asyncio.get_running_loop().time() < deadline:
            current = await client.get(f"/api/v1/sessions/{code}")
            assert current.status_code == 200
            session = current.json()
            if session["status"] == "ready" and len(session.get("variations", [])) == 3:
                break
            await asyncio.sleep(0.1)
        assert session is not None and session["status"] == "ready", session
        assert len(session["variations"]) == 3
        assert len(engine.image_calls) == 3

        target = session["variations"][1]
        other = httpx.AsyncClient(
            transport=client._transport,
            base_url="http://testserver",
            headers={"X-Guest-Id": "guest-other-0002"},
            timeout=60,
        )
        async with other:
            forbidden = await other.post(
                f"/api/v1/sessions/{code}/variations/{target['id']}/favourite"
            )
            assert forbidden.status_code == 403

        favourite = await client.post(
            f"/api/v1/sessions/{code}/variations/{target['id']}/favourite"
        )
        assert favourite.status_code == 200, favourite.text
        body = favourite.json()
        assert body["favouriteVariationId"] == target["id"]
        assert body["finalArtwork"]["url"] == target["url"]
        favs = [v for v in body["variations"] if v["isFavourite"]]
        assert [v["id"] for v in favs] == [target["id"]]

        missing = await client.post(
            f"/api/v1/sessions/{code}/variations/{uuid.uuid4().hex}/favourite"
        )
        assert missing.status_code == 404
    finally:
        await client.aclose()
        set_context(None)
