"""Administrator-only inspection APIs.

Every route depends on ``get_admin_actor``. Authorization is enforced on the
server for each request; the /admin frontend page is only a presentation layer.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query

from app.auth import Actor, get_admin_actor
from app.context import get_context
from app.errors import NotFoundError
from app.services import collaboration as collab

router = APIRouter()


@router.get("/admin/me")
async def admin_me(actor: Actor = Depends(get_admin_actor)) -> dict[str, Any]:
    return {
        "displayName": actor.display_name or "Administrator",
        "email": actor.email,
        "authMethod": actor.auth_method,
        "role": "admin",
    }


@router.get("/admin/overview")
async def admin_overview(actor: Actor = Depends(get_admin_actor)) -> dict[str, Any]:
    ctx = get_context()
    sessions = await ctx.repo.list_sessions(limit=2000)
    ready = [s for s in sessions if isinstance(s.get("finalArtwork"), dict) and s["finalArtwork"].get("url")]
    contributions = sum(len(s.get("contributions") or []) for s in sessions)
    errors = [s for s in sessions if s.get("blendError")]
    return {
        "generatedAt": collab.now_iso(),
        "administrator": {
            "displayName": actor.display_name or "Administrator",
            "email": actor.email,
            "authMethod": actor.auth_method,
        },
        "system": {
            "mode": ctx.mode,
            "aiProvider": ctx.engine.provider,
            "textModel": ctx.engine.text_model,
            "collageImageModel": getattr(ctx.engine, "collage_image_model", ctx.engine.image_model),
            "soloImageModel": ctx.engine.image_model,
            "database": ctx.repo.backend_name,
            "storage": ctx.storage.backend_name,
            "supabaseConfigured": ctx.settings.supabase_configured,
            "adminTokenConfigured": bool((ctx.settings.admin_dashboard_token or "").strip()),
            "adminEmailAllowlistConfigured": bool(ctx.settings.admin_emails_list),
        },
        "counts": {
            "sessions": len(sessions),
            "readyArtworks": len(ready),
            "collecting": sum(1 for s in sessions if (s.get("status") or "collecting") == "collecting"),
            "blending": sum(1 for s in sessions if s.get("status") == "blending"),
            "contributions": contributions,
            "sessionsWithErrors": len(errors),
        },
        "recentSessions": [collab.admin_session_summary(s) for s in sessions[:8]],
    }


@router.get("/admin/sessions")
async def admin_sessions(
    status: str | None = Query(default=None, max_length=20),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    actor: Actor = Depends(get_admin_actor),
) -> dict[str, Any]:
    del actor
    ctx = get_context()
    sessions = await ctx.repo.list_sessions(limit=2000)
    if status in ("collecting", "blending", "ready"):
        sessions = [s for s in sessions if (s.get("status") or "collecting") == status]
    items = [collab.admin_session_summary(s) for s in sessions]
    return {"total": len(items), "limit": limit, "offset": offset, "items": items[offset : offset + limit]}


@router.get("/admin/sessions/{code}")
async def admin_session_detail(code: str, actor: Actor = Depends(get_admin_actor)) -> dict[str, Any]:
    del actor
    ctx = get_context()
    session = await ctx.repo.get_session_by_code(collab.normalise_code(code))
    if session is None:
        raise NotFoundError("Design session not found.", code="session_not_found")
    return collab.admin_session_detail(session)
