"""HTTP routes. Public shapes match lib/types.ts in the frontend."""

from __future__ import annotations

import logging
import os
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Depends, File, Form, Query, Request, UploadFile
from fastapi.responses import Response

from app.auth import Actor, get_actor
from app.context import get_context
from app.errors import AppError, ConflictError, NotFoundError, RateLimitError, ValidationError
from app.repositories.base import ACTIVE_JOB_STATUSES, filter_and_paginate_sketches
from app.schemas import (
    SKETCH_CATEGORIES,
    CollabBlendRequest,
    FusionRequest,
    SessionCreateRequest,
    SessionJoinRequest,
    SessionSettingsRequest,
    VoteRequest,
)
from app.serializers import contributor_public, garment_public, job_public, sketch_public
from app.services import collaboration as collab
from app.services import rate_limit
from app.services.dispatch import (
    dispatch_fusion_job,
    dispatch_session_blend,
    dispatch_sketch_analysis,
    pending_background_tasks,
)
from app.services.images import validate_image_bytes
from app.services.pipeline import idempotency_key

logger = logging.getLogger("threadform.api")
router = APIRouter()
_STARTED_AT = time.monotonic()


def _current_rss_mb() -> float | None:
    """Current process memory (Linux only). Used by /health for monitoring."""
    try:
        with open("/proc/self/statm", "r", encoding="ascii") as statm:
            resident_pages = int(statm.read().split()[1])
        return round(resident_pages * os.sysconf("SC_PAGE_SIZE") / (1024 * 1024), 1)
    except Exception:  # noqa: BLE001 - not Linux or procfs unavailable
        return None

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


async def _delete_stored(ctx: Any, path: str) -> None:
    """Best-effort removal of an uploaded object after a failed database write."""
    try:
        await ctx.storage.delete_bytes(path)
    except Exception:  # noqa: BLE001 - cleanup must not hide the original error
        logger.warning("Could not remove orphaned storage object %s", path)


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
        "process": {
            "pid": os.getpid(),
            "uptimeSeconds": round(time.monotonic() - _STARTED_AT, 1),
            "rssMb": _current_rss_mb(),
            "backgroundTasks": pending_background_tasks(),
        },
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
def _is_uuid(value: str) -> bool:
    try:
        uuid.UUID(value)
    except (ValueError, AttributeError, TypeError):
        return False
    return True


async def get_sketch(sketch_id: str) -> dict[str, Any]:
    ctx = get_context()
    if not _is_uuid(sketch_id):
        raise NotFoundError("Sketch not found.", code="sketch_not_found")
    row = await ctx.repo.get_sketch(sketch_id)
    if row is None:
        raise NotFoundError("Sketch not found.", code="sketch_not_found")
    return sketch_public(row)


