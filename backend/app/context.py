"""Application context: settings, repository, storage and AI engine."""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass, field

from app.config import Settings, get_settings
from app.engines import Engine, build_engine
from app.repositories import Repository, build_repository_and_storage
from app.storage import Storage

logger = logging.getLogger("threadform.context")


@dataclass
class AppContext:
    settings: Settings
    repo: Repository
    storage: Storage
    engine: Engine
    # Bounds concurrent heavy jobs (Gemini artwork + Blender + collage) and
    # sketch analyses so a burst of requests cannot exhaust memory or the event loop.
    generation_slots: asyncio.Semaphore = field(default_factory=lambda: asyncio.Semaphore(1))
    analysis_slots: asyncio.Semaphore = field(default_factory=lambda: asyncio.Semaphore(3))

    @property
    def mode(self) -> str:
        return "mock" if self.engine.mode == "mock" else "live"


_context: AppContext | None = None


def build_context(settings: Settings | None = None, *, engine: Engine | None = None) -> AppContext:
    settings = settings or get_settings()
    settings.validate_runtime()
    repo, storage = build_repository_and_storage(settings)
    return AppContext(
        settings=settings,
        repo=repo,
        storage=storage,
        engine=engine or build_engine(settings),
        generation_slots=asyncio.Semaphore(max(1, int(settings.max_concurrent_jobs))),
        analysis_slots=asyncio.Semaphore(max(1, int(settings.max_concurrent_sketch_analyses))),
    )


async def initialise_context(ctx: AppContext) -> AppContext:
    await ctx.storage.init()
    await ctx.repo.init()
    logger.info(
        "startup event=context_ready mode=%s db=%s storage=%s inngest=%s max_concurrent_jobs=%s",
        ctx.mode,
        ctx.repo.backend_name,
        ctx.storage.backend_name,
        "on" if ctx.settings.inngest_enabled else "off (in-process runner)",
        ctx.settings.max_concurrent_jobs,
    )
    return ctx


async def shutdown_context(ctx: AppContext) -> None:
    """Close backend clients on shutdown (HTTP connection pools, SDK clients)."""
    for name in ("repo", "storage"):
        target = getattr(ctx, name, None)
        close = getattr(target, "close", None)
        if not callable(close):
            continue
        try:
            result = close()
            if asyncio.iscoroutine(result):
                await result
        except Exception:  # noqa: BLE001 - shutdown must continue
            logger.warning("Could not close %s cleanly", name)


def set_context(ctx: AppContext | None) -> None:
    global _context
    _context = ctx


def get_context() -> AppContext:
    if _context is None:
        raise RuntimeError("Application context is not initialised yet")
    return _context
