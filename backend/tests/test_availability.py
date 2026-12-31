"""Availability, observability and resource-bound regression tests.

These tests build their own context without Blender so they always run.
"""

from __future__ import annotations

import httpx

from app.context import build_context, initialise_context, set_context, shutdown_context
from app.main import create_app
from app.storage import SupabaseStorage
from tests.conftest import png_bytes


async def _make_client(make_settings, **overrides):
    settings = make_settings(**overrides)
    ctx = build_context(settings)
    await initialise_context(ctx)
    set_context(ctx)
    app = create_app(ctx)
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    client = httpx.AsyncClient(transport=transport, base_url="http://testserver", timeout=30)
    return ctx, client


async def test_health_reports_process_telemetry_and_request_id(make_settings):
    ctx, client = await _make_client(make_settings)
    try:
        health = await client.get("/health", headers={"X-Request-Id": "test-req-123"})
        assert health.status_code == 200
        assert health.headers.get("X-Request-Id") == "test-req-123"
        process = health.json()["process"]
        assert isinstance(process["pid"], int) and process["pid"] > 0
        assert process["uptimeSeconds"] >= 0
        assert process["backgroundTasks"] >= 0
        # Memory is read from /proc on Linux; on other systems it may be None.
        assert process["rssMb"] is None or process["rssMb"] > 0
    finally:
        await client.aclose()
        set_context(None)


async def test_request_id_rejects_unsafe_header(make_settings):
    ctx, client = await _make_client(make_settings)
    try:
        bad = await client.get("/api/v1/meta", headers={"X-Request-Id": "<script> alert(1) </script>"})
        assert bad.status_code == 200
        generated = bad.headers.get("X-Request-Id", "")
        assert generated
        assert all(ch.isalnum() or ch in "-_." for ch in generated)
        assert "<" not in generated
    finally:
        await client.aclose()
        set_context(None)


async def test_storage_failure_returns_503_with_app_json_code(make_settings):
    """A storage_error 503 carries a JSON `code`. The frontend uses that to keep
    the connection banner connected and show the real error instead of
    'Backend unavailable'."""
    ctx, client = await _make_client(make_settings)
    try:
        async def _fail_upload(*_args, **_kwargs):
            raise ConnectionError("storage down")

        ctx.storage.put_bytes = _fail_upload  # type: ignore[method-assign]
        response = await client.post(
            "/api/v1/sketches",
            files={"file": ("test.png", png_bytes(), "image/png")},
            data={"category": "knitwear"},
            headers={"X-Guest-Id": "availability-guest-1"},
        )
        assert response.status_code == 503
        body = response.json()
        assert body["code"] == "storage_error"
        assert "storage down" not in body["message"].lower()
    finally:
        await client.aclose()
        set_context(None)


async def test_health_answers_while_generation_slot_is_busy(make_settings):
    """Holding the heavy-job slot must not block /health or meta."""
    ctx, client = await _make_client(make_settings, max_concurrent_jobs=1)
    try:
        async with ctx.generation_slots:
            health = await client.get("/health")
            meta = await client.get("/api/v1/meta")
        assert health.status_code == 200 and meta.status_code == 200
        assert meta.json()["limits"]["minSketchesPerFusion"] == 3
    finally:
        await client.aclose()
        set_context(None)


def test_thread_limit_settings_create_bounded_slots(make_settings):
    settings = make_settings(max_concurrent_jobs=1, max_concurrent_sketch_analyses=2)
    ctx = build_context(settings)
    assert ctx.generation_slots._value == 1  # noqa: SLF001 - inspect initial semaphore count
    assert ctx.analysis_slots._value == 2  # noqa: SLF001
    # A zero or negative value must never disable the limit.
    limited = build_context(make_settings(max_concurrent_jobs=0, max_concurrent_sketch_analyses=-1))
    assert limited.generation_slots._value == 1  # noqa: SLF001
    assert limited.analysis_slots._value == 1  # noqa: SLF001


async def test_supabase_storage_close_is_idempotent(make_settings):
    class _FakeClient:
        def __init__(self) -> None:
            self.closed = 0

        async def aclose(self) -> None:
            self.closed += 1

    fake = _FakeClient()
    storage = SupabaseStorage(url="http://127.0.0.1:9", service_key="test-key", seed_dir=make_settings().seed_dir)
    storage._client = fake  # type: ignore[assignment]
    await storage.close()
    await storage.close()
    assert fake.closed == 1


def test_rate_limit_client_ip_ignores_spoofed_leftmost_value():
    from types import SimpleNamespace

    from app.services import rate_limit

    with_cf = SimpleNamespace(
        headers={"cf-connecting-ip": "198.51.100.7", "x-forwarded-for": "1.2.3.4, 198.51.100.7"},
        client=SimpleNamespace(host="10.0.0.1"),
    )
    assert rate_limit.client_ip(with_cf) == "198.51.100.7"
    spoofed_xff = SimpleNamespace(headers={"x-forwarded-for": "1.2.3.4, 198.51.100.9"}, client=None)
    assert rate_limit.client_ip(spoofed_xff) == "198.51.100.9"
    socket_only = SimpleNamespace(headers={}, client=SimpleNamespace(host="192.0.2.5"))
    assert rate_limit.client_ip(socket_only) == "192.0.2.5"


async def test_invalid_session_code_guessing_is_rate_limited(make_settings):
    from app.services import rate_limit

    rate_limit.reset()
    ctx, client = await _make_client(make_settings)
    try:
        headers = {"X-Guest-Id": "availability-guest-2", "CF-Connecting-IP": "203.0.113.99"}
        codes = []
        for _ in range(31):
            response = await client.get("/api/v1/sessions/ZZZZZZ/preview", headers=headers)
            codes.append(response.status_code)
        assert codes[:30] == [404] * 30
        assert codes[30] == 429
        # Normal viewer polling with a valid session code is not throttled by misses.
        rate_limit.reset()
    finally:
        await client.aclose()
        set_context(None)
        rate_limit.reset()


async def test_shutdown_context_tolerates_close_errors(make_settings):
    ctx = build_context(make_settings())
    await initialise_context(ctx)
    set_context(ctx)

    async def _broken_close() -> None:
        raise RuntimeError("already gone")

    ctx.storage.close = _broken_close  # type: ignore[attr-defined]
    try:
        await shutdown_context(ctx)
    finally:
        set_context(None)
