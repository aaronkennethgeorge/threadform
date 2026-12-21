"""Actor resolution: optional Supabase Auth bearer token, else anonymous guest."""

from __future__ import annotations

import hashlib
import logging
import re
from dataclasses import dataclass
from typing import Any

from fastapi import Request

from app.context import get_context
from app.errors import AuthError

logger = logging.getLogger("threadform.auth")
GUEST_RE = re.compile(r"^[A-Za-z0-9_\-]{8,64}$")
_auth_clients: dict[str, Any] = {}


@dataclass
class Actor:
    user_id: str | None
    email: str | None
    guest_key: str
    display_name: str

    @property
    def authenticated(self) -> bool:
        return self.user_id is not None

    @property
    def key(self) -> str:
        return f"user:{self.user_id}" if self.user_id else f"guest:{self.guest_key}"


async def _verify_supabase_token(url: str, service_key: str, token: str) -> dict[str, Any] | None:
    try:
        client = _auth_clients.get(url)
        if client is None:
            from supabase import acreate_client

            client = await acreate_client(url, service_key)
            _auth_clients[url] = client
        result = await client.auth.get_user(token)
        user = getattr(result, "user", None)
        if user is None:
            return None
        return {"id": str(user.id), "email": getattr(user, "email", None), "metadata": getattr(user, "user_metadata", {}) or {}}
    except Exception as exc:  # noqa: BLE001 - invalid/expired tokens are auth errors
        logger.info("Supabase token verification failed: %s", str(exc)[:160])
        return None


async def get_actor(request: Request) -> Actor:
    ctx = get_context()
    settings = ctx.settings

    user_id: str | None = None
    email: str | None = None
    display_name = ""

    auth_header = request.headers.get("authorization") or ""
    if auth_header.lower().startswith("bearer "):
        token = auth_header.split(" ", 1)[1].strip()
        if not token:
            raise AuthError("The authorisation token is empty.")
        if not settings.supabase_configured:
            raise AuthError(
                "Sign-in tokens can only be verified when Supabase Auth is configured on the server.",
                code="auth_not_configured",
            )
        verified = await _verify_supabase_token(
            settings.supabase_url or "", settings.supabase_service_role_key or "", token
        )
        if verified is None:
            raise AuthError("Your session is invalid or has expired. Sign in again.")
        user_id = verified["id"]
        email = verified.get("email")
        metadata = verified.get("metadata") or {}
        display_name = str(metadata.get("full_name") or metadata.get("name") or email or "")

    guest_header = (request.headers.get("x-guest-id") or "").strip()
    if GUEST_RE.match(guest_header):
        guest_key = guest_header
    else:
        host = request.client.host if request.client else "unknown"
        fingerprint = f"{host}|{request.headers.get('user-agent', '')}"
        guest_key = hashlib.sha256(fingerprint.encode("utf-8")).hexdigest()[:24]

    if settings.require_auth and user_id is None:
        raise AuthError("Please sign in to continue.", code="auth_required")

    return Actor(user_id=user_id, email=email, guest_key=guest_key, display_name=display_name.strip())
