"""Object storage: local media folder (mock mode) or Supabase Storage (real mode)."""

from __future__ import annotations

import asyncio
import logging
import mimetypes
from pathlib import Path
from typing import Any, Protocol
from urllib.parse import quote

from app.seed_data import SEED_FILES

logger = logging.getLogger("threadform.storage")


class Storage(Protocol):
    backend_name: str

    async def init(self) -> None: ...

    async def put_bytes(self, path: str, data: bytes, content_type: str) -> str: ...

    async def get_bytes(self, path: str) -> bytes: ...

    async def delete_bytes(self, path: str) -> None: ...

    def public_url(self, path: str) -> str: ...


def _content_type(path: str) -> str:
    guessed, _ = mimetypes.guess_type(path)
    if guessed:
        return guessed
    if path.endswith(".glb"):
        return "model/gltf-binary"
    return "application/octet-stream"


class LocalStorage:
    """Writes under backend/.local/media and serves it at /media."""

    backend_name = "local-media"

    def __init__(self, media_dir: Path, public_base_url: str, seed_dir: Path) -> None:
        self._media_dir = media_dir
        self._public_base_url = public_base_url.rstrip("/")
        self._seed_dir = seed_dir

    async def init(self) -> None:
        self._media_dir.mkdir(parents=True, exist_ok=True)
        for storage_path, source_name in SEED_FILES.items():
            source = self._seed_dir / source_name
            target = self._media_dir / storage_path
            if source.exists() and not target.exists():
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(source.read_bytes())
        # Uploaded sketches and generated garments live in their own folders.
        for folder in ("sketches", "garments"):
            (self._media_dir / folder).mkdir(parents=True, exist_ok=True)

    def _path_for(self, path: str) -> Path:
        clean = path.lstrip("/")
        target = (self._media_dir / clean).resolve()
        root = self._media_dir.resolve()
        if root not in target.parents and target != root:
            raise ValueError("storage path escapes the media directory")
        return target

    async def put_bytes(self, path: str, data: bytes, content_type: str) -> str:
        target = self._path_for(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        return self.public_url(path)

    async def get_bytes(self, path: str) -> bytes:
        return self._path_for(path).read_bytes()

    async def delete_bytes(self, path: str) -> None:
        target = self._path_for(path)
        target.unlink(missing_ok=True)

    def public_url(self, path: str) -> str:
        return f"{self._public_base_url}/media/{quote(path.lstrip('/'))}"


class SupabaseStorage:
    """Uploads to Supabase Storage. Paths are '<bucket>/<object>'."""

    backend_name = "supabase-storage"

    def __init__(self, url: str, service_key: str, seed_dir: Path) -> None:
        self._url = url.rstrip("/")
        self._key = service_key
        self._client: Any = None
        self._seed_dir = seed_dir

    async def _get_client(self) -> Any:
        from supabase import acreate_client

        if self._client is None:
            self._client = await acreate_client(self._url, self._key)
        return self._client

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
                logger.warning("Supabase Storage client did not close cleanly")
            return

    @staticmethod
    def _split(path: str) -> tuple[str, str]:
        clean = path.lstrip("/")
        bucket, _, rest = clean.partition("/")
        if not bucket or not rest:
            raise ValueError("storage path must be '<bucket>/<object>'")
        return bucket, rest

    async def init(self) -> None:
        try:
            client = await self._get_client()
            buckets = {b.name for b in (await client.storage.list_buckets())}
            for bucket in ("sketches", "garments"):
                if bucket not in buckets:
                    await client.storage.create_bucket(bucket, options={"public": True})
        except Exception as exc:  # noqa: BLE001 - startup must survive a Supabase outage
            logger.warning("Supabase Storage bucket check failed at startup; requests will fail until it is back: %s", str(exc)[:160])
            return
        # Seed missing demo files (best effort: skip if the object exists).
        for path, source_name in SEED_FILES.items():
            source = self._seed_dir / source_name
            if not source.exists():
                continue
            bucket, object_path = self._split(path)
            try:
                await client.storage.from_(bucket).upload(
                    object_path, source.read_bytes(), {"content-type": _content_type(path), "upsert": "false"}
                )
            except Exception as exc:  # noqa: BLE001 - duplicate object is expected on re-run
                logger.debug("Seed upload skipped for %s: %s", path, exc)

    async def put_bytes(self, path: str, data: bytes, content_type: str) -> str:
        client = await self._get_client()
        bucket, object_path = self._split(path)
        await client.storage.from_(bucket).upload(
            object_path, data, {"content-type": content_type, "upsert": "true"}
        )
        return self.public_url(path)

    async def get_bytes(self, path: str) -> bytes:
        client = await self._get_client()
        bucket, object_path = self._split(path)
        return await client.storage.from_(bucket).download(object_path)

    async def delete_bytes(self, path: str) -> None:
        client = await self._get_client()
        bucket, object_path = self._split(path)
        await client.storage.from_(bucket).remove([object_path])

    def public_url(self, path: str) -> str:
        bucket, object_path = self._split(path)
        # Public URL format for public buckets; stable and needs no API call.
        return f"{self._url}/storage/v1/object/public/{bucket}/{quote(object_path)}"
