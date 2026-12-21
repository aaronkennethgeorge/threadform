"""GLB validation tests for templates and the sample asset."""

from __future__ import annotations

import json
import struct
from pathlib import Path

from app.config import ASSETS_DIR
from app.services.blender import validate_glb_bytes

REQUIRED_MATERIALS = {"BaseFabric", "Trim", "FrontPanel", "BackPanel", "LeftSleeve", "RightSleeve"}


def read_glb_json(data: bytes) -> dict:
    chunk_length, chunk_type = struct.unpack_from("<II", data, 12)
    assert chunk_type == 0x4E4F534A
    return json.loads(data[20 : 20 + chunk_length].decode("utf-8"))


def test_templates_are_valid_glb_with_panel_materials():
    templates_dir = ASSETS_DIR / "templates"
    for name in ("tshirt", "hoodie", "jacket"):
        path = templates_dir / f"{name}.glb"
        assert path.exists(), f"missing template {path}"
        data = path.read_bytes()
        info = validate_glb_bytes(data)
        assert info["meshes"] >= 3
        assert info["hasTextures"] is False
        document = read_glb_json(data)
        materials = {m["name"] for m in document["materials"]}
        assert {"FrontPanel", "BackPanel", "LeftSleeve", "RightSleeve", "Trim"} <= materials
        primitives = [p for mesh in document["meshes"] for p in mesh["primitives"]]
        assert all("TEXCOORD_0" in p["attributes"] for p in primitives)
        assert all("NORMAL" in p["attributes"] for p in primitives)
        # glTF Y-up world bounds: the viewer shifts models down by 0.94, so the
        # garment must sit near the sample asset's height range.
        min_y = float("inf")
        max_y = float("-inf")
        accessors = document["accessors"]
        for node in document["nodes"]:
            if "mesh" not in node:
                continue
            offset_y = (node.get("translation") or [0, 0, 0])[1]
            for primitive in document["meshes"][node["mesh"]]["primitives"]:
                acc = accessors[primitive["attributes"]["POSITION"]]
                min_y = min(min_y, acc["min"][1] + offset_y)
                max_y = max(max_y, acc["max"][1] + offset_y)
        assert 0.0 <= min_y <= 0.3
        assert 1.5 <= max_y <= 2.1


def test_sample_garment_glb_is_valid():
    data = (ASSETS_DIR / "seed" / "sample-garment.glb").read_bytes()
    info = validate_glb_bytes(data)
    assert info["meshes"] == 2 and info["materials"] == 2


def test_validate_glb_rejects_broken_files():
    good = (ASSETS_DIR / "templates" / "tshirt.glb").read_bytes()
    for bad in (b"", b"not a glb file at all", good[:40], good[:-10], b"glTF" + b"\x00" * 30):
        try:
            validate_glb_bytes(bad)
        except ValueError:
            pass
        else:
            raise AssertionError("broken GLB was accepted")

    # A GLB with a mesh but no materials is rejected.
    document = read_glb_json(good)
    document.pop("materials", None)
    json_chunk = json.dumps(document).encode("utf-8")
    json_chunk += b" " * ((4 - len(json_chunk) % 4) % 4)
    header = struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(json_chunk))
    fake = header + struct.pack("<II", len(json_chunk), 0x4E4F534A) + json_chunk
    try:
        validate_glb_bytes(fake)
    except ValueError as exc:
        assert "materials" in str(exc)
    else:
        raise AssertionError("GLB without materials was accepted")
