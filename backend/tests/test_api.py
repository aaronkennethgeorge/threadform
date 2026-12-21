"""API behaviour tests in mock mode (no paid API calls)."""

from __future__ import annotations

import asyncio
import uuid
from datetime import datetime, timezone

import pytest

from app.services.blender import validate_glb_bytes
from app.services.pipeline import now_iso
from tests.conftest import png_bytes


async def wait_for_job(client, job_id: str, *, timeout: float = 150.0) -> dict:
    deadline = asyncio.get_running_loop().time() + timeout
    last: dict = {}
    while asyncio.get_running_loop().time() < deadline:
        response = await client.get(f"/api/v1/jobs/{job_id}")
        assert response.status_code == 200
        last = response.json()
        if last["status"] in ("completed", "failed"):
            return last
        await asyncio.sleep(0.25)
    raise AssertionError(f"Job {job_id} did not finish in {timeout}s; last status {last.get('status')}")


async def seed_sketch_ids(client, category: str | None = None, count: int = 3) -> list[str]:
    response = await client.get("/api/v1/sketches")
    assert response.status_code == 200
    sketches = response.json()
    if category:
        sketches = [s for s in sketches if s["category"] == category]
    return [s["id"] for s in sketches[:count]]


async def test_meta_reports_mock_modeAndLimits(client):
    response = await client.get("/api/v1/meta")
    assert response.status_code == 200
    body = response.json()
    assert body["mode"] == "mock"
    assert body["ai"] == {
        "mode": "mock",
        "provider": "mock",
        "textModel": "mock-heuristic-v1",
        "imageModel": "mock-procedural-art-v1",
        "live": False,
    }
    assert body["database"] == "local-sqlite"
    assert body["storage"] == "local-media"
    assert body["limits"]["maxUploadBytes"] == 5 * 1024 * 1024
    assert body["limits"]["minSketchesPerFusion"] == 3
    assert body["limits"]["maxSketchesPerFusion"] == 5
    assert body["requireAuth"] is False
    health = await client.get("/health")
    assert health.status_code == 200 and health.json()["status"] == "ok"


async def test_seeded_sketches_filters_search_and_paging(client):
    all_sketches = (await client.get("/api/v1/sketches")).json()
    assert len(all_sketches) == 12
    assert set(all_sketches[0]) == {
        "id",
        "title",
        "description",
        "imageUrl",
        "category",
        "contributorId",
        "contributorName",
        "createdAt",
        "tags",
        "likes",
    }

    outerwear = (await client.get("/api/v1/sketches", params={"category": "outerwear"})).json()
    assert len(outerwear) == 3
    assert {s["category"] for s in outerwear} == {"outerwear"}

    cape = (await client.get("/api/v1/sketches", params={"query": "cape"})).json()
    assert len(cape) == 2
    assert all("cape" in (s["title"] + s["description"] + " ".join(s["tags"])).lower() for s in cape)

    limited = (await client.get("/api/v1/sketches", params={"limit": 4})).json()
    assert len(limited) == 4
    offset = (await client.get("/api/v1/sketches", params={"limit": 4, "offset": 4})).json()
    assert len(offset) == 4
    assert {s["id"] for s in limited}.isdisjoint({s["id"] for s in offset})

    bad = await client.get("/api/v1/sketches", params={"category": "hats"})
    assert bad.status_code == 422
    assert bad.json()["code"] == "invalid_category"

    missing = await client.get("/api/v1/sketches/does-not-exist")
    assert missing.status_code == 404
    assert missing.json()["code"] == "sketch_not_found"


