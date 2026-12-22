"""Deterministic local engine used in mock mode.

This is NOT AI. It performs no paid API calls and labels its output as mock in
the database (``mode: "mock"``), in the blueprint and in the UI. It exists so
the full upload -> artwork -> Blender -> GLB workflow can be exercised without
credentials.
"""

from __future__ import annotations

import hashlib
import io
import random
from typing import Any

from PIL import Image, ImageDraw

from app.config import Settings
from app.engines.base import CollageInput, PanelArtwork, SketchInput, Usage
from app.errors import ProviderError
from app.schemas import (
    ArtworkPlacement,
    CollageDirection,
    CollageLayerInstruction,
    CollagePaletteColour,
    ContributionNote,
    FabricRecommendation,
    FusionDesign,
    GarmentBlueprint,
    PaletteColour,
    SketchAnalysis,
)

MOCK_NOTE = "Mock mode: no AI model was called. This result comes from deterministic local rules."

TEMPLATE_LABELS = {
    "tshirt": "T-Shirt / Graphic jersey",
    "hoodie": "Hoodie / Pullover fleece",
    "jacket": "Outerwear / Zip jacket",
}
TEMPLATE_NOUNS = {"tshirt": "Tee", "hoodie": "Hoodie", "jacket": "Jacket"}
CATEGORY_APPLICATIONS = {
    "outerwear": "Jacket or coat outer shell",
    "dresses": "Dress bodice and skirt panels",
    "knitwear": "Knit body panel or sleeve",
    "tailoring": "Structured jacket panels",
    "bottoms": "Trouser or skirt panel print",
    "accessories": "Cape, scarf or trim accent",
}

COLOUR_WORDS = {
    "bone": "#e6ded0",
    "cream": "#efe6d6",
    "white": "#f2efe9",
    "oat": "#d8cdb8",
    "stone": "#cfc6b6",
    "sand": "#d9c7a3",
    "beige": "#d9cbb3",
    "tobacco": "#b98a5e",
    "clay": "#a2664a",
    "brown": "#7a5236",
    "orange": "#c46a3a",
    "red": "#9c3a32",
    "pink": "#d9a0a6",
    "yellow": "#d9b84a",
    "citron": "#d8f26b",
    "olive": "#6b7045",
    "moss": "#5c6a52",
    "green": "#4f6b4a",
    "teal": "#3f6f72",
    "blue": "#3e5c7a",
    "navy": "#1f2a44",
    "slate": "#4a5560",
    "purple": "#6b4e7a",
    "charcoal": "#2e2e2d",
    "grey": "#8a8a86",
    "gray": "#8a8a86",
    "ink": "#23262b",
    "black": "#111111",
}

FALLBACK_PALETTE = ["#e6ded0", "#23262b", "#b98a5e", "#5c6a52", "#d8f26b"]


def _seed(*parts: str) -> int:
    digest = hashlib.sha256("|".join(parts).encode("utf-8")).hexdigest()
    return int(digest[:8], 16)


def _clean_hex(value: str) -> str | None:
    text = value.strip().lower()
    if len(text) == 7 and text.startswith("#"):
        try:
            int(text[1:], 16)
            return text
        except ValueError:
            return None
    for word, hex_value in COLOUR_WORDS.items():
        if word in text:
            return hex_value
    return None


def _is_interesting_colour(hex_value: str) -> bool:
    """Ignore paper-white and near-neutral background tones when sampling sketches."""
    r, g, b = (int(hex_value[i : i + 2], 16) for i in (1, 3, 5))
    high, low = max(r, g, b), min(r, g, b)
    saturation = 0 if high == 0 else (high - low) / high
    if high > 228 and saturation < 0.25:
        return False  # paper / white background
    if low > 150 and saturation < 0.08:
        return False  # light grey pencil shading
    return True


