"""Engine factory: Gemini when credentials are configured, mock otherwise."""

from __future__ import annotations

from app.config import Settings
from app.engines.base import CollageInput, Engine, PanelArtwork, SketchInput, Usage
from app.engines.gemini import GeminiEngine
from app.engines.mock import MockEngine


def build_engine(settings: Settings) -> Engine:
    if settings.live_ai:
        return GeminiEngine(settings)
    return MockEngine(settings)


__all__ = ["CollageInput", "Engine", "GeminiEngine", "MockEngine", "PanelArtwork", "SketchInput", "Usage", "build_engine"]
