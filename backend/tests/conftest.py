"""Shared pytest fixtures. All tests run against the local mock engine and a
temporary data directory. Blender-dependent tests skip when Blender is absent.
"""

from __future__ import annotations

import io
import os
import shutil
from pathlib import Path

import httpx
import pytest
from PIL import Image

from app.config import Settings
from app.context import build_context, initialise_context, set_context
from app.main import create_app


def _find_blender() -> str | None:
    for candidate in (
        os.environ.get("THREADFORM_TEST_BLENDER"),
        os.environ.get("BLENDER_BIN"),
        shutil.which("blender"),
        "/tmp/tools/blender-bin",
    ):
        if candidate and Path(candidate).exists():
            return candidate
    return None


BLENDER_BIN = _find_blender()


@pytest.fixture
def make_settings(tmp_path):
    def _make(**overrides) -> Settings:
        values = {
            "_env_file": None,
            "environment": "test",
            "ai_mode": "mock",
            "local_data_dir": tmp_path / "data",
            "public_base_url": "http://testserver",
            "gemini_api_key": None,
            "supabase_url": None,
            "supabase_service_role_key": None,
            "cors_origins": "http://localhost:3000",
            "blender_bin": BLENDER_BIN or "blender",
        }
        values.update(overrides)
        return Settings(**values)

    return _make


@pytest.fixture
def require_blender():
    if BLENDER_BIN is None:
        pytest.skip("Blender is not installed (set BLENDER_BIN or THREADFORM_TEST_BLENDER)")
    return BLENDER_BIN


@pytest.fixture
async def ctx(make_settings, require_blender):
    context = build_context(make_settings(blender_bin=BLENDER_BIN or "blender"))
    await initialise_context(context)
    set_context(context)
    yield context
    set_context(None)


@pytest.fixture
async def client(ctx):
    app = create_app(ctx)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(
        transport=transport,
        base_url="http://testserver",
        headers={"X-Guest-Id": "test-guest-0001"},
        timeout=60,
    ) as http_client:
        yield http_client


def png_bytes(width: int = 96, height: int = 128, colour: tuple[int, int, int] = (60, 90, 140)) -> bytes:
    buffer = io.BytesIO()
    image = Image.new("RGB", (width, height), colour)
    image.save(buffer, format="PNG")
    return buffer.getvalue()
