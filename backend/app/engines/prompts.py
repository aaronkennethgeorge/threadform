"""Prompt templates for the vision engine, the reasoning agent and artwork."""

from __future__ import annotations

import json
from typing import Any

from app.engines.base import CollageInput, SketchInput
from app.schemas import ArtworkPlacement, GarmentBlueprint, SketchAnalysis

ANALYSIS_SYSTEM_INSTRUCTION = """You are the vision engine of THREADFORM, a collaborative fashion design platform.
You receive ONE hand-drawn garment sketch (which may be a photo of paper) plus its metadata.
Read the drawing as a fashion designer would. Describe only what is visible or strongly suggested.
Never invent a sketch id or contributor id: repeat exactly the ids given in the message.
If something is ambiguous (cropped, smudged, unclear object), list it under uncertain_elements.
Return JSON that matches the provided schema exactly. Use plain, concrete English, no markdown."""

DESIGN_SYSTEM_INSTRUCTION = """You are the fashion reasoning agent of THREADFORM.
Several independent sketches, sometimes from different participants in one design session, are analysed separately.
Your job is to design ONE cohesive, wearable garment concept that combines their creative elements with intention:
preserve the strongest, most distinctive idea from each participant, keep shared ideas, resolve conflicts, and never
make a random collage. Keep colours, proportions and garment structure consistent: choose one limited palette, one
silhouette, one sleeve and neckline logic, and one construction system. Do not introduce unrelated colours or shapes.
In contrasting_elements, name each real conflict between submissions and state the single resolution you chose.
In complementary_ideas, state the ideas that reinforce each other. You decide the garment category, which of the three
available 3D templates fits best (tshirt, hoodie or jacket), the colour palette, fabrics, construction details, and where
artwork goes on each panel. Preserve contributor attribution: contribution_map must reference only sketch ids from the
analyses and say what each sketch contributed. Choose exactly one template. artwork_placements may cover front, back,
left_sleeve, right_sleeve and optionally extra (trim or hem ornament). Make the design_description vivid but factual
about the design. Return JSON that matches the provided schema exactly, no markdown."""

COLLAGE_SYSTEM_INSTRUCTION = """You are the art director of THREADFORM's collaborative abstract textile studio.
Several participants each drew or painted a layer on one shared digital canvas. Your job is to harmonise their
contributions into ONE sophisticated abstract textile artwork: overlapping patterns, shapes, marks, textures and
colours arranged like contemporary textile art. Preserve everyone's creative input: every contribution must appear
as a visible layer in layer_instructions. Resolve clashes intelligently: limit the palette to 3-5 harmonious colours,
choose a clear compositional rhythm, and give each layer a role (hero motif, quiet texture, colour wash, linework,
accent). Balance scale, rotation, overlap and blend modes. You may add abstract washes, grain, stitch-like lines and
woven texture, but never add figures, faces, words, logos, garments or products.
CRITICAL: This is abstract art, NOT fashion product design. Never mention or depict a hoodie, shirt, jacket, coat,
dress, mannequin, hanger, body, clothing mockup or garment template. Never describe a wearable item. The result is
a flat, abstract visual collage on a rectangular canvas.
Return JSON that matches the provided schema exactly, no markdown."""


ARTWORK_SYSTEM_INSTRUCTION = """You are the artwork generator of THREADFORM. You create a flat, print-ready garment PANEL TEXTURE,
not a photograph of a garment and not a 3D render. The output is mapped onto a 3D garment panel, so it must be a
full-bleed 2D graphic design that fills the whole image edge to edge. No mockups, no hangers, no people, no shadows,
no text labels. Follow the blueprint palette and motifs closely and draw inspiration from the reference sketches."""


def _sketch_meta(sketch: SketchInput) -> dict[str, Any]:
    return {
        "sketch_id": sketch.id,
        "contributor_id": sketch.contributor_id,
        "contributor_name": sketch.contributor_name,
        "title": sketch.title,
        "description": sketch.description,
        "category": sketch.category,
        "tags": sketch.tags,
    }


def build_analysis_prompt(sketch: SketchInput) -> str:
    return (
        "Analyse the attached sketch. Use these exact identifiers in the JSON response:\n"
        f"sketch_id = {sketch.id}\ncontributor_id = {sketch.contributor_id}\n"
        "Sketch metadata:\n"
        + json.dumps(_sketch_meta(sketch), ensure_ascii=False, indent=2)
    )


def build_design_prompt(
    sketches: list[SketchInput],
    analyses: list[SketchAnalysis],
    prompt: str | None,
) -> str:
    payload = {
        "sketches": [_sketch_meta(sketch) for sketch in sketches],
        "analyses": [analysis.model_dump() for analysis in analyses],
        "curator_prompt": prompt,
    }
    return (
        "Combine the following sketch analyses into one intentional garment design.\n"
        "Available 3D templates: tshirt (short sleeves, crew neck), hoodie (hood, long sleeves, fleece), "
        "jacket (collar, long sleeves, zipper).\n"
        "Rules:\n"
        "- Preserve the strongest, most distinctive element of each participant's sketch.\n"
        "- Resolve conflicting silhouettes, colours or details explicitly: list each conflict and the one resolution in contrasting_elements.\n"
        "- Keep one consistent palette (4 or 5 colours), consistent proportions and one garment structure across every panel.\n"
        "- contribution_map lists every sketch id exactly once with a short note on its contribution.\n"
        "- colour_palette has 4 or 5 colours with hex codes (#rrggbb) and roles.\n"
        "- artwork_placements covers front and back, and normally both sleeves; 'extra' is optional.\n"
        "- design_description must be 2-4 sentences and name no invented sketch ids.\n"
        "Input:\n" + json.dumps(payload, ensure_ascii=False, indent=2)
    )


