"""Resilience regression tests for the Supabase backend selection and outage behaviour.

These tests use fakes / local test data. They never contact a real Supabase project.
"""

from __future__ import annotations

import httpx
import pytest

from app.config import Settings
from app.context import build_context, initialise_context, set_context
from app.main import create_app
from app.repositories import build_repository_and_storage
from app.storage import LocalStorage, SupabaseStorage
from tests.conftest import png_bytes


class _Bucket:
    def __init__(self, name: str) -> None:
        self.name = name


class _FakeStorageClient:
    """Fake Supabase storage API: the first list_buckets call fails like an outage."""

    def __init__(self) -> None:
        self.fail_first = True
        self.buckets = {"sketches", "garments"}
        self.objects: dict[str, bytes] = {}

    async def list_buckets(self):
        if self.fail_first:
            self.fail_first = False
            raise ConnectionError("storage temporarily unreachable")
        return [_Bucket(name) for name in self.buckets]

    async def create_bucket(self, name, options=None):
        self.buckets.add(name)

    def from_(self, bucket):
        return _FakeBucketHandle(self, bucket)


class _FakeBucketHandle:
    def __init__(self, parent: _FakeStorageClient, bucket: str) -> None:
        self.parent = parent
        self.bucket = bucket

    async def upload(self, path, data, options=None):
        self.parent.objects[f"{self.bucket}/{path}"] = data

    async def download(self, path):
        return self.parent.objects[f"{self.bucket}/{path}"]

    async def remove(self, paths):
        for path in paths:
            self.parent.objects.pop(f"{self.bucket}/{path}", None)


def _supabase_settings(make_settings, **overrides) -> Settings:
    values = dict(
        supabase_url="http://127.0.0.1:9",
        supabase_service_role_key="test-service-key-not-real",
        environment="development",
    )
    values.update(overrides)
    return make_settings(**values)


def test_supabase_selected_without_local_fallback(make_settings):
    settings = _supabase_settings(make_settings)
    repo, storage = build_repository_and_storage(settings)
    assert repo.backend_name == "supabase"
    assert storage.backend_name == "supabase-storage"
    assert not isinstance(storage, LocalStorage)


def test_supabase_storage_startup_survives_outage_and_recovers(make_settings, monkeypatch):
    storage = SupabaseStorage(url="http://127.0.0.1:9", service_key="test-key", seed_dir=make_settings().seed_dir)
    fake = _FakeStorageClient()

    async def _get_client():
        return fake

    monkeypatch.setattr(storage, "_get_client", _get_client)

    # First init: bucket listing fails. Startup must not raise.
    import asyncio

    asyncio.run(storage.init())
    # Second init: storage is back, bucket check succeeds.
    asyncio.run(storage.init())
    # Public URL and backend name are stable in both states.
    assert storage.backend_name == "supabase-storage"
    assert storage.public_url("sketches/a.jpg").startswith("http://127.0.0.1:9/storage/v1/object/public/sketches/")


async def test_unreachable_supabase_app_starts_serves_health_and_fails_cleanly(make_settings, monkeypatch):
    settings = _supabase_settings(make_settings)
    ctx = build_context(settings)

    # Simulate unreachable Supabase storage: client creation succeeds, network calls fail.
    async def _fail(self):
        raise ConnectionError("Supabase unreachable")

    monkeypatch.setattr(SupabaseStorage, "_get_client", _fail)
    try:
        await initialise_context(ctx)
    except Exception as exc:  # pragma: no cover - regression guard
        pytest.fail(f"initialise_context must tolerate a Supabase outage, got {exc!r}")
    assert ctx.repo.backend_name == "supabase"
    assert ctx.storage.backend_name == "supabase-storage"

    set_context(ctx)
    try:
        app = create_app(ctx)
        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver", timeout=30) as client:
            health = await client.get("/health")
            assert health.status_code == 200
            assert health.json()["database"] == "supabase"
            assert health.json()["storage"] == "supabase-storage"

            upload = await client.post(
                "/api/v1/sketches",
                files={"file": ("test.png", png_bytes(), "image/png")},
                data={"category": "knitwear"},
                headers={"X-Guest-Id": "resilience-guest-1"},
            )
            # Must fail with a safe error, never fall back to local storage.
            assert upload.status_code >= 500
            assert "internal_error" in upload.text or "storage_error" in upload.text
            assert "supabase" not in upload.text.lower()
    finally:
        set_context(None)


async def test_failed_sketch_write_removes_uploaded_object(make_settings):
    settings = make_settings()
    ctx = build_context(settings)
    await initialise_context(ctx)
    set_context(ctx)
    try:
        async def _broken_create(sketch):
            raise RuntimeError("database write failed")

        ctx.repo.create_sketch = _broken_create  # type: ignore[method-assign]
        app = create_app(ctx)
        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver", timeout=30) as client:
            response = await client.post(
                "/api/v1/sketches",
                files={"file": ("test.png", png_bytes(), "image/png")},
                data={"category": "knitwear"},
                headers={"X-Guest-Id": "resilience-guest-2"},
            )
            assert response.status_code == 500
            assert response.json()["code"] == "internal_error"
        leftover = list((settings.media_dir / "sketches").glob("*.png"))
        assert leftover == [], f"orphaned upload left behind: {leftover}"
    finally:
        set_context(None)