def _image_colours(image_bytes: bytes, limit: int = 3) -> list[str]:
    try:
        with Image.open(io.BytesIO(image_bytes)) as image:
            small = image.convert("RGB").resize((40, 40))
            quantised = small.quantize(colors=6, method=Image.Quantize.MEDIANCUT)
            palette = quantised.getpalette() or []
            counts = sorted(quantised.getcolors() or [], reverse=True)
            colours: list[str] = []
            for _, index in counts:
                rgb = tuple(palette[index * 3 : index * 3 + 3])
                if len(rgb) != 3:
                    continue
                hex_value = "#{:02x}{:02x}{:02x}".format(*rgb)
                if hex_value not in colours and _is_interesting_colour(hex_value):
                    colours.append(hex_value)
                if len(colours) >= limit:
                    break
            return colours
    except Exception:  # noqa: BLE001 - colour stats are best effort
        return []


def _first_word(text: str, fallback: str) -> str:
    for token in text.replace("/", " ").replace(",", " ").split():
        cleaned = "".join(ch for ch in token if ch.isalpha())
        if len(cleaned) >= 3:
            return cleaned.lower()
    return fallback


def _pick_template(text: str) -> str:
    lowered = text.lower()
    if any(word in lowered for word in ("hood", "cape", "hoodie", "pullover")):
        return "hoodie"
    if any(
        word in lowered
        for word in ("jacket", "coat", "trench", "blazer", "suit", "outerwear", "tailoring", "lapel")
    ):
        return "jacket"
    return "tshirt"


