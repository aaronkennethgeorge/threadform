"""Pydantic models for AI responses, blueprints and API payloads."""

from __future__ import annotations

import re
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

HEX_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
SKETCH_CATEGORIES = ("outerwear", "dresses", "knitwear", "tailoring", "bottoms", "accessories")
TEMPLATES = ("tshirt", "hoodie", "jacket")
PANELS = ("front", "back", "left_sleeve", "right_sleeve")


def _clean_list(values: list[str], *, limit: int = 12, max_len: int = 160) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for raw in values:
        text = " ".join(str(raw).split()).strip()
        if not text:
            continue
        key = text.lower()
        if key in seen:
            continue
        seen.add(key)
        out.append(text[:max_len])
        if len(out) >= limit:
            break
    return out


# --------------------------------------------------------------------------- #
# Vision engine: one sketch                                                    #
# --------------------------------------------------------------------------- #


class SketchAnalysis(BaseModel):
    """Structured reading of ONE sketch. All fields are required by the schema."""

    model_config = ConfigDict(extra="forbid")

    sketch_id: str = Field(description="Exact sketch id from the user message.")
    contributor_id: str = Field(description="Exact contributor id from the user message.")
    summary: str = Field(description="One or two sentences describing the drawing.", max_length=400)
    shapes_objects: list[str] = Field(description="Garment shapes, silhouettes and drawn objects.")
    patterns_motifs: list[str] = Field(description="Patterns, motifs and repeated marks.")
    dominant_colours: list[str] = Field(description="Colour names or hex codes that dominate the drawing.")
    artistic_elements: list[str] = Field(description="Line quality, composition, mood, artistic style.")
    fashion_applications: list[str] = Field(description="Garment parts or products this could become.")
    decorative_details: list[str] = Field(description="Trims, fastenings, pockets, seams, embellishments.")
    uncertain_elements: list[str] = Field(
        description="Parts that are unclear or ambiguous. Use an empty list if none."
    )
    confidence: float = Field(description="Confidence in the reading, 0 to 1.", ge=0, le=1)

    @field_validator(
        "shapes_objects",
        "patterns_motifs",
        "dominant_colours",
        "artistic_elements",
        "fashion_applications",
        "decorative_details",
        "uncertain_elements",
    )
    @classmethod
    def _tidy_lists(cls, value: list[str]) -> list[str]:
        return _clean_list(value)


class SketchAnalysisBatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    analyses: list[SketchAnalysis]


# --------------------------------------------------------------------------- #
# Fashion reasoning                                                             #
# --------------------------------------------------------------------------- #


