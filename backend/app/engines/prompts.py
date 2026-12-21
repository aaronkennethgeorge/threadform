"""Prompt templates for the vision engine, the reasoning agent and artwork."""

from __future__ import annotations

import json
from typing import Any

from app.engines.base import SketchInput
from app.schemas import ArtworkPlacement, GarmentBlueprint, SketchAnalysis

ANALYSIS_SYSTEM_INSTRUCTION = """You are the vision engine of THREADFORM, a collaborative fashion design platform.
You receive ONE hand-drawn garment sketch (which may be a photo of paper) plus its metadata.
Read the drawing as a fashion designer would. Describe only what is visible or strongly suggested.
Never invent a sketch id or contributor id: repeat exactly the ids given in the message.
If something is ambiguous (cropped, smudged, unclear object), list it under uncertain_elements.
Return JSON that matches the provided schema exactly. Use plain, concrete English, no markdown."""

DESIGN_SYSTEM_INSTRUCTION = """You are the fashion reasoning agent of THREADFORM.
Several independent sketches are analysed separately. Your job is to design ONE coherent, wearable garment concept
that combines their creative elements with intention: keep shared ideas, resolve conflicts, and never make a random
collage. You decide the garment category, which of the three available 3D templates fits best
(tshirt, hoodie or jacket), the colour palette, fabrics, construction details, and where artwork goes on each panel.
Preserve contributor attribution: contribution_map must reference only sketch ids from the analyses and say what each
sketch contributed. Choose exactly one template. artwork_placements may cover front, back, left_sleeve, right_sleeve
and optionally extra (trim or hem ornament). Make the design_description vivid but factual about the design.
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
        "- contribution_map lists every sketch id exactly once with a short note on its contribution.\n"
        "- colour_palette has 4 or 5 colours with hex codes (#rrggbb) and roles.\n"
        "- artwork_placements covers front and back, and normally both sleeves; 'extra' is optional.\n"
        "- design_description must be 2-4 sentences and name no invented sketch ids.\n"
        "Input:\n" + json.dumps(payload, ensure_ascii=False, indent=2)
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