class MockEngine:
    mode = "mock"
    provider = "mock"
    text_model = "mock-heuristic-v1"
    image_model = "mock-procedural-art-v1"

    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    def _usage(self, operation: str, *, images: int = 0) -> Usage:
        return Usage(provider=self.provider, model=self.text_model, operation=operation, images=0, estimated_cost_usd=0.0)

    async def analyse_sketch(self, sketch: SketchInput) -> tuple[SketchAnalysis, Usage]:
        colours = _image_colours(sketch.image_bytes) or ["#e6ded0", "#23262b"]
        tags = list(sketch.tags) or [sketch.category]
        application = CATEGORY_APPLICATIONS.get(sketch.category, "Garment panel")
        analysis = SketchAnalysis(
            sketch_id=sketch.id,
            contributor_id=sketch.contributor_id,
            summary=(
                f"Mock reading of '{sketch.title}' (no AI model was called): a {sketch.category} sketch "
                f"described as: {sketch.description[:180] or 'no description supplied'}."
            ),
            shapes_objects=[sketch.title, f"{sketch.category} garment silhouette", *tags[:3]],
            patterns_motifs=tags,
            dominant_colours=[*tags[:1], *colours],
            artistic_elements=["hand-drawn line work", "mock metadata reading", f"{sketch.category} category"],
            fashion_applications=[application, "print placement on a fused garment"],
            decorative_details=[f"detail suggested by tag: {tag}" for tag in tags[:4]],
            uncertain_elements=[MOCK_NOTE],
            confidence=0.0,
        )
        return analysis, self._usage("analyse_sketch")

    async def design_fusion(
        self,
        sketches: list[SketchInput],
        analyses: list[SketchAnalysis],
        prompt: str | None,
    ) -> tuple[FusionDesign, Usage]:
        joined = " ".join(
            [sketch.title + " " + sketch.description + " " + " ".join(sketch.tags) for sketch in sketches]
        )
        if prompt:
            joined += " " + prompt
        template = _pick_template(joined)
        noun = TEMPLATE_NOUNS[template]

        motif_words: list[str] = []
        for analysis in analyses:
            for item in [*analysis.patterns_motifs, *analysis.shapes_objects, *analysis.decorative_details]:
                word = _first_word(item, "")
                if word and word not in motif_words and word not in {"garment", "silhouette", "mock", "detail"}:
                    motif_words.append(word)
        motifs = motif_words[:6] or ["line", "fold", "frame"]
        primary_motif = motifs[0]
        name = f"{primary_motif.title()} {noun}"[:60]

        # Palette: named colours from the sketch text first, then sampled ink colours,
        # then a curated fallback so the palette always has contrast.
        raw_colours: list[str] = []
        text_words = joined.lower()
        for word, hex_value in COLOUR_WORDS.items():
            if word in text_words and hex_value not in raw_colours:
                raw_colours.append(hex_value)
        sampled = [
            _clean_hex(colour)
            for analysis in analyses
            for colour in analysis.dominant_colours
            if _clean_hex(colour)
        ]
        for hex_value in sampled:
            if hex_value and hex_value not in raw_colours and len(raw_colours) < 4:
                raw_colours.append(hex_value)
        for fallback in FALLBACK_PALETTE:
            if len(raw_colours) >= 4:
                break
            if fallback not in raw_colours:
                raw_colours.append(fallback)
        raw_colours = raw_colours[:5]
        roles = ["base fabric", "artwork", "artwork accent", "trim", "accent"]
        palette = [
            PaletteColour(
                name=next((n.title() for n, h in COLOUR_WORDS.items() if h == hex_value), f"Colour {i + 1}"),
                hex=hex_value,
                role=roles[i] if i < len(roles) else "accent",
            )
            for i, hex_value in enumerate(raw_colours)
        ]

        if template == "hoodie":
            fabrics = [
                FabricRecommendation(material="Brushed cotton fleece", composition="80% cotton, 20% recycled polyester", finish="Soft, brushed inside", rationale="Gives the hood structure and warmth."),
                FabricRecommendation(material="Rib knit", composition="95% cotton, 5% elastane", finish="Elastic, matte", rationale="Used for cuffs, hem and hood lining."),
            ]
            construction = ["Two-panel torso joined at side seams", "Set-in long sleeves with ribbed cuffs", "Double-layer hood with drawcord channel", "Kangaroo pocket on the front panel"]
            style = "Relaxed graphic hoodie"
        elif template == "jacket":
            fabrics = [
                FabricRecommendation(material="Cotton gabardine", composition="100% cotton", finish="Dry, firm hand", rationale="Holds the structured shoulder line."),
                FabricRecommendation(material="Recycled nylon lining", composition="100% recycled polyamide", finish="Smooth, low sheen", rationale="Keeps the jacket light and easy to layer."),
            ]
            construction = ["Structured shoulder with set-in long sleeves", "Centre-front zip with storm placket", "Two-panel torso with side seams", "Hem band and cuff facings"]
            style = "Structured graphic jacket"
        else:
            fabrics = [
                FabricRecommendation(material="Cotton jersey", composition="100% combed cotton", finish="Soft, smooth", rationale="A clean ground for a large front print."),
                FabricRecommendation(material="Rib knit", composition="96% cotton, 4% elastane", finish="Elastic", rationale="Crew neck collar that keeps its shape."),
            ]
            construction = ["Two-panel torso joined at side seams", "Short set-in sleeves", "Ribbed crew neck collar", "Twin-needle stitched hem"]
            style = "Relaxed graphic T-shirt"

        contributors = ", ".join(sketch.contributor_name for sketch in sketches)
        design_description = (
            f"A mock-mode {template} concept that brings together {len(sketches)} sketches by {contributors}. "
            f"The silhouette of a {noun.lower()} carries motifs drawn from {', '.join(motifs[:3])}. "
            f"The palette centres on {palette[0].name.lower()} with accents from the original drawings. "
            "No AI model was called: the fashion reasoning was produced by deterministic mock rules."
        )

        def placement(panel: str, where: str, panel_motifs: list[str], extra_note: str) -> ArtworkPlacement:
            return ArtworkPlacement(
                panel=panel,  # type: ignore[arg-type]
                placement=where,
                motifs=panel_motifs,
                colours=[palette[0].name, palette[1].name],
                notes=extra_note,
            )

        placements = [
            placement("front", "Large centred graphic, 65% of the chest height", motifs[:3], "Layered geometric motif echoing the sketch lines."),
            placement("back", "Full-height back print, 75% of the panel", motifs[1:4] or motifs[:2], "Quieter repeat of the front motifs with one strong accent."),
            placement("left_sleeve", "Vertical motif running along the outer sleeve", motifs[:2], "Simple band pattern."),
            placement("right_sleeve", "Short motif near the cuff and shoulder", motifs[-2:], "Matches the left sleeve but sits higher."),
            placement("extra", "Trim texture: repeating band for collar, cuffs and hem", motifs[:2], "Rhythmic stripes for ribbed trim."),
        ]

        contributions: list[ContributionNote] = []
        for sketch, analysis in zip(sketches, analyses):
            detail = (analysis.patterns_motifs or analysis.shapes_objects or [sketch.category])[0]
            contributions.append(
                ContributionNote(
                    sketch_id=sketch.id,
                    contribution=f"Contributed '{detail}' and the {sketch.category} point of view.",
                )
            )
        if not contributions:
            contributions = [
                ContributionNote(sketch_id=sketch.id, contribution="Contributed silhouette and line quality.")
                for sketch in sketches
            ]

        design = FusionDesign(
            name=name,
            subtitle=f"Mock pipeline · {len(sketches)} sketches fused",
            garment_category=TEMPLATE_LABELS[template],
            template=template,  # type: ignore[arg-type]
            style=style,
            complementary_ideas=[
                f"Shared motif '{motif}' appears across the sketches." for motif in motifs[:2]
            ]
            or ["The sketches share a graphic, flat-line drawing style."],
            contrasting_elements=[
                f"{sketches[0].title} and {sketches[-1].title} differ in silhouette; the {noun.lower()} resolves this with a simple body and a strong front panel."
            ],
            colour_palette=palette,
            fabric_recommendations=fabrics,
            construction_details=construction,
            garment_details=[
                f"Front graphic built from: {', '.join(motifs[:3])}.",
                "Contributor names are recorded on the garment page.",
                "Trim pattern echoes the main artwork.",
            ],
            artwork_placements=placements,
            design_description=design_description,
            tags=[template, sketches[0].category, *motifs[:3]],
            contribution_map=contributions,
        )
        usage = self._usage("design_fusion")
        usage.input_tokens = None
        return design, usage

    async def harmonise_collage(
        self,
        inputs: list[CollageInput],
        theme: str | None,
        controls: dict,
    ) -> tuple[CollageDirection, Usage]:
        """Deterministic art direction for abstract textile collages (no AI call)."""
        sampled: list[str] = []
        for item in inputs:
            for colour in _image_colours(item.image_bytes, limit=2):
                if colour not in sampled:
                    sampled.append(colour)
        colours = [c for c in sampled if _is_interesting_colour(c)]
        for fallback in FALLBACK_PALETTE:
            if len(colours) >= 4:
                break
            if fallback not in colours:
                colours.append(fallback)
        colours = colours[:5]
        roles = ["ground", "wash", "accent", "line", "texture"]
        palette = [
            CollagePaletteColour(
                name=next((n.title() for n, h in COLOUR_WORDS.items() if h == value), f"Tone {i + 1}"),
                hex=value,
                role=roles[i] if i < len(roles) else "accent",
            )
            for i, value in enumerate(colours)
        ]
        modes = ["multiply", "screen", "overlay", "soft_light", "normal"]
        instructions: list[CollageLayerInstruction] = []
        for index, item in enumerate(inputs):
            rng = random.Random(_seed(item.id, item.contributor_name, str(index)))
            instructions.append(
                CollageLayerInstruction(
                    contribution_id=item.id,
                    role=("hero motif", "colour wash", "rhythmic pattern", "quiet texture", "line accent")[index % 5],
                    scale=round(rng.uniform(0.82, 1.28), 2),
                    rotation=rng.randint(-18, 18),
                    offset_x=round(rng.uniform(-0.16, 0.16), 2),
                    offset_y=round(rng.uniform(-0.14, 0.14), 2),
                    blend_mode=modes[index % len(modes)],
                    opacity=round(rng.uniform(0.62, 0.95), 2),
                    intensity=round(rng.uniform(0.85, 1.2), 2),
                    notes=f"Mock placement for {item.contributor_name}'s layer: overlapping abstract composition.",
                )
            )
        names = ", ".join(dict.fromkeys(item.contributor_name for item in inputs))
        direction = CollageDirection(
            title="Interwoven Tones",
            art_direction=(
                f"An abstract textile collage built from {len(inputs)} shared layers by {names or 'the group'}. "
                "Overlapping patterns, washes and linework are arranged as a flat artwork, not a garment. "
                "No AI model was called: this art direction uses deterministic local rules."
            ),
            palette=palette,
            composition="Balanced layered composition with overlapping motifs, soft colour washes and woven grain.",
            motifs=["overlapping lines", "layered marks", "pattern fragments", "woven texture"],
            texture_notes=["fine linen grain", "soft paper speckle", "translucent colour washes"],
            harmony_notes=[
                "Each participant's marks stay visible as a separate layer.",
                "Colours are tied together with a shared palette and paper grain.",
                "Clashing scales are balanced with varied rotation and opacity.",
            ],
            layer_instructions=instructions or [
                CollageLayerInstruction(
                    contribution_id="placeholder",
                    role="hero motif",
                    scale=1.0,
                    rotation=0,
                    offset_x=0.0,
                    offset_y=0.0,
                    blend_mode="normal",
                    opacity=0.8,
                    intensity=1.0,
                    notes="Default layer.",
                )
            ],
        )
        usage = self._usage("harmonise_collage")
        return direction, usage

    async def generate_collage_artwork(
        self,
        combined_canvas: bytes,
        direction: CollageDirection,
        theme: str | None,
        controls: dict,
    ) -> PanelArtwork:
        raise ProviderError(
            "Gemini is required for collaborative textile artwork. The backend is in mock mode, so no AI artwork was made.",
            code="gemini_unavailable",
        )

    async def generate_panel(
        self,
        blueprint: GarmentBlueprint,
        placement: ArtworkPlacement,
        references: list[SketchInput],
    ) -> PanelArtwork:
        data = self._draw_panel(blueprint, placement, [ref.id for ref in references])
        return PanelArtwork(data=data, mime_type="image/png", usage=self._usage("generate_artwork", images=0))

    # ------------------------------------------------------------ artwork
    @staticmethod
    def _hex_to_rgb(value: str, fallback: tuple[int, int, int] = (230, 222, 208)) -> tuple[int, int, int]:
        cleaned = _clean_hex(value) if value else None
        if not cleaned:
            return fallback
        return (int(cleaned[1:3], 16), int(cleaned[3:5], 16), int(cleaned[5:7], 16))

    def _draw_panel(self, blueprint: GarmentBlueprint, placement: ArtworkPlacement, ref_ids: list[str]) -> bytes:
        sizes = {
            "front": (768, 1024),
            "back": (768, 1024),
            "left_sleeve": (512, 512),
            "right_sleeve": (512, 512),
            "extra": (1024, 128),
        }
        width, height = sizes.get(placement.panel, (768, 1024))
        scale = 1.6 if placement.panel != "extra" else 1.5
        w, h = int(width * scale), int(height * scale)
        rng = random.Random(_seed(blueprint.garment_name, placement.panel, *ref_ids[:4]))

        palette = blueprint.colour_palette
        base = self._hex_to_rgb(palette[0].hex)
        accents = [self._hex_to_rgb(c.hex) for c in palette[1:]] or [(35, 38, 43), (185, 138, 94)]
        light = (236, 231, 221)

        image = Image.new("RGB", (w, h), base)
        draw = ImageDraw.Draw(image)

        if placement.panel == "extra":
            stripe = accents[0]
            accent = accents[1 % len(accents)]
            step = max(12, h // 4)
            for y in range(0, h, step * 2):
                draw.rectangle([0, y, w, y + step], fill=stripe)
            for x in range(h, w, h * 2):
                draw.ellipse([x, h * 0.25, x + h * 0.5, h * 0.75], fill=accent)
            draw.rectangle([0, 0, w - 1, h - 1], outline=accent, width=max(2, int(3 * scale)))
        else:
            # Frame
            margin = int(min(w, h) * 0.045)
            draw.rectangle(
                [margin, margin, w - margin, h - margin],
                outline=accents[0],
                width=max(2, int(min(w, h) * 0.012)),
            )

            cx, cy = w / 2, h / 2
            unit = min(w, h)

            if placement.panel in ("left_sleeve", "right_sleeve"):
                # Banded sleeve pattern with a medallion.
                bands = 4
                for i in range(bands):
                    band_h = h / (bands * 2)
                    y0 = i * (h / bands)
                    colour = accents[(i + rng.randint(0, 1)) % len(accents)]
                    draw.rectangle([0, y0, w, y0 + band_h], fill=colour)
                draw.ellipse(
                    [cx - unit * 0.26, cy - unit * 0.26, cx + unit * 0.26, cy + unit * 0.26],
                    fill=base,
                    outline=light,
                    width=max(3, int(unit * 0.018)),
                )
                draw.ellipse(
                    [cx - unit * 0.12, cy - unit * 0.12, cx + unit * 0.12, cy + unit * 0.12],
                    fill=accents[0],
                )
                for i in range(8):
                    angle_x = cx + unit * 0.33 * (1 if i % 2 else -1)
                    angle_y = cy + unit * (0.35 - 0.1 * i)
                    draw.rectangle(
                        [angle_x - unit * 0.025, angle_y - unit * 0.025, angle_x + unit * 0.025, angle_y + unit * 0.025],
                        fill=accents[(i + 1) % len(accents)],
                    )
            else:
                # Large central motif: layered arcs, rings and diagonal bands.
                accent_a = accents[0]
                accent_b = accents[1 % len(accents)]
                accent_c = accents[2 % len(accents)]
                ring_cx = cx + rng.uniform(-0.06, 0.06) * unit
                ring_cy = cy - unit * 0.06
                for i, radius in enumerate((0.34, 0.27, 0.2, 0.13)):
                    colour = (accent_a, base, accent_b, accent_c)[i % 4]
                    box = [
                        ring_cx - unit * radius,
                        ring_cy - unit * radius,
                        ring_cx + unit * radius,
                        ring_cy + unit * radius,
                    ]
                    draw.ellipse(box, outline=colour, width=max(4, int(unit * (0.035 if i == 0 else 0.022))))
                # Diagonal bands crossing behind/over the rings.
                for i in range(5):
                    y0 = unit * (0.18 + 0.15 * i) + rng.uniform(-0.02, 0.02) * unit
                    offset = unit * 0.18 * (i - 2)
                    band = [
                        (0, y0 + offset),
                        (w, y0 + offset + unit * 0.22),
                        (w, y0 + offset + unit * 0.3),
                        (0, y0 + offset + unit * 0.08),
                    ]
                    colour = accent_b if i % 2 == 0 else accent_a
                    draw.polygon(band, fill=colour)
                    # Re-draw the ring outline over the bands so both motifs read clearly.
                    draw.ellipse(
                        [ring_cx - unit * 0.2, ring_cy - unit * 0.2, ring_cx + unit * 0.2, ring_cy + unit * 0.2],
                        outline=base,
                        width=max(4, int(unit * 0.02)),
                    )
                # Corner dots
                dot = unit * 0.035
                for pos_x, pos_y in ((0.16, 0.2), (0.84, 0.2), (0.16, 0.8), (0.84, 0.8)):
                    draw.ellipse(
                        [w * pos_x - dot, h * pos_y - dot, w * pos_x + dot, h * pos_y + dot],
                        fill=accent_c if placement.panel == "front" else accent_b,
                    )

        resample = Image.Resampling.LANCZOS
        final = image.resize((width, height), resample)
        buffer = io.BytesIO()
        final.save(buffer, format="PNG", optimize=True)
        return buffer.getvalue()
