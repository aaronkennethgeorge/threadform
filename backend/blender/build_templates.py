"""Build the prepared UV-mapped garment templates (tshirt, hoodie, jacket).

Run inside Blender:
  blender --background --factory-startup --python blender/build_templates.py -- --out-dir assets/templates

The templates are simple, original stylised garment meshes with material regions:
  FrontPanel, BackPanel, LeftSleeve, RightSleeve (image textures applied later),
  BaseFabric (hood / base colour tinted with the palette), Trim (bands, zipper, cuffs).
They are intentionally NOT photoreal and NOT manufacturing patterns.
Coordinate convention (Blender Z-up, front = -Y): exported to glTF Y-up where the
existing viewer shifts the model down by 0.94 units, so the garment spans
about y = -0.86 .. +0.88 in the studio, matching the sample asset's framing.
"""

from __future__ import annotations

import argparse
import math
import sys
from pathlib import Path

import bpy

GLTF_MATERIAL_NAMES = ["BaseFabric", "Trim", "FrontPanel", "BackPanel", "LeftSleeve", "RightSleeve"]
HEM_Z = 0.10


def srgb_to_linear(channel: float) -> float:
    return channel / 12.92 if channel <= 0.04045 else ((channel + 0.055) / 1.055) ** 2.4


def hex_to_linear_rgba(hex_value: str) -> tuple[float, float, float, float]:
    value = hex_value.lstrip("#")
    r, g, b = (int(value[i : i + 2], 16) / 255.0 for i in (0, 2, 4))
    return (srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b), 1.0)


def make_material(name: str, base_hex: str, roughness: float = 0.8) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hex_to_linear_rgba(base_hex)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.0
    mat.use_backface_culling = False
    return mat


def profile_value(profile: list[tuple[float, float, float]], t: float) -> tuple[float, float]:
    if t <= profile[0][0]:
        return profile[0][1], profile[0][2]
    for (t0, rx0, rz0), (t1, rx1, rz1) in zip(profile, profile[1:]):
        if t0 <= t <= t1:
            k = (t - t0) / (t1 - t0 or 1)
            k = k * k * (3 - 2 * k)
            return rx0 + (rx1 - rx0) * k, rz0 + (rz1 - rz0) * k
    return profile[-1][1], profile[-1][2]


class MeshBuilder:
    """Collects vertices with per-vertex UVs and quad faces, then builds one mesh."""

    def __init__(self) -> None:
        self.vertices: list[tuple[float, float, float]] = []
        self.uvs: list[tuple[float, float]] = []
        self.faces: list[tuple[int, int, int, int]] = []

    def add_grid(self, rows: int, cols: int, point_fn, uv_fn, outward_fn=None) -> None:
        base = len(self.vertices)
        for i in range(rows):
            t = i / (rows - 1)
            for j in range(cols):
                s = j / (cols - 1)
                co = point_fn(t, s)
                self.vertices.append(co)
                self.uvs.append(uv_fn(t, s, co))
        for i in range(rows - 1):
            for j in range(cols - 1):
                a = base + i * cols + j
                b = base + i * cols + j + 1
                c = base + (i + 1) * cols + j
                d = base + (i + 1) * cols + j + 1
                # Proper quad order (no bow-tie), then orient the face outward.
                face = (a, b, d, c)
                if outward_fn is not None:
                    p0, p1, p2 = self.vertices[a], self.vertices[b], self.vertices[d]
                    e1 = (p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2])
                    e2 = (p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2])
                    nx = e1[1] * e2[2] - e1[2] * e2[1]
                    ny = e1[2] * e2[0] - e1[0] * e2[2]
                    nz = e1[0] * e2[1] - e1[1] * e2[0]
                    mid = tuple((self.vertices[v][k] for v in face) for k in range(1))
                    mx = sum(self.vertices[v][0] for v in face) / 4
                    my = sum(self.vertices[v][1] for v in face) / 4
                    mz = sum(self.vertices[v][2] for v in face) / 4
                    ox, oy, oz = outward_fn(mx, my, mz)
                    if nx * ox + ny * oy + nz * oz < 0:
                        face = (a, c, d, b)
                self.faces.append(face)

    def to_object(self, name: str, material: bpy.types.Material, collection) -> bpy.types.Object:
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.vertices, [], self.faces)
        mesh.update(calc_edges=True)
        uv_layer = mesh.uv_layers.new(name="UVMap")
        for polygon in mesh.polygons:
            for loop_index in polygon.loop_indices:
                vertex_index = mesh.loops[loop_index].vertex_index
                uv_layer.data[loop_index].uv = self.uvs[vertex_index]
            polygon.use_smooth = True
        mesh.materials.append(material)
        obj = bpy.data.objects.new(name, mesh)
        collection.objects.link(obj)
        return obj