COLLAGE_ARTWORK_SYSTEM_INSTRUCTION = """You are a master textile artist and art director creating premium 2D abstract textile artwork for
fabric printing and projection mapping. You receive the COMPLETE combined canvas made by several participants.
Transform it into ONE museum-quality abstract textile composition. Preserve the creative ideas, motifs and marks
contributed by the participants, but elevate everything: improve colour harmony, layering, surface texture,
pattern continuity, symmetry and overall composition. Add rich intricate detail, refined edges, woven grain,
dyed colour variation, layered translucency and professional artistic finishing. The result must feel like an
editorial, gallery-level abstract textile print: sophisticated, cohesive and richly detailed, never a basic
collage or a pile of random shapes.
CRITICAL: The output is a flat 2D abstract artwork that fills the whole frame edge to edge. Do NOT draw a hoodie,
shirt, jacket, dress, coat, trousers, mannequin, body, hanger, clothing mockup, product photograph, 3D model,
room, frame or border. Do NOT add text, letters, logos, watermarks or UI. Do not depict any wearable item.
Return ONLY the finished artwork image."""


def build_collage_prompt(inputs: list[CollageInput], theme: str | None, controls: dict) -> str:
    payload = {
        "theme_or_brief": theme,
        "blend_controls": controls,
        "canvas": "vertical rectangle, 4:5 aspect ratio, flat abstract artwork, no frame mockup",
        "contributions": [
            {
                "contribution_id": item.id,
                "participant_name": item.contributor_name,
                "note": item.note,
                "opacity_control": item.opacity,
                "intensity_control": item.intensity,
            }
            for item in inputs
        ],
    }
    complete = len(inputs) == 1 and inputs[0].id == "complete-canvas"
    lead = (
        "Analyse the attached COMPLETE combined canvas created by all participants.\n"
        "It already contains every participant's drawings, patterns, shapes, textures and colours layered together.\n"
        if complete
        else "Harmonise the attached participant artwork layers into ONE abstract textile collage.\n"
    )
    return (
        lead
        + "This is abstract textile art, not clothing design.\n"
        "Rules:\n"
        "- Analyse the composition and propose how to elevate it into premium abstract textile artwork.\n"
        "- layer_instructions must list every contribution_id exactly once (use complete-canvas when one complete canvas is attached).\n"
        "- Palette: 3 to 5 colours with hex codes that harmonise the layers without erasing participants' colours.\n"
        "- Composition: editorial abstract composition with layered overlap, rhythm, texture and breathing room.\n"
        "- harmony_notes: say how clashes were resolved and how each participant's creative input is preserved.\n"
        "- Never produce or describe a garment, hoodie, shirt, jacket, mannequin, body, hanger or product mockup.\n"
        "Input:\n" + json.dumps(payload, ensure_ascii=False, indent=2)
    )


def build_collage_artwork_prompt(direction: dict[str, Any], theme: str | None, controls: dict) -> str:
    return (
        "Transform the attached COMPLETE combined participant canvas into a finished, premium, visually stunning 2D abstract textile artwork.\n"
        "Preserve the participants' creative ideas and motifs from the attached canvas. Elevate the result with\n"
        "sophisticated colour harmony, rich layered depth, tactile woven textile texture, continuous patterns, refined\n"
        "symmetry and gallery-level editorial composition. Add intricate professional finishing, crisp detail and\n"
        "high-resolution print quality. Fill the whole portrait 4:5 frame edge to edge.\n"
        f"Theme or brief: {theme or 'open collaborative abstract textile artwork'}.\n"
        f"Blend controls: {json.dumps(controls, ensure_ascii=False)}.\n"
        f"Art direction to follow: {json.dumps(direction, ensure_ascii=False)}\n"
        "Hard rules: flat 2D abstract textile print; no garment of any kind; no hoodie, shirt, jacket, dress, mannequin,\n"
        "hanger, body, product mockup, 3D model, frame, text, logo or watermark. Do not return a collage preview; return\n"
        "the final polished artwork itself."
    )


def build_panel_prompt(blueprint: GarmentBlueprint, placement: ArtworkPlacement) -> str:
    palette = ", ".join(f"{c.name} ({c.hex}, {c.role})" for c in blueprint.colour_palette)
    return (
        f"Create the flat artwork texture for the {placement.panel} panel of a garment called "
        f"\"{blueprint.garment_name}\" ({blueprint.garment_category}, template: {blueprint.template}).\n"
        f"Style: {blueprint.style}.\n"
        f"Palette: {palette}.\n"
        f"Panel placement: {placement.placement}.\n"
        f"Motifs to use: {', '.join(placement.motifs) or 'abstract shapes from the reference sketches'}.\n"
        f"Panel colours: {', '.join(placement.colours) or 'palette above'}.\n"
        f"Art direction: {placement.notes or 'Translate the reference sketch motifs into a clean, wearable graphic.'}\n"
        f"Design context: {blueprint.design_description}\n"
        "Output ONLY the 2D panel artwork: full-bleed print-ready texture, edge to edge, flat lighting, "
        "no garment mockup, no mannequin, no photograph, no text."
    )