@router.post("/sketches", status_code=201)
async def upload_sketch(
    request: Request,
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
    rate_limit.hit(
        f"sketch-upload-ip:{rate_limit.client_ip(request)}",
        limit=settings.max_uploads_per_hour,
        window_seconds=3600,
        message=f"Upload limit reached ({settings.max_uploads_per_hour} per hour). Try again later.",
    )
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
    try:
        created = await ctx.repo.create_sketch(sketch_row)
    except Exception:
        await _delete_stored(ctx, sketch_row["imagePath"])
        raise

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
    request: Request,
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
    rate_limit.hit(
        f"studio-upload-ip:{rate_limit.client_ip(request)}",
        limit=max(10, settings.max_uploads_per_hour),
        window_seconds=3600,
        message=f"Upload limit reached ({settings.max_uploads_per_hour} per hour). Try again later.",
    )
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
    uploaded_paths: list[str] = []

    for view_name, data, info in validated:
        sketch_id = str(uuid.uuid4())
        object_path = f"sketches/{sketch_id}.{info.extension}"
        try:
            image_url = await ctx.storage.put_bytes(object_path, data, info.mime_type)
            uploaded_paths.append(object_path)
        except Exception as exc:  # noqa: BLE001
            for path in uploaded_paths:
                await _delete_stored(ctx, path)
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
        try:
            created_rows.append(await ctx.repo.create_sketch(sketch_row))
        except Exception:
            for path in uploaded_paths:
                await _delete_stored(ctx, path)
            raise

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


# --------------------------------------------------------------------------- #
# Collaborative abstract collage sessions                                      #
# --------------------------------------------------------------------------- #


async def _session_or_404(code: str, request: Request | None = None) -> dict[str, Any]:
    ctx = get_context()
    session = await ctx.repo.get_session_by_code(collab.normalise_code(code))
    if session is None:
        if request is not None:
            # Only misses are counted, so normal display polling is never throttled.
            # This slows guessing of the short public session codes.
            rate_limit.hit(
                f"session-lookup-miss:{rate_limit.client_ip(request)}",
                limit=30,
                window_seconds=60,
                message="Too many invalid session codes. Wait a moment and try again.",
            )
        raise NotFoundError("Design session not found. Check the code and try again.", code="session_not_found")
    return session


def _require_collab_participant(session: dict[str, Any], actor: Actor) -> dict[str, Any]:
    participant = collab.find_participant(session, actor)
    if participant is None:
        raise AppError(
            "Join this session to enter the shared canvas.",
            code="not_a_participant",
            status_code=403,
        )
    return participant


@router.post("/sessions", status_code=201)
async def create_collab_session(
    payload: SessionCreateRequest, request: Request, actor: Actor = Depends(get_actor)
) -> dict[str, Any]:
    ctx = get_context()
    settings = ctx.settings
    rate_limit.hit(
        f"session-create:{rate_limit.client_ip(request)}",
        limit=settings.max_sessions_created_per_hour,
        window_seconds=3600,
        message="Too many shared canvases were created from this connection. Try again later.",
    )
    code = await collab.generate_session_code(ctx)
    owner_name = collab.clean_text(payload.ownerName or actor.display_name, 60) or "Session owner"
    profile = await ctx.repo.ensure_profile(
        user_id=actor.user_id,
        guest_key=None if actor.user_id else actor.guest_key,
        display_name=owner_name,
        handle=None,
    )
    participant = collab.participant_entry(
        actor=actor, name=owner_name, contributor_id=profile["id"], role="owner"
    )
    timestamp = collab.now_iso()
    session = {
        "code": code,
        "title": collab.clean_text(payload.title, 80) or "Shared textile collage",
        "brief": collab.clean_text(payload.brief, 600),
        "ownerKey": actor.key,
        "ownerName": participant["name"],
        "status": "collecting",
        "mode": ctx.engine.mode,
        "participants": [participant],
        "contributions": [],
        "blendSettings": dict(collab.DEFAULT_SETTINGS),
        "variationCount": collab.DEFAULT_VARIATION_COUNT,
        "patternStyle": collab.DEFAULT_PATTERN_STYLE,
        "variations": [],
        "favouriteVariationId": None,
        "blendVersion": 0,
        "artworkStale": False,
        "createdAt": timestamp,
        "updatedAt": timestamp,
    }
    created = await ctx.repo.create_session(session)
    return collab.session_public(created, actor)


@router.get("/sessions/{code}/preview")
async def preview_collab_session(code: str, request: Request) -> dict[str, Any]:
    session = await _session_or_404(code, request)
    return collab.session_preview(session)


@router.post("/sessions/{code}/join")
async def join_collab_session(
    code: str, payload: SessionJoinRequest, request: Request, actor: Actor = Depends(get_actor)
) -> dict[str, Any]:
    ctx = get_context()
    rate_limit.hit(
        f"session-join:{rate_limit.client_ip(request)}",
        limit=ctx.settings.max_session_joins_per_minute,
        window_seconds=60,
        message="Too many join attempts. Wait a moment and try again.",
    )
    session = await _session_or_404(code)
    name = collab.clean_text(payload.name, 60)
    if not name:
        raise ValidationError("Enter your name before joining.", code="missing_name")
    participants = list(session.get("participants") or [])
    existing = collab.find_participant(session, actor)
    timestamp = collab.now_iso()
    if existing is not None:
        existing["name"] = name
        existing["lastSeenAt"] = timestamp
        updated = await ctx.repo.update_session(
            session["code"], {"participants": participants, "updatedAt": timestamp}
        )
        return collab.session_public(updated, actor)
    if len(participants) >= 16:
        raise ConflictError("This session is full (16 participants).", code="session_full")
    profile = await ctx.repo.ensure_profile(
        user_id=actor.user_id,
        guest_key=None if actor.user_id else actor.guest_key,
        display_name=name,
        handle=None,
    )
    role = "owner" if actor.key == session.get("ownerKey") else "participant"
    participants.append(
        collab.participant_entry(actor=actor, name=name, contributor_id=profile["id"], role=role)
    )
    updated = await ctx.repo.update_session(
        session["code"], {"participants": participants, "updatedAt": timestamp}
    )
    return collab.session_public(updated, actor)


@router.get("/sessions/{code}/display")
async def display_collab_session(code: str, request: Request) -> dict[str, Any]:
    """Public projection-display payload for a session code (read only)."""
    session = await _session_or_404(code, request)
    return collab.session_public(session, None)


@router.get("/sessions/{code}")
async def get_collab_session(code: str, actor: Actor = Depends(get_actor)) -> dict[str, Any]:
    ctx = get_context()
    session = await _session_or_404(code)
    participant = _require_collab_participant(session, actor)
    last_seen = participant.get("lastSeenAt")
    now = datetime.now(timezone.utc)
    touch = True
    if last_seen:
        try:
            seen = datetime.fromisoformat(str(last_seen).replace("Z", "+00:00"))
            touch = (now - seen).total_seconds() > 8
        except ValueError:
            touch = True
    if touch:
        participants = list(session.get("participants") or [])
        for item in participants:
            if item.get("actorKey") == actor.key:
                item["lastSeenAt"] = now.isoformat().replace("+00:00", "Z")
                break
        session = await ctx.repo.update_session(
            session["code"], {"participants": participants, "updatedAt": now.isoformat().replace("+00:00", "Z")}
        )
    return collab.session_public(session, actor)


@router.post("/sessions/{code}/contributions", status_code=201)
async def add_collab_contribution(
    code: str,
    file: UploadFile = File(...),
    note: str | None = Form(default=None),
    actor: Actor = Depends(get_actor),
) -> dict[str, Any]:
    ctx = get_context()
    settings = ctx.settings
    rate_limit.hit(
        f"collab-upload:{actor.key}",
        limit=settings.max_collab_uploads_per_hour,
        window_seconds=3600,
        message="Layer upload limit reached. Wait for the hour to reset and try again.",
    )
    session = await _session_or_404(code)
    participant = _require_collab_participant(session, actor)
    if session.get("status") == "blending":
        raise ConflictError(
            "A blend is running. Wait for it to finish before adding another layer.",
            code="session_blending",
        )
    contributions = list(session.get("contributions") or [])
    if len(contributions) >= collab.MAX_CONTRIBUTIONS:
        raise ValidationError(
            f"This canvas is full ({collab.MAX_CONTRIBUTIONS} layers). Start a new session for more work.",
            code="canvas_full",
        )
    data = await file.read(settings.upload_max_bytes + 1)
    info = validate_image_bytes(data, declared_type=file.content_type, max_bytes=settings.upload_max_bytes)
    contribution_id = collab.new_contribution_id()
    storage_path = f"sketches/collages/{session['code']}/{contribution_id}.{info.extension}"
    try:
        image_url = await ctx.storage.put_bytes(storage_path, data, info.mime_type)
    except Exception as exc:  # noqa: BLE001
        logger.exception("Collage contribution upload to storage failed")
        raise AppError("The artwork layer could not be stored. Try again.", code="storage_error", status_code=503) from exc
    timestamp = collab.now_iso()
    contribution = {
        "id": contribution_id,
        "actorKey": actor.key,
        "participantId": participant.get("id") or collab.public_participant_id(actor.key),
        "participantName": participant.get("name") or "Guest artist",
        "imagePath": storage_path,
        "imageUrl": image_url,
        "mimeType": info.mime_type,
        "width": info.width,
        "height": info.height,
        "note": collab.clean_text(note, 180),
        "opacity": 100,
        "intensity": 100,
        "createdAt": timestamp,
    }
    contributions.append(contribution)
    had_artwork = bool(session.get("finalArtwork"))
    fields: dict[str, Any] = {
        "contributions": contributions,
        "status": "collecting" if session.get("status") != "blending" else session.get("status"),
        "blendError": None,
        "blendErrorCode": None,
        "updatedAt": timestamp,
    }
    if had_artwork:
        fields["artworkStale"] = True
    try:
        updated = await ctx.repo.update_session(session["code"], fields)
    except Exception:
        await _delete_stored(ctx, storage_path)
        raise
    return collab.session_public(updated, actor)


@router.post("/sessions/{code}/contributions/{contribution_id}/remove")
async def remove_collab_contribution(
    code: str, contribution_id: str, actor: Actor = Depends(get_actor)
) -> dict[str, Any]:
    ctx = get_context()
    session = await _session_or_404(code)
    _require_collab_participant(session, actor)
    if session.get("status") == "blending":
        raise ConflictError("Wait for the current blend to finish before removing a layer.", code="session_blending")
    contributions = list(session.get("contributions") or [])
    target = next((item for item in contributions if item.get("id") == contribution_id), None)
    if target is None:
        raise NotFoundError("Contribution not found.", code="contribution_not_found")
    if target.get("actorKey") != actor.key and actor.key != session.get("ownerKey"):
        raise AppError("You can only remove your own contribution.", code="not_allowed", status_code=403)
    remaining = [item for item in contributions if item.get("id") != contribution_id]
    timestamp = collab.now_iso()
    updated = await ctx.repo.update_session(
        session["code"],
        {
            "contributions": remaining,
            "status": "collecting" if session.get("status") != "blending" else session.get("status"),
            "blendError": None,
            "blendErrorCode": None,
            "artworkStale": True if session.get("finalArtwork") else bool(session.get("artworkStale")),
            "updatedAt": timestamp,
        },
    )
    return collab.session_public(updated, actor)


@router.post("/sessions/{code}/settings")
async def update_collab_settings(
    code: str, payload: SessionSettingsRequest, actor: Actor = Depends(get_actor)
) -> dict[str, Any]:
    ctx = get_context()
    session = await _session_or_404(code)
    _require_collab_participant(session, actor)
    if session.get("status") == "blending":
        raise ConflictError("Wait for the current blend to finish before changing the controls.", code="session_blending")
    current = dict(collab.DEFAULT_SETTINGS)
    current.update(session.get("blendSettings") or {})
    changed = False
    for key in ("intensity", "opacity", "composition"):
        value = getattr(payload, key)
        if value is not None and current.get(key) != value:
            current[key] = value
            changed = True
    contributions = list(session.get("contributions") or [])
    overrides = {item.id: item for item in payload.contributionSettings}
    for item in contributions:
        override = overrides.get(item.get("id") or "")
        if override is None:
            continue
        if override.opacity is not None and int(item.get("opacity", 100)) != override.opacity:
            item["opacity"] = override.opacity
            changed = True
        if override.intensity is not None and int(item.get("intensity", 100)) != override.intensity:
            item["intensity"] = override.intensity
            changed = True
    timestamp = collab.now_iso()
    fields: dict[str, Any] = {
        "blendSettings": current,
        "contributions": contributions,
        "updatedAt": timestamp,
    }
    if changed and session.get("finalArtwork"):
        fields["artworkStale"] = True
    updated = await ctx.repo.update_session(session["code"], fields)
    return collab.session_public(updated, actor)


@router.post("/sessions/{code}/blend", status_code=202)
async def blend_collab_session(
    code: str,
    request: Request,
    actor: Actor = Depends(get_actor),
    payload: CollabBlendRequest | None = None,
) -> dict[str, Any]:
    ctx = get_context()
    settings = ctx.settings
    options = payload or CollabBlendRequest()
    if options.patternStyle not in collab.PATTERN_STYLES:
        raise ValidationError("Choose a valid pattern style.", code="invalid_pattern_style")
    if not (collab.VARIATION_COUNT_MIN <= options.variationCount <= collab.VARIATION_COUNT_MAX):
        raise ValidationError(
            f"Choose between {collab.VARIATION_COUNT_MIN} and {collab.VARIATION_COUNT_MAX} variations.",
            code="invalid_variation_count",
        )
    rate_limit.hit(
        f"collab-blend:{actor.key}",
        limit=settings.max_blends_per_hour,
        window_seconds=3600,
        message="BLEND ALL limit reached for this artist. Try again later.",
    )
    rate_limit.hit(
        f"collab-blend-ip:{rate_limit.client_ip(request)}",
        limit=max(6, settings.max_blends_per_hour * 2),
        window_seconds=3600,
        message="BLEND ALL limit reached for this connection. Try again later.",
    )
    session = await _session_or_404(code)
    _require_collab_participant(session, actor)
    if session.get("status") == "blending":
        raise ConflictError("A blend is already running on this canvas.", code="session_blending")
    if not (session.get("contributions") or []):
        raise ValidationError(
            "Add at least one artwork layer before blending the contributions.",
            code="no_contributions",
        )
    timestamp = collab.now_iso()
    previous_status = session.get("status")
    if previous_status not in ("collecting", "ready"):
        previous_status = "collecting"
    updated = await ctx.repo.update_session(
        session["code"],
        {
            "status": "blending",
            "statusBeforeBlend": previous_status,
            "blendStage": "reading",
            "blendError": None,
            "blendErrorCode": None,
            "blendStartedAt": timestamp,
            "blendRequestedBy": actor.key,
            "variationCount": options.variationCount,
            "patternStyle": options.patternStyle,
            "updatedAt": timestamp,
        },
    )
    await dispatch_session_blend(ctx, session["code"])
    return collab.session_public(updated, actor)


@router.post("/sessions/{code}/variations/{variation_id}/favourite")
async def favourite_collab_variation(
    code: str, variation_id: str, actor: Actor = Depends(get_actor)
) -> dict[str, Any]:
    """Pick one generated variation as the group's favourite artwork."""
    ctx = get_context()
    session = await _session_or_404(code)
    _require_collab_participant(session, actor)
    if session.get("status") == "blending":
        raise ConflictError("Wait for the current generation to finish.", code="session_blending")
    variations = [dict(item) for item in (session.get("variations") or []) if isinstance(item, dict)]
    target = next((item for item in variations if item.get("id") == variation_id), None)
    if target is None or not target.get("url"):
        raise NotFoundError("Variation not found.", code="variation_not_found")
    for item in variations:
        item["isFavourite"] = item.get("id") == variation_id
    timestamp = collab.now_iso()
    final_artwork = collab._final_from_variation(target)
    history = [dict(entry) for entry in (session.get("artworkHistory") or []) if isinstance(entry, dict)]
    if history and history[-1].get("version") == target.get("version"):
        history[-1].update(
            {
                "title": target.get("title") or "",
                "imageUrl": target.get("url") or "",
                "artDirection": target.get("artDirection") or "",
                "model": target.get("model") or "",
                "harmonisationMode": target.get("harmonisationMode") or "gemini",
            }
        )
    updated = await ctx.repo.update_session(
        session["code"],
        {
            "variations": variations,
            "favouriteVariationId": variation_id,
            "finalArtwork": final_artwork,
            "artworkHistory": history,
            "updatedAt": timestamp,
        },
    )
    return collab.session_public(updated, actor)


@router.get("/gallery")
async def public_gallery(limit: int = Query(default=60, ge=1, le=120)) -> list[dict[str, Any]]:
    """Public gallery of completed collaborative artworks only."""
    ctx = get_context()
    sessions = await ctx.repo.list_sessions(limit=1000)
    asset_base = f"{ctx.settings.public_base_url}{ctx.settings.api_prefix}/gallery"
    items: list[dict[str, Any]] = []
    for session in sessions:
        item = collab.gallery_public(session, asset_base)
        if item is not None:
            items.append(item)
        if len(items) >= limit:
            break
    return items


@router.get("/gallery/{gallery_id}/{kind}")
async def public_gallery_asset(gallery_id: str, kind: str) -> Response:
    """Serve completed artwork or its original canvas without exposing the
    session code or internal storage path. Only ready final artworks appear."""
    if kind not in ("artwork", "canvas"):
        raise NotFoundError("Gallery asset not found.", code="gallery_not_found")
    clean_id = "".join(ch for ch in gallery_id.lower() if ch in "0123456789abcdef")[:32]
    if len(clean_id) != 16:
        raise NotFoundError("Gallery asset not found.", code="gallery_not_found")
    ctx = get_context()
    sessions = await ctx.repo.list_sessions(limit=10000)
    target = next((s for s in sessions if collab.gallery_public(s) and collab.gallery_id(s) == clean_id), None)
    if target is None:
        raise NotFoundError("Gallery asset not found.", code="gallery_not_found")
    if kind == "artwork":
        asset = target.get("finalArtwork") or {}
    else:
        asset = target.get("combinedCanvas") or {}
    image_path = asset.get("imagePath") if isinstance(asset, dict) else None
    if not image_path:
        raise NotFoundError("Gallery asset not found.", code="gallery_not_found")
    try:
        data = await ctx.storage.get_bytes(image_path)
    except Exception as exc:  # noqa: BLE001 - missing object maps to a safe 404
        raise NotFoundError("Gallery asset not found.", code="gallery_not_found") from exc
    return Response(
        content=data,
        media_type=asset.get("mimeType") or "image/png",
        headers={"Cache-Control": "public, max-age=300"},
    )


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
    if not _is_uuid(garment_id):
        raise NotFoundError("Garment not found.", code="garment_not_found")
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
    if not _is_uuid(job_id):
        raise NotFoundError("Job not found.", code="job_not_found")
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
    if not _is_uuid(sketch_id):
        raise NotFoundError("Sketch not found.", code="sketch_not_found")
    try:
        liked, likes = await ctx.repo.toggle_vote(sketch_id, payload.voterKey)
    except KeyError as exc:
        raise NotFoundError("Sketch not found.", code="sketch_not_found") from exc
    return {"sketchId": sketch_id, "liked": liked, "likes": likes}
