"""Local SQLite repository. Used in mock mode and for tests; no Supabase needed."""

from __future__ import annotations

import json
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from app.repositories.base import ACTIVE_JOB_STATUSES, filter_and_paginate_sketches
from app.seed_data import CONTRIBUTORS, GARMENTS, SKETCHES


def _now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


class LocalRepository:
    backend_name = "local-sqlite"

    def __init__(self, db_path: Path, url_for: Callable[[str], str]) -> None:
        self._db_path = db_path
        self._url_for = url_for
        self._lock = threading.Lock()

    # ----------------------------------------------------------- internals
    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self._db_path)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    async def init(self) -> None:
        self._db_path.parent.mkdir(parents=True, exist_ok=True)
        with self._lock, self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS contributors (
                    id TEXT PRIMARY KEY, created_at TEXT NOT NULL, data TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS sketches (
                    id TEXT PRIMARY KEY, category TEXT NOT NULL, contributor_id TEXT NOT NULL,
                    owner_key TEXT NOT NULL, created_at TEXT NOT NULL, data TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS garments (
                    id TEXT PRIMARY KEY, created_at TEXT NOT NULL, data TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS jobs (
                    id TEXT PRIMARY KEY, status TEXT NOT NULL, actor_key TEXT NOT NULL,
                    idempotency_key TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
                    data TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS job_sketches (
                    job_id TEXT NOT NULL, sketch_id TEXT NOT NULL, position INTEGER NOT NULL,
                    PRIMARY KEY (job_id, sketch_id)
                );
                CREATE TABLE IF NOT EXISTS votes (
                    sketch_id TEXT NOT NULL, voter_key TEXT NOT NULL, created_at TEXT NOT NULL,
                    PRIMARY KEY (sketch_id, voter_key)
                );
                CREATE TABLE IF NOT EXISTS usage_log (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT, data TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS collaboration_sessions (
                    code TEXT PRIMARY KEY, owner_key TEXT NOT NULL, created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL, data TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_jobs_actor ON jobs(actor_key, created_at);
                CREATE INDEX IF NOT EXISTS idx_sketches_owner ON sketches(owner_key, created_at);
                """
            )
            seeded = conn.execute("SELECT value FROM meta WHERE key = 'seeded'").fetchone()
            if seeded is None:
                self._seed(conn)
                conn.execute("INSERT INTO meta(key, value) VALUES ('seeded', '1')")

    def _seed(self, conn: sqlite3.Connection) -> None:
        for contributor in CONTRIBUTORS:
            conn.execute(
                "INSERT OR IGNORE INTO contributors(id, created_at, data) VALUES (?, ?, ?)",
                (contributor["id"], contributor["createdAt"], json.dumps(contributor)),
            )
        for sketch in SKETCHES:
            row = dict(sketch)
            row["imageUrl"] = self._url_for(row["imagePath"])
            conn.execute(
                "INSERT OR IGNORE INTO sketches(id, category, contributor_id, owner_key, created_at, data) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (row["id"], row["category"], row["contributorId"], row["ownerKey"], row["createdAt"], json.dumps(row)),
            )
        for garment in GARMENTS:
            row = dict(garment)
            row["conceptImageUrl"] = self._url_for(row["conceptImageUrlPath"])
            row["modelUrl"] = self._url_for(row["modelPath"])
            conn.execute(
                "INSERT OR IGNORE INTO garments(id, created_at, data) VALUES (?, ?, ?)",
                (row["id"], row["createdAt"], json.dumps(row)),
            )

    @staticmethod
    def _loads(raw: str) -> dict[str, Any]:
        return json.loads(raw)

    def _vote_count(self, conn: sqlite3.Connection, sketch_id: str) -> int:
        row = conn.execute("SELECT COUNT(*) AS n FROM votes WHERE sketch_id = ?", (sketch_id,)).fetchone()
        return int(row["n"]) if row else 0

    def _sketch_out(self, conn: sqlite3.Connection, data: dict[str, Any]) -> dict[str, Any]:
        row = dict(data)
        row.setdefault("likes", 0)
        row["likes"] = int(row.get("baseLikes", 0)) + self._vote_count(conn, row["id"])
        row["imageUrl"] = self._url_for(row["imagePath"]) if row.get("imagePath") else row.get("imageUrl", "")
        return row

    # ----------------------------------------------------------- profiles
    async def ensure_profile(
        self,
        *,
        user_id: str | None,
        guest_key: str | None,
        display_name: str,
        handle: str | None = None,
    ) -> dict[str, Any]:
        with self._lock, self._connect() as conn:
            if user_id:
                found = conn.execute("SELECT data FROM contributors WHERE id = ?", (user_id,)).fetchone()
                if found:
                    return self._loads(found["data"])
                profile_id = user_id
            else:
                found = conn.execute(
                    "SELECT data FROM contributors WHERE json_extract(data, '$.guestKey') = ?", (guest_key,)
                ).fetchone()
                if found:
                    row = self._loads(found["data"])
                    name = display_name.strip() or row.get("name", "Guest contributor")
                    row["name"] = name
                    conn.execute("UPDATE contributors SET data = ? WHERE id = ?", (json.dumps(row), row["id"]))
                    return row
                profile_id = str(uuid.uuid4())

            clean_name = " ".join(display_name.split())[:60] or "Guest contributor"
            row = {
                "id": profile_id,
                "name": clean_name,
                "handle": handle or f"@guest-{profile_id[:6]}",
                "location": None,
                "discipline": "Community contributor",
                "bio": None,
                "avatarUrl": None,
                "role": "contributor",
                "userId": user_id,
                "guestKey": guest_key,
                "createdAt": _now(),
            }
            conn.execute(
                "INSERT INTO contributors(id, created_at, data) VALUES (?, ?, ?)",
                (row["id"], row["createdAt"], json.dumps(row)),
            )
            return row

    async def get_contributor(self, contributor_id: str) -> dict[str, Any] | None:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT data FROM contributors WHERE id = ?", (contributor_id,)).fetchone()
            return self._loads(row["data"]) if row else None

    async def list_contributors(self) -> list[dict[str, Any]]:
        with self._lock, self._connect() as conn:
            rows = conn.execute("SELECT data FROM contributors ORDER BY created_at ASC").fetchall()
            counts = {
                r["contributor_id"]: int(r["n"])
                for r in conn.execute("SELECT contributor_id, COUNT(*) AS n FROM sketches GROUP BY contributor_id")
            }
        out = []
        for row in rows:
            data = self._loads(row["data"])
            data["sketchCount"] = counts.get(data["id"], 0)
            out.append(data)
        return out

    # ----------------------------------------------------------- sketches
    async def list_sketches(
        self,
        *,
        category: str | None = None,
        query: str | None = None,
        limit: int | None = None,
        offset: int = 0,
    ) -> list[dict[str, Any]]:
        with self._lock, self._connect() as conn:
            if category:
                rows = conn.execute("SELECT data FROM sketches WHERE category = ?", (category,)).fetchall()
            else:
                rows = conn.execute("SELECT data FROM sketches").fetchall()
            items = [self._sketch_out(conn, self._loads(r["data"])) for r in rows]
        return filter_and_paginate_sketches(items, category=category, query=query, limit=limit, offset=offset)

    async def get_sketch(self, sketch_id: str) -> dict[str, Any] | None:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT data FROM sketches WHERE id = ?", (sketch_id,)).fetchone()
            return self._sketch_out(conn, self._loads(row["data"])) if row else None

    async def get_sketches_by_ids(self, sketch_ids: list[str]) -> list[dict[str, Any]]:
        if not sketch_ids:
            return []
        with self._lock, self._connect() as conn:
            placeholders = ",".join("?" for _ in sketch_ids)
            rows = conn.execute(
                f"SELECT data FROM sketches WHERE id IN ({placeholders})", tuple(sketch_ids)
            ).fetchall()
            found: dict[str, dict[str, Any]] = {}
            for row in rows:
                data = self._loads(row["data"])
                found[data["id"]] = self._sketch_out(conn, data)
        return [found[i] for i in sketch_ids if i in found]

    async def create_sketch(self, sketch: dict[str, Any]) -> dict[str, Any]:
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO sketches(id, category, contributor_id, owner_key, created_at, data) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (
                    sketch["id"],
                    sketch["category"],
                    sketch["contributorId"],
                    sketch["ownerKey"],
                    sketch["createdAt"],
                    json.dumps(sketch),
                ),
            )
            return self._sketch_out(conn, sketch)

    async def update_sketch(self, sketch_id: str, fields: dict[str, Any]) -> dict[str, Any]:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT data FROM sketches WHERE id = ?", (sketch_id,)).fetchone()
            if row is None:
                raise KeyError(sketch_id)
            data = self._loads(row["data"])
            data.update(fields)
            conn.execute("UPDATE sketches SET data = ? WHERE id = ?", (json.dumps(data), sketch_id))
            return self._sketch_out(conn, data)

    async def count_sketches_since(self, owner_key: str, since_iso: str) -> int:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT COUNT(*) AS n FROM sketches WHERE owner_key = ? AND created_at >= ?",
                (owner_key, since_iso),
            ).fetchone()
            return int(row["n"]) if row else 0

    # --------------------------------------------------------------- jobs
    async def create_job(self, job: dict[str, Any]) -> dict[str, Any]:
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO jobs(id, status, actor_key, idempotency_key, created_at, updated_at, data) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                (
                    job["id"],
                    job["status"],
                    job["actorKey"],
                    job.get("idempotencyKey"),
                    job["createdAt"],
                    job["updatedAt"],
                    json.dumps(job),
                ),
            )
            for position, sketch_id in enumerate(job.get("inputSketchIds", [])):
                conn.execute(
                    "INSERT OR IGNORE INTO job_sketches(job_id, sketch_id, position) VALUES (?, ?, ?)",
                    (job["id"], sketch_id, position),
                )
            return job

    async def get_job(self, job_id: str) -> dict[str, Any] | None:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT data FROM jobs WHERE id = ?", (job_id,)).fetchone()
            return self._loads(row["data"]) if row else None

    async def update_job(self, job_id: str, fields: dict[str, Any]) -> dict[str, Any]:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT data FROM jobs WHERE id = ?", (job_id,)).fetchone()
            if row is None:
                raise KeyError(job_id)
            data = self._loads(row["data"])
            data.update(fields)
            data["updatedAt"] = fields.get("updatedAt") or _now()
            conn.execute(
                "UPDATE jobs SET data = ?, status = ?, updated_at = ? WHERE id = ?",
                (json.dumps(data), data["status"], data["updatedAt"], job_id),
            )
            return data

    async def find_job_by_key(self, idempotency_key: str) -> dict[str, Any] | None:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT data FROM jobs WHERE idempotency_key = ? ORDER BY created_at DESC LIMIT 1",
                (idempotency_key,),
            ).fetchone()
            return self._loads(row["data"]) if row else None

    async def list_jobs_for_actor(self, actor_key: str, *, statuses: list[str] | None = None) -> list[dict[str, Any]]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT data FROM jobs WHERE actor_key = ? ORDER BY created_at DESC", (actor_key,)
            ).fetchall()
        items = [self._loads(r["data"]) for r in rows]
        if statuses:
            items = [job for job in items if job.get("status") in statuses]
        return items

    async def count_jobs_since(self, actor_key: str, since_iso: str, *, job_type: str | None = None) -> int:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT data FROM jobs WHERE actor_key = ? AND created_at >= ?", (actor_key, since_iso)
            ).fetchall()
        items = [self._loads(row["data"]) for row in rows]
        if job_type:
            items = [job for job in items if job.get("type") == job_type]
        return len(items)

    def active_statuses(self) -> tuple[str, ...]:
        return ACTIVE_JOB_STATUSES

    # ----------------------------------------------------------- garments
    async def list_garments(self) -> list[dict[str, Any]]:
        with self._lock, self._connect() as conn:
            rows = conn.execute("SELECT data FROM garments ORDER BY created_at DESC").fetchall()
        return [self._loads(r["data"]) for r in rows]

    async def get_garment(self, garment_id: str) -> dict[str, Any] | None:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT data FROM garments WHERE id = ?", (garment_id,)).fetchone()
            return self._loads(row["data"]) if row else None

    async def create_garment(self, garment: dict[str, Any], contributors: list[dict[str, Any]]) -> dict[str, Any]:
        row = dict(garment)
        row["contributors"] = contributors
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO garments(id, created_at, data) VALUES (?, ?, ?)",
                (row["id"], row["createdAt"], json.dumps(row)),
            )
        return row

    # ------------------------------------------------------- sessions
    async def create_session(self, session: dict[str, Any]) -> dict[str, Any]:
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO collaboration_sessions(code, owner_key, created_at, updated_at, data) "
                "VALUES (?, ?, ?, ?, ?)",
                (
                    session["code"],
                    session["ownerKey"],
                    session["createdAt"],
                    session["updatedAt"],
                    json.dumps(session),
                ),
            )
            return session

    async def get_session_by_code(self, code: str) -> dict[str, Any] | None:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT data FROM collaboration_sessions WHERE code = ?", (code.upper(),)
            ).fetchone()
            return self._loads(row["data"]) if row else None

    async def update_session(self, code: str, fields: dict[str, Any]) -> dict[str, Any]:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT data FROM collaboration_sessions WHERE code = ?", (code.upper(),)
            ).fetchone()
            if row is None:
                raise KeyError(code)
            data = self._loads(row["data"])
            data.update(fields)
            data["updatedAt"] = fields.get("updatedAt") or _now()
            conn.execute(
                "UPDATE collaboration_sessions SET data = ?, updated_at = ? WHERE code = ?",
                (json.dumps(data), data["updatedAt"], data["code"]),
            )
            return data

    async def list_sessions(self, *, limit: int = 500) -> list[dict[str, Any]]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT data FROM collaboration_sessions ORDER BY updated_at DESC LIMIT ?",
                (max(1, min(limit, 2000)),),
            ).fetchall()
        return [self._loads(row["data"]) for row in rows]

    # -------------------------------------------------------------- votes
    async def list_liked_sketch_ids(self, voter_key: str) -> list[str]:
        with self._lock, self._connect() as conn:
            rows = conn.execute("SELECT sketch_id FROM votes WHERE voter_key = ?", (voter_key,)).fetchall()
        return [r["sketch_id"] for r in rows]

    async def toggle_vote(self, sketch_id: str, voter_key: str) -> tuple[bool, int]:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT data FROM sketches WHERE id = ?", (sketch_id,)).fetchone()
            if row is None:
                raise KeyError(sketch_id)
            existing = conn.execute(
                "SELECT 1 FROM votes WHERE sketch_id = ? AND voter_key = ?", (sketch_id, voter_key)
            ).fetchone()
            if existing:
                conn.execute("DELETE FROM votes WHERE sketch_id = ? AND voter_key = ?", (sketch_id, voter_key))
                liked = False
            else:
                conn.execute(
                    "INSERT INTO votes(sketch_id, voter_key, created_at) VALUES (?, ?, ?)",
                    (sketch_id, voter_key, _now()),
                )
                liked = True
            base_likes = int(self._loads(row["data"]).get("baseLikes", 0))
            return liked, base_likes + self._vote_count(conn, sketch_id)

    # -------------------------------------------------------------- usage
    async def add_usage(self, usage: dict[str, Any]) -> None:
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO usage_log(job_id, data) VALUES (?, ?)",
                (usage.get("jobId"), json.dumps(usage)),
            )

    async def list_usage(self, job_id: str) -> list[dict[str, Any]]:
        with self._lock, self._connect() as conn:
            rows = conn.execute("SELECT data FROM usage_log WHERE job_id = ? ORDER BY id ASC", (job_id,)).fetchall()
        return [self._loads(r["data"]) for r in rows]
