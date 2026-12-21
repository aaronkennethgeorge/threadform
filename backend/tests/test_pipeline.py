"""Unit tests for pipeline helpers, the mock engine and mode selection."""

from __future__ import annotations

import io

import pytest
from PIL import Image

from app.config import Settings
from app.engines import GeminiEngine, MockEngine, build_engine
from app.engines.base import SketchInput
from app.engines.mock import MockEngine as MockEngineDirect
from app.schemas import ArtworkPlacement, FusionDesign, SketchAnalysis
from app.services.pipeline import _sanitise_design, build_blueprint, idempotency_key
from tests.conftest import png_bytes


def _sketch(n: int, category: str = "outerwear") -> SketchInput:
    return SketchInput(
        id=f"sketch-{n}",
        title=f"Sketch {n}",
        description="A hooded trench with belts and stripes",
        category=category,
        contributor_id=f"contributor-{n % 2}",
        contributor_name=f"Maker {n % 2}",
        tags=["trench", "belted", "hood"],
        image_bytes=png_bytes(),
        mime_type="image/png",
    )


def _analysis(sketch: SketchInput) -> SketchAnalysis:
    return SketchAnalysis(
        sketch_id=sketch.id,
        contributor_id=sketch.contributor_id,
        summary="A hand-drawn outerwear sketch.",
        shapes_objects=["trench coat", "belt"],
        patterns_motifs=["stripes", "chevron"],
        dominant_colours=["#3e5c7a", "#b98a5e"],
        artistic_elements=["bold ink line"],
        fashion_applications=["jacket panel"],
        decorative_details=["belt", "toggle"],
        uncertain_elements=[],
        confidence=0.8,
    )


def _design_dict() -> dict:
    return {
        "name": "Test Garment",
        "subtitle": "Test subtitle",
        "garment_category": "Outerwear / Jacket",
        "template": "jacket",
        "style": "Structured",
        "complementary_ideas": ["Both sketches share a belt."],
        "contrasting_elements": ["Long vs short hem, resolved by a mid-length hem."],
        "colour_palette": [
            {"name": "Slate", "hex": "#3e5c7a", "role": "base fabric"},
            {"name": "Clay", "hex": "#a2664a", "role": "artwork"},
            {"name": "Bone", "hex": "#e6ded0", "role": "trim"},
        ],
        "fabric_recommendations": [
            {"material": "Cotton gabardine", "composition": "100% cotton", "finish": "Dry", "rationale": "Structure"}
        ],
        "construction_details": ["Centre-front zip"],
        "garment_details": ["Belted waist"],
        "artwork_placements": [
            {
                "panel": "front",
                "placement": "Chest print",
                "motifs": ["stripes"],
                "colours": ["Slate"],
                "notes": "Centred",
            }
        ],
        "design_description": "A structured jacket combining belt and hood details.",
        "tags": ["jacket", "belted"],
        "contribution_map": [{"sketch_id": "invented-id", "contribution": "Invented contribution"}],
    }


def test_sanitise_design_enforces_panels_and_sketch_ids():
    inputs = [_sketch(1), _sketch(2), _sketch(3)]
    analyses = [_analysis(s) for s in inputs]
    design = FusionDesign.model_validate(_design_dict())

    sanitised = _sanitise_design(design, inputs, analyses)
    panels = [p.panel for p in sanitised.artwork_placements]
    assert panels[:4] == ["front", "back", "left_sleeve", "right_sleeve"]
    assert len(panels) <= 5
    assert [note.sketch_id for note in sanitised.contribution_map] == [s.id for s in inputs]
    assert all(note.contribution for note in sanitised.contribution_map)
    # Original front placement is preserved.
    assert sanitised.artwork_placements[0].placement == "Chest print"


def test_sanitise_design_caps_artwork_panels():
    inputs = [_sketch(1), _sketch(2), _sketch(3)]
    analyses = [_analysis(s) for s in inputs]
    data = _design_dict()
    data["artwork_placements"] = [
        {"panel": panel, "placement": "x", "motifs": ["stripes"], "colours": ["Slate"], "notes": ""}
        for panel in ("front", "back", "left_sleeve", "right_sleeve", "extra")
    ] + [{"panel": "front", "placement": "duplicate front", "motifs": ["dots"], "colours": ["Clay"], "notes": ""}]
    sanitised = _sanitise_design(FusionDesign.model_validate(data), inputs, analyses)
    assert [p.panel for p in sanitised.artwork_placements] == ["front", "back", "left_sleeve", "right_sleeve", "extra"]
    assert sanitised.artwork_placements[0].placement == "x"


def test_blueprint_preserves_attribution():
    inputs = [_sketch(1), _sketch(2), _sketch(3)]
    analyses = [_analysis(s) for s in inputs]
    design = _sanitise_design(FusionDesign.model_validate(_design_dict()), inputs, analyses)
    blueprint = build_blueprint(design, inputs, mode="mock", provider="mock", model="mock-heuristic-v1")
    assert blueprint.mode == "mock"
    assert [ref.sketch_id for ref in blueprint.sketch_references] == [s.id for s in inputs]
    assert len(blueprint.contributors) == 2  # two unique contributors
    assert all(c.attribution for c in blueprint.contributors)
    assert blueprint.garment_name == "Test Garment"
    json_schema_keys = set(blueprint.model_dump())
    for key in ("garment_name", "garment_category", "style", "colour_palette", "fabric_recommendations", "design_description", "construction_details", "artwork_placement", "sketch_references", "contributors"):
        assert key in json_schema_keys


