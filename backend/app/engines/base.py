"""Engine interfaces shared by the live Gemini engine and the local mock engine."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal, Protocol

from app.schemas import ArtworkPlacement, FusionDesign, GarmentBlueprint, SketchAnalysis


@dataclass
class SketchInput:
    id: str
    title: str
    description: str
    category: str
    contributor_id: str
    contributor_name: str
    tags: list[str]
    image_bytes: bytes
    mime_type: str


@dataclass
class Usage:
    provider: str
    model: str
    operation: str
    input_tokens: int | None = None
    output_tokens: int | None = None
    images: int = 0
    estimated_cost_usd: float = 0.0
    extra: dict = field(default_factory=dict)


@dataclass
class PanelArtwork:
    data: bytes
    mime_type: str
    usage: Usage


class Engine(Protocol):
    mode: Literal["live", "mock"]
    provider: str
    text_model: str
    image_model: str

    async def analyse_sketch(self, sketch: SketchInput) -> tuple[SketchAnalysis, Usage]: ...

    async def design_fusion(
        self,
        sketches: list[SketchInput],
        analyses: list[SketchAnalysis],
        prompt: str | None,
    ) -> tuple[FusionDesign, Usage]: ...

    async def generate_panel(
        self,
        blueprint: GarmentBlueprint,
        placement: ArtworkPlacement,
        references: list[SketchInput],
    ) -> PanelArtwork: ...
