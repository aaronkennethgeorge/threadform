"""HTTP routes. Public shapes match lib/types.ts in the frontend."""

from __future__ import annotations

import logging
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile

from app.auth import Actor, get_actor
from app.context import get_context
from app.errors import AppError, NotFoundError, RateLimitError, ValidationError
from app.repositories.base import ACTIVE_JOB_STATUSES, filter_and_paginate_sketches
from app.schemas import SKETCH_CATEGORIES, FusionRequest, VoteRequest
from app.serializers import contributor_public, garment_public, job_public, sketch_public
from app.services.dispatch import dispatch_fusion_job, dispatch_sketch_analysis
from app.services.images import validate_image_bytes
from app.services.pipeline import idempotency_key

logger = logging.getLogger("threadform.api")
router = APIRouter()

CATEGORY_LABEL = {
    "outerwear": "outerwear",
    "dresses": "dresses",
    "knitwear": "knitwear",
    "tailoring": "tailoring",
    "bottoms": "bottoms",
    "accessories": "accessories",
}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _parse_iso(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


def _clean_text(value: str | None, max_len: int) -> str:
    return " ".join((value or "").split())[:max_len]


def health_payload() -> dict[str, Any]:
    ctx = get_context()
    s = ctx.settings
    return {
        "status": "ok",
        "mode": ctx.mode,
        "ai": {
            "mode": ctx.engine.mode,
            "provider": ctx.engine.provider,
            "textModel": ctx.engine.text_model,
            "imageModel": ctx.engine.image_model,
            "live": ctx.engine.mode == "live",
        },
        "database": ctx.repo.backend_name,
        "storage": ctx.storage.backend_name,
        "inngestEnabled": s.inngest_enabled,
        "requireAuth": s.require_auth,
        "limits": {
            "maxUploadBytes": s.upload_max_bytes,
            "minSketchesPerFusion": s.min_sketches_per_fusion,
            "maxSketchesPerFusion": s.max_sketches_per_fusion,
            "maxArtworkPanels": s.max_artwork_panels,
            "maxActiveJobsPerUser": s.max_active_jobs_per_user,
            "maxFusionsPerHour": s.max_fusions_per_hour,
            "maxUploadsPerHour": s.max_uploads_per_hour,
            "fusionDedupeMinutes": s.fusion_dedupe_minutes,
        },
    }


@router.get("/meta")
async def meta() -> dict[str, Any]:
    return health_payload()


# --------------------------------------------------------------------------- #
# Sketches                                                                     #
# --------------------------------------------------------------------------- #


@router.get("/sketches")
async def list_sketches(
    category: str | None = Query(default=None),
    query: str | None = Query(default=None, alias="query", max_length=120),
    limit: int | None = Query(default=None, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> list[dict[str, Any]]:
    ctx = get_context()
    if category and category not in SKETCH_CATEGORIES:
        raise ValidationError(f"Unknown category '{category}'.", code="invalid_category")
    rows = await ctx.repo.list_sketches(category=category, query=query, limit=limit, offset=offset)
    return [sketch_public(row) for row in rows]


@router.get("/sketches/{sketch_id}")
async def get_sketch(sketch_id: str) -> dict[str, Any]:
    ctx = get_context()
    row = await ctx.repo.get_sketch(sketch_id)
    if row is None:
        raise NotFoundError("Sketch not found.", code="sketch_not_found")
    return sketch_public(row)


@router.post("/sketches", status_code=201)
async def upload_sketch(
    file: UploadFile = File(...),
    category: str = Form(...),
    title: str | None = Form(default=None),
    description: str | None = Form(default=None),
    contributorName: str | None = Form(default=None),
    actor: Actor = Depends(get_actor),
) -> dict[str, Any]:
    ctx = get_context()
    settings = ctx.settings
    if category not in SKETCH_CATEGORIES:
        raise ValidationError(f"Unknown category '{category}'.", code="invalid_category")

    since = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat().replace("+00:00", "Z")
    recent_uploads = await ctx.repo.count_sketches_since(actor.key, since)
    if recent_uploads >= settings.max_uploads_per_hour:
        raise RateLimitError(
            f"Upload limit reached ({settings.max_uploads_per_hour} per hour). Try again later.",
            code="upload_limit",
        )

    data = await file.read(settings.upload_max_bytes + 1)
    info = validate_image_bytes(data, declared_type=file.content_type, max_bytes=settings.upload_max_bytes)

    display_name = (
        _clean_text(contributorName, 60)
        or actor.display_name
        or "Guest contributor"
    )
    profile = await ctx.repo.ensure_profile(
        user_id=actor.user_id,
        guest_key=None if actor.user_id else actor.guest_key,
        display_name=display_name,
        handle=None,
    )

    sketch_id = str(uuid.uuid4())
    try:
        image_url = await ctx.storage.put_bytes(
            f"sketches/{sketch_id}.{info.extension}", data, info.mime_type
        )
    except Exception as exc:  # noqa: BLE001
        logger.exception("Sketch upload to storage failed")
        raise AppError("The image could not be stored. Try again.", code="storage_error", status_code=503) from exc

    clean_title = _clean_text(title, 80) or f"Untitled {CATEGORY_LABEL[category]} sketch"
    timestamp = _now()
    sketch_row = {
        "id": sketch_id,
        "title": clean_title,
        "description": _clean_text(description, 280),
        "category": category,
        "contributorId": profile["id"],
        "contributorName": profile["name"],
        "createdAt": timestamp,
        "tags": [],
        "baseLikes": 0,
        "imagePath": f"sketches/{sketch_id}.{info.extension}",
        "imageUrl": image_url,
        "mimeType": info.mime_type,
        "width": info.width,
        "height": info.height,
        "fileSize": info.size,
        "analysis": None,
        "analysisMode": None,
        "ownerKey": actor.key,
    }
    created = await ctx.repo.create_sketch(sketch_row)

    job_row = {
        "id": str(uuid.uuid4()),
        "type": "sketch-analysis",
        "status": "queued",
        "stage": "queued",
        "progress": 5,
        "inputSketchIds": [sketch_id],
        "prompt": None,
        "garmentId": None,
        "message": "Sketch stored. Vision analysis is queued.",
        "error": None,
        "idempotencyKey": None,
        "mode": ctx.engine.mode,
        "actorKey": actor.key,
        "contributorId": profile["id"],
        "estimatedCostUsd": 0,
        "createdAt": timestamp,
        "updatedAt": timestamp,
        "startedAt": None,
        "completedAt": None,
    }
    job = await ctx.repo.create_job(job_row)
    await dispatch_sketch_analysis(ctx, sketch_id, job["id"])
    return {"sketch": sketch_public(created), "job": job_public(job), "mode": ctx.mode}


@router.post("/studio/sketches", status_code=202)
async def submit_studio_sketches(
    front: UploadFile | None = File(default=None),
    back: UploadFile | None = File(default=None),
    category: str = Form(...),
    title: str | None = Form(default=None),
    description: str | None = Form(default=None),
    prompt: str | None = Form(default=None),
    contributorName: str | None = Form(default=None),
    actor: Actor = Depends(get_actor),
) -> dict[str, Any]:
    """Create a garment from a front sketch, a back sketch, or both.

    The sketch studio uses the same vision, design and Blender pipeline as a
    fusion, but allows one or two views instead of the 3-5 sketch fusion rule.
    """
    ctx = get_context()
    settings = ctx.settings
    if category not in SKETCH_CATEGORIES:
        raise ValidationError(f"Unknown category '{category}'.", code="invalid_category")

    views = [(name, upload) for name, upload in (("front", front), ("back", back)) if upload is not None]
    if not views:
        raise ValidationError(
            "Draw at least a front or back sketch before submitting.",
            code="missing_sketch",
        )

    since = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat().replace("+00:00", "Z")
    recent_uploads = await ctx.repo.count_sketches_since(actor.key, since)
    if recent_uploads + len(views) > settings.max_uploads_per_hour:
        raise RateLimitError(
            f"Upload limit reached ({settings.max_uploads_per_hour} per hour). Try again later.",
            code="upload_limit",
        )

    # Read and validate every view before storing anything.
    validated: list[tuple[str, bytes, Any]] = []
    for view_name, upload in views:
        data = await upload.read(settings.upload_max_bytes + 1)
        info = validate_image_bytes(data, declared_type=upload.content_type, max_bytes=settings.upload_max_bytes)
        validated.append((view_name, data, info))

    display_name = (
        _clean_text(contributorName, 60)
        or actor.display_name
        or "Guest contributor"
    )
    profile = await ctx.repo.ensure_profile(
        user_id=actor.user_id,
        guest_key=None if actor.user_id else actor.guest_key,
        display_name=display_name,
        handle=None,
    )

    clean_title = _clean_text(title, 60) or f"Untitled {CATEGORY_LABEL[category]} sketch"
    clean_description = _clean_text(description, 240)
    clean_prompt = _clean_text(prompt, settings.max_text_chars) or None
    timestamp = _now()
    created_rows: list[dict[str, Any]] = []

    for view_name, data, info in validated:
        sketch_id = str(uuid.uuid4())
        try:
            image_url = await ctx.storage.put_bytes(
                f"sketches/{sketch_id}.{info.extension}", data, info.mime_type
            )
        except Exception as exc:  # noqa: BLE001
            logger.exception("Studio sketch upload to storage failed")
            raise AppError("The image could not be stored. Try again.", code="storage_error", status_code=503) from exc

        view_label = view_name.capitalize()
        view_description = f"{view_label} view. {clean_description}".strip()
        sketch_row = {
            "id": sketch_id,
            "title": _clean_text(f"{clean_title} — {view_name} view", 80),
            "description": _clean_text(view_description, 280),
            "category": category,
            "contributorId": profile["id"],
            "contributorName": profile["name"],
            "createdAt": timestamp,
            "tags": [view_name],
            "baseLikes": 0,
            "imagePath": f"sketches/{sketch_id}.{info.extension}",
            "imageUrl": image_url,
            "mimeType": info.mime_type,
            "width": info.width,
            "height": info.height,
            "fileSize": info.size,
            "analysis": None,
            "analysisMode": None,
            "ownerKey": actor.key,
        }
        created_rows.append(await ctx.repo.create_sketch(sketch_row))

    ids = [row["id"] for row in created_rows]

    # Duplicate guard, concurrency limit and hourly generation limit match /fusions.
    key = idempotency_key(ids, clean_prompt, actor.key)
    existing = await ctx.repo.find_job_by_key(key)
    if existing and existing["status"] != "failed":
        created_at = _parse_iso(existing.get("createdAt"))
        if created_at is None or datetime.now(timezone.utc) - created_at <= timedelta(minutes=settings.fusion_dedupe_minutes):
            return {
                "sketches": [sketch_public(row) for row in created_rows],
                "job": job_public(existing),
                "mode": ctx.mode,
            }

    active = await ctx.repo.list_jobs_for_actor(actor.key, statuses=list(ACTIVE_JOB_STATUSES))
    active_fusions = [job for job in active if job.get("type") == "fusion"]
    if len(active_fusions) >= settings.max_active_jobs_per_user:
        raise RateLimitError(
            "You already have a garment in progress. Wait for it to finish before starting another.",
            code="concurrent_job_limit",
        )

    recent = await ctx.repo.count_jobs_since(actor.key, since, job_type="fusion")
    if recent >= settings.max_fusions_per_hour:
        raise RateLimitError(
            f"Generation limit reached ({settings.max_fusions_per_hour} per hour). Try again later.",
            code="generation_limit",
        )

    job_row = {
        "id": str(uuid.uuid4()),
        "type": "fusion",
        "status": "queued",
        "stage": "queued",
        "progress": 5,
        "inputSketchIds": ids,
        "prompt": clean_prompt,
        "garmentId": None,
        "message": "Queued. Reading your sketch and preparing the garment.",
        "error": None,
        "idempotencyKey": key,
        "mode": ctx.engine.mode,
        "actorKey": actor.key,
        "contributorId": None,
        "estimatedCostUsd": 0,
        "createdAt": timestamp,
        "updatedAt": timestamp,
        "startedAt": None,
        "completedAt": None,
    }
    job = await ctx.repo.create_job(job_row)
    await dispatch_fusion_job(ctx, job["id"])
    return {
        "sketches": [sketch_public(row) for row in created_rows],
        "job": job_public(job),
        "mode": ctx.mode,
    }


@router.get("/contributors")
async def list_contributors() -> list[dict[str, Any]]:
    ctx = get_context()
    rows = await ctx.repo.list_contributors()
    return [contributor_public(row) for row in rows]


# --------------------------------------------------------------------------- #
# Garments                                                                     #
# --------------------------------------------------------------------------- #


@router.get("/garments")
async def list_garments() -> list[dict[str, Any]]:
    ctx = get_context()
    rows = await ctx.repo.list_garments()
    return [garment_public(row) for row in rows]


@router.get("/garments/{garment_id}")
async def get_garment(garment_id: str) -> dict[str, Any]:
    ctx = get_context()
    row = await ctx.repo.get_garment(garment_id)
    if row is None:
        raise NotFoundError("Garment not found.", code="garment_not_found")
    return garment_public(row)


# --------------------------------------------------------------------------- #
# Fusion / generation jobs                                                     #
# --------------------------------------------------------------------------- #


@router.post("/fusions", status_code=202)
async def start_fusion(payload: FusionRequest, actor: Actor = Depends(get_actor)) -> dict[str, Any]:
    ctx = get_context()
    settings = ctx.settings

    ids: list[str] = []
    for sketch_id in payload.sketchIds:
        if sketch_id not in ids:
            ids.append(sketch_id)
    if not (settings.min_sketches_per_fusion <= len(ids) <= settings.max_sketches_per_fusion):
        raise ValidationError(
            f"Choose between {settings.min_sketches_per_fusion} and {settings.max_sketches_per_fusion} sketches to fuse.",
            code="invalid_sketch_count",
        )
    sketches = await ctx.repo.get_sketches_by_ids(ids)
    if len(sketches) != len(ids):
        raise ValidationError("One or more selected sketches do not exist.", code="sketch_not_found")

    # Duplicate guard: return the existing job instead of creating a second one.
    key = idempotency_key(ids, payload.prompt, actor.key)
    existing = await ctx.repo.find_job_by_key(key)
    if existing and existing["status"] != "failed":
        created_at = _parse_iso(existing.get("createdAt"))
        if created_at is None or datetime.now(timezone.utc) - created_at <= timedelta(minutes=settings.fusion_dedupe_minutes):
            return job_public(existing)

    # Concurrency limit.
    active = await ctx.repo.list_jobs_for_actor(actor.key, statuses=list(ACTIVE_JOB_STATUSES))
    active_fusions = [job for job in active if job.get("type") == "fusion"]
    if len(active_fusions) >= settings.max_active_jobs_per_user:
        raise RateLimitError(
            "You already have a garment in progress. Wait for it to finish before starting another.",
            code="concurrent_job_limit",
        )

    # Hourly generation limit.
    since = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat().replace("+00:00", "Z")
    recent = await ctx.repo.count_jobs_since(actor.key, since, job_type="fusion")
    if recent >= settings.max_fusions_per_hour:
        raise RateLimitError(
            f"Generation limit reached ({settings.max_fusions_per_hour} per hour). Try again later.",
            code="generation_limit",
        )

    timestamp = _now()
    job_row = {
        "id": str(uuid.uuid4()),
        "type": "fusion",
        "status": "queued",
        "stage": "queued",
        "progress": 5,
        "inputSketchIds": ids,
        "prompt": payload.prompt,
        "garmentId": None,
        "message": "Queued. Waiting for the pipeline.",
        "error": None,
        "idempotencyKey": key,
        "mode": ctx.engine.mode,
        "actorKey": actor.key,
        "contributorId": None,
        "estimatedCostUsd": 0,
        "createdAt": timestamp,
        "updatedAt": timestamp,
        "startedAt": None,
        "completedAt": None,
    }
    job = await ctx.repo.create_job(job_row)
    await dispatch_fusion_job(ctx, job["id"])
    return job_public(job)


@router.get("/jobs/{job_id}")
async def get_job(job_id: str) -> dict[str, Any]:
    ctx = get_context()
    job = await ctx.repo.get_job(job_id)
    if job is None:
        raise NotFoundError("Job not found.", code="job_not_found")
    return job_public(job)


# --------------------------------------------------------------------------- #
# Votes (sketch likes)                                                         #
# --------------------------------------------------------------------------- #


@router.get("/votes")
async def list_votes(voterKey: str = Query(min_length=8, max_length=80)) -> dict[str, Any]:
    ctx = get_context()
    if not VoteRequest(voterKey=voterKey):
        raise ValidationError("Invalid voter key.", code="invalid_voter_key")
    return {"sketchIds": await ctx.repo.list_liked_sketch_ids(voterKey)}


@router.post("/sketches/{sketch_id}/votes")
async def toggle_vote(sketch_id: str, payload: VoteRequest) -> dict[str, Any]:
    ctx = get_context()
    try:
        liked, likes = await ctx.repo.toggle_vote(sketch_id, payload.voterKey)
    except KeyError as exc:
        raise NotFoundError("Sketch not found.", code="sketch_not_found") from exc
    return {"sketchId": sketch_id, "liked": liked, "likes": likes}