def test_idempotency_key_is_stable_and_scoped():
    base = idempotency_key(["a", "b", "c"], "Graphic  Jacket", "guest:abc")
    assert base == idempotency_key(["c", "a", "b"], "graphic jacket", "guest:abc")
    assert base != idempotency_key(["a", "b", "c"], "different prompt", "guest:abc")
    assert base != idempotency_key(["a", "b", "c"], "Graphic Jacket", "guest:xyz")
    assert len(base) == 64


async def test_mock_engine_is_deterministic_and_labelled(make_settings):
    settings = make_settings()
    engine = MockEngineDirect(settings)
    assert engine.mode == "mock" and engine.provider == "mock"

    sketch = _sketch(1)
    first, usage = await engine.analyse_sketch(sketch)
    second, _ = await engine.analyse_sketch(sketch)
    assert first == second
    assert first.sketch_id == sketch.id and first.contributor_id == sketch.contributor_id
    assert first.confidence == 0.0
    assert any("Mock mode" in item for item in first.uncertain_elements)
    assert usage.estimated_cost_usd == 0 and usage.provider == "mock"

    inputs = [sketch, _sketch(2), _sketch(3, "dresses")]
    analyses = [_analysis(s) for s in inputs]
    design_one, _ = await engine.design_fusion(inputs, analyses, None)
    design_two, _ = await engine.design_fusion(inputs, analyses, None)
    assert design_one == design_two
    assert design_one.template in ("tshirt", "hoodie", "jacket")
    assert "mock" in design_one.subtitle.lower()
    assert "No AI model was called" in design_one.design_description
    assert [n.sketch_id for n in design_one.contribution_map] == [s.id for s in inputs]
    assert {p.panel for p in design_one.artwork_placements} >= {"front", "back"}

    blueprint = build_blueprint(
        _sanitise_design(design_one, inputs, analyses),
        inputs,
        mode="mock",
        provider="mock",
        model="mock-heuristic-v1",
    )
    placement = next(p for p in blueprint.artwork_placement if p.panel == "front")
    art_one = await engine.generate_panel(blueprint, placement, inputs)
    art_two = await engine.generate_panel(blueprint, placement, inputs)
    assert art_one.data == art_two.data and art_one.data[:8] == b"\x89PNG\r\n\x1a\n"
    with Image.open(io.BytesIO(art_one.data)) as image:
        assert image.size == (768, 1024) and image.mode == "RGB"

    trim_placement = ArtworkPlacement(panel="extra", placement="Trim band", motifs=["stripes"], colours=["Slate"], notes="")
    trim_art = await engine.generate_panel(blueprint, trim_placement, inputs)
    with Image.open(io.BytesIO(trim_art.data)) as image:
        assert image.size == (1024, 128)

    sleeve_art = await engine.generate_panel(
        blueprint, ArtworkPlacement(panel="left_sleeve", placement="Sleeve", motifs=["stripes"], colours=["Slate"], notes=""), inputs
    )
    with Image.open(io.BytesIO(sleeve_art.data)) as image:
        assert image.size == (512, 512)


def test_engine_selection_and_live_mode_requires_credentials(make_settings):
    mock_settings: Settings = make_settings(ai_mode="auto", gemini_api_key=None)
    assert isinstance(build_engine(mock_settings), MockEngine)
    assert mock_settings.mode == "mock"

    live_settings: Settings = make_settings(ai_mode="auto", gemini_api_key="test-key-not-real")
    assert live_settings.mode == "live"
    assert isinstance(build_engine(live_settings), GeminiEngine)

    forced_live: Settings = make_settings(ai_mode="live", gemini_api_key=None)
    with pytest.raises(RuntimeError, match="GEMINI_API_KEY"):
        forced_live.validate_runtime()

    forced_mock: Settings = make_settings(ai_mode="mock", gemini_api_key="test-key-not-real")
    assert forced_mock.mode == "mock"
    assert isinstance(build_engine(forced_mock), MockEngine)

    production_without_supabase: Settings = make_settings(
        environment="production", supabase_url=None, supabase_service_role_key=None
    )
    with pytest.raises(RuntimeError, match="SUPABASE"):
        production_without_supabase.validate_runtime()


async def test_local_storage_rejects_path_traversal(make_settings):
    from app.storage import LocalStorage

    settings = make_settings()
    storage = LocalStorage(settings.media_dir, settings.public_base_url, settings.seed_dir)
    await storage.init()
    with pytest.raises(ValueError):
        await storage.put_bytes("../escape.txt", b"x", "text/plain")
    assert not (settings.local_data_dir / "escape.txt").exists()
