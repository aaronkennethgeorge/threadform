"""Security regression tests: admin RBAC, privacy, headers, CORS and rate limits."""

from __future__ import annotations

import httpx
import pytest

from app.context import build_context, initialise_context, set_context
from app.main import create_app
from app.services import rate_limit
from tests.conftest import png_bytes

ADMIN_TOKEN = "test-admin-token-not-for-production-9f3c"


@pytest.fixture
async def security_ctx(make_settings):
    rate_limit.reset()
    settings = make_settings(admin_dashboard_token=ADMIN_TOKEN, admin_emails="", max_admin_auth_failures=3)
    context = build_context(settings)
    await initialise_context(context)
    set_context(context)
    yield context
    set_context(None)
    rate_limit.reset()


@pytest.fixture
async def security_client(security_ctx):
    app = create_app(security_ctx)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(
        transport=transport,
        base_url="http://testserver",
        headers={"X-Guest-Id": "security-guest-1"},
        timeout=30,
    ) as client:
        yield client


async def _seed_ready_session(context) -> str:
    layer_path = "sketches/collages/SEC001/layer-1.png"
    layer_bytes = png_bytes(240, 300, (180, 90, 60))
    layer_url = await context.storage.put_bytes(layer_path, layer_bytes, "image/png")
    combined_path = "sketches/collages/SEC001/combined-v1.png"
    combined_url = await context.storage.put_bytes(combined_path, layer_bytes, "image/png")
    final_path = "sketches/collages/SEC001/final-v1.png"
    final_url = await context.storage.put_bytes(final_path, png_bytes(96, 120, (10, 80, 120)), "image/png")
    session = {
        "code": "SEC001",
        "ownerKey": "secret-owner-actor-key",
        "ownerName": "Private Owner Name",
        "title": "Security Study",
        "brief": "Private brief",
        "status": "ready",
        "mode": "live",
        "participants": [
            {
                "actorKey": "secret-owner-actor-key",
                "id": "participant-1",
                "name": "Private Owner Name",
                "contributorId": "internal-contributor-id",
                "role": "owner",
                "joinedAt": "2026-12-22T00:00:00Z",
                "lastSeenAt": "2026-12-22T00:00:00Z",
            }
        ],
        "contributions": [
            {
                "id": "layer-1",
                "actorKey": "secret-owner-actor-key",
                "participantId": "participant-1",
                "participantName": "Private Owner Name",
                "imagePath": layer_path,
                "imageUrl": layer_url,
                "mimeType": "image/png",
                "width": 240,
                "height": 300,
                "note": "private layer note",
                "opacity": 100,
                "intensity": 100,
                "createdAt": "2026-12-22T00:00:00Z",
            }
        ],
        "blendSettings": {"intensity": 65, "opacity": 80, "composition": "balanced"},
        "blendVersion": 1,
        "artworkStale": False,
        "combinedCanvas": {
            "imagePath": combined_path,
            "url": combined_url,
            "width": 240,
            "height": 300,
            "version": 1,
            "createdAt": "2026-12-22T00:00:05Z",
        },
        "harmonisation": {
            "title": "Security Study",
            "art_direction": "Layered flat textile artwork.",
            "palette": [{"name": "Clay", "hex": "#b86a4b", "role": "accent"}],
            "composition": "Balanced.",
            "motifs": ["wave"],
            "texture_notes": ["woven"],
            "harmony_notes": ["kept marks"],
            "layer_instructions": [],
            "analysisModel": "gemini-test",
        },
        "artworkHistory": [
            {
                "version": 1,
                "title": "Security Study",
                "imageUrl": final_url,
                "width": 96,
                "height": 120,
                "fileSize": 1000,
                "createdAt": "2026-12-22T00:00:10Z",
                "harmonisationMode": "gemini+cloudflare",
                "model": "test-image-model",
                "artDirection": "Layered.",
            }
        ],
        "finalArtwork": {
            "imagePath": final_path,
            "url": final_url,
            "width": 96,
            "height": 120,
            "mimeType": "image/png",
            "fileSize": 1000,
            "version": 1,
            "harmonisationMode": "gemini+cloudflare",
            "engineMode": "live",
            "model": "test-image-model",
            "title": "Security Study",
            "artDirection": "Layered.",
            "createdAt": "2026-12-22T00:00:10Z",
        },
        "blendedAt": "2026-12-22T00:00:10Z",
        "createdAt": "2026-12-22T00:00:00Z",
        "updatedAt": "2026-12-22T00:00:10Z",
    }
    await context.repo.create_session(session)
    return "SEC001"


