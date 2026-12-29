"""Actor resolution: Supabase Auth bearer token or anonymous guest.

Administrative access is enforced here, on the server, for every /admin API.
The frontend /admin route is only a client; it never decides authorization.
"""

from __future__ import annotations

import hashlib
import logging
import re
import secrets
from dataclasses import dataclass
from typing import Any

from fastapi import Request

from app.context import get_context
from app.errors import AppError, AuthError, RateLimitError
from app.services import rate_limit

logger = logging.getLogger("threadform.auth")
GUEST_RE = re.compile(r"^[A-Za-z0-9_\-]{8,64}$")
_auth_clients: dict[str, Any] = {}


@dataclass
class Actor:
    user_id: str | None
    email: str | None
    guest_key: str
    display_name: str
    is_admin: bool = False
    auth_method: str = "guest"

    @property
    def authenticated(self) -> bool:
        return self.user_id is not None

    @property
    def key(self) -> str:
        if self.auth_method == "admin_token":
            return "admin:token"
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
        return {
            "id": str(user.id),
            "email": getattr(user, "email", None),
            "metadata": getattr(user, "user_metadata", {}) or {},
            "app_metadata": getattr(user, "app_metadata", {}) or {},
        }
    except Exception as exc:  # noqa: BLE001 - invalid/expired tokens are auth errors
        logger.info("Supabase token verification failed: %s", str(exc)[:160])
        return None


def _bearer_token(request: Request) -> str | None:
    auth_header = request.headers.get("authorization") or ""
    if not auth_header.lower().startswith("bearer "):
        return None
    return auth_header.split(" ", 1)[1].strip()


async def get_actor(request: Request) -> Actor:
    ctx = get_context()
    settings = ctx.settings

    user_id: str | None = None
    email: str | None = None
    display_name = ""
    is_admin = False
    auth_method = "guest"

    token = _bearer_token(request)
    if token is not None:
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
        app_metadata = verified.get("app_metadata") or {}
        display_name = str(metadata.get("full_name") or metadata.get("name") or email or "")
        auth_method = "supabase"
        is_admin = (
            str(app_metadata.get("role") or "").lower() == "admin"
            or bool(email and email.lower() in settings.admin_emails_list)
        )

    guest_header = (request.headers.get("x-guest-id") or "").strip()
    if GUEST_RE.match(guest_header):
        guest_key = guest_header
    else:
        host = request.client.host if request.client else "unknown"
        fingerprint = f"{host}|{request.headers.get('user-agent', '')}"
        guest_key = hashlib.sha256(fingerprint.encode("utf-8")).hexdigest()[:24]

    if settings.require_auth and user_id is None:
        raise AuthError("Please sign in to continue.", code="auth_required")

    return Actor(
        user_id=user_id,
        email=email,
        guest_key=guest_key,
        display_name=display_name.strip(),
        is_admin=is_admin,
        auth_method=auth_method,
    )


async def get_admin_actor(request: Request) -> Actor:
    """Server-side admin authorization for /admin APIs.

    Accepted credentials:
      1. A Supabase Auth access token for a user whose *app_metadata.role* is
         "admin", or whose verified email is in ADMIN_EMAILS.
      2. The server-side ADMIN_DASHBOARD_TOKEN (compared in constant time).

    Failed attempts are rate limited per client. Unauthenticated callers get
    401; signed-in non-admin Supabase users get 403.
    """
    ctx = get_context()
    settings = ctx.settings
    ip = rate_limit.client_ip(request)
    failure_key = f"admin-auth-fail:{ip}"
    if rate_limit.is_blocked(
        failure_key, limit=settings.max_admin_auth_failures, window_seconds=settings.admin_auth_window_seconds
    ):
        raise RateLimitError(
            "Too many administrator sign-in attempts. Wait a few minutes and try again.",
            code="admin_auth_rate_limited",
        )

    token = _bearer_token(request)
    if not token:
        raise AuthError("Administrator sign-in is required.", code="admin_auth_required")

    configured_token = (settings.admin_dashboard_token or "").strip()
    if configured_token and secrets.compare_digest(token.encode("utf-8"), configured_token.encode("utf-8")):
        return Actor(
            user_id="admin-token",
            email=None,
            guest_key="admin",
            display_name="Administrator",
            is_admin=True,
            auth_method="admin_token",
        )

    if settings.supabase_configured:
        verified = await _verify_supabase_token(
            settings.supabase_url or "", settings.supabase_service_role_key or "", token
        )
        if verified is not None:
            app_metadata = verified.get("app_metadata") or {}
            email = (verified.get("email") or "").strip()
            email_admin = bool(email and email.lower() in settings.admin_emails_list)
            role_admin = str(app_metadata.get("role") or "").lower() == "admin"
            if email_admin or role_admin:
                metadata = verified.get("metadata") or {}
                return Actor(
                    user_id=verified["id"],
                    email=email or None,
                    guest_key="admin",
                    display_name=str(metadata.get("full_name") or metadata.get("name") or email or "Administrator"),
                    is_admin=True,
                    auth_method="supabase",
                )
            rate_limit.record(failure_key, window_seconds=settings.admin_auth_window_seconds)
            raise AppError(
                "This account does not have administrator access.",
                code="admin_required",
                status_code=403,
            )

    rate_limit.record(failure_key, window_seconds=settings.admin_auth_window_seconds)
    logger.warning("Rejected administrator access attempt from %s", ip)
    raise AuthError("Invalid administrator credentials.", code="admin_auth_failed")
