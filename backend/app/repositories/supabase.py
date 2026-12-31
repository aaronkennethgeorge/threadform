"""Supabase repository (PostgreSQL via PostgREST). Server-side service key only.

NOTE: this adapter is written against supabase-py 2.x and the SQL migration in
backend/supabase/migrations. It could not be exercised against a live Supabase
project during development; test it against your own project before production.
"""

from __future__ import annotations

import asyncio
import uuid
from datetime import datetime, timezone
from typing import Any, Callable

from app.repositories.base import filter_and_paginate_sketches


def _now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _one(result: Any) -> dict[str, Any] | None:
    data = getattr(result, "data", None) or []
    return data[0] if data else None


class SupabaseRepository:
    backend_name = "supabase"

    def __init__(self, url: str, service_role_key: str, url_for: Callable[[str], str] | None = None) -> None:
        self._url = url
        self._key = service_role_key
        self._client: Any = None
        self._url_for = url_for

    async def _db(self) -> Any:
        if self._client is None:
            from supabase import acreate_client

            self._client = await acreate_client(self._url, self._key)
        return self._client

    async def init(self) -> None:
        # Tables are created by the SQL migration, not at runtime.
        await self._db()

    async def close(self) -> None:
        """Close the Supabase HTTP client and its connection pool on shutdown."""
        client, self._client = self._client, None
        if client is None:
            return
        for attr in ("aclose", "close"):
            closer = getattr(client, attr, None)
            if not callable(closer):
                continue
            try:
                result = closer()
                if asyncio.iscoroutine(result):
                    await result
            except Exception:  # noqa: BLE001 - shutdown must not fail
                pass
            return

    # ------------------------------------------------------------ mappers
    @staticmethod
    def _profile_out(row: dict[str, Any], sketch_count: int = 0) -> dict[str, Any]:
        return {
            "id": row["id"],
            "name": row.get("display_name") or "Guest contributor",
            "handle": row.get("handle"),
            "location": row.get("location"),
            "discipline": row.get("discipline"),
            "bio": row.get("bio"),
            "avatarUrl": row.get("avatar_url"),
            "role": row.get("role") or "contributor",
            "userId": row.get("user_id"),
            "guestKey": row.get("guest_key"),
            "createdAt": row.get("created_at"),
            "sketchCount": sketch_count,
        }

    @staticmethod
    def _sketch_out(row: dict[str, Any], votes: int = 0) -> dict[str, Any]:
        return {
            "id": row["id"],
            "title": row["title"],
            "description": row.get("description") or "",
            "category": row["category"],
            "contributorId": row["contributor_id"],
            "contributorName": row.get("contributor_name") or "Guest contributor",
            "createdAt": row["created_at"],
            "tags": row.get("tags") or [],
            "baseLikes": int(row.get("base_likes") or 0),
            "likes": int(row.get("base_likes") or 0) + votes,
            "imagePath": row.get("image_path"),
            "imageUrl": row.get("image_url") or (self._url_for(row["image_path"]) if row.get("image_path") else ""),
            "mimeType": row.get("mime_type"),
            "analysis": row.get("analysis"),
            "analysisMode": row.get("analysis_mode"),
            "ownerKey": row.get("owner_key"),
        }

    @staticmethod
    def _job_out(row: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": row["id"],
            "type": row.get("type") or "fusion",
            "status": row["status"],
            "stage": row.get("stage"),
            "progress": int(row.get("progress") or 0),
            "inputSketchIds": row.get("input_sketch_ids") or [],
            "prompt": row.get("prompt"),
            "garmentId": row.get("garment_id"),
            "message": row.get("message"),
            "error": row.get("error"),
            "idempotencyKey": row.get("idempotency_key"),
            "mode": row.get("mode"),
            "design": row.get("design"),
            "blueprint": row.get("blueprint"),
            "analyses": row.get("analyses"),
            "estimatedCostUsd": float(row.get("estimated_cost_usd") or 0),
            "actorKey": row.get("actor_key"),
            "contributorId": row.get("contributor_id"),
            "createdAt": row["created_at"],
            "updatedAt": row["updated_at"],
            "startedAt": row.get("started_at"),
            "completedAt": row.get("completed_at"),
        }

    @staticmethod
    def _garment_out(row: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": row["id"],
            "name": row["name"],
            "category": row.get("category") or "",
            "style": row.get("style"),
            "subtitle": row.get("subtitle") or "",
            "designDescription": row.get("design_description") or "",
            "conceptImageUrl": row.get("concept_image_url") or row.get("preview_image_url") or "",
            "previewImageUrl": row.get("preview_image_url"),
            "modelUrl": row["model_url"],
            "modelPath": row.get("model_path"),
            "modelIsSample": bool(row.get("model_is_sample")),
            "generationMode": row.get("generation_mode") or ("sample" if row.get("model_is_sample") else "ai"),
            "year": row.get("year") or "",
            "status": row.get("status") or "concept",
            "palette": row.get("palette") or [],
            "defaultColourId": (row.get("palette") or [{}])[0].get("id", "primary") if row.get("palette") else "primary",
            "materials": row.get("materials") or [],
            "contributingSketchIds": row.get("contributing_sketch_ids") or [],
            "tags": row.get("tags") or [],
            "blueprint": row.get("blueprint"),
            "artwork": row.get("artwork"),
            "template": row.get("template"),
            "jobId": row.get("job_id"),
            "createdAt": row.get("created_at"),
        }

    # ------------------------------------------------------------ profiles
    async def ensure_profile(
        self,
        *,
        user_id: str | None,
        guest_key: str | None,
        display_name: str,
        handle: str | None = None,
    ) -> dict[str, Any]:
        db = await self._db()
        table = db.table("profiles")
        column, value = ("user_id", user_id) if user_id else ("guest_key", guest_key)
        if value:
            found = _one(await table.select("*").eq(column, value).limit(1).execute())
            if found:
                if display_name.strip() and display_name.strip() != found.get("display_name"):
                    updated = _one(
                        await db.table("profiles")
                        .update({"display_name": " ".join(display_name.split())[:60]})
                        .eq("id", found["id"])
                        .execute()
                    )
                    if updated:
                        return self._profile_out(updated)
                return self._profile_out(found)

        profile_id = user_id or str(uuid.uuid4())
        clean_name = " ".join(display_name.split())[:60] or "Guest contributor"
        payload = {
            "id": profile_id,
            "user_id": user_id,
            "guest_key": guest_key,
            "display_name": clean_name,
            "handle": handle or f"@guest-{profile_id[:6]}",
            "discipline": "Community contributor",
            "role": "contributor",
        }
        try:
            created = _one(await db.table("profiles").insert(payload).execute())
            if created:
                return self._profile_out(created)
        except Exception:  # noqa: BLE001 - unique race: fetch the existing row
            found = _one(await table.select("*").eq(column, value).limit(1).execute())
            if found:
                return self._profile_out(found)
            raise
        raise RuntimeError("Profile could not be created")

    async def get_contributor(self, contributor_id: str) -> dict[str, Any] | None:
        db = await self._db()
        row = _one(await db.table("profiles").select("*").eq("id", contributor_id).limit(1).execute())
        return self._profile_out(row) if row else None

    async def list_contributors(self) -> list[dict[str, Any]]:
        db = await self._db()
        profiles = (await db.table("profiles").select("*").order("created_at").execute()).data or []
        sketch_rows = (await db.table("sketches").select("contributor_id").execute()).data or []
        counts: dict[str, int] = {}
        for row in sketch_rows:
            counts[row["contributor_id"]] = counts.get(row["contributor_id"], 0) + 1
        return [self._profile_out(row, counts.get(row["id"], 0)) for row in profiles]

    # ------------------------------------------------------------ sketches
    def _vote_counts(self, vote_rows: list[dict[str, Any]]) -> dict[str, int]:
        counts: dict[str, int] = {}
        for row in vote_rows:
            counts[row["sketch_id"]] = counts.get(row["sketch_id"], 0) + 1
        return counts

    async def list_sketches(
        self,
        *,
        category: str | None = None,
        query: str | None = None,
        limit: int | None = None,
        offset: int = 0,
    ) -> list[dict[str, Any]]:
        db = await self._db()
        builder = db.table("sketches").select("*")
        if category:
            builder = builder.eq("category", category)
        rows = (await builder.execute()).data or []
        votes = self._vote_counts((await db.table("votes").select("sketch_id").execute()).data or [])
        items = [self._sketch_out(row, votes.get(row["id"], 0)) for row in rows]
        return filter_and_paginate_sketches(items, category=category, query=query, limit=limit, offset=offset)

    async def get_sketch(self, sketch_id: str) -> dict[str, Any] | None:
        db = await self._db()
        row = _one(await db.table("sketches").select("*").eq("id", sketch_id).limit(1).execute())
        if not row:
            return None
        votes = (await db.table("votes").select("sketch_id").eq("sketch_id", sketch_id).execute()).data or []
        return self._sketch_out(row, len(votes))

    async def get_sketches_by_ids(self, sketch_ids: list[str]) -> list[dict[str, Any]]:
        if not sketch_ids:
            return []
        db = await self._db()
        rows = (await db.table("sketches").select("*").in_("id", sketch_ids).execute()).data or []
        by_id = {row["id"]: row for row in rows}
        vote_rows = (await db.table("votes").select("sketch_id").in_("sketch_id", sketch_ids).execute()).data or []
        votes = self._vote_counts(vote_rows)
        return [self._sketch_out(by_id[i], votes.get(i, 0)) for i in sketch_ids if i in by_id]

    async def create_sketch(self, sketch: dict[str, Any]) -> dict[str, Any]:
        db = await self._db()
        payload = {
            "id": sketch["id"],
            "contributor_id": sketch["contributorId"],
            "contributor_name": sketch["contributorName"],
            "title": sketch["title"],
            "description": sketch.get("description") or "",
            "category": sketch["category"],
            "image_path": sketch["imagePath"],
            "image_url": sketch.get("imageUrl") or "",
            "mime_type": sketch.get("mimeType"),
            "width": sketch.get("width"),
            "height": sketch.get("height"),
            "file_size": sketch.get("fileSize"),
            "tags": sketch.get("tags") or [],
            "base_likes": sketch.get("baseLikes") or 0,
            "owner_key": sketch["ownerKey"],
            "created_at": sketch["createdAt"],
        }
        row = _one(await db.table("sketches").insert(payload).execute())
        if not row:
            raise RuntimeError("Sketch insert returned no row")
        return self._sketch_out(row)

    async def update_sketch(self, sketch_id: str, fields: dict[str, Any]) -> dict[str, Any]:
        db = await self._db()
        payload = {key: value for key, value in fields.items() if key in {"analysis", "analysis_mode", "tags"}}
        if "analysisMode" in fields:
            payload["analysis_mode"] = fields["analysisMode"]
        row = _one(await db.table("sketches").update(payload).eq("id", sketch_id).execute())
        if not row:
            raise KeyError(sketch_id)
        return self._sketch_out(row)

    async def count_sketches_since(self, owner_key: str, since_iso: str) -> int:
        db = await self._db()
        rows = (
            await db.table("sketches").select("id").eq("owner_key", owner_key).gte("created_at", since_iso).execute()
        ).data or []
        return len(rows)

    # ---------------------------------------------------------------- jobs
    async def create_job(self, job: dict[str, Any]) -> dict[str, Any]:
        db = await self._db()
        payload = {
            "id": job["id"],
            "type": job.get("type") or "fusion",
            "status": job["status"],
            "stage": job.get("stage"),
            "progress": job.get("progress") or 0,
            "contributor_id": job.get("contributorId"),
            "actor_key": job["actorKey"],
            "input_sketch_ids": job.get("inputSketchIds") or [],
            "prompt": job.get("prompt"),
            "message": job.get("message"),
            "idempotency_key": job.get("idempotencyKey"),
            "mode": job.get("mode"),
            "created_at": job["createdAt"],
            "updated_at": job["updatedAt"],
        }
        row = _one(await db.table("fusion_jobs").insert(payload).execute())
        if not row:
            raise RuntimeError("Job insert returned no row")
        links = [
            {"job_id": job["id"], "sketch_id": sketch_id, "position": position}
            for position, sketch_id in enumerate(job.get("inputSketchIds") or [])
        ]
        if links:
            await db.table("fusion_job_sketches").insert(links).execute()
        return self._job_out(row)

    async def get_job(self, job_id: str) -> dict[str, Any] | None:
        db = await self._db()
        row = _one(await db.table("fusion_jobs").select("*").eq("id", job_id).limit(1).execute())
        return self._job_out(row) if row else None

    async def update_job(self, job_id: str, fields: dict[str, Any]) -> dict[str, Any]:
        db = await self._db()
        column_map = {
            "status": "status",
            "stage": "stage",
            "progress": "progress",
            "message": "message",
            "error": "error",
            "garmentId": "garment_id",
            "design": "design",
            "blueprint": "blueprint",
            "analyses": "analyses",
            "estimatedCostUsd": "estimated_cost_usd",
            "startedAt": "started_at",
            "completedAt": "completed_at",
        }
        payload = {column: fields[key] for key, column in column_map.items() if key in fields}
        payload["updated_at"] = fields.get("updatedAt") or _now()
        row = _one(await db.table("fusion_jobs").update(payload).eq("id", job_id).execute())
        if not row:
            raise KeyError(job_id)
        return self._job_out(row)

    async def find_job_by_key(self, idempotency_key: str) -> dict[str, Any] | None:
        db = await self._db()
        rows = (
            await db.table("fusion_jobs")
            .select("*")
            .eq("idempotency_key", idempotency_key)
            .order("created_at", desc=True)
            .limit(1)
            .execute()
        ).data or []
        return self._job_out(rows[0]) if rows else None

    async def list_jobs_for_actor(self, actor_key: str, *, statuses: list[str] | None = None) -> list[dict[str, Any]]:
        db = await self._db()
        builder = db.table("fusion_jobs").select("*").eq("actor_key", actor_key)
        if statuses:
            builder = builder.in_("status", statuses)
        rows = (await builder.order("created_at", desc=True).execute()).data or []
        return [self._job_out(row) for row in rows]

    async def count_jobs_since(self, actor_key: str, since_iso: str, *, job_type: str | None = None) -> int:
        db = await self._db()
        builder = db.table("fusion_jobs").select("id").eq("actor_key", actor_key).gte("created_at", since_iso)
        if job_type:
            builder = builder.eq("type", job_type)
        rows = (await builder.execute()).data or []
        return len(rows)

    # ------------------------------------------------------------ garments
    async def list_garments(self) -> list[dict[str, Any]]:
        db = await self._db()
        rows = (await db.table("garments").select("*").order("created_at", desc=True).execute()).data or []
        return [self._garment_out(row) for row in rows]

    async def get_garment(self, garment_id: str) -> dict[str, Any] | None:
        db = await self._db()
        row = _one(await db.table("garments").select("*").eq("id", garment_id).limit(1).execute())
        return self._garment_out(row) if row else None

    async def create_garment(self, garment: dict[str, Any], contributors: list[dict[str, Any]]) -> dict[str, Any]:
        db = await self._db()
        payload = {
            "id": garment["id"],
            "job_id": garment.get("jobId"),
            "name": garment["name"],
            "category": garment.get("category") or "",
            "style": garment.get("style"),
            "subtitle": garment.get("subtitle") or "",
            "design_description": garment.get("designDescription") or "",
            "blueprint": garment.get("blueprint"),
            "palette": garment.get("palette") or [],
            "materials": garment.get("materials") or [],
            "artwork": garment.get("artwork"),
            "template": garment.get("template"),
            "model_path": garment.get("modelPath"),
            "model_url": garment["modelUrl"],
            "preview_image_url": garment.get("previewImageUrl"),
            "concept_image_url": garment.get("conceptImageUrl"),
            "model_is_sample": bool(garment.get("modelIsSample")),
            "generation_mode": garment.get("generationMode") or "ai",
            "contributing_sketch_ids": garment.get("contributingSketchIds") or [],
            "year": garment.get("year") or "",
            "status": garment.get("status") or "concept",
            "tags": garment.get("tags") or [],
            "created_at": garment["createdAt"],
        }
        row = _one(await db.table("garments").insert(payload).execute())
        if not row:
            raise RuntimeError("Garment insert returned no row")
        links = [
            {
                "garment_id": garment["id"],
                "contributor_id": item["contributorId"],
                "sketch_id": item["sketchId"],
                "attribution": item.get("attribution") or "",
            }
            for item in contributors
        ]
        if links:
            await db.table("garment_contributors").insert(links).execute()
        return self._garment_out(row)

    # ------------------------------------------------------------ sessions
    async def create_session(self, session: dict[str, Any]) -> dict[str, Any]:
        db = await self._db()
        payload = {
            "code": session["code"],
            "owner_key": session["ownerKey"],
            "created_at": session["createdAt"],
            "updated_at": session["updatedAt"],
            "data": session,
        }
        await db.table("collaboration_sessions").insert(payload).execute()
        return session

    async def get_session_by_code(self, code: str) -> dict[str, Any] | None:
        db = await self._db()
        row = _one(
            await db.table("collaboration_sessions")
            .select("data")
            .eq("code", code.upper())
            .limit(1)
            .execute()
        )
        return (row or {}).get("data")

    async def update_session(self, code: str, fields: dict[str, Any]) -> dict[str, Any]:
        db = await self._db()
        row = _one(
            await db.table("collaboration_sessions")
            .select("data")
            .eq("code", code.upper())
            .limit(1)
            .execute()
        )
        if not row:
            raise KeyError(code)
        data = row.get("data") or {}
        data.update(fields)
        data["updatedAt"] = fields.get("updatedAt") or _now()
        await db.table("collaboration_sessions").update(
            {"data": data, "updated_at": data["updatedAt"]}
        ).eq("code", data["code"]).execute()
        return data

    async def list_sessions(self, *, limit: int = 500) -> list[dict[str, Any]]:
        db = await self._db()
        rows = (
            await db.table("collaboration_sessions")
            .select("data")
            .order("updated_at", desc=True)
            .limit(max(1, min(limit, 2000)))
            .execute()
        ).data or []
        return [row.get("data") for row in rows if isinstance(row.get("data"), dict)]

    # --------------------------------------------------------------- votes
    async def list_liked_sketch_ids(self, voter_key: str) -> list[str]:
        db = await self._db()
        rows = (await db.table("votes").select("sketch_id").eq("voter_key", voter_key).execute()).data or []
        return [row["sketch_id"] for row in rows]

    async def toggle_vote(self, sketch_id: str, voter_key: str) -> tuple[bool, int]:
        db = await self._db()
        sketch_row = _one(await db.table("sketches").select("id, base_likes").eq("id", sketch_id).limit(1).execute())
        if not sketch_row:
            raise KeyError(sketch_id)
        existing = _one(
            await db.table("votes").select("id").eq("sketch_id", sketch_id).eq("voter_key", voter_key).limit(1).execute()
        )
        if existing:
            await db.table("votes").delete().eq("id", existing["id"]).execute()
            liked = False
        else:
            await db.table("votes").insert({"sketch_id": sketch_id, "voter_key": voter_key}).execute()
            liked = True
        rows = (await db.table("votes").select("id").eq("sketch_id", sketch_id).execute()).data or []
        return liked, int(sketch_row.get("base_likes") or 0) + len(rows)

    # --------------------------------------------------------------- usage
    async def add_usage(self, usage: dict[str, Any]) -> None:
        db = await self._db()
        await db.table("ai_usage").insert(
            {
                "job_id": usage.get("jobId"),
                "provider": usage.get("provider"),
                "model": usage.get("model"),
                "operation": usage.get("operation"),
                "input_tokens": usage.get("inputTokens"),
                "output_tokens": usage.get("outputTokens"),
                "images": usage.get("images") or 0,
                "estimated_cost_usd": usage.get("estimatedCostUsd") or 0,
            }
        ).execute()

    async def list_usage(self, job_id: str) -> list[dict[str, Any]]:
        db = await self._db()
        rows = (
            await db.table("ai_usage").select("*").eq("job_id", job_id).order("created_at").execute()
        ).data or []
        return [
            {
                "jobId": row.get("job_id"),
                "provider": row.get("provider"),
                "model": row.get("model"),
                "operation": row.get("operation"),
                "inputTokens": row.get("input_tokens"),
                "outputTokens": row.get("output_tokens"),
                "images": row.get("images") or 0,
                "estimatedCostUsd": float(row.get("estimated_cost_usd") or 0),
            }
            for row in rows
        ]