async def test_seeded_garments_and_sample_asset(client):
    garments = (await client.get("/api/v1/garments")).json()
    assert len(garments) == 3
    for garment in garments:
        assert garment["modelIsSample"] is True
        assert garment["generationMode"] == "sample"
        assert garment["modelUrl"].startswith("http://testserver/media/")
        assert garment["palette"] and garment["contributingSketchIds"]

    one = await client.get(f"/api/v1/garments/{garments[0]['id']}")
    assert one.status_code == 200 and one.json()["id"] == garments[0]["id"]
    assert (await client.get("/api/v1/garments/nope")).status_code == 404

    glb = await client.get("/media/garments/seed/sample-garment.glb")
    assert glb.status_code == 200
    assert validate_glb_bytes(glb.content)["meshes"] == 2

    contributors = (await client.get("/api/v1/contributors")).json()
    assert len(contributors) == 6
    assert sum(c["sketchCount"] for c in contributors) == 12


async def test_upload_sketch_stores_record_and_runs_analysis_job(client):
    response = await client.post(
        "/api/v1/sketches",
        files={"file": ("my-sketch.png", png_bytes(), "image/png")},
        data={"category": "knitwear", "title": "Blue rib study", "description": "A ribbed knit with a wide collar", "contributorName": "Test Maker"},
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["mode"] == "mock"
    assert body["sketch"]["title"] == "Blue rib study"
    assert body["sketch"]["contributorName"] == "Test Maker"
    assert body["sketch"]["likes"] == 0
    assert body["job"]["type"] == "sketch-analysis"

    stored = await client.get(body["sketch"]["imageUrl"])
    assert stored.status_code == 200 and stored.content == png_bytes()

    job = await wait_for_job(client, body["job"]["id"])
    assert job["status"] == "completed" and job["progress"] == 100
    assert job["analyses"][0]["sketch_id"] == body["sketch"]["id"]
    assert job["analyses"][0]["contributor_id"] == body["sketch"]["contributorId"]
    assert "Mock mode" in " ".join(job["analyses"][0]["uncertain_elements"])

    listed = (await client.get("/api/v1/sketches", params={"query": "Blue rib"} )).json()
    assert len(listed) == 1 and listed[0]["id"] == body["sketch"]["id"]

    contributors = (await client.get("/api/v1/contributors")).json()
    maker = next(c for c in contributors if c["name"] == "Test Maker")
    assert maker["sketchCount"] == 1

    stored_sketch = await client.get(f"/api/v1/sketches/{body['sketch']['id']}")
    assert stored_sketch.status_code == 200
    # Internal analysis fields are not part of the public sketch shape.
    assert "analysis" not in stored_sketch.json()


async def test_upload_validation_rejects_bad_files(client):
    # Too large (> 5 MB)
    big = await client.post(
        "/api/v1/sketches",
        files={"file": ("big.png", b"\x89PNG" + b"0" * (5 * 1024 * 1024), "image/png")},
        data={"category": "knitwear"},
    )
    assert big.status_code == 422
    assert big.json()["code"] == "file_too_large"

    # Not an image
    text = await client.post(
        "/api/v1/sketches",
        files={"file": ("note.png", b"hello world", "image/png")},
        data={"category": "knitwear"},
    )
    assert text.status_code == 422
    assert text.json()["code"] == "invalid_image"

    # Wrong declared type
    gif = await client.post(
        "/api/v1/sketches",
        files={"file": ("anim.gif", b"GIF89a", "image/gif")},
        data={"category": "knitwear"},
    )
    assert gif.status_code == 422
    assert gif.json()["code"] == "unsupported_type"

    # Bad category
    category = await client.post(
        "/api/v1/sketches",
        files={"file": ("sketch.png", png_bytes(), "image/png")},
        data={"category": "hats"},
    )
    assert category.status_code == 422
    assert category.json()["code"] == "invalid_category"

    # Nothing was stored.
    assert len((await client.get("/api/v1/sketches", params={"query": "Untitled"})).json()) == 0


async def test_fusion_validation_errors(client):
    ids = await seed_sketch_ids(client)
    two = await client.post("/api/v1/fusions", json={"sketchIds": ids[:2]})
    assert two.status_code == 422 and two.json()["code"] == "invalid_sketch_count"

    six = await client.post("/api/v1/fusions", json={"sketchIds": [str(uuid.uuid4()) for _ in range(6)]})
    assert six.status_code == 422 and six.json()["code"] == "invalid_sketch_count"

    unknown = await client.post(
        "/api/v1/fusions", json={"sketchIds": [ids[0], ids[1], str(uuid.uuid4())]}
    )
    assert unknown.status_code == 422 and unknown.json()["code"] == "sketch_not_found"

    assert (await client.get("/api/v1/jobs/not-a-job")).status_code == 404


async def test_full_fusion_workflow_with_blender(client, require_blender):
    """upload -> analyse -> design -> artwork -> Blender -> GLB -> storage -> garment."""
    upload = await client.post(
        "/api/v1/sketches",
        files={"file": ("hooded-sketch.png", png_bytes(120, 160, (180, 120, 70)), "image/png")},
        data={"category": "outerwear", "title": "Hooded wrap study", "description": "A hooded wrap jacket with toggles", "contributorName": "Test Maker"},
    )
    assert upload.status_code == 201
    new_sketch_id = upload.json()["sketch"]["id"]
    await wait_for_job(client, upload.json()["job"]["id"])

    seeded = [sid for sid in await seed_sketch_ids(client, category="outerwear", count=4) if sid != new_sketch_id][:2]
    ids = [new_sketch_id, *seeded]
    assert len(ids) == 3 and len(set(ids)) == 3

    start = await client.post("/api/v1/fusions", json={"sketchIds": ids, "prompt": "a graphic hooded jacket"})
    assert start.status_code == 202, start.text
    job = start.json()
    assert job["status"] == "queued" and job["mode"] == "mock"

    # A duplicate request while the job is active returns the same job.
    duplicate = await client.post("/api/v1/fusions", json={"sketchIds": list(reversed(ids)), "prompt": "a graphic hooded jacket"})
    assert duplicate.status_code == 202
    assert duplicate.json()["id"] == job["id"]

    final = await wait_for_job(client, job["id"])
    assert final["status"] == "completed", final
    assert final["progress"] == 100
    assert final["error"] is None
    assert final["garmentId"]
    assert final["blueprint"]["mode"] == "mock"
    assert final["blueprint"]["provider"] == "mock"
    assert {ref["sketch_id"] for ref in final["blueprint"]["sketch_references"]} == set(ids)
    assert {c["contributor_id"] for c in final["blueprint"]["contributors"]} == {
        ref["contributor_id"] for ref in final["blueprint"]["sketch_references"]
    }
    assert final["estimatedCostUsd"] == 0
    assert len(final["blueprint"]["artwork_placement"]) >= 4

    garment_response = await client.get(f"/api/v1/garments/{final['garmentId']}")
    assert garment_response.status_code == 200
    garment = garment_response.json()
    assert garment["modelIsSample"] is False
    assert garment["generationMode"] == "mock"
    assert garment["contributingSketchIds"] == ids
    assert len(garment["palette"]) >= 3
    assert garment["artwork"].keys() >= {"front", "back", "left_sleeve", "right_sleeve"}
    assert garment["modelUrl"].endswith(f"/garments/{final['garmentId']}/model.glb")
    assert garment["blueprint"]["garment_name"] == garment["name"]

    # The GLB is served, valid glTF 2.0, with embedded artwork textures.
    glb_response = await client.get(garment["modelUrl"])
    assert glb_response.status_code == 200
    info = validate_glb_bytes(glb_response.content)
    assert info["meshes"] >= 3
    assert info["images"] >= 4
    assert info["hasTextures"] is True
    assert info["bytes"] > 50_000

    preview = await client.get(garment["conceptImageUrl"])
    assert preview.status_code == 200 and preview.headers["content-type"] == "image/png"
    assert preview.content[:8] == b"\x89PNG\r\n\x1a\n"

    for panel_url in garment["artwork"].values():
        art = await client.get(panel_url)
        assert art.status_code == 200 and art.headers["content-type"] == "image/jpeg"

    # The new garment appears in the list and in the studio data.
    garments = (await client.get("/api/v1/garments")).json()
    assert len(garments) == 4
    assert garments[0]["id"] == garment["id"]


async def test_concurrency_and_hourly_limits(client, ctx):
    ids = await seed_sketch_ids(client)
    actor_key = "guest:test-guest-0001"
    timestamp = now_iso()

    active_job = {
        "id": str(uuid.uuid4()),
        "type": "fusion",
        "status": "processing_3d",
        "stage": "processing_3d",
        "progress": 78,
        "inputSketchIds": ids[:3],
        "actorKey": actor_key,
        "idempotencyKey": "different-key",
        "mode": "mock",
        "createdAt": timestamp,
        "updatedAt": timestamp,
    }
    await ctx.repo.create_job(active_job)
    blocked = await client.post("/api/v1/fusions", json={"sketchIds": ids[:3]})
    assert blocked.status_code == 429
    assert blocked.json()["code"] == "concurrent_job_limit"

    # Finish the active job, then hit the hourly limit.
    await ctx.repo.update_job(active_job["id"], {"status": "completed"})
    for n in range(5):
        await ctx.repo.create_job(
            {
                **active_job,
                "id": str(uuid.uuid4()),
                "status": "completed",
                "idempotencyKey": f"key-{n}",
            }
        )
    limited = await client.post("/api/v1/fusions", json={"sketchIds": ids[:3]})
    assert limited.status_code == 429
    assert limited.json()["code"] == "generation_limit"


async def test_votes_toggle_and_listing(client):
    sketch = (await client.get("/api/v1/sketches")).json()[0]
    voter = "voter-test-0001"
    first = await client.post(f"/api/v1/sketches/{sketch['id']}/votes", json={"voterKey": voter})
    assert first.status_code == 200
    assert first.json() == {"sketchId": sketch["id"], "liked": True, "likes": sketch["likes"] + 1}

    listed = await client.get("/api/v1/votes", params={"voterKey": voter})
    assert listed.status_code == 200 and listed.json()["sketchIds"] == [sketch["id"]]

    second = await client.post(f"/api/v1/sketches/{sketch['id']}/votes", json={"voterKey": voter})
    assert second.json() == {"sketchId": sketch["id"], "liked": False, "likes": sketch["likes"]}

    bad_key = await client.post(f"/api/v1/sketches/{sketch['id']}/votes", json={"voterKey": "x"})
    assert bad_key.status_code == 422

    missing = await client.post("/api/v1/sketches/nope/votes", json={"voterKey": voter})
    assert missing.status_code == 404


async def test_failed_3d_processing_never_marks_job_completed(make_settings, require_blender):
    """When Blender is unavailable the job fails at processing_3d and no garment is created."""
    import httpx

    from app.context import build_context, initialise_context, set_context
    from app.main import create_app

    settings = make_settings(blender_bin="/nonexistent/blender-binary", max_sketches_per_fusion=5)
    context = build_context(settings)
    await initialise_context(context)
    set_context(context)
    try:
        app = create_app(context)
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://testserver", headers={"X-Guest-Id": "test-guest-0002"}, timeout=60
        ) as http:
            ids = await seed_sketch_ids(http)
            start = await http.post("/api/v1/fusions", json={"sketchIds": ids})
            assert start.status_code == 202
            job = await wait_for_job(http, start.json()["id"], timeout=60)
            assert job["status"] == "failed"
            assert job["stage"] == "processing_3d"
            assert job["garmentId"] is None
            assert "Blender" in job["error"]
            assert job["progress"] < 100

            garments = (await http.get("/api/v1/garments")).json()
            assert len(garments) == 3  # only the seeded samples

            # A failed job does not block a new attempt with the same sketches.
            retry = await http.post("/api/v1/fusions", json={"sketchIds": ids})
            assert retry.status_code == 202
            assert retry.json()["id"] != job["id"]
            await wait_for_job(http, retry.json()["id"], timeout=60)
    finally:
        set_context(None)