def build_torso(collection, mats, template: str, neck_z: float) -> None:
    if template == "hoodie":
        profile = [
            (0.0, 0.47, 0.27),
            (0.35, 0.46, 0.27),
            (0.70, 0.47, 0.27),
            (0.88, 0.50, 0.26),
            (0.96, 0.35, 0.20),
            (1.0, 0.20, 0.15),
        ]
    elif template == "jacket":
        profile = [
            (0.0, 0.45, 0.26),
            (0.35, 0.44, 0.26),
            (0.70, 0.46, 0.26),
            (0.88, 0.50, 0.25),
            (0.96, 0.34, 0.20),
            (1.0, 0.19, 0.15),
        ]
    else:
        profile = [
            (0.0, 0.45, 0.26),
            (0.40, 0.44, 0.26),
            (0.72, 0.45, 0.26),
            (0.88, 0.49, 0.25),
            (0.96, 0.33, 0.20),
            (1.0, 0.19, 0.15),
        ]

    def torso_point(t: float, theta: float, back: bool) -> tuple[float, float, float]:
        rx, rz = profile_value(profile, t)
        x = rx * math.cos(theta)
        y = (-1 if not back else 1) * rz * math.sin(theta)
        z = HEM_Z + t * (neck_z - HEM_Z)
        return (x, y, z)

    rows, cols = 14, 21

    def radial(x: float, y: float, _z: float) -> tuple[float, float, float]:
        return (x, y, 0.0)

    front = MeshBuilder()
    front.add_grid(
        rows,
        cols,
        lambda t, s: torso_point(t, s * math.pi, back=False),
        lambda t, s, _co: (1.0 - s, t),  # u left->right as seen from the front
        radial,
    )
    back = MeshBuilder()
    back.add_grid(
        rows,
        cols,
        lambda t, s: torso_point(t, s * math.pi, back=True),
        lambda t, s, _co: (s, t),  # u left->right as seen from behind
        radial,
    )
    front.to_object("TorsoFront", mats["FrontPanel"], collection)
    back.to_object("TorsoBack", mats["BackPanel"], collection)


def build_sleeves(collection, mats, template: str) -> None:
    shoulder_z = 1.50
    if template == "tshirt":
        cuff_x, cuff_z = 0.82, 1.12
    elif template == "hoodie":
        cuff_x, cuff_z = 0.93, 0.92
    else:
        cuff_x, cuff_z = 0.95, 0.84

    for side, material_name in ((-1, "LeftSleeve"), (1, "RightSleeve")):
        start = (side * 0.40, 0.0, shoulder_z)
        end = (side * cuff_x, 0.0, cuff_z)
        axis = (end[0] - start[0], end[1] - start[1], end[2] - start[2])
        length = math.sqrt(sum(c * c for c in axis))
        ax = tuple(c / length for c in axis)
        # e1 points front/back, e2 is perpendicular in the vertical plane.
        e1 = (0.0, 1.0, 0.0)
        e2 = (ax[1] * e1[2] - ax[2] * e1[1], ax[2] * e1[0] - ax[0] * e1[2], ax[0] * e1[1] - ax[1] * e1[0])
        e2_len = math.sqrt(sum(c * c for c in e2)) or 1.0
        e2 = tuple(c / e2_len for c in e2)

        def sleeve_point(t: float, s: float) -> tuple[float, float, float]:
            radius = 0.215 + (0.145 - 0.215) * t
            phi = s * math.tau
            cx = start[0] + axis[0] * t
            cy = start[1] + axis[1] * t
            cz = start[2] + axis[2] * t
            return (
                cx + radius * (math.cos(phi) * e1[0] + math.sin(phi) * e2[0]),
                cy + radius * (math.cos(phi) * e1[1] + math.sin(phi) * e2[1]),
                cz + radius * (math.cos(phi) * e1[2] + math.sin(phi) * e2[2]),
            )

        def sleeve_outward(x: float, y: float, z: float) -> tuple[float, float, float]:
            # Radial direction away from the nearest point on the sleeve axis.
            t = max(0.0, min(1.0, ((x - start[0]) * ax[0] + (y - start[1]) * ax[1] + (z - start[2]) * ax[2]) / length))
            cx = start[0] + axis[0] * t
            cy = start[1] + axis[1] * t
            cz = start[2] + axis[2] * t
            return (x - cx, y - cy, z - cz)

        sleeve = MeshBuilder()
        sleeve.add_grid(9, 25, sleeve_point, lambda t, s, _co: (s, t), sleeve_outward)
        sleeve.to_object(f"Sleeve{side}", mats[material_name], collection)

        # Ribbed cuff band in Trim.
        cuff = MeshBuilder()

        def cuff_point(t: float, s: float) -> tuple[float, float, float]:
            tt = 0.86 + 0.14 * t
            radius = (0.215 + (0.145 - 0.215) * tt) + 0.012
            phi = s * math.tau
            cx = start[0] + axis[0] * tt
            cy = start[1] + axis[1] * tt
            cz = start[2] + axis[2] * tt
            return (
                cx + radius * (math.cos(phi) * e1[0] + math.sin(phi) * e2[0]),
                cy + radius * (math.cos(phi) * e1[1] + math.sin(phi) * e2[1]),
                cz + radius * (math.cos(phi) * e1[2] + math.sin(phi) * e2[2]),
            )

        cuff.add_grid(3, 25, cuff_point, lambda t, s, _co: (s * 3.0, t * 0.35), sleeve_outward)
        cuff.to_object(f"Cuff{side}", mats["Trim"], collection)


