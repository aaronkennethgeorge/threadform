"""Application context: settings, repository, storage and AI engine."""

from __future__ import annotations

import logging
from dataclasses import dataclass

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

    @property
    def mode(self) -> str:
        return "mock" if self.engine.mode == "mock" else "live"


_context: AppContext | None = None


def build_context(settings: Settings | None = None, *, engine: Engine | None = None) -> AppContext:
    settings = settings or get_settings()
    settings.validate_runtime()
    repo, storage = build_repository_and_storage(settings)
    return AppContext(settings=settings, repo=repo, storage=storage, engine=engine or build_engine(settings))


async def initialise_context(ctx: AppContext) -> AppContext:
    await ctx.storage.init()
    await ctx.repo.init()
    logger.info(
        "THREADFORM backend ready: mode=%s db=%s storage=%s inngest=%s",
        ctx.mode,
        ctx.repo.backend_name,
        ctx.storage.backend_name,
        "on" if ctx.settings.inngest_enabled else "off (in-process runner)",
    )
    return ctx


def set_context(ctx: AppContext | None) -> None:
    global _context
    _context = ctx


def get_context() -> AppContext:
    if _context is None:
        raise RuntimeError("Application context is not initialised yet")
    return _context