class PaletteColour(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(description="Short colour name, e.g. Bone or Citron.")
    hex: str = Field(description="Hex colour like #d8f26b.")
    role: str = Field(description="Where the colour is used: base fabric, artwork, trim, accent.")

    @field_validator("hex")
    @classmethod
    def _valid_hex(cls, value: str) -> str:
        if not HEX_RE.match(value):
            raise ValueError("hex must look like #rrggbb")
        return value.lower()

    @field_validator("name", "role")
    @classmethod
    def _trim(cls, value: str) -> str:
        return value.strip()[:60]


class FabricRecommendation(BaseModel):
    model_config = ConfigDict(extra="forbid")

    material: str = Field(description="Fabric name.")
    composition: str = Field(description="Suggested fibre composition.")
    finish: str = Field(description="Finish or hand feel.")
    rationale: str = Field(description="Why this fabric suits the design.")


class ArtworkPlacement(BaseModel):
    model_config = ConfigDict(extra="forbid")

    panel: Literal["front", "back", "left_sleeve", "right_sleeve", "extra"] = Field(
        description="Garment region for this artwork."
    )
    placement: str = Field(description="Where on the panel the artwork sits and how large.")
    motifs: list[str] = Field(description="Motifs to draw on this panel.")
    colours: list[str] = Field(description="Colour names or hex codes for this panel.")
    notes: str = Field(description="Extra art direction for this panel.", max_length=400)

    @field_validator("motifs", "colours")
    @classmethod
    def _tidy(cls, value: list[str]) -> list[str]:
        return _clean_list(value, limit=8)


class ContributionNote(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sketch_id: str = Field(description="Exact sketch id from the analyses.")
    contribution: str = Field(description="What this sketch contributed to the final design.")


class FusionDesign(BaseModel):
    """Output of the fashion reasoning agent."""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(description="Garment name, two to five words.", max_length=60)
    subtitle: str = Field(description="Short editorial line.", max_length=120)
    garment_category: str = Field(description="Category label, e.g. Outerwear / Hooded jacket.", max_length=80)
    template: Literal["tshirt", "hoodie", "jacket"] = Field(
        description="Which UV-mapped 3D garment template to build."
    )
    style: str = Field(description="Style direction in a few words.", max_length=120)
    complementary_ideas: list[str] = Field(description="Ideas from different sketches that agree.")
    contrasting_elements: list[str] = Field(
        description="Contrasting elements and how the design resolves them."
    )
    colour_palette: list[PaletteColour] = Field(description="Four or five colours with roles.")
    fabric_recommendations: list[FabricRecommendation] = Field(description="Two or three fabrics.")
    construction_details: list[str] = Field(description="Seams, closures, panels, fit.")
    garment_details: list[str] = Field(description="Design details a wearer would notice.")
    artwork_placements: list[ArtworkPlacement] = Field(description="Artwork for each panel.")
    design_description: str = Field(description="Coherent description of the final garment.", max_length=900)
    tags: list[str] = Field(description="Three to five lowercase tags.")
    contribution_map: list[ContributionNote] = Field(description="What each sketch contributed.")

    @field_validator("name", "subtitle", "garment_category", "style", "design_description")
    @classmethod
    def _trim_text(cls, value: str) -> str:
        return " ".join(value.split())

    @field_validator("complementary_ideas", "contrasting_elements", "construction_details", "garment_details")
    @classmethod
    def _tidy_lists(cls, value: list[str]) -> list[str]:
        return _clean_list(value, limit=10)

    @field_validator("tags")
    @classmethod
    def _tidy_tags(cls, value: list[str]) -> list[str]:
        return [tag.lower().strip(" #")[:24] for tag in _clean_list(value, limit=6) if tag.strip(" #")]

    @field_validator("colour_palette")
    @classmethod
    def _palette_size(cls, value: list[PaletteColour]) -> list[PaletteColour]:
        if not 3 <= len(value) <= 6:
            raise ValueError("colour_palette must contain 3 to 6 colours")
        return value

    @field_validator("fabric_recommendations")
    @classmethod
    def _fabric_size(cls, value: list[FabricRecommendation]) -> list[FabricRecommendation]:
        if not 1 <= len(value) <= 4:
            raise ValueError("fabric_recommendations must contain 1 to 4 fabrics")
        return value

    @field_validator("artwork_placements")
    @classmethod
    def _placement_size(cls, value: list[ArtworkPlacement]) -> list[ArtworkPlacement]:
        if not 1 <= len(value) <= 6:
            raise ValueError("artwork_placements must contain 1 to 6 entries")
        return value


# --------------------------------------------------------------------------- #
# Garment blueprint                                                             #
# --------------------------------------------------------------------------- #


class SketchReference(BaseModel):
    sketch_id: str
    contributor_id: str
    contributor_name: str
    title: str
    category: str
    role: str


class ContributorCredit(BaseModel):
    contributor_id: str
    name: str
    handle: str | None = None
    attribution: str


class GarmentBlueprint(BaseModel):
    """Validated blueprint persisted with the garment and the job."""

    garment_name: str
    garment_category: str
    template: Literal["tshirt", "hoodie", "jacket"]
    style: str
    colour_palette: list[PaletteColour]
    fabric_recommendations: list[FabricRecommendation]
    design_description: str
    construction_details: list[str]
    artwork_placement: list[ArtworkPlacement]
    sketch_references: list[SketchReference]
    contributors: list[ContributorCredit]
    garment_details: list[str]
    tags: list[str]
    subtitle: str
    complementary_ideas: list[str] = Field(default_factory=list)
    contrasting_elements: list[str] = Field(default_factory=list)
    mode: Literal["live", "mock"]
    provider: str
    model: str


# --------------------------------------------------------------------------- #
# API request payloads                                                          #
# --------------------------------------------------------------------------- #


class FusionRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    sketchIds: list[str] = Field(min_length=1, max_length=10)
    prompt: str | None = Field(default=None, max_length=600)

    @field_validator("prompt")
    @classmethod
    def _clean_prompt(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = " ".join(value.split())
        return cleaned or None


class VoteRequest(BaseModel):
    voterKey: str = Field(min_length=8, max_length=80)

    @field_validator("voterKey")
    @classmethod
    def _safe_key(cls, value: str) -> str:
        if not re.match(r"^[A-Za-z0-9:_\-]{8,80}$", value):
            raise ValueError("voterKey must be 8-80 characters of letters, digits, ':', '_' or '-'")
        return value


# --------------------------------------------------------------------------- #
# Collaborative fashion design sessions                                         #
# --------------------------------------------------------------------------- #


def _tidy_session_text(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = " ".join(value.split())
    return cleaned or None


class SessionCreateRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    title: str | None = Field(default=None, max_length=80)
    brief: str | None = Field(default=None, max_length=600)
    ownerName: str | None = Field(default=None, max_length=60)

    @field_validator("title", "brief", "ownerName")
    @classmethod
    def _clean_optional(cls, value: str | None) -> str | None:
        return _tidy_session_text(value)


class SessionJoinRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: str = Field(min_length=1, max_length=60)
    code: str | None = Field(default=None, max_length=12)

    @field_validator("name", "code")
    @classmethod
    def _clean_required(cls, value: str) -> str:
        cleaned = " ".join(value.split())
        if not cleaned:
            raise ValueError("This field must not be empty.")
        return cleaned


class ContributionSetting(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str = Field(min_length=1, max_length=80)
    opacity: int | None = Field(default=None, ge=0, le=100)
    intensity: int | None = Field(default=None, ge=0, le=100)


class SessionSettingsRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    intensity: int | None = Field(default=None, ge=0, le=100)
    opacity: int | None = Field(default=None, ge=0, le=100)
    composition: Literal["balanced", "layered", "bold", "airy"] | None = None
    contributionSettings: list[ContributionSetting] = Field(default_factory=list, max_length=60)


class CollabBlendRequest(BaseModel):
    """Options for one collaborative generation request."""

    model_config = ConfigDict(extra="ignore")

    variationCount: int = Field(default=2, ge=2, le=4)
    patternStyle: str = Field(default="abstract-geometric", max_length=40)


# --------------------------------------------------------------------------- #
# Abstract collaborative collage: AI art direction                             #
# --------------------------------------------------------------------------- #


class CollagePaletteColour(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(description="Short colour name, e.g. Terracotta.", max_length=40)
    hex: str = Field(description="Hex colour like #b86a4b.")
    role: str = Field(description="How the colour is used in the collage: ground, wash, accent, line, texture.", max_length=60)

    @field_validator("hex")
    @classmethod
    def _valid_hex(cls, value: str) -> str:
        if not HEX_RE.match(value):
            raise ValueError("hex must look like #rrggbb")
        return value.lower()

    @field_validator("name", "role")
    @classmethod
    def _trim(cls, value: str) -> str:
        return value.strip()[:60]


class CollageLayerInstruction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    contribution_id: str = Field(description="Exact contribution id from the input.")
    role: str = Field(description="Role of this layer in the collage, e.g. hero motif, quiet texture, colour wash.", max_length=120)
    scale: float = Field(description="Relative scale of the layer, about 0.5 to 1.8.", ge=0.4, le=2.0)
    rotation: int = Field(description="Rotation in degrees, -45 to 45.", ge=-45, le=45)
    offset_x: float = Field(description="Horizontal offset as a fraction of canvas width, -0.35 to 0.35.", ge=-0.35, le=0.35)
    offset_y: float = Field(description="Vertical offset as a fraction of canvas height, -0.35 to 0.35.", ge=-0.35, le=0.35)
    blend_mode: Literal["normal", "multiply", "screen", "overlay", "soft_light", "hard_light", "lighten", "darken"] = Field(
        description="How this layer blends into the layers below it."
    )
    opacity: float = Field(description="Layer opacity, 0.2 to 1.", ge=0.15, le=1.0)
    intensity: float = Field(description="Colour and contrast strength, 0.3 to 1.4.", ge=0.25, le=1.5)
    notes: str = Field(description="Short art direction note for this contribution.", max_length=240)


class CollageDirection(BaseModel):
    """AI art direction for ONE abstract textile collage. Never a garment."""

    model_config = ConfigDict(extra="forbid")

    title: str = Field(description="Artwork title, two to six words.", max_length=70)
    visual_analysis: str = Field(default="", description="Detailed reading of the complete canvas: what marks exist, their placement, rhythm, and visual weight.", max_length=1200)
    colour_analysis: str = Field(default="", description="Observed colours and how they are balanced, contrasted and harmonised.", max_length=600)
    art_direction: str = Field(description="Two or three sentences describing the final abstract textile artwork.", max_length=600)
    palette: list[CollagePaletteColour] = Field(description="Three to five colours that harmonise the collage.")
    composition: str = Field(description="How the layers are arranged across the canvas.", max_length=240)
    motifs: list[str] = Field(description="Overlapping abstract motifs from the contributions.")
    texture_notes: list[str] = Field(description="Textures and surface treatments to add.")
    texture_plan: list[str] = Field(default_factory=list, description="Step-by-step textile surface plan: weave, dye, stitch, embroidery, grain, translucency.")
    design_direction: list[str] = Field(default_factory=list, description="Specific art-direction decisions for the final image model.")
    harmony_notes: list[str] = Field(description="How conflicts were resolved and how each input is preserved.")
    layer_instructions: list[CollageLayerInstruction] = Field(description="Placement instruction for every contribution id exactly once.")

    @field_validator("title", "art_direction", "composition", "visual_analysis", "colour_analysis")
    @classmethod
    def _trim_text(cls, value: str) -> str:
        return " ".join(value.split())

    @field_validator("motifs", "texture_notes", "texture_plan", "design_direction", "harmony_notes")
    @classmethod
    def _tidy_lists(cls, value: list[str]) -> list[str]:
        return _clean_list(value, limit=8)

    @field_validator("palette")
    @classmethod
    def _palette_size(cls, value: list[CollagePaletteColour]) -> list[CollagePaletteColour]:
        if not 3 <= len(value) <= 5:
            raise ValueError("palette must contain 3 to 5 colours")
        return value

    @field_validator("layer_instructions")
    @classmethod
    def _instruction_size(cls, value: list[CollageLayerInstruction]) -> list[CollageLayerInstruction]:
        if not 1 <= len(value) <= 60:
            raise ValueError("layer_instructions must contain at least one entry")
        return value


class ArtworkPromptContext(BaseModel):
    blueprint: GarmentBlueprint
    panel: str


PositiveInt = Annotated[int, Field(gt=0)]