@pytest.mark.parametrize("path", ["/api/v1/admin/me", "/api/v1/admin/overview", "/api/v1/admin/sessions", "/api/v1/admin/sessions/SEC001"])
async def test_admin_api_rejects_unauthenticated_and_spoofed_guest(security_client, path):
    response = await security_client.get(path)
    assert response.status_code == 401
    assert response.json()["code"] == "admin_auth_required"

    spoof = await security_client.get(path, headers={"X-Guest-Id": "admin", "X-Forwarded-For": "203.0.113.10"})
    assert spoof.status_code == 401
    assert "SEC001" not in spoof.text


async def test_admin_wrong_token_rejected_and_rate_limited(security_client):
    headers = {"Authorization": "Bearer definitely-wrong", "X-Forwarded-For": "203.0.113.77"}
    for _ in range(3):
        response = await security_client.get("/api/v1/admin/overview", headers=headers)
        assert response.status_code == 401
        assert response.json()["code"] == "admin_auth_failed"
    blocked = await security_client.get("/api/v1/admin/overview", headers=headers)
    assert blocked.status_code == 429
    assert blocked.json()["code"] == "admin_auth_rate_limited"
    assert blocked.headers.get("retry-after")


async def test_admin_token_grants_overview_and_detail_without_internal_identifiers(security_ctx, security_client):
    await _seed_ready_session(security_ctx)
    auth = {"Authorization": f"Bearer {ADMIN_TOKEN}", "X-Forwarded-For": "203.0.113.20"}

    me = await security_client.get("/api/v1/admin/me", headers=auth)
    assert me.status_code == 200
    assert me.json()["role"] == "admin"
    assert me.json()["authMethod"] == "admin_token"

    overview = await security_client.get("/api/v1/admin/overview", headers=auth)
    assert overview.status_code == 200
    body = overview.json()
    assert body["counts"]["sessions"] == 1
    assert body["counts"]["readyArtworks"] == 1
    assert body["counts"]["contributions"] == 1
    assert body["system"]["supabaseConfigured"] is False
    assert ADMIN_TOKEN not in overview.text
    assert "api_key" not in overview.text.lower()
    assert "service_role" not in overview.text.lower()

    sessions = await security_client.get("/api/v1/admin/sessions", headers=auth)
    assert sessions.status_code == 200
    assert sessions.json()["total"] == 1
    assert sessions.json()["items"][0]["code"] == "SEC001"

    detail_response = await security_client.get("/api/v1/admin/sessions/SEC001", headers=auth)
    assert detail_response.status_code == 200
    detail = detail_response.json()
    assert detail["code"] == "SEC001"
    assert detail["contributionCount"] == 1
    assert detail["combinedCanvas"]["url"]
    assert detail["geminiAnalysis"]["title"] == "Security Study"
    assert detail["finalArtwork"]["model"] == "test-image-model"
    assert len(detail["artworkHistory"]) == 1
    assert detail["contributions"][0]["participantName"] == "Private Owner Name"
    # Internal identifiers and secrets must not leave the admin detail endpoint.
    assert "secret-owner-actor-key" not in detail_response.text
    assert "internal-contributor-id" not in detail_response.text
    assert "actorKey" not in detail_response.text
    assert "imagePath" not in detail_response.text
    assert ADMIN_TOKEN not in detail_response.text


async def test_public_gallery_hides_private_session_and_contributor_data(security_ctx, security_client):
    await _seed_ready_session(security_ctx)
    response = await security_client.get("/api/v1/gallery")
    assert response.status_code == 200
    items = response.json()
    assert len(items) == 1
    item = items[0]
    assert item["title"] == "Security Study"
    assert item["artwork"]["model"] == "test-image-model"
    assert item["combinedCanvas"]["url"]
    # No session codes, owner names, layer notes or internal storage paths.
    assert "SEC001" not in response.text
    assert "Private Owner Name" not in response.text
    assert "private layer note" not in response.text
    assert "secret-owner-actor-key" not in response.text
    assert "actorKey" not in response.text
    assert "imagePath" not in response.text

    # The opaque gallery asset proxies serve the actual PNG bytes and reveal
    # neither the session code nor the storage path in their URL.
    artwork = await security_client.get(item["artwork"]["url"])
    assert artwork.status_code == 200
    assert artwork.content[:8] == b"\x89PNG\r\n\x1a\n"
    assert "SEC001" not in item["artwork"]["url"]
    assert "SEC001" not in item["combinedCanvas"]["url"]
    missing = await security_client.get("/api/v1/gallery/0000000000000000/artwork")
    assert missing.status_code == 404


