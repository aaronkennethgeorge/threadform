"""Turn internal repository rows into the public API shapes in lib/types.ts."""

from __future__ import annotations

from typing import Any

SKETCH_PUBLIC_FIELDS = (
    "id",
    "title",
    "description",
    "imageUrl",
    "category",
    "contributorId",
    "contributorName",
    "createdAt",
    "tags",
    "likes",
)

GARMENT_PUBLIC_FIELDS = (
    "id",
    "name",
    "category",
    "style",
    "conceptImageUrl",
    "previewImageUrl",
    "modelUrl",
    "modelIsSample",
    "generationMode",
    "artworkMode",
    "designDescription",
    "subtitle",
    "year",
    "status",
    "palette",
    "defaultColourId",
    "materials",
    "contributingSketchIds",
    "tags",
    "template",
    "artwork",
    "blueprint",
)

JOB_PUBLIC_FIELDS = (
    "id",
    "type",
    "status",
    "stage",
    "progress",
    "inputSketchIds",
    "prompt",
    "garmentId",
    "message",
    "error",
    "mode",
    "artworkMode",
    "artworkFallbackReason",
    "analyses",
    "blueprint",
    "estimatedCostUsd",
    "createdAt",
    "updatedAt",
    "startedAt",
    "completedAt",
)


def contributor_public(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row.get("name") or "Guest contributor",
        "handle": row.get("handle") or "",
        "location": row.get("location"),
        "discipline": row.get("discipline"),
        "bio": row.get("bio"),
        "sketchCount": int(row.get("sketchCount") or 0),
    }


def sketch_public(row: dict[str, Any]) -> dict[str, Any]:
    return {key: row.get(key) for key in SKETCH_PUBLIC_FIELDS if key in row}


def garment_public(row: dict[str, Any]) -> dict[str, Any]:
    out = {key: row.get(key) for key in GARMENT_PUBLIC_FIELDS if key in row}
    out.setdefault("generationMode", "sample" if row.get("modelIsSample") else "ai")
    out.setdefault(
        "artworkMode",
        "sample" if out.get("generationMode") == "sample" else ("mock" if out.get("generationMode") == "mock" else "ai"),
    )
    out.setdefault("modelIsSample", False)
    out.setdefault("defaultColourId", (out.get("palette") or [{}])[0].get("id", "primary"))
    out.setdefault("year", "")
    out.setdefault("status", "concept")
    out.setdefault("tags", [])
    out.setdefault("contributingSketchIds", [])
    out.setdefault("materials", [])
    out.setdefault("palette", [])
    return out


def job_public(row: dict[str, Any]) -> dict[str, Any]:
    return {key: row.get(key) for key in JOB_PUBLIC_FIELDS if key in row}
