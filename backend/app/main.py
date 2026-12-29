"""FastAPI application entrypoint.

Run with:
  uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
"""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from typing import AsyncIterator

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from app import __version__
from app.api.admin_routes import router as admin_router
from app.api.routes import health_payload
from app.api.routes import router as api_router
from app.config import get_settings
from app.context import AppContext, build_context, initialise_context, set_context
from app.errors import AppError

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger("threadform.main")


def create_app(context_override: AppContext | None = None) -> FastAPI:
    settings = context_override.settings if context_override else get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        ctx = context_override or build_context(settings)
        await initialise_context(ctx)
        set_context(ctx)
        app.state.ctx = ctx
        try:
            yield
        finally:
            set_context(None)

    app = FastAPI(
        title="THREADFORM API",
        version=__version__,
        lifespan=lifespan,
        description=(
            "Backend for THREADFORM: sketch uploads, AI vision analysis, fashion reasoning, "
            "artwork generation, Blender 3D processing and garment retrieval."
        ),
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Accept", "Authorization", "Content-Type", "X-Guest-Id"],
        expose_headers=["Retry-After"],
        max_age=600,
    )

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        response.headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
        response.headers.setdefault(
            "Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"
        )
        is_https = (
            request.url.scheme == "https"
            or (request.headers.get("x-forwarded-proto") or "").split(",")[0].strip() == "https"
            or settings.public_base_url.startswith("https://")
        )
        if is_https:
            response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
        path = request.url.path
        if path.startswith(settings.api_prefix) or path == "/health":
            response.headers.setdefault("Cache-Control", "no-store")
        return response

    # Local media (mock mode). Uploaded/generated assets are served from here.
    app.mount("/media", StaticFiles(directory=str(settings.media_dir), check_dir=False), name="media")

    @app.exception_handler(AppError)
    async def _app_error(_request: Request, exc: AppError) -> JSONResponse:
        headers = {"Retry-After": "60"} if exc.status_code == 429 else None
        return JSONResponse(
            status_code=exc.status_code,
            content={"code": exc.code, "message": exc.message},
            headers=headers,
        )

    @app.exception_handler(RequestValidationError)
    async def _validation_error(_request: Request, exc: RequestValidationError) -> JSONResponse:
        errors = exc.errors()
        if errors:
            first = errors[0]
            location = ".".join(str(part) for part in first.get("loc", ()) if part not in ("body", "query", "path"))
            message = f"{location}: {first.get('msg', 'Invalid value')}" if location else str(first.get("msg", "Invalid value"))
        else:
            message = "The request is not valid."
        return JSONResponse(status_code=422, content={"code": "validation_error", "message": message})

    @app.exception_handler(Exception)
    async def _unhandled_error(_request: Request, exc: Exception) -> JSONResponse:
        logger.exception("Unhandled server error: %s", exc)
        return JSONResponse(
            status_code=500, content={"code": "internal_error", "message": "Something went wrong on the server."}
        )

    @app.get("/health", include_in_schema=False)
    async def health() -> dict:
        return health_payload()

    app.include_router(api_router, prefix=settings.api_prefix)
    app.include_router(admin_router, prefix=settings.api_prefix)

    # Inngest endpoint (/api/inngest). It is harmless when Inngest is not configured.
    try:
        import inngest.fast_api

        from app.workflows.inngest_app import FUNCTIONS, inngest_client

        inngest.fast_api.serve(app, inngest_client, FUNCTIONS)
    except Exception:  # noqa: BLE001
        logger.exception("The Inngest endpoint could not be mounted; the in-process runner still works")

    return app


app = create_app()
