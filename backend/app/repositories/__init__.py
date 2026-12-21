"""Repository factory: Supabase when configured, local SQLite otherwise."""

from __future__ import annotations

from app.config import Settings
from app.repositories.base import ACTIVE_JOB_STATUSES, Repository
from app.repositories.local import LocalRepository
from app.repositories.supabase import SupabaseRepository
from app.storage import LocalStorage, Storage, SupabaseStorage


def build_repository_and_storage(settings: Settings) -> tuple[Repository, Storage]:
    if settings.supabase_configured:
        storage = SupabaseStorage(
            url=settings.supabase_url or "",
            service_key=settings.supabase_service_role_key or "",
            seed_dir=settings.seed_dir,
        )
        repo = SupabaseRepository(
            url=settings.supabase_url or "",
            service_role_key=settings.supabase_service_role_key or "",
            url_for=storage.public_url,
        )
        return repo, storage

    storage = LocalStorage(
        media_dir=settings.media_dir,
        public_base_url=settings.public_base_url,
        seed_dir=settings.seed_dir,
    )
    repo = LocalRepository(db_path=settings.db_path, url_for=storage.public_url)
    return repo, storage


__all__ = ["ACTIVE_JOB_STATUSES", "Repository", "build_repository_and_storage"]
