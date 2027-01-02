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

COLLAGE_SYSTEM_INSTRUCTION = """You are the senior art director of THREADFORM's collaborative abstract textile studio.
You receive ONE complete combined canvas containing every participant's drawings, patterns, shapes, marks, textures
and colours. Read the whole canvas with a curator's eye before writing direction. In visual_analysis, describe the
actual marks you see, their visual weight, placement, rhythm, repetition and negative space. In colour_analysis,
identify the observed colours and explain how to harmonise them. Preserve every participant's creative intention:
name the distinctive motifs and marks that must survive in motifs and harmony_notes. Then design ONE museum-quality
abstract textile artwork: rich layered depth, intricate pattern continuity, tactile woven/dyed/stitched surfaces,
refined edges, deliberate focal point and breathing room, sophisticated limited palette. Give each layer a role
(hero motif, quiet texture, colour wash, linework, accent) in layer_instructions. Resolve clashes with intention:
never erase a participant's contribution, and never turn the result into a basic collage of raw shapes. Fill
texture_plan and design_direction with concrete instructions the image model can follow.
CRITICAL: This is abstract textile art, NOT fashion product design and NOT a 3D scene. Never mention or depict a
hoodie, shirt, jacket, coat, dress, mannequin, hanger, body, clothing mockup, garment template, interior or border.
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


COLLAGE_ARTWORK_SYSTEM_INSTRUCTION = """You are a master textile artist creating premium 2D abstract textile artwork for fabric printing and projection
mapping. You receive the COMPLETE combined canvas made by several participants as image 1, plus the art director's
analysis and direction. Transform the canvas into ONE museum-quality abstract textile composition. Preserve the
creative ideas, motifs and marks contributed by the participants, but elevate everything: keep the recognisable
motifs, then deepen colour harmony, layered depth, intricate pattern continuity, tactile craft and overall
composition. Treat it like hand-painted silk jacquard or a gallery textile tapestry: visible woven yarn grain,
dyed colour variation, translucent overlays, fine embroidery and stitch accents, organic ink edges, rich micro-
detail and professional finishing. Reinterpret the input; never return a flat digital vector copy or a simple
shape collage. Make it feel like an editorial, gallery-level abstract textile print: sophisticated, cohesive,
richly detailed and unmistakably textile art.
CRITICAL: The output is a flat 2D abstract artwork that fills the whole portrait 4:5 frame edge to edge. Do NOT
draw a hoodie, shirt, jacket, dress, coat, trousers, mannequin, body, hanger, clothing mockup, product photograph,
3D model, room, frame, border or UI. Do NOT add text, letters, logos or watermarks. Do not depict any wearable
item. Return ONLY the finished artwork image."""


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
    style_label = str(controls.get("patternStyleLabel") or "").strip()
    style_brief = str(controls.get("patternStyleBrief") or "").strip()
    variation_index = int(controls.get("variationIndex") or 0) + 1
    variation_count = max(1, int(controls.get("variationCount") or 1))
    variation_directive = str(controls.get("variationDirective") or "").strip()
    variation_block = ""
    if style_label or variation_count > 1:
        variation_block = (
            f"Pattern style: {style_label or 'freely chosen'}. {style_brief}\n"
            f"This is variation {variation_index} of {variation_count} from the SAME combined canvas. {variation_directive}\n"
            "Every variation must be genuinely different in composition, pattern arrangement, textures, shapes and\n"
            "artistic interpretation. Never just recolour an earlier variation.\n"
        )
    return (
        lead
        + "This is abstract textile art, not clothing design.\n"
        + variation_block
        + "Rules:\n"
        "- Combine ALL participants' shapes, colours, patterns, textures and marks into ONE unified artwork.\n"
        "- Blend and connect the drawings creatively; preserve recognisable elements of each contributor.\n"
        "- Never place the drawings in separate boxes, grid cells or panels.\n"
        "- Analyse the complete attached canvas in detail: describe actual visible marks, motifs, rhythm, visual weight and negative space in visual_analysis.\n"
        "- colour_analysis: name the observed colours and explain how to balance and harmonise them without erasing the participants' colours.\n"
        "- Propose how to elevate the canvas into premium abstract textile artwork; this is an art-direction brief for image generation, not a generic summary.\n"
        "- layer_instructions must list every contribution_id exactly once (use complete-canvas when one complete canvas is attached).\n"
        "- Palette: 3 to 5 colours with hex codes that harmonise the layers while keeping the group's colour identity.\n"
        "- Composition: editorial abstract composition with layered overlap, focal point, rhythm, intricate repeat and breathing room.\n"
        "- texture_plan: concrete textile surface steps such as woven yarn grain, layered dye diffusion, translucent glaze, embroidery/stitch lines, ink bleed and fine paper tooth.\n"
        "- design_direction: 4-6 specific decisions for the image model about scale, overlap, edges, contrast, pattern continuity and finishing.\n"
        "- harmony_notes: say how clashes were resolved and how each participant's creative input is preserved.\n"
        "- Never produce or describe a garment, hoodie, shirt, jacket, mannequin, body, hanger or product mockup.\n"
        "Input:\n" + json.dumps(payload, ensure_ascii=False, indent=2)
    )


def build_collage_artwork_prompt(direction: dict[str, Any], theme: str | None, controls: dict) -> str:
    visual = str(direction.get("visual_analysis") or "").strip()
    colours = str(direction.get("colour_analysis") or "").strip()
    texture_plan = direction.get("texture_plan") or []
    design_direction = direction.get("design_direction") or []
    style_label = str(controls.get("patternStyleLabel") or "").strip()
    style_brief = str(controls.get("patternStyleBrief") or "").strip()
    variation_index = int(controls.get("variationIndex") or 0) + 1
    variation_count = max(1, int(controls.get("variationCount") or 1))
    variation_directive = str(controls.get("variationDirective") or "").strip()
    variation_block = (
        f"Pattern style: {style_label or 'freely chosen'}. {style_brief}\n"
        f"This is variation {variation_index} of {variation_count} made from the SAME combined collaborative canvas. "
        f"{variation_directive}\n"
        "This variation must differ clearly from the other variations in composition, pattern arrangement, textures,\n"
        "shapes and artistic interpretation — not only in colour.\n"
    )
    return (
        "Transform the attached COMPLETE combined participant canvas (image 1) into a finished, museum-quality,\n"
        "single unified artwork. Blend and connect every participant's shapes, colours, patterns, textures and marks\n"
        "into ONE cohesive 2D fashion-art composition. Preserve recognisable elements from different contributors.\n"
        "Never place the sketches in separate boxes, grid cells or panels.\n"
        + variation_block
        + "Create a visually stunning 2D abstract textile artwork. Preserve the participants' creative ideas, motifs and marks:\n"
        "keep their distinctive shapes, lines, rhythms and colour identity recognisable, then elevate the result with\n"
        "sophisticated colour harmony, rich layered depth, tactile woven textile texture, continuous intricate patterns,\n"
        "refined edges and gallery-level editorial composition. Reinterpret the input in a luxurious textile medium:\n"
        "hand-painted silk jacquard, layered dye diffusion, translucent glaze, fine embroidery and stitch-like accents,\n"
        "visible yarn grain, softened ink bleed and tactile surface variation. Build a clear focal point with generous\n"
        "breathing room and dense, rewarding micro-detail elsewhere. Do not return a basic digital vector collage,\n"
        "flat geometric placeholder or simple copy of the input. Fill the whole portrait 4:5 frame edge to edge.\n"
        f"Theme or brief: {theme or 'open collaborative abstract textile artwork'}.\n"
        f"Blend controls: {json.dumps(controls, ensure_ascii=False)}.\n"
        f"Art director's reading of the complete canvas: {visual or direction.get('art_direction') or ''}\n"
        f"Colour analysis: {colours or 'harmonise the observed participant colours.'}\n"
        f"Textile surface plan: {json.dumps(texture_plan, ensure_ascii=False)}\n"
        f"Design decisions: {json.dumps(design_direction, ensure_ascii=False)}\n"
        f"Full art direction to follow: {json.dumps(direction, ensure_ascii=False)}\n"
        "Hard rules: flat 2D abstract textile print; no garment of any kind; no hoodie, shirt, jacket, dress, mannequin,\n"
        "hanger, body, product mockup, 3D model, frame, border, text, logo or watermark. Do not return a collage preview;\n"
        "return the final polished artwork itself."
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
