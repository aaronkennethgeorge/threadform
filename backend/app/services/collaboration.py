"""Collaborative abstract textile studio sessions.

A session is ONE shared creative canvas. Every participant contributes
transparent artwork layers (drawings, patterns, shapes, textures, colours).
BLEND ALL flattens all layers into the complete shared canvas, sends that
complete canvas to Gemini for art direction and final textile artwork, and
stores the high-resolution result. There is NO procedural or mock fallback for
the AI artwork: if Gemini is unavailable, the API error is reported clearly.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import secrets
import uuid
from datetime import datetime, timezone
from typing import Any

from app.auth import Actor
from app.context import AppContext
from app.engines.base import CollageInput, Usage
from app.errors import ProviderError
from app.schemas import CollageDirection, CollageLayerInstruction, CollagePaletteColour
from app.services.collage import (
    COMBINED_HEIGHT,
    COMBINED_WIDTH,
    flatten_shared_canvas,
    normalise_final_artwork,
)

logger = logging.getLogger("threadform.collaboration")

CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
ONLINE_WINDOW_SECONDS = 28
DEFAULT_SETTINGS = {"intensity": 65, "opacity": 80, "composition": "balanced"}
MAX_CONTRIBUTIONS = 60
PATTERN_STYLES: dict[str, dict[str, str]] = {
    "abstract-geometric": {
        "label": "Abstract geometric",
        "brief": "Build the artwork from intersecting geometric shapes: circles, triangles, arcs, stepped blocks and rhythmic lines with crisp edges.",
    },
    "organic-flowing": {
        "label": "Organic flowing",
        "brief": "Let shapes grow into soft organic curves, botanical tendrils, water-like flow lines and seamless natural rhythm.",
    },
    "experimental-mixed-media": {
        "label": "Experimental mixed-media",
        "brief": "Mix collage, torn paper edges, paint splatter, stitch marks and unexpected layered materials in a bold experimental surface.",
    },
    "layered-textile": {
        "label": "Layered textile-inspired",
        "brief": "Emphasise woven yarn grain, layered fabric strips, embroidery, quilting and rich tactile textile depth.",
    },
    "asymmetric": {
        "label": "Asymmetric compositions",
        "brief": "Use an intentionally off-centre, asymmetric balance with shifting visual weight, strong diagonals and surprising negative space.",
    },
    "bold-editorial": {
        "label": "Bold editorial",
        "brief": "Create a confident editorial composition with large-scale focal motifs, dramatic contrast and fashion-magazine energy.",
    },
    "surreal": {
        "label": "Surreal artistic",
        "brief": "Reimagine the drawings as a dreamlike surreal scene with unexpected scale shifts, floating elements and imaginative associations.",
    },
    "minimalist": {
        "label": "Minimalist",
        "brief": "Reduce the elements to calm essential shapes, restrained detail, generous quiet space and precise finishing.",
    },
}
DEFAULT_PATTERN_STYLE = "abstract-geometric"
DEFAULT_VARIATION_COUNT = 2
VARIATION_COUNT_MIN = 2
VARIATION_COUNT_MAX = 4
VARIATION_DIRECTIVES = (
    "Composition approach: a strong centred focal cluster with outward radial flow and tight overlapping silhouettes.",
    "Composition approach: a sweeping diagonal movement from corner to corner with interlocking rhythm and layered bands.",
    "Composition approach: a segmented rhythm of nested shapes and repeating marks, tied together with flowing connectors.",
    "Composition approach: an open asymmetric layout with a large quiet zone, floating accents and one bold hero motif.",
)


def pattern_style_info(style_id: str | None) -> dict[str, str]:
    key = style_id if style_id in PATTERN_STYLES else DEFAULT_PATTERN_STYLE
    return {"id": key, **PATTERN_STYLES[key]}


def variation_seed(text: str) -> int:
    return int(hashlib.sha256(text.encode("utf-8")).hexdigest()[:8], 16) % 2_147_483_647


def _final_from_variation(variation: dict[str, Any]) -> dict[str, Any]:
    return {
        "url": variation.get("url") or "",
        "imagePath": variation.get("imagePath"),
        "width": variation.get("width") or 0,
        "height": variation.get("height") or 0,
        "mimeType": variation.get("mimeType") or "image/png",
        "fileSize": variation.get("fileSize") or 0,
        "createdAt": variation.get("createdAt"),
        "version": variation.get("version") or 1,
        "harmonisationMode": variation.get("harmonisationMode") or "gemini",
        "engineMode": variation.get("engineMode") or "live",
        "model": variation.get("model") or "",
        "title": variation.get("title") or "",
        "artDirection": variation.get("artDirection") or "",
        "harmonisationError": None,
    }


def _public_variation(raw: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": raw.get("id") or "",
        "number": int(raw.get("number") or 1),
        "url": raw.get("url") or "",
        "width": raw.get("width") or 0,
        "height": raw.get("height") or 0,
        "mimeType": raw.get("mimeType") or "image/png",
        "fileSize": raw.get("fileSize") or 0,
        "createdAt": raw.get("createdAt"),
        "version": raw.get("version") or 1,
        "title": raw.get("title") or "",
        "artDirection": raw.get("artDirection") or "",
        "model": raw.get("model") or "",
        "harmonisationMode": raw.get("harmonisationMode") or "gemini",
        "engineMode": raw.get("engineMode") or "live",
        "patternStyle": raw.get("patternStyle") or DEFAULT_PATTERN_STYLE,
        "patternStyleLabel": raw.get("patternStyleLabel") or pattern_style_info(raw.get("patternStyle"))["label"],
        "variationBrief": raw.get("variationBrief") or "",
        "isFavourite": bool(raw.get("isFavourite")),
    }


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def clean_text(value: str | None, max_len: int) -> str:
    return " ".join((value or "").split())[:max_len]


def normalise_code(value: str) -> str:
    return "".join(ch for ch in (value or "").upper() if ch.isalnum())[:12]


def public_participant_id(actor_key: str) -> str:
    return hashlib.sha256(actor_key.encode("utf-8")).hexdigest()[:12]


def _is_online(last_seen: str | None) -> bool:
    if not last_seen:
        return False
    try:
        seen = datetime.fromisoformat(last_seen.replace("Z", "+00:00"))
    except ValueError:
        return False
    return (datetime.now(timezone.utc) - seen).total_seconds() <= ONLINE_WINDOW_SECONDS


async def generate_session_code(ctx: AppContext) -> str:
    for _ in range(24):
        code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(6))
        if await ctx.repo.get_session_by_code(code) is None:
            return code
    raise RuntimeError("Could not allocate a unique session code")


def participant_entry(*, actor: Actor, name: str, contributor_id: str, role: str) -> dict[str, Any]:
    timestamp = now_iso()
    return {
        "actorKey": actor.key,
        "id": public_participant_id(actor.key),
        "name": clean_text(name, 60) or actor.display_name or "Guest artist",
        "contributorId": contributor_id,
        "role": role,
        "joinedAt": timestamp,
        "lastSeenAt": timestamp,
    }


def find_participant(session: dict[str, Any], actor: Actor) -> dict[str, Any] | None:
    for participant in session.get("participants") or []:
        if participant.get("actorKey") == actor.key:
            return participant
    return None


def _public_contribution(item: dict[str, Any], actor_key: str | None, index: int) -> dict[str, Any]:
    return {
        "id": item["id"],
        "number": index + 1,
        "participantId": item.get("participantId") or "",
        "participantName": item.get("participantName") or "Guest artist",
        "imageUrl": item.get("imageUrl") or "",
        "width": int(item.get("width") or 0),
        "height": int(item.get("height") or 0),
        "note": item.get("note") or "",
        "opacity": int(item.get("opacity") if item.get("opacity") is not None else 100),
        "intensity": int(item.get("intensity") if item.get("intensity") is not None else 100),
        "createdAt": item.get("createdAt") or "",
        "isMe": bool(actor_key and item.get("actorKey") == actor_key),
    }


def _public_final(raw: dict[str, Any] | None) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None
    return {
        "url": raw.get("url") or "",
        "width": raw.get("width") or 0,
        "height": raw.get("height") or 0,
        "mimeType": raw.get("mimeType") or "image/png",
        "fileSize": raw.get("fileSize") or 0,
        "createdAt": raw.get("createdAt"),
        "version": raw.get("version") or 1,
        "harmonisationMode": raw.get("harmonisationMode") or "gemini",
        "engineMode": raw.get("engineMode") or "live",
        "model": raw.get("model") or "",
        "title": raw.get("title") or "",
        "artDirection": raw.get("artDirection") or "",
        "harmonisationError": raw.get("harmonisationError"),
    }


def session_public(session: dict[str, Any], actor: Actor | None = None) -> dict[str, Any]:
    actor_key = actor.key if actor is not None else None
    contributions_raw = list(session.get("contributions") or [])
    counts: dict[str, int] = {}
    for item in contributions_raw:
        key = item.get("actorKey") or ""
        counts[key] = counts.get(key, 0) + 1

    participants: list[dict[str, Any]] = []
    me: dict[str, Any] | None = None
    for item in session.get("participants") or []:
        submitted = counts.get(item.get("actorKey") or "", 0)
        is_me = bool(actor_key and item.get("actorKey") == actor_key)
        public = {
            "id": item.get("id") or public_participant_id(item.get("actorKey") or ""),
            "name": item.get("name") or "Guest artist",
            "role": item.get("role") or "participant",
            "isOwner": item.get("role") == "owner",
            "isMe": is_me,
            "joinedAt": item.get("joinedAt"),
            "lastSeenAt": item.get("lastSeenAt"),
            "online": _is_online(item.get("lastSeenAt")),
            "contributionCount": submitted,
            "status": "contributed" if submitted > 0 else "not_contributed",
            "submissionStatus": "submitted" if submitted > 0 else "not_submitted",
        }
        participants.append(public)
        if is_me:
            me = public

    contributions = [
        _public_contribution(item, actor_key, index) for index, item in enumerate(contributions_raw)
    ]
    final_public = _public_final(session.get("finalArtwork"))
    combined_raw = session.get("combinedCanvas")
    combined_public = None
    if isinstance(combined_raw, dict):
        combined_public = {
            "url": combined_raw.get("url") or "",
            "width": combined_raw.get("width") or COMBINED_WIDTH,
            "height": combined_raw.get("height") or COMBINED_HEIGHT,
            "createdAt": combined_raw.get("createdAt"),
            "version": combined_raw.get("version") or 1,
        }
    history = []
    for entry in session.get("artworkHistory") or []:
        if isinstance(entry, dict):
            history.append(
                {
                    "version": entry.get("version"),
                    "title": entry.get("title") or "",
                    "imageUrl": entry.get("imageUrl") or "",
                    "width": entry.get("width") or 0,
                    "height": entry.get("height") or 0,
                    "createdAt": entry.get("createdAt"),
                    "harmonisationMode": entry.get("harmonisationMode") or "gemini",
                }
            )
    settings = dict(DEFAULT_SETTINGS)
    settings.update(session.get("blendSettings") or {})

    style_id = str(session.get("patternStyle") or DEFAULT_PATTERN_STYLE)
    variations = [
        _public_variation(item)
        for item in (session.get("variations") or [])
        if isinstance(item, dict) and item.get("url")
    ]
    return {
        "code": session["code"],
        "title": session.get("title") or "Untitled textile artwork",
        "brief": session.get("brief") or "",
        "ownerName": session.get("ownerName") or "Session owner",
        "status": session.get("status") or "collecting",
        "mode": session.get("mode") or "mock",
        "variationCount": int(session.get("variationCount") or DEFAULT_VARIATION_COUNT),
        "patternStyle": style_id,
        "patternStyleLabel": pattern_style_info(style_id)["label"],
        "variations": variations,
        "favouriteVariationId": session.get("favouriteVariationId"),
        "isOwner": bool(actor_key and session.get("ownerKey") == actor_key),
        "isParticipant": me is not None,
        "me": me,
        "participants": participants,
        "contributions": contributions,
        "contributionCount": len(contributions),
        "blendSettings": settings,
        "blendStage": session.get("blendStage"),
        "blendError": session.get("blendError"),
        "blendErrorCode": session.get("blendErrorCode"),
        "blendVersion": int(session.get("blendVersion") or 0),
        "artworkStale": bool(session.get("artworkStale")),
        "blendedContributionIds": session.get("blendedContributionIds") or [],
        "combinedCanvas": combined_public,
        "finalArtwork": final_public,
        "harmonisation": session.get("harmonisation") or None,
        "artworkHistory": history,
        "createdAt": session.get("createdAt"),
        "updatedAt": session.get("updatedAt"),
    }


def admin_session_summary(session: dict[str, Any]) -> dict[str, Any]:
    """Compact, non-sensitive summary for the admin dashboard list."""
    final = session.get("finalArtwork") if isinstance(session.get("finalArtwork"), dict) else None
    combined = session.get("combinedCanvas") if isinstance(session.get("combinedCanvas"), dict) else None
    harmonisation = session.get("harmonisation") if isinstance(session.get("harmonisation"), dict) else None
    return {
        "code": session.get("code"),
        "title": session.get("title") or "Untitled textile artwork",
        "brief": session.get("brief") or "",
        "ownerName": session.get("ownerName") or "Session owner",
        "status": session.get("status") or "collecting",
        "mode": session.get("mode") or "mock",
        "createdAt": session.get("createdAt"),
        "updatedAt": session.get("updatedAt"),
        "blendedAt": session.get("blendedAt"),
        "participantCount": len(session.get("participants") or []),
        "contributionCount": len(session.get("contributions") or []),
        "hasCombinedCanvas": bool(combined),
        "hasFinalArtwork": bool(final),
        "artworkStale": bool(session.get("artworkStale")),
        "blendStage": session.get("blendStage"),
        "blendErrorCode": session.get("blendErrorCode"),
        "blendError": (session.get("blendError") or "")[:400] or None,
        "blendVersion": int(session.get("blendVersion") or 0),
        "artworkTitle": (final or {}).get("title") or (harmonisation or {}).get("title") or "",
        "artworkModel": (final or {}).get("model") or (harmonisation or {}).get("artworkModel") or "",
        "analysisModel": (harmonisation or {}).get("analysisModel") or "",
        "artworkMode": (final or {}).get("harmonisationMode") or "",
        "finalArtworkUrl": (final or {}).get("url") or "",
        "combinedCanvasUrl": (combined or {}).get("url") or "",
        "historyCount": len(session.get("artworkHistory") or []),
    }


def admin_session_detail(session: dict[str, Any]) -> dict[str, Any]:
    """Complete workflow view for an authorized administrator.

    Actor keys, guest identifiers, email addresses and internal contributor
    identifiers are deliberately omitted. Images, Gemini's analysis and the
    final artwork are kept separate so the full journey can be inspected.
    """
    raw_contributions = list(session.get("contributions") or [])
    counts: dict[str, int] = {}
    for item in raw_contributions:
        key = item.get("actorKey") or ""
        counts[key] = counts.get(key, 0) + 1
    participants = []
    for item in session.get("participants") or []:
        actor_key = item.get("actorKey") or ""
        submitted = counts.get(actor_key, 0)
        participants.append(
            {
                "id": item.get("id") or public_participant_id(actor_key),
                "name": item.get("name") or "Guest artist",
                "role": item.get("role") or "participant",
                "isOwner": item.get("role") == "owner",
                "joinedAt": item.get("joinedAt"),
                "lastSeenAt": item.get("lastSeenAt"),
                "online": _is_online(item.get("lastSeenAt")),
                "contributionCount": submitted,
                "status": "contributed" if submitted > 0 else "not_contributed",
            }
        )
    contributions = []
    for index, item in enumerate(raw_contributions):
        contributions.append(
            {
                "id": item.get("id"),
                "number": index + 1,
                "participantId": item.get("participantId") or "",
                "participantName": item.get("participantName") or "Guest artist",
                "imageUrl": item.get("imageUrl") or "",
                "mimeType": item.get("mimeType") or "image/png",
                "width": int(item.get("width") or 0),
                "height": int(item.get("height") or 0),
                "note": item.get("note") or "",
                "opacity": int(item.get("opacity") if item.get("opacity") is not None else 100),
                "intensity": int(item.get("intensity") if item.get("intensity") is not None else 100),
                "createdAt": item.get("createdAt") or "",
            }
        )
    combined = session.get("combinedCanvas") if isinstance(session.get("combinedCanvas"), dict) else None
    combined_public = None
    if combined:
        combined_public = {
            "url": combined.get("url") or "",
            "width": combined.get("width") or COMBINED_WIDTH,
            "height": combined.get("height") or COMBINED_HEIGHT,
            "createdAt": combined.get("createdAt"),
            "version": combined.get("version") or 1,
        }
    harmonisation = session.get("harmonisation") if isinstance(session.get("harmonisation"), dict) else None
    history = [entry for entry in (session.get("artworkHistory") or []) if isinstance(entry, dict)]
    history_out = []
    for entry in history:
        history_out.append(
            {
                "version": entry.get("version"),
                "title": entry.get("title") or "",
                "imageUrl": entry.get("imageUrl") or entry.get("url") or "",
                "width": entry.get("width") or 0,
                "height": entry.get("height") or 0,
                "fileSize": entry.get("fileSize") or 0,
                "createdAt": entry.get("createdAt"),
                "harmonisationMode": entry.get("harmonisationMode") or "",
                "model": entry.get("model") or "",
                "artDirection": entry.get("artDirection") or "",
            }
        )
    settings = dict(DEFAULT_SETTINGS)
    settings.update(session.get("blendSettings") or {})
    return {
        "code": session.get("code"),
        "title": session.get("title") or "Untitled textile artwork",
        "brief": session.get("brief") or "",
        "ownerName": session.get("ownerName") or "Session owner",
        "status": session.get("status") or "collecting",
        "mode": session.get("mode") or "mock",
        "createdAt": session.get("createdAt"),
        "updatedAt": session.get("updatedAt"),
        "blendStartedAt": session.get("blendStartedAt"),
        "blendedAt": session.get("blendedAt"),
        "blendSettings": settings,
        "blendStage": session.get("blendStage"),
        "blendError": session.get("blendError"),
        "blendErrorCode": session.get("blendErrorCode"),
        "blendVersion": int(session.get("blendVersion") or 0),
        "artworkStale": bool(session.get("artworkStale")),
        "participantCount": len(participants),
        "contributionCount": len(contributions),
        "participants": participants,
        "contributions": contributions,
        "combinedCanvas": combined_public,
        "geminiAnalysis": harmonisation,
        "finalArtwork": _public_final(session.get("finalArtwork")),
        "artworkHistory": history_out,
    }


def gallery_id(session: dict[str, Any]) -> str:
    final = session.get("finalArtwork") if isinstance(session.get("finalArtwork"), dict) else {}
    return hashlib.sha256(f"gallery:{session.get('code')}:{final.get('version')}".encode()).hexdigest()[:16]


def gallery_public(session: dict[str, Any], asset_base: str = "/api/v1/gallery") -> dict[str, Any] | None:
    """Public completed artwork for the gallery. Never exposes session codes,
    participant identities, notes, storage paths or private workflow details.
    Images are served through opaque public gallery asset endpoints, so the
    session code embedded in storage paths does not leak."""
    final = session.get("finalArtwork") if isinstance(session.get("finalArtwork"), dict) else None
    if not final or not final.get("url"):
        return None
    combined = session.get("combinedCanvas") if isinstance(session.get("combinedCanvas"), dict) else None
    gid = gallery_id(session)
    base = asset_base.rstrip("/")
    return {
        "id": gid,
        "title": final.get("title") or session.get("title") or "Untitled textile artwork",
        "brief": session.get("brief") or "",
        "createdAt": final.get("createdAt") or session.get("updatedAt"),
        "version": final.get("version") or 1,
        "participantCount": len(session.get("participants") or []),
        "contributionCount": len(session.get("contributions") or []),
        "artwork": {
            "url": f"{base}/{gid}/artwork",
            "width": final.get("width") or 0,
            "height": final.get("height") or 0,
            "mimeType": final.get("mimeType") or "image/png",
            "fileSize": final.get("fileSize") or 0,
            "model": final.get("model") or "",
            "artDirection": final.get("artDirection") or "",
            "version": final.get("version") or 1,
            "createdAt": final.get("createdAt"),
        },
        "combinedCanvas": (
            {
                "url": f"{base}/{gid}/canvas",
                "width": combined.get("width") or COMBINED_WIDTH,
                "height": combined.get("height") or COMBINED_HEIGHT,
                "version": combined.get("version") or 1,
            }
            if combined and combined.get("url")
            else None
        ),
    }


def session_preview(session: dict[str, Any]) -> dict[str, Any]:
    return {
        "code": session["code"],
        "title": session.get("title") or "Untitled textile artwork",
        "brief": session.get("brief") or "",
        "ownerName": session.get("ownerName") or "Session owner",
        "status": session.get("status") or "collecting",
        "participantCount": len(session.get("participants") or []),
        "contributionCount": len(session.get("contributions") or []),
        "hasFinalArtwork": bool(session.get("finalArtwork")),
        "mode": session.get("mode") or "mock",
    }


def _sanitise_direction(direction: CollageDirection, inputs: list[CollageInput]) -> CollageDirection:
    by_id: dict[str, CollageLayerInstruction] = {}
    for instruction in direction.layer_instructions:
        by_id.setdefault(instruction.contribution_id, instruction)
    modes = ["multiply", "screen", "overlay", "soft_light", "normal"]
    ordered: list[CollageLayerInstruction] = []
    for index, item in enumerate(inputs):
        existing = by_id.get(item.id)
        if existing is None:
            existing = CollageLayerInstruction(
                contribution_id=item.id,
                role="complete combined canvas",
                scale=1.0,
                rotation=0,
                offset_x=0.0,
                offset_y=0.0,
                blend_mode=modes[index % len(modes)],
                opacity=0.9,
                intensity=1.0,
                notes="Complete canvas containing every participant layer.",
            )
        data = existing.model_dump()
        data.update(
            {
                "contribution_id": item.id,
                "scale": max(0.4, min(2.0, float(data.get("scale", 1.0)))),
                "rotation": max(-45, min(45, int(data.get("rotation", 0)))),
                "offset_x": max(-0.35, min(0.35, float(data.get("offset_x", 0.0)))),
                "offset_y": max(-0.35, min(0.35, float(data.get("offset_y", 0.0)))),
                "opacity": max(0.15, min(1.0, float(data.get("opacity", 0.9)))),
                "intensity": max(0.25, min(1.5, float(data.get("intensity", 1.0)))),
            }
        )
        ordered.append(CollageLayerInstruction.model_validate(data))

    palette = list(direction.palette)
    if len(palette) < 3:
        fallback = [
            CollagePaletteColour(name="Warm paper", hex="#e8dfd1", role="ground"),
            CollagePaletteColour(name="Ink", hex="#2c2a26", role="line"),
            CollagePaletteColour(name="Clay", hex="#b86a4b", role="accent"),
        ]
        palette = [*palette, *fallback[len(palette):]]
    palette = palette[:5]
    data = direction.model_dump()
    data["palette"] = [entry.model_dump() for entry in palette]
    data["layer_instructions"] = [entry.model_dump() for entry in ordered]
    return CollageDirection.model_validate(data)


async def _record_usage(ctx: AppContext, usage: Usage) -> None:
    try:
        await ctx.repo.add_usage(
            {
                "jobId": None,
                "provider": usage.provider,
                "model": usage.model,
                "operation": usage.operation or "harmonise_collage",
                "inputTokens": usage.input_tokens,
                "outputTokens": usage.output_tokens,
                "images": usage.images,
                "estimatedCostUsd": float(usage.estimated_cost_usd or 0),
            }
        )
    except Exception:  # noqa: BLE001 - usage logging must not break blending
        logger.exception("Could not record collage usage")


async def run_session_blend(ctx: AppContext, code: str) -> None:
    """BLEND ALL entry point. Shares the heavy-work slot with garment jobs so
    canvas flattening and AI image generation cannot pile up in memory."""
    async with ctx.generation_slots:
        await _run_session_blend(ctx, code)


async def _run_session_blend(ctx: AppContext, code: str) -> None:
    """BLEND ALL: flatten shared canvas -> Gemini analysis -> Gemini textile art.

    No procedural or mock artwork is substituted on failure. The original
    provider error is saved on the session and shown to the user.
    """
    code = normalise_code(code)
    session = await ctx.repo.get_session_by_code(code)
    if session is None:
        return
    previous_status = str(session.get("statusBeforeBlend") or "collecting")
    if previous_status not in ("collecting", "ready"):
        previous_status = "collecting"
    try:
        contributions = list(session.get("contributions") or [])
        if not contributions:
            raise ProviderError("Add at least one artwork layer before blending.", code="no_contributions")

        layers: list[CollageInput] = []
        for contribution in contributions:
            path = contribution.get("imagePath")
            if not path:
                continue
            try:
                data = await ctx.storage.get_bytes(path)
            except Exception as exc:  # noqa: BLE001
                raise ProviderError(
                    f"Contribution image could not be read: {exc}", code="storage_error"
                ) from exc
            layers.append(
                CollageInput(
                    id=contribution["id"],
                    contributor_name=contribution.get("participantName") or "Guest artist",
                    note=contribution.get("note") or "",
                    image_bytes=data,
                    mime_type=contribution.get("mimeType") or "image/png",
                    opacity=max(0.0, min(1.0, float(contribution.get("opacity", 100)) / 100.0)),
                    intensity=max(0.0, min(1.0, float(contribution.get("intensity", 100)) / 100.0)),
                )
            )
        if not layers:
            raise ProviderError("The contribution images could not be read. Add them again.", code="storage_error")

        if ctx.engine.mode != "live":
            raise ProviderError(
                "Gemini is not configured on the server. Collaborative artwork needs a live GEMINI_API_KEY on the backend; no mock or procedural artwork was substituted.",
                code="gemini_unavailable",
            )

        timestamp = now_iso()
        version = int(session.get("blendVersion") or 0) + 1
        token = uuid.uuid4().hex[:10]
        started = str(session.get("blendStartedAt") or timestamp)
        seed = f"{code}:{version}:{started}:{token}"
        controls = dict(DEFAULT_SETTINGS)
        controls.update(session.get("blendSettings") or {})
        theme_parts = [session.get("title") or "", session.get("brief") or ""]
        theme = " — ".join(part for part in theme_parts if part) or None

        await ctx.repo.update_session(
            code,
            {
                "blendStage": "combining",
                "blendError": None,
                "blendErrorCode": None,
                "updatedAt": now_iso(),
            },
        )
        # Canvas flattening is CPU work; keep the event loop free for /health.
        combined_png = await asyncio.to_thread(flatten_shared_canvas, layers, controls, seed=seed)
        combined_path = f"sketches/collages/{code}/combined-v{version}-{token}.png"
        combined_url = await ctx.storage.put_bytes(combined_path, combined_png, "image/png")
        combined_created_at = now_iso()
        combined_payload = {
            "url": combined_url,
            "imagePath": combined_path,
            "width": COMBINED_WIDTH,
            "height": COMBINED_HEIGHT,
            "createdAt": combined_created_at,
            "version": version,
        }

        # Save the complete combined canvas BEFORE any AI call. If analysis or
        # image generation fails, the session keeps this exact raw canvas so the
        # group loses nothing and can retry later.
        await ctx.repo.update_session(
            code,
            {
                "blendStage": "harmonising",
                "combinedCanvas": combined_payload,
                "updatedAt": now_iso(),
            },
        )
        complete_input = CollageInput(
            id="complete-canvas",
            contributor_name="All participants",
            note=theme or "Combined collaborative canvas",
            image_bytes=combined_png,
            mime_type="image/png",
            opacity=1.0,
            intensity=1.0,
        )
        style_id = str(session.get("patternStyle") or DEFAULT_PATTERN_STYLE)
        style = pattern_style_info(style_id)
        try:
            requested_count = int(session.get("variationCount") or 1)
        except (TypeError, ValueError):
            requested_count = 1
        variation_count = max(1, min(VARIATION_COUNT_MAX, requested_count))
        collage_model = getattr(ctx.engine, "collage_image_model", ctx.engine.image_model)

        # Generate each variation from the SAME combined collaborative canvas.
        # The image calls run one at a time to respect the memory limit.
        new_variations: list[dict[str, Any]] = []
        harmonisation_payload: dict[str, Any] | None = None
        for variation_index in range(variation_count):
            variation_controls = dict(controls)
            variation_controls.update(
                {
                    "patternStyle": style["id"],
                    "patternStyleLabel": style["label"],
                    "patternStyleBrief": style["brief"],
                    "variationIndex": variation_index,
                    "variationCount": variation_count,
                    "variationTotal": variation_count,
                    "variationDirective": VARIATION_DIRECTIVES[
                        variation_index % len(VARIATION_DIRECTIVES)
                    ],
                    "variationSeed": variation_seed(f"{seed}:variation:{variation_index}"),
                }
            )
            direction, analysis_usage = await ctx.engine.harmonise_collage(
                [complete_input], theme, variation_controls
            )
            analysis_usage.operation = "harmonise_collage"
            await _record_usage(ctx, analysis_usage)
            direction = _sanitise_direction(direction, [complete_input])
            direction_payload = direction.model_dump()
            direction_payload["analysisModel"] = ctx.engine.text_model
            direction_payload["artworkModel"] = collage_model
            if harmonisation_payload is None:
                harmonisation_payload = direction_payload

            # Save the Gemini art direction too. A later image-quota retry can
            # keep showing the saved canvas and analysis while waiting for quota.
            await ctx.repo.update_session(
                code,
                {
                    "blendStage": "generating",
                    "harmonisation": direction_payload,
                    "updatedAt": now_iso(),
                },
            )
            artwork = await ctx.engine.generate_collage_artwork(
                combined_png, direction, theme, variation_controls
            )
            artwork.usage.operation = "generate_collage_artwork"
            await _record_usage(ctx, artwork.usage)
            final_bytes, final_width, final_height = await asyncio.to_thread(
                normalise_final_artwork, artwork.data
            )

            await ctx.repo.update_session(
                code,
                {"blendStage": "finishing", "updatedAt": now_iso()},
            )
            final_path = f"sketches/collages/{code}/variation-{variation_index + 1}-v{version}-{token}.png"
            final_url = await ctx.storage.put_bytes(final_path, final_bytes, "image/png")
            finished_at = now_iso()
            artwork_model = artwork.usage.model or collage_model
            artwork_provider = artwork.usage.provider or "gemini"
            harmonisation_mode = "gemini" if artwork_provider == "gemini" else f"gemini+{artwork_provider}"
            direction_payload["artworkModel"] = artwork_model
            variation = {
                "id": uuid.uuid4().hex,
                "number": variation_index + 1,
                "url": final_url,
                "imagePath": final_path,
                "width": final_width,
                "height": final_height,
                "mimeType": "image/png",
                "fileSize": len(final_bytes),
                "createdAt": finished_at,
                "version": version,
                "harmonisationMode": harmonisation_mode,
                "engineMode": ctx.engine.mode,
                "model": artwork_model,
                "title": direction.title,
                "artDirection": direction.art_direction,
                "patternStyle": style["id"],
                "patternStyleLabel": style["label"],
                "variationBrief": variation_controls["variationDirective"],
                "isFavourite": False,
            }
            new_variations.append(variation)
            # Store each variation separately and keep the session usable while
            # the remaining variations are generated.
            await ctx.repo.update_session(
                code,
                {
                    "variations": new_variations,
                    "harmonisation": direction_payload,
                    "updatedAt": finished_at,
                },
            )

        if not new_variations:
            raise ProviderError("No variations were generated. Try again.", code="no_variations")

        favourite = new_variations[0]
        favourite["isFavourite"] = True
        final_artwork = _final_from_variation(favourite)
        catalogue_entry = {
            "version": version,
            "title": favourite["title"],
            "imageUrl": favourite["url"],
            "width": favourite["width"],
            "height": favourite["height"],
            "fileSize": favourite["fileSize"],
            "createdAt": favourite["createdAt"],
            "harmonisationMode": favourite["harmonisationMode"],
            "model": favourite["model"],
            "artDirection": favourite["artDirection"],
        }
        history = [entry for entry in (session.get("artworkHistory") or []) if isinstance(entry, dict)]
        history.append(catalogue_entry)
        history = history[-10:]

        await ctx.repo.update_session(
            code,
            {
                "status": "ready",
                "mode": ctx.engine.mode,
                "variations": new_variations,
                "favouriteVariationId": favourite["id"],
                "finalArtwork": final_artwork,
                "harmonisation": harmonisation_payload,
                "artworkHistory": history,
                "combinedCanvas": combined_payload,
                "blendStage": None,
                "blendError": None,
                "blendErrorCode": None,
                "blendVersion": version,
                "blendedAt": favourite["createdAt"],
                "artworkStale": False,
                "blendedContributionIds": [layer.id for layer in layers],
                "statusBeforeBlend": None,
                "updatedAt": now_iso(),
            },
        )
    except Exception as exc:  # noqa: BLE001 - keep the session usable and report the API error
        logger.exception("Collaborative collage blend failed for session %s", code)
        message = exc.message if isinstance(exc, ProviderError) else str(exc)
        safe = " ".join(message.split())[:700] or "The blend could not be completed."
        error_code = exc.code if isinstance(exc, ProviderError) else "blend_failed"
        try:
            current = await ctx.repo.get_session_by_code(code)
            if current is not None:
                # Do NOT touch contributions, combinedCanvas or harmonisation here.
                # Those are the group's work and must survive a failed AI call.
                await ctx.repo.update_session(
                    code,
                    {
                        "status": previous_status,
                        "blendStage": None,
                        "blendError": safe,
                        "blendErrorCode": error_code,
                        "updatedAt": now_iso(),
                    },
                )
        except Exception:  # noqa: BLE001
            logger.exception("Could not restore session %s after a blend failure", code)


def new_contribution_id() -> str:
    return str(uuid.uuid4())