async def test_security_headers_and_cors_on_api(security_client):
    health = await security_client.get("/health")
    assert health.status_code == 200
    assert health.headers["x-content-type-options"] == "nosniff"
    assert health.headers["x-frame-options"] == "DENY"
    assert health.headers["referrer-policy"] == "no-referrer"
    assert "content-security-policy" in health.headers
    assert "permissions-policy" in health.headers
    assert health.headers["cache-control"] == "no-store"

    allowed = await security_client.get("/api/v1/gallery", headers={"Origin": "http://localhost:3000"})
    assert allowed.status_code == 200
    assert allowed.headers.get("access-control-allow-origin") == "http://localhost:3000"
    assert allowed.headers.get("access-control-expose-headers") == "Retry-After"

    evil = await security_client.get("/api/v1/gallery", headers={"Origin": "https://evil.example"})
    assert evil.status_code == 200
    assert "access-control-allow-origin" not in evil.headers

    preflight = await security_client.options(
        "/api/v1/gallery",
        headers={
            "Origin": "https://evil.example",
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "Authorization",
        },
    )
    assert preflight.status_code == 400
    assert "access-control-allow-origin" not in preflight.headers


async def test_admin_rejects_regular_supabase_user_and_accepts_admin_role(make_settings, monkeypatch):
    """Signed-in Supabase users need the admin role or an allowlisted email."""
    import httpx as _httpx

    from app import auth as auth_module

    rate_limit.reset()
    settings = make_settings(
        supabase_url="https://example.supabase.co",
        supabase_service_role_key="test-service-key-not-real",
        admin_dashboard_token=ADMIN_TOKEN,
        admin_emails="Boss@Example.com",
    )
    context = build_context(settings)

    async def _no_sessions(*args, **kwargs):
        return []

    context.repo.list_sessions = _no_sessions  # type: ignore[method-assign]
    set_context(context)
    try:
        app = create_app(context)
        transport = _httpx.ASGITransport(app=app)
        async with _httpx.AsyncClient(transport=transport, base_url="http://testserver", timeout=30) as client:
            async def _regular(url, key, token):
                if token == "regular-user-token":
                    return {"id": "user-1", "email": "person@example.com", "metadata": {}, "app_metadata": {"role": "user"}}
                if token == "role-admin-token":
                    return {"id": "admin-1", "email": "admin@example.com", "metadata": {}, "app_metadata": {"role": "admin"}}
                if token == "email-admin-token":
                    return {"id": "admin-2", "email": "boss@example.com", "metadata": {}, "app_metadata": {}}
                return None  # expired / invalid token

            monkeypatch.setattr(auth_module, "_verify_supabase_token", _regular)

            regular = await client.get("/api/v1/admin/overview", headers={"Authorization": "Bearer regular-user-token", "X-Forwarded-For": "203.0.113.31"})
            assert regular.status_code == 403
            assert regular.json()["code"] == "admin_required"

            forbidden = await client.get("/api/v1/admin/overview", headers={"Authorization": f"Bearer {ADMIN_TOKEN}", "X-Forwarded-For": "203.0.113.32"})
            assert forbidden.status_code == 200

            by_role = await client.get("/api/v1/admin/overview", headers={"Authorization": "Bearer role-admin-token", "X-Forwarded-For": "203.0.113.33"})
            assert by_role.status_code == 200

            by_email = await client.get("/api/v1/admin/overview", headers={"Authorization": "Bearer email-admin-token", "X-Forwarded-For": "203.0.113.34"})
            assert by_email.status_code == 200

            expired = await client.get("/api/v1/admin/overview", headers={"Authorization": "Bearer expired-or-invalid", "X-Forwarded-For": "203.0.113.35"})
            assert expired.status_code in (401, 429)
            if expired.status_code == 401:
                assert expired.json()["code"] == "admin_auth_failed"

            malformed = await client.get("/api/v1/admin/overview", headers={"Authorization": "Basic dXNlcjpwYXNz", "X-Forwarded-For": "203.0.113.36"})
            assert malformed.status_code == 401
            assert malformed.json()["code"] == "admin_auth_required"
    finally:
        set_context(None)
        rate_limit.reset()


async def test_session_creation_is_rate_limited(make_settings):
    rate_limit.reset()
    settings = make_settings(max_sessions_created_per_hour=2)
    context = build_context(settings)
    await initialise_context(context)
    set_context(context)
    try:
        app = create_app(context)
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport,
            base_url="http://testserver",
            headers={"X-Guest-Id": "rate-guest", "X-Forwarded-For": "203.0.113.55"},
            timeout=30,
        ) as client:
            first = await client.post("/api/v1/sessions", json={"ownerName": "Artist One"})
            assert first.status_code == 201
            second = await client.post("/api/v1/sessions", json={"ownerName": "Artist Two"})
            assert second.status_code == 201
            third = await client.post("/api/v1/sessions", json={"ownerName": "Artist Three"})
            assert third.status_code == 429
            assert third.json()["code"] == "rate_limited"
            assert third.headers.get("retry-after")
    finally:
        set_context(None)
        rate_limit.reset()
