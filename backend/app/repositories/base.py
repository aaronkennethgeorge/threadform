"""Repository contract shared by the local SQLite store and Supabase."""

from __future__ import annotations

from typing import Any, Protocol

ACTIVE_JOB_STATUSES = ("queued", "analysing", "designing", "generating_artwork", "processing_3d", "uploading")


def _matches_query(sketch: dict[str, Any], query: str) -> bool:
    needle = query.strip().lower()
    if not needle:
        return True
    fields = [
        sketch.get("title", ""),
        sketch.get("description", ""),
        sketch.get("contributorName", ""),
        *list(sketch.get("tags") or []),
    ]
    return any(needle in str(field).lower() for field in fields)


def filter_and_paginate_sketches(
    rows: list[dict[str, Any]],
    *,
    category: str | None = None,
    query: str | None = None,
    limit: int | None = None,
    offset: int = 0,
) -> list[dict[str, Any]]:
    items = [row for row in rows if not category or row.get("category") == category]
    if query:
        items = [row for row in items if _matches_query(row, query)]
    # Newest first, deterministic tie-break on id.
    items.sort(key=lambda row: (row.get("createdAt") or "", row.get("id") or ""), reverse=True)
    if offset:
        items = items[offset:]
    if limit is not None:
        items = items[:limit]
    return items


class Repository(Protocol):
    """All methods return API-shaped dicts (camelCase keys)."""

    backend_name: str

    async def init(self) -> None: ...

    # Profiles / contributors
    async def ensure_profile(
        self,
        *,
        user_id: str | None,
        guest_key: str | None,
        display_name: str,
        handle: str | None = None,
    ) -> dict[str, Any]: ...

    async def get_contributor(self, contributor_id: str) -> dict[str, Any] | None: ...

    async def list_contributors(self) -> list[dict[str, Any]]: ...

    # Sketches
    async def list_sketches(
        self,
        *,
        category: str | None = None,
        query: str | None = None,
        limit: int | None = None,
        offset: int = 0,
    ) -> list[dict[str, Any]]: ...

    async def get_sketch(self, sketch_id: str) -> dict[str, Any] | None: ...

    async def get_sketches_by_ids(self, sketch_ids: list[str]) -> list[dict[str, Any]]: ...

    async def create_sketch(self, sketch: dict[str, Any]) -> dict[str, Any]: ...

    async def update_sketch(self, sketch_id: str, fields: dict[str, Any]) -> dict[str, Any]: ...

    async def count_sketches_since(self, owner_key: str, since_iso: str) -> int: ...

    # Fusion jobs
    async def create_job(self, job: dict[str, Any]) -> dict[str, Any]: ...

    async def get_job(self, job_id: str) -> dict[str, Any] | None: ...

    async def update_job(self, job_id: str, fields: dict[str, Any]) -> dict[str, Any]: ...

    async def find_job_by_key(self, idempotency_key: str) -> dict[str, Any] | None: ...

    async def list_jobs_for_actor(self, actor_key: str, *, statuses: list[str] | None = None) -> list[dict[str, Any]]: ...

    async def count_jobs_since(self, actor_key: str, since_iso: str, *, job_type: str | None = None) -> int: ...

    # Garments
    async def list_garments(self) -> list[dict[str, Any]]: ...

    async def get_garment(self, garment_id: str) -> dict[str, Any] | None: ...

    async def create_garment(
        self,
        garment: dict[str, Any],
        contributors: list[dict[str, Any]],
    ) -> dict[str, Any]: ...

    # Collaboration sessions
    async def create_session(self, session: dict[str, Any]) -> dict[str, Any]: ...

    async def get_session_by_code(self, code: str) -> dict[str, Any] | None: ...

    async def update_session(self, code: str, fields: dict[str, Any]) -> dict[str, Any]: ...

    async def list_sessions(self, *, limit: int = 500) -> list[dict[str, Any]]: ...

    # Votes
    async def list_liked_sketch_ids(self, voter_key: str) -> list[str]: ...

    async def toggle_vote(self, sketch_id: str, voter_key: str) -> tuple[bool, int]: ...

    # Usage / cost tracking
    async def add_usage(self, usage: dict[str, Any]) -> None: ...

    async def list_usage(self, job_id: str) -> list[dict[str, Any]]: ...