def build_bands(collection, mats, template: str, neck_z: float) -> None:
    # Collar band around the neck opening.
    collar = MeshBuilder()

    def collar_point(t: float, s: float) -> tuple[float, float, float]:
        theta = s * math.tau
        rx, rz = 0.215, 0.175
        return (rx * math.cos(theta), rz * math.sin(theta), neck_z + (t - 0.25) * 0.075)

    collar.add_grid(3, 49, collar_point, lambda t, s, _co: (s * 5.0, t * 0.3), lambda x, y, _z: (x, y, 0.0))
    collar.to_object("Collar", mats["Trim"], collection)

    if template in ("hoodie", "jacket"):
        hem = MeshBuilder()

        def hem_point(t: float, s: float) -> tuple[float, float, float]:
            theta = s * math.tau
            rx, rz = (0.505, 0.255) if template == "hoodie" else (0.49, 0.245)
            return (rx * math.cos(theta), rz * math.sin(theta), HEM_Z - 0.005 + t * 0.075)

        hem.add_grid(3, 49, hem_point, lambda t, s, _co: (s * 5.0, t * 0.3), lambda x, y, _z: (x, y, 0.0))
        hem.to_object("HemBand", mats["Trim"], collection)

    if template == "jacket":
        zipper = MeshBuilder()

        def zipper_point(t: float, s: float) -> tuple[float, float, float]:
            # Follow the front surface around x = 0 (y is negative at the front).
            rz = 0.262 - 0.085 * max(0.0, t - 0.7)
            half = 0.024
            return ((s - 0.5) * 2 * half, -rz - 0.012, HEM_Z + t * (neck_z - HEM_Z) * 0.97)

        zipper.add_grid(9, 3, zipper_point, lambda t, s, _co: (s * 2.0 + 0.2, t * 0.9), lambda _x, _y, _z: (0.0, -1.0, 0.0))
        zipper.to_object("Zipper", mats["Trim"], collection)


def build_hood(collection, mats, neck_z: float) -> None:
    bpy.ops.mesh.primitive_uv_sphere_add(segments=28, ring_count=14, radius=1.0, location=(0.0, 0.16, neck_z - 0.03))
    hood = bpy.context.active_object
    hood.name = "Hood"
    hood.scale = (0.30, 0.21, 0.25)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    hood.data.materials.append(mats["BaseFabric"])
    for polygon in hood.data.polygons:
        polygon.use_smooth = True
    for obj in list(bpy.context.selected_objects):
        if obj is not hood:
            obj.select_set(False)

    for side in (-1, 1):
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=10, radius=0.012, depth=0.30, location=(side * 0.075, -0.24, 1.44)
        )
        cord = bpy.context.active_object
        cord.name = f"Drawcord{side}"
        cord.rotation_euler = (math.radians(8), 0.0, 0.0)
        cord.data.materials.append(mats["Trim"])
        for polygon in cord.data.polygons:
            polygon.use_smooth = True


def reset_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def build_template(template: str, out_dir: Path) -> Path:
    reset_scene()
    scene = bpy.context.scene
    collection = scene.collection

    mats = {
        "BaseFabric": make_material("BaseFabric", "#cfc6b6", 0.85),
        "Trim": make_material("Trim", "#23262b", 0.6),
        "FrontPanel": make_material("FrontPanel", "#e8e2d7", 0.78),
        "BackPanel": make_material("BackPanel", "#e8e2d7", 0.78),
        "LeftSleeve": make_material("LeftSleeve", "#e8e2d7", 0.78),
        "RightSleeve": make_material("RightSleeve", "#e8e2d7", 0.78),
    }

    neck_z = {"tshirt": 1.63, "hoodie": 1.67, "jacket": 1.65}[template]
    build_torso(collection, mats, template, neck_z)
    build_sleeves(collection, mats, template)
    build_bands(collection, mats, template, neck_z)
    if template == "hoodie":
        build_hood(collection, mats, neck_z)

    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / f"{template}.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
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
    triangles = sum(len(obj.data.polygons) * 2 for obj in scene.objects if obj.type == "MESH")
    print(f"THREADFORM_TEMPLATE {template} -> {out_path} ({out_path.stat().st_size} bytes, ~{triangles} tris)")
    return out_path


def main() -> None:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-dir", required=True)
    parser.add_argument("--only", choices=["tshirt", "hoodie", "jacket"], default=None)
    args = parser.parse_args(argv)
    out_dir = Path(args.out_dir)
    templates = [args.only] if args.only else ["tshirt", "hoodie", "jacket"]
    for template in templates:
        build_template(template, out_dir)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:  # noqa: BLE001 - make Blender exit non-zero on failure
        print(f"TEMPLATE_BUILD_FAILED: {exc}", file=sys.stderr)
        raise
