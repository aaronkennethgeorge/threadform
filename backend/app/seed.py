"""Seed demo content into Supabase (local mock mode seeds automatically).

Usage:
  cd backend && .venv/bin/python -m app.seed

Requires SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY in backend/.env and the SQL
migration (supabase/migrations/0001_init.sql) already applied.
"""

from __future__ import annotations

import asyncio

from app.config import get_settings
from app.repositories import build_repository_and_storage
from app.repositories.supabase import SupabaseRepository
from app.seed_data import CONTRIBUTORS, GARMENTS, SKETCHES


async def seed_supabase() -> dict[str, int]:
    settings = get_settings()
    if not settings.supabase_configured:
        raise RuntimeError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set to seed Supabase.")
    repo, storage = build_repository_and_storage(settings)
    await storage.init()
    await repo.init()
    assert isinstance(repo, SupabaseRepository)
    db = await repo._db()  # noqa: SLF001 - seed script uses the underlying tables directly

    for contributor in CONTRIBUTORS:
        await db.table("profiles").upsert(
            {
                "id": contributor["id"],
                "guest_key": f"seed:{contributor['handle']}",
                "display_name": contributor["name"],
                "handle": contributor["handle"],
                "location": contributor["location"],
                "discipline": contributor["discipline"],
                "bio": contributor["bio"],
                "role": contributor["role"],
                "created_at": contributor["createdAt"],
            },
            on_conflict="id",
        ).execute()

    for sketch in SKETCHES:
        await db.table("sketches").upsert(
            {
                "id": sketch["id"],
                "contributor_id": sketch["contributorId"],
                "contributor_name": sketch["contributorName"],
                "title": sketch["title"],
                "description": sketch["description"],
                "category": sketch["category"],
                "image_path": sketch["imagePath"],
                "image_url": storage.public_url(sketch["imagePath"]),
                "mime_type": sketch["mimeType"],
                "tags": sketch["tags"],
                "base_likes": sketch["baseLikes"],
                "owner_key": sketch["ownerKey"],
                "created_at": sketch["createdAt"],
            },
            on_conflict="id",
        ).execute()

    for garment in GARMENTS:
        await db.table("garments").upsert(
            {
                "id": garment["id"],
                "name": garment["name"],
                "category": garment["category"],
                "subtitle": garment["subtitle"],
                "design_description": garment["designDescription"],
                "palette": garment["palette"],
                "materials": garment["materials"],
                "concept_image_url": storage.public_url(garment["conceptImageUrlPath"]),
                "preview_image_url": storage.public_url(garment["conceptImageUrlPath"]),
                "model_path": garment["modelPath"],
                "model_url": storage.public_url(garment["modelPath"]),
                "model_is_sample": True,
                "generation_mode": "sample",
                "contributing_sketch_ids": garment["contributingSketchIds"],
                "year": garment["year"],
                "status": garment["status"],
                "tags": garment["tags"],
                "created_at": garment["createdAt"],
            },
            on_conflict="id",
        ).execute()

    return {"contributors": len(CONTRIBUTORS), "sketches": len(SKETCHES), "garments": len(GARMENTS)}


async def main() -> None:
    settings = get_settings()
    if not settings.supabase_configured:
        print("Supabase is not configured: local mock mode seeds its SQLite store automatically.")
        return
    counts = await seed_supabase()
    print(f"Seeded Supabase demo data: {counts}")


if __name__ == "__main__":
    asyncio.run(main())
