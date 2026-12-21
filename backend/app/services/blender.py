"""Blender Python API integration and GLB validation."""

from __future__ import annotations

import asyncio
import json
import logging
import struct
from pathlib import Path
from typing import Any

from app.config import BLENDER_SCRIPTS_DIR, Settings

logger = logging.getLogger("threadform.blender")

GLB_MAGIC = 0x46546C67
GLB_JSON_CHUNK = 0x4E4F534A


class BlenderError(Exception):
    """Blender could not build or export the garment."""


def validate_glb_bytes(data: bytes) -> dict[str, Any]:
    """Structural GLB check: header, JSON chunk, meshes, materials, embedded images."""
    if len(data) < 20:
        raise ValueError("GLB file is too small")
    magic, version, total_length = struct.unpack_from("<III", data, 0)
    if magic != GLB_MAGIC:
        raise ValueError("Not a GLB file (bad magic)")
    if version != 2:
        raise ValueError(f"Unsupported glTF version {version}")
    if total_length != len(data):
        raise ValueError(f"GLB length mismatch: header says {total_length}, file is {len(data)}")
    chunk_length, chunk_type = struct.unpack_from("<II", data, 12)
    if chunk_type != GLB_JSON_CHUNK:
        raise ValueError("First GLB chunk is not JSON")
    try:
        document = json.loads(data[20 : 20 + chunk_length].decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ValueError("GLB JSON chunk is invalid") from exc

    if str((document.get("asset") or {}).get("version")) != "2.0":
        raise ValueError("glTF asset.version is not 2.0")
    meshes = document.get("meshes") or []
    if not meshes:
        raise ValueError("GLB contains no meshes")
    accessors = document.get("accessors") or []
    primitives = [primitive for mesh in meshes for primitive in (mesh.get("primitives") or [])]
    if not primitives:
        raise ValueError("GLB meshes have no primitives")
    for primitive in primitives:
        attributes = primitive.get("attributes") or {}
        if "POSITION" not in attributes:
            raise ValueError("GLB primitive is missing POSITION data")
        position_accessor = accessors[attributes["POSITION"]] if attributes["POSITION"] < len(accessors) else None
        if not position_accessor or not position_accessor.get("count"):
            raise ValueError("GLB primitive has no vertices")
    if not document.get("materials"):
        raise ValueError("GLB contains no materials")
    images = document.get("images") or []
    textures = document.get("textures") or []
    material_with_texture = any(
        ((material.get("pbrMetallicRoughness") or {}).get("baseColorTexture") is not None)
        for material in document.get("materials") or []
    )
    return {
        "meshes": len(meshes),
        "primitives": len(primitives),
        "materials": len(document.get("materials") or []),
        "images": len(images),
        "textures": len(textures),
        "hasTextures": material_with_texture,
        "bytes": len(data),
    }


def _tail(text: str, limit: int = 500) -> str:
    lines = [line.strip() for line in text.strip().splitlines() if line.strip()]
    return " | ".join(lines[-6:])[:limit]


async def run_blender_artwork(
    settings: Settings,
    *,
    template: Path,
    panels: dict[str, Path],
    primary_hex: str,
    secondary_hex: str,
    name: str,
    work_dir: Path,
) -> dict[str, Any]:
    """Run blender/blender/apply_artwork.py and return the parsed metadata + outputs."""
    script = BLENDER_SCRIPTS_DIR / "apply_artwork.py"
    if not script.exists():
        raise BlenderError(f"Blender script missing: {script}")
    for key in ("front", "back", "left_sleeve", "right_sleeve"):
        if key not in panels or not panels[key].exists():
            raise BlenderError(f"Artwork for the {key} panel is missing")
    if not template.exists():
        raise BlenderError(f"3D template missing: {template.name}")

    out_glb = work_dir / "garment.glb"
    preview = work_dir / "preview.png"
    metadata_path = work_dir / "metadata.json"
    command = [
        settings.blender_bin,
        "--background",
        "--factory-startup",
        "--python-exit-code",
        "1",
        "--python",
        str(script),
        "--",
        "--template",
        str(template),
        "--front",
        str(panels["front"]),
        "--back",
        str(panels["back"]),
        "--left-sleeve",
        str(panels["left_sleeve"]),
        "--right-sleeve",
        str(panels["right_sleeve"]),
        "--primary",
        primary_hex,
        "--secondary",
        secondary_hex,
        "--name",
        name,
        "--out-glb",
        str(out_glb),
        "--preview",
        str(preview),
        "--metadata",
        str(metadata_path),
    ]
    if panels.get("extra"):
        command += ["--trim", str(panels["extra"])]

    try:
        process = await asyncio.create_subprocess_exec(
            *command,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
    except FileNotFoundError as exc:
        raise BlenderError(
            f"Blender executable '{settings.blender_bin}' was not found. Install Blender 4.x or set BLENDER_BIN."
        ) from exc

    try:
        stdout, stderr = await asyncio.wait_for(process.communicate(), timeout=settings.blender_timeout_seconds)
    except asyncio.TimeoutError as exc:
        process.kill()
        await process.wait()
        raise BlenderError(f"Blender timed out after {settings.blender_timeout_seconds} seconds") from exc

    stdout_text = stdout.decode("utf-8", errors="replace")
    stderr_text = stderr.decode("utf-8", errors="replace")
    if process.returncode != 0:
        detail = _tail(stderr_text) or _tail(stdout_text) or "no output"
        logger.error("Blender failed (exit %s): %s", process.returncode, detail)
        raise BlenderError(f"Blender exited with code {process.returncode}: {detail}")

    if not out_glb.exists():
        raise BlenderError("Blender did not write a GLB file")
    if not preview.exists() or preview.stat().st_size < 1024:
        raise BlenderError("Blender did not write a preview image")

    glb_bytes = out_glb.read_bytes()
    try:
        glb_info = validate_glb_bytes(glb_bytes)
    except ValueError as exc:
        raise BlenderError(f"Exported GLB failed validation: {exc}") from exc
    if glb_info["images"] < 1 or not glb_info["hasTextures"]:
        raise BlenderError("Exported GLB has no applied artwork textures")

    try:
        metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise BlenderError("Blender did not write valid metadata") from exc

    metadata["glb"] = str(out_glb)
    metadata["preview"] = str(preview)
    metadata["glbValidation"] = glb_info
    return metadata
