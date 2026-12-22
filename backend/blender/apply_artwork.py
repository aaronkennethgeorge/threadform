"""Apply generated panel artwork to a UV-mapped template, export GLB + preview.

Run inside Blender:
  blender --background --factory-startup --python blender/apply_artwork.py -- \
      --template assets/templates/tshirt.glb \
      --front /tmp/front.jpg --back /tmp/back.jpg \
      --left-sleeve /tmp/left_sleeve.jpg --right-sleeve /tmp/right_sleeve.jpg \
      --trim /tmp/extra.jpg --primary "#e6ded0" --secondary "#23262b" \
      --name "Echo Tee" --out-glb /tmp/garment.glb --preview /tmp/preview.png \
      --metadata /tmp/metadata.json

Any failure exits with a non-zero code. The pipeline marks the job as failed
when this script fails; a job is never marked completed without a valid GLB.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

import bpy
from mathutils import Vector

PANEL_MATERIALS = {
    "FrontPanel": "front",
    "BackPanel": "back",
    "LeftSleeve": "left_sleeve",
    "RightSleeve": "right_sleeve",
    "Trim": "trim",
}


def srgb_to_linear(channel: float) -> float:
    return channel / 12.92 if channel <= 0.04045 else ((channel + 0.055) / 1.055) ** 2.4


def hex_to_linear_rgba(hex_value: str, fallback: str) -> tuple[float, float, float, float]:
    value = (hex_value or fallback).lstrip("#")
    if len(value) != 6:
        value = fallback.lstrip("#")
    r, g, b = (int(value[i : i + 2], 16) / 255.0 for i in (0, 2, 4))
    return (srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b), 1.0)


def find_bsdf(material: bpy.types.Material):
    if not material.use_nodes:
        material.use_nodes = True
    for node in material.node_tree.nodes:
        if node.type == "BSDF_PRINCIPLED":
            return node
    return None


def apply_texture(material: bpy.types.Material, image_path: Path) -> bool:
    bsdf = find_bsdf(material)
    if bsdf is None:
        return False
    image = bpy.data.images.load(str(image_path), check_existing=True)
    nodes = material.node_tree.nodes
    links = material.node_tree.links
    texture = nodes.new("ShaderNodeTexImage")
    texture.name = f"Artwork {image_path.name}"
    texture.image = image
    texture.interpolation = "Linear"
    links.new(texture.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.78
    bsdf.inputs["Metallic"].default_value = 0.0
    return True


def setup_render(scene, preview_path: Path) -> None:
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = int(os.environ.get("PREVIEW_RENDER_SAMPLES", "24"))
    try:
        scene.cycles.use_denoising = True
    except Exception:  # noqa: BLE001 - denoiser optional
        pass
    scene.render.resolution_x = int(os.environ.get("PREVIEW_RENDER_WIDTH", "720"))
    scene.render.resolution_y = int(os.environ.get("PREVIEW_RENDER_HEIGHT", "900"))
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.film_transparent = False
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.render.filepath = str(preview_path)

    world = bpy.data.worlds.new("PreviewWorld")
    world.use_nodes = True
    background = world.node_tree.nodes.get("Background")
    if background:
        background.inputs["Color"].default_value = (0.014, 0.014, 0.016, 1.0)
        background.inputs["Strength"].default_value = 1.0
    scene.world = world

    # Floor
    bpy.ops.mesh.primitive_circle_add(vertices=64, radius=6.0, fill_type="NGON", location=(0, 0, 0.065))
    floor = bpy.context.active_object
    floor.name = "PreviewFloor"
    floor_mat = bpy.data.materials.new("PreviewFloorMat")
    floor_mat.use_nodes = True
    floor_bsdf = find_bsdf(floor_mat)
    floor_bsdf.inputs["Base Color"].default_value = (0.022, 0.022, 0.024, 1.0)
    floor_bsdf.inputs["Roughness"].default_value = 0.65
    floor.data.materials.append(floor_mat)

    # Camera: three-quarter front view, matching the studio camera direction in glTF space.
    camera_data = bpy.data.cameras.new("PreviewCamera")
    camera_data.lens = 55
    camera = bpy.data.objects.new("PreviewCamera", camera_data)
    scene.collection.objects.link(camera)
    camera.location = (1.45, -3.55, 1.35)
    target = Vector((0.0, 0.0, 0.94))
    direction = target - camera.location
    camera.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.camera = camera

    def add_area(name: str, location, energy: float, size: float, colour) -> None:
        light_data = bpy.data.lights.new(name, type="AREA")
        light_data.energy = energy
        light_data.size = size
        light_data.color = colour
        light = bpy.data.objects.new(name, light_data)
        scene.collection.objects.link(light)
        light.location = location
        light.rotation_euler = (Vector((0.0, 0.0, 1.0)) - light.location).to_track_quat("-Z", "Y").to_euler()

    add_area("KeyLight", (2.6, -3.2, 3.4), 420.0, 3.0, (1.0, 0.96, 0.9))
    add_area("FillLight", (-3.0, -1.8, 2.2), 170.0, 4.0, (0.9, 0.94, 1.0))
    add_area("RimLight", (0.0, 3.0, 2.6), 260.0, 3.0, (1.0, 0.95, 0.88))


def main() -> None:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--template", required=True)
    parser.add_argument("--front", required=True)
    parser.add_argument("--back", required=True)
    parser.add_argument("--left-sleeve", required=True)
    parser.add_argument("--right-sleeve", required=True)
    parser.add_argument("--trim", default=None)
    parser.add_argument("--primary", default="#cfc6b6")
    parser.add_argument("--secondary", default="#23262b")
    parser.add_argument("--name", default="THREADFORM garment")
    parser.add_argument("--out-glb", required=True)
    parser.add_argument("--preview", required=True)
    parser.add_argument("--metadata", required=True)
    parser.add_argument("--skip-render", action="store_true")
    args = parser.parse_args(argv)

    template_path = Path(args.template)
    if not template_path.exists():
        raise FileNotFoundError(f"Template not found: {template_path}")

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(template_path))

    texture_paths = {
        "front": Path(args.front),
        "back": Path(args.back),
        "left_sleeve": Path(args.left_sleeve),
        "right_sleeve": Path(args.right_sleeve),
        "trim": Path(args.trim) if args.trim else None,
    }
    for panel, path in texture_paths.items():
        if path is not None and not path.exists():
            raise FileNotFoundError(f"Artwork missing for {panel}: {path}")

    applied: list[str] = []
    seen: set[str] = set()
    for material in bpy.data.materials:
        if material.name in seen:
            continue
        seen.add(material.name)
        base_name = material.name.split(".")[0]
        if base_name == "BaseFabric":
            bsdf = find_bsdf(material)
            if bsdf is not None:
                bsdf.inputs["Base Color"].default_value = hex_to_linear_rgba(args.primary, "#cfc6b6")
                bsdf.inputs["Roughness"].default_value = 0.86
        elif base_name == "Trim":
            trim_path = texture_paths.get("trim")
            if trim_path is not None and apply_texture(material, trim_path):
                applied.append("trim")
            else:
                bsdf = find_bsdf(material)
                if bsdf is not None:
                    bsdf.inputs["Base Color"].default_value = hex_to_linear_rgba(args.secondary, "#23262b")
        elif base_name in PANEL_MATERIALS:
            panel = PANEL_MATERIALS[base_name]
            path = texture_paths.get(panel)
            if path is not None and apply_texture(material, path):
                applied.append(panel)
        # Materials stay double sided.
        material.use_backface_culling = False

    missing = [name for name in ("front", "back", "left_sleeve", "right_sleeve") if name not in applied]
    if missing:
        raise RuntimeError(f"Artwork was not applied to these materials: {', '.join(missing)}")

    scene = bpy.context.scene
    depsgraph = bpy.context.evaluated_depsgraph_get()
    triangles = 0
    bounds_min = [math.inf, math.inf, math.inf]
    bounds_max = [-math.inf, -math.inf, -math.inf]
    mesh_objects = 0
    for obj in scene.objects:
        if obj.type != "MESH" or obj.name == "PreviewFloor":
            continue
        mesh_objects += 1
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        mesh.calc_loop_triangles()
        triangles += len(mesh.loop_triangles)
        for vertex in mesh.vertices:
            world = obj.matrix_world @ vertex.co
            # Blender (x, y, z) -> glTF (x, z, -y)
            glb = (world.x, world.z, -world.y)
            for i in range(3):
                bounds_min[i] = min(bounds_min[i], glb[i])
                bounds_max[i] = max(bounds_max[i], glb[i])
        evaluated.to_mesh_clear()

    out_glb = Path(args.out_glb)
    out_glb.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(out_glb),
        export_format="GLB",
        use_selection=False,
        export_apply=True,
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_animations=False,
        export_image_format="AUTO",
    )
    if not out_glb.exists() or out_glb.stat().st_size < 1024:
        raise RuntimeError("GLB export produced no usable file")

    preview_path = Path(args.preview)
    preview_path.parent.mkdir(parents=True, exist_ok=True)
    if not args.skip_render:
        setup_render(scene, preview_path)
        bpy.ops.render.render(write_still=True)
        if not preview_path.exists() or preview_path.stat().st_size < 1024:
            raise RuntimeError("Preview render produced no usable image")
        # Remove preview-only helpers before reading stats? GLB was already exported.
    else:
        preview_path = None  # type: ignore[assignment]

    metadata = {
        "template": template_path.stem,
        "name": args.name,
        "triangles": triangles,
        "meshObjects": mesh_objects,
        "materials": sorted({m.split(".")[0] for m in seen}),
        "texturesApplied": sorted(set(applied)),
        "boundsGlb": {
            "min": [round(v, 4) for v in bounds_min],
            "max": [round(v, 4) for v in bounds_max],
        },
        "glbBytes": out_glb.stat().st_size,
        "previewBytes": preview_path.stat().st_size if preview_path else 0,
        "blenderVersion": bpy.app.version_string,
        "generatedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "note": "Template-based 3D preview. Stylised garment mesh with applied artwork textures; not manufacturing-ready.",
    }
    Path(args.metadata).write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    print(f"THREADFORM_ARTWORK_OK {json.dumps({'glbBytes': metadata['glbBytes'], 'triangles': triangles})}")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:  # noqa: BLE001 - ensure non-zero exit for the pipeline
        print(f"THREADFORM_ARTWORK_FAILED: {exc}", file=sys.stderr)
        raise
