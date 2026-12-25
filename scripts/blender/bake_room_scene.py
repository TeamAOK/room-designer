"""
Universal Blender 5.3.1 Cycles room lightmap baker.
Converts ANY Room Designer RoomScene JSON (presets, custom studio layouts, or YAML rooms)
into a PBR + Cycles lightmapped GLB + 10 linear lightmap passes (.npy) ready for encode-lightmaps.py.

Usage:
  blender --background --python scripts/blender/bake_room_scene.py -- \
    --input scripts/blender/jobs/my-room.json \
    --raw-dir scripts/blender/raw_bakes/my-room \
    --out-dir public/immersive/my-room \
    --size 1024 --samples 14
"""
import argparse
import json
import math
import os
import sys
import numpy as np
import bpy
import bmesh
from mathutils import Vector, Euler, Matrix

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
ASSETS_DIR = os.path.join(SCRIPT_DIR, "assets")
MODELS_DIR = os.path.join(ASSETS_DIR, "models")
TEX_DIR = os.path.join(ASSETS_DIR, "textures")
CUSTOM_TEX = os.path.join(TEX_DIR, "custom")
PUBLIC_DIR = os.path.join(REPO_ROOT, "public")

FINISH_COLORS = {
    "wall-warm-white": "#f3efe8",
    "wall-crisp-white": "#f6f5f2",
    "wall-sand": "#e5dac8",
    "wall-sage": "#74836c",
    "wall-slate": "#647280",
    "wall-terracotta": "#c48d75",
    "wall-charcoal": "#353c45",
    "floor-oak": "#eedfc9",
    "floor-walnut": "#9c7c63",
    "floor-ash": "#e3d9c8",
    "floor-concrete": "#bebcb7",
    "floor-tile": "#e6dfd4",
    "wood-oak": "#c49c6c",
    "wood-walnut": "#5c402c",
    "wood-matte-white": "#eeece8",
    "wood-greige": "#bdb4a8",
    "wood-charcoal": "#2d3239",
    "wood-sage": "#7b8a75",
    "fabric-linen": "#dfd7cb",
    "fabric-cream": "#f2eee6",
    "fabric-slate": "#586d80",
    "fabric-olive": "#667459",
    "fabric-rust": "#b5694e",
    "fabric-charcoal": "#3b424a",
    "metal-black": "#1e2228",
    "opening-white": "#ecebe8",
    "opening-oak": "#b88e5e",
    "opening-black": "#22262d",
}


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--input", required=True)
    p.add_argument("--raw-dir", required=True)
    p.add_argument("--out-dir", required=True)
    p.add_argument("--size", type=int, default=1024)
    p.add_argument("--samples", type=int, default=14)
    return p.parse_args(argv)


def stage(pct, label):
    print(f"[STAGE] {pct} {label}", flush=True)


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear(hex_str):
    h = (hex_str or "#cccccc").lstrip("#")
    if len(h) == 3:
        h = "".join(ch * 2 for ch in h)
    try:
        return (
            srgb_to_linear(int(h[0:2], 16) / 255.0),
            srgb_to_linear(int(h[2:4], 16) / 255.0),
            srgb_to_linear(int(h[4:6], 16) / 255.0),
            1.0,
        )
    except Exception:
        return (0.7, 0.7, 0.7, 1.0)


def t2b(tx, ty, tz):
    return (tx, -tz, ty)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def ensure_uv_names(obj):
    if len(obj.data.uv_layers) == 0:
        obj.data.uv_layers.new(name="UVMap")
    else:
        obj.data.uv_layers[0].name = "UVMap"


def make_color_mat(name, color_hex, roughness=0.72, metalness=0.02, alpha=1.0, emissive_hex=None, emissive_str=0.0):
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hex_to_linear(color_hex)
    bsdf.inputs["Roughness"].default_value = float(roughness)
    bsdf.inputs["Metallic"].default_value = float(metalness)
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = float(alpha)
    if emissive_hex and emissive_str > 0:
        bsdf.inputs["Emission Color"].default_value = hex_to_linear(emissive_hex)
        bsdf.inputs["Emission Strength"].default_value = float(emissive_str)
    return mat


def make_textured_mat(name, diff_path, rough_path=None, norm_path=None, tint_hex=None, roughness=0.65, metalness=0.02, uv_scale=(1.0, 1.0)):
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = float(roughness)
    bsdf.inputs["Metallic"].default_value = float(metalness)

    uv_node = nt.nodes.new("ShaderNodeUVMap")
    uv_node.uv_map = "UVMap"
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = (uv_scale[0], uv_scale[1], 1.0)
    nt.links.new(uv_node.outputs["UV"], mapping.inputs["Vector"])

    if diff_path and os.path.exists(diff_path):
        img = bpy.data.images.load(diff_path, check_existing=True)
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = img
        nt.links.new(mapping.outputs["Vector"], tex.inputs["Vector"])
        if tint_hex:
            mix = nt.nodes.new("ShaderNodeMix")
            mix.data_type = "RGBA"
            mix.blend_type = "MULTIPLY"
            mix.inputs["Factor"].default_value = 1.0
            mix.inputs["B"].default_value = hex_to_linear(tint_hex)
            nt.links.new(tex.outputs["Color"], mix.inputs["A"])
            nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
        else:
            nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    elif tint_hex:
        bsdf.inputs["Base Color"].default_value = hex_to_linear(tint_hex)

    if rough_path and os.path.exists(rough_path):
        rimg = bpy.data.images.load(rough_path, check_existing=True)
        rimg.colorspace_settings.name = "Non-Color"
        rtex = nt.nodes.new("ShaderNodeTexImage")
        rtex.image = rimg
        nt.links.new(mapping.outputs["Vector"], rtex.inputs["Vector"])
        nt.links.new(rtex.outputs["Color"], bsdf.inputs["Roughness"])

    if norm_path and os.path.exists(norm_path):
        nimg = bpy.data.images.load(norm_path, check_existing=True)
        nimg.colorspace_settings.name = "Non-Color"
        ntex = nt.nodes.new("ShaderNodeTexImage")
        ntex.image = nimg
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.inputs["Strength"].default_value = 0.45
        nt.links.new(mapping.outputs["Vector"], ntex.inputs["Vector"])
        nt.links.new(ntex.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def make_uv_box(name, size_three, pos_three, mat, col, rot_z=0.0, uv_tile=(1.0, 1.0)):
    w, h, d = max(0.005, size_three[0]), max(0.005, size_three[1]), max(0.005, size_three[2])
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(w, d, h), verts=bm.verts)
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for face in bm.faces:
        n = face.normal
        for loop in face.loops:
            v = loop.vert.co
            if abs(n.z) > 0.7:
                loop[uv_layer].uv = ((v.x / w + 0.5) * uv_tile[0], (v.y / d + 0.5) * uv_tile[1])
            elif abs(n.y) > 0.7:
                loop[uv_layer].uv = ((v.x / w + 0.5) * uv_tile[0], (v.z / h + 0.5) * uv_tile[1])
            else:
                loop[uv_layer].uv = ((v.y / d + 0.5) * uv_tile[0], (v.z / h + 0.5) * uv_tile[1])
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.location = t2b(*pos_three)
    obj.rotation_euler = Euler((0.0, 0.0, rot_z), "XYZ")
    obj.data.materials.append(mat)
    col.objects.link(obj)
    bpy.context.view_layer.update()
    return obj


def make_bevel_box(name, size_three, pos_three, mat, col, rot_z=0.0, bevel=0.025, segs=2):
    """Creates a softly beveled luxury furniture block (pillows, mattresses, cushions, headboards)."""
    w, h, d = max(0.01, size_three[0]), max(0.01, size_three[1]), max(0.01, size_three[2])
    b = min(bevel, min(w, h, d) * 0.28)
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(w, d, h), verts=bm.verts)
    if b > 0.002:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=b, segments=segs, affect="EDGES", clamp_overlap=True)
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for face in bm.faces:
        face.smooth = True
        n = face.normal
        for loop in face.loops:
            v = loop.vert.co
            if abs(n.z) > 0.7:
                loop[uv_layer].uv = (v.x / w + 0.5, v.y / d + 0.5)
            elif abs(n.y) > 0.7:
                loop[uv_layer].uv = (v.x / w + 0.5, v.z / h + 0.5)
            else:
                loop[uv_layer].uv = (v.y / d + 0.5, v.z / h + 0.5)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.location = t2b(*pos_three)
    obj.rotation_euler = Euler((0.0, 0.0, rot_z), "XYZ")
    obj.data.materials.append(mat)
    col.objects.link(obj)
    bpy.context.view_layer.update()
    return obj


def local_to_world(ix, iz, rot_y, lx, lz):
    """Transforms local Three.js item offset (lx, lz) rotated by rot_y into world (wx, wz)."""
    c, s = math.cos(rot_y), math.sin(rot_y)
    return (ix + lx * c + lz * s, iz - lx * s + lz * c)


def join_objects(objs, name, col):
    objs = [o for o in objs if o is not None and o.type == "MESH"]
    if not objs:
        return None
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = name
    joined.data.name = name
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    if joined.name not in col.objects:
        col.objects.link(joined)
    return joined


def import_gltf_normalized(gltf_path, name, pos_three, rot_y, target_w=None, target_h=None, target_d=None, col=None):
    if not gltf_path or not os.path.exists(gltf_path):
        return None
    before = set(bpy.data.objects)
    try:
        bpy.ops.import_scene.gltf(filepath=gltf_path)
    except Exception as exc:
        print(f"[warn] glTF import failed for {gltf_path}: {exc}")
        return None
    imported = [o for o in bpy.data.objects if o not in before and o.type == "MESH"]
    if not imported:
        return None
    for o in imported:
        ensure_uv_names(o)
    joined = join_objects(imported, name, col)
    if not joined:
        return None
    bpy.context.view_layer.update()
    corners = [joined.matrix_world @ Vector(c) for c in joined.bound_box]
    min_x, max_x = min(c.x for c in corners), max(c.x for c in corners)
    min_y, max_y = min(c.y for c in corners), max(c.y for c in corners)
    min_z, max_z = min(c.z for c in corners), max(c.z for c in corners)
    bw, bd, bh = max(0.001, max_x - min_x), max(0.001, max_y - min_y), max(0.001, max_z - min_z)

    if target_w and target_h and target_d:
        sx, sy, sz = target_w / bw, target_d / bd, target_h / bh
    elif target_w:
        s = target_w / bw
        sx = sy = sz = s
    elif target_h:
        s = target_h / bh
        sx = sy = sz = s
    else:
        sx = sy = sz = 1.0

    cx, cy = (min_x + max_x) / 2, (min_y + max_y) / 2
    # Apply rot_y directly to vertices (bulletproof: avoids stale matrix_world wipe in transform_apply!)
    c_r, s_r = math.cos(rot_y), math.sin(rot_y)
    for v in joined.data.vertices:
        wv = joined.matrix_world @ v.co
        lx = (wv.x - cx) * sx
        ly = (wv.y - cy) * sy
        lz = (wv.z - min_z) * sz
        v.co = Vector((lx * c_r - ly * s_r, lx * s_r + ly * c_r, lz))
    joined.data.update()
    joined.matrix_world = Matrix.Identity(4)
    joined.location = t2b(*pos_three)
    joined.rotation_euler = Euler((0.0, 0.0, 0.0), "XYZ")
    bpy.context.view_layer.update()
    return joined


def make_pleated_curtain(name, pos_three, width, height, rot_z, mat, col):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    segs_x = max(12, int(width * 20))
    segs_y = 5
    grid = []
    for iy in range(segs_y + 1):
        vf = iy / segs_y
        row = []
        for ix in range(segs_x + 1):
            uf = ix / segs_x
            row.append(bm.verts.new(((uf - 0.5) * width, math.sin(uf * math.pi * 8.0) * 0.048, vf * height)))
        grid.append(row)
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for iy in range(segs_y):
        for ix in range(segs_x):
            f = bm.faces.new([grid[iy][ix], grid[iy][ix + 1], grid[iy + 1][ix + 1], grid[iy + 1][ix]])
            f.smooth = True
            for loop in f.loops:
                loop[uv_layer].uv = (loop.vert.co.x / max(0.01, width) + 0.5, loop.vert.co.z / max(0.01, height))
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = t2b(*pos_three)
    obj.rotation_euler = Euler((0.0, 0.0, rot_z), "XYZ")
    obj.data.materials.append(mat)
    col.objects.link(obj)
    bpy.context.view_layer.update()
    return obj


def build_room_from_json(scene_in):
    clear_scene()
    col = bpy.context.scene.collection
    static_objs, glass_objs, dynamic_objs = [], [], []

    nodes = {n["id"]: n for n in scene_in.get("nodes", [])}
    walls = scene_in.get("walls", [])
    openings = scene_in.get("openings", [])
    items = scene_in.get("items", [])
    ceil_h = float(scene_in.get("ceilingHeight", 2.8))

    if nodes:
        xs = [float(n["x"]) for n in nodes.values()]
        zs = [float(n["z"]) for n in nodes.values()]
        min_x, max_x = min(xs), max(xs)
        min_z, max_z = min(zs), max(zs)
    else:
        min_x, max_x, min_z, max_z = -2.5, 2.5, -2.0, 2.0

    W = max(1.0, max_x - min_x)
    D = max(1.0, max_z - min_z)
    cx = (min_x + max_x) / 2.0
    cz = (min_z + max_z) / 2.0

    floor_id = scene_in.get("floorFinishId", "floor-oak")
    floor_tint = FINISH_COLORS.get(floor_id, "#e9dcc9")
    if any(k in floor_id for k in ("oak", "walnut", "ash", "wood", "parquet")):
        mat_floor = make_textured_mat(
            "RoomFloorPBR",
            os.path.join(TEX_DIR, "herringbone_parquet", "diffuse.jpg"),
            os.path.join(TEX_DIR, "herringbone_parquet", "roughness.jpg"),
            os.path.join(TEX_DIR, "herringbone_parquet", "normal.jpg"),
            tint_hex=floor_tint if "walnut" in floor_id else None,
            roughness=0.42,
        )
    else:
        # Smooth honed travertine/limestone floor (zero blotchy concrete stains!)
        mat_floor = make_color_mat("RoomFloorHoned", floor_tint, 0.52, 0.03)

    mat_ceil = make_color_mat("CeilingMat", FINISH_COLORS.get(scene_in.get("ceilingFinishId", "wall-crisp-white"), "#f5f3ee"), 0.96)
    mat_trim = make_color_mat("BaseboardTrim", "#f2efe9", 0.55)
    mat_frame = make_color_mat("FrameBlack", "#1e2228", 0.32, 0.72)
    mat_brass = make_color_mat("BrushedBrass", "#c8a35a", 0.25, 0.88)
    mat_mirror = make_color_mat("TintedMirror", "#a8b4be", 0.08, 0.82)
    mat_oak = make_textured_mat("WoodOakPBR", os.path.join(TEX_DIR, "american_walnut_veneer", "diffuse.jpg"), os.path.join(TEX_DIR, "american_walnut_veneer", "roughness.jpg"), None, "#dfb98f", 0.45)
    mat_walnut = make_textured_mat("WoodWalnutPBR", os.path.join(TEX_DIR, "american_walnut_veneer", "diffuse.jpg"), os.path.join(TEX_DIR, "american_walnut_veneer", "roughness.jpg"), os.path.join(TEX_DIR, "american_walnut_veneer", "normal.jpg"), None, 0.44)
    mat_glass = make_color_mat("ClearGlass", "#d4ecff", 0.05, 0.04, alpha=0.18)
    mat_curtain = make_color_mat("LinenCurtain", "#ede7dc", 0.95)
    mat_rug = make_textured_mat("RoomRug", os.path.join(CUSTOM_TEX, "rug_geometric.jpg"), None, None, None, 0.96)
    mat_art = make_textured_mat("RoomArt", os.path.join(CUSTOM_TEX, "wall_art_modern.jpg"), None, None, None, 0.52)
    mat_slat_back = make_color_mat("SlatAcousticBack", "#26211e", 0.9)
    # Keep emissive_str=0 during Cycles bake to prevent noisy fireflies; glows crisp amber in WebGL shader!
    mat_led_warm = make_color_mat("LedBacklightWarm", "#ffe0a3", 0.25, 0.0, emissive_hex="#ffc978", emissive_str=0.0)

    floor_obj = make_uv_box("Room_Floor", (W + 0.16, 0.06, D + 0.16), (cx, -0.03, cz), mat_floor, col, uv_tile=(max(1.0, W / 1.8), max(1.0, D / 1.8)))
    ceil_obj = make_uv_box("Room_Ceiling", (W + 0.18, 0.06, D + 0.18), (cx, ceil_h + 0.03, cz), mat_ceil, col)
    static_objs.extend([floor_obj, ceil_obj])

    window_light_positions = []
    curtain_objs = []
    wall_objs = []

    for wi, w in enumerate(walls):
        s_node = nodes.get(w["startId"])
        e_node = nodes.get(w["endId"])
        if not s_node or not e_node:
            continue
        sx, sz = float(s_node["x"]), float(s_node["z"])
        ex, ez = float(e_node["x"]), float(e_node["z"])
        dx, dz = ex - sx, ez - sz
        length = math.hypot(dx, dz)
        if length < 0.05:
            continue
        thick = float(w.get("thickness", 0.15))
        wh = float(w.get("height", ceil_h))
        angle = math.atan2(dz, dx)
        dir_x, dir_z = dx / length, dz / length
        nx, nz = -dir_z, dir_x
        rot_z = -angle
        # Ensure normal points inward toward room center
        mid_x, mid_z = (sx + ex) / 2, (sz + ez) / 2
        to_c = (cx - mid_x) * nx + (cz - mid_z) * nz
        if to_c < 0:
            nx, nz = -nx, -nz

        def wpos(lx, ly, off=0.0):
            return (sx + dir_x * lx + nx * off, ly, sz + dir_z * lx + nz * off)

        # Clean boutique matte architectural wall paint (zero blotchy concrete stains!)
        w_finish = w.get("finishId", scene_in.get("wallFinishId", "wall-warm-white"))
        w_hex = FINISH_COLORS.get(w_finish, "#f3efe8")
        # Give bare warm-white rooms a subtle designer accent on the north wall!
        if w_finish in ("wall-warm-white", "wall-crisp-white") and scene_in.get("category") in ("bedroom", "living", "hall"):
            mid_z_check = (sz + ez) / 2
            if abs(nz) >= abs(nx) and mid_z_check < cz:
                w_hex = "#e7dfd3" if scene_in.get("category") == "bedroom" else "#74836c"
                w_finish = f"{w_finish}_accent"
        mat_wall = make_color_mat(f"WallClean_{w_finish}", w_hex, 0.93, 0.0)

        # Classify wall side name for smart cutaway!
        adx, adz = abs(nx), abs(nz)
        if adz >= adx:
            side_name = "north" if (mid_z < cz) else "south"
        else:
            side_name = "west" if (mid_x < cx) else "east"
        w_tag = f"Wall_{side_name}_{wi}" if sum(1 for _ in walls) > 4 else f"Wall_{side_name}"

        w_ops = [o for o in openings if o.get("wallId") == w["id"]]
        xs_s = sorted(set([0.0, length] + [max(0.02, float(o["offset"]) - float(o["width"]) / 2) for o in w_ops] + [min(length - 0.02, float(o["offset"]) + float(o["width"]) / 2) for o in w_ops]))
        ys_s = sorted(set([0.0, wh] + [max(0.0, float(o.get("sillHeight", 0))) for o in w_ops] + [min(wh, float(o.get("sillHeight", 0)) + float(o["height"])) for o in w_ops]))

        parts = []
        for i in range(len(xs_s) - 1):
            x0, x1 = xs_s[i], xs_s[i + 1]
            if x1 - x0 < 0.005:
                continue
            ocx = (x0 + x1) / 2
            for j in range(len(ys_s) - 1):
                y0, y1 = ys_s[j], ys_s[j + 1]
                if y1 - y0 < 0.005:
                    continue
                ocy = (y0 + y1) / 2
                skip = any(
                    ocx > float(o["offset"]) - float(o["width"]) / 2 + 0.001
                    and ocx < float(o["offset"]) + float(o["width"]) / 2 - 0.001
                    and ocy > float(o.get("sillHeight", 0)) + 0.001
                    and ocy < float(o.get("sillHeight", 0)) + float(o["height"]) - 0.001
                    for o in w_ops
                )
                if not skip:
                    parts.append(make_uv_box(f"wp_{wi}_{i}_{j}", (x1 - x0, y1 - y0, thick), wpos(ocx, ocy), mat_wall, col, rot_z=rot_z, uv_tile=((x1 - x0) / 2.2, (y1 - y0) / 2.2)))

        # Baseboard trim (keep ceiling cove trim subtle & clean without giant emissive strip fireflies!)
        parts.append(make_uv_box(f"bb_{wi}", (length, 0.1, thick + 0.018), wpos(length / 2, 0.05), mat_trim, col, rot_z=rot_z))
        parts.append(make_uv_box(f"cove_trim_{wi}", (length, 0.06, 0.06), wpos(length / 2, wh - 0.03, 0.06), mat_trim, col, rot_z=rot_z))

        for oi, o in enumerate(w_ops):
            ft = 0.055
            ow, oh = float(o["width"]), float(o["height"])
            osill, ox = float(o.get("sillHeight", 0)), float(o["offset"])
            if o["type"] == "window":
                parts.append(make_uv_box(f"wft_{wi}_{oi}", (ow, ft, thick + 0.03), wpos(ox, osill + oh - ft / 2), mat_frame, col, rot_z))
                parts.append(make_uv_box(f"wfb_{wi}_{oi}", (ow + 0.06, ft, thick + 0.08), wpos(ox, osill + ft / 2), mat_frame, col, rot_z))
                parts.append(make_uv_box(f"wfl_{wi}_{oi}", (ft, oh, thick + 0.03), wpos(ox - ow / 2 + ft / 2, osill + oh / 2), mat_frame, col, rot_z))
                parts.append(make_uv_box(f"wfr_{wi}_{oi}", (ft, oh, thick + 0.03), wpos(ox + ow / 2 - ft / 2, osill + oh / 2), mat_frame, col, rot_z))
                glass_objs.append(make_uv_box(f"Glass_{side_name}_{wi}_{oi}", (ow - ft, oh - ft, 0.012), wpos(ox, osill + oh / 2), mat_glass, col, rot_z))
                # Record inward window daylight area portal
                rot_x = 90
                win_rot_z = -math.degrees(angle)
                if (cx - mid_x) * (-dir_z) + (cz - mid_z) * dir_x > 0:
                    win_rot_z += 180
                window_light_positions.append((wpos(ox, osill + oh / 2, 0.16), (rot_x, 0, win_rot_z), ow * 0.9, oh * 0.9))
                # Subtle pleated curtains flanking window!
                if ow >= 0.9:
                    curtain_objs.append(make_pleated_curtain(f"Curtain_{side_name}_{wi}L", wpos(max(0.25, ox - ow / 2 - 0.12), 0, 0.14), 0.48, wh - 0.04, rot_z, mat_curtain, col))
                    curtain_objs.append(make_pleated_curtain(f"Curtain_{side_name}_{wi}R", wpos(min(length - 0.25, ox + ow / 2 + 0.12), 0, 0.14), 0.48, wh - 0.04, rot_z, mat_curtain, col))
            else:
                parts.append(make_uv_box(f"dft_{wi}_{oi}", (ow, ft, thick + 0.03), wpos(ox, oh - ft / 2), mat_frame, col, rot_z))
                parts.append(make_uv_box(f"dfl_{wi}_{oi}", (ft, oh, thick + 0.03), wpos(ox - ow / 2 + ft / 2, oh / 2), mat_frame, col, rot_z))
                parts.append(make_uv_box(f"dfr_{wi}_{oi}", (ft, oh, thick + 0.03), wpos(ox + ow / 2 - ft / 2, oh / 2), mat_frame, col, rot_z))
                if o.get("swing") == "sliding":
                    glass_objs.append(make_uv_box(f"Glass_{side_name}_{wi}_{oi}", (ow - ft, oh - ft, 0.02), wpos(ox, oh / 2), mat_glass, col, rot_z))
                else:
                    parts.append(make_uv_box(f"dl_{wi}_{oi}", (ow - ft * 2, oh - ft, 0.045), wpos(ox, (oh - ft) / 2), mat_oak, col, rot_z + 0.22))

        w_joined = join_objects(parts, w_tag, col)
        if w_joined:
            wall_objs.append(w_joined)

    static_objs.extend(wall_objs)
    static_objs.extend(curtain_objs)

    # Build furniture (mapping Poly Haven CC0 models + custom local GLBs + crisp parametric pieces!)
    furn_parts = []
    wall_attached_objs = []
    tv_light_pos = None
    accent_light_positions = []
    def nearest_wall_side(px, pz):
        dn, ds = abs(pz - min_z), abs(pz - max_z)
        dw, de = abs(px - min_x), abs(px - max_x)
        m = min(dn, ds, dw, de)
        return "north" if m == dn else ("south" if m == ds else ("west" if m == dw else "east"))
    for idx, it in enumerate(items):
        kind = it.get("kind", "")
        ix, iz = float(it.get("x", 0)), float(it.get("z", 0))
        iy = float(it.get("elevation", 0))
        iw, idp, ih = float(it.get("width", 1.0)), float(it.get("depth", 0.6)), float(it.get("height", 0.8))
        irot = float(it.get("rotation", 0))
        f_hex = FINISH_COLORS.get(it.get("finishId", "wood-oak"), "#c7bfb4")
        mat_it = make_color_mat(f"Mat_{it.get('finishId', 'def')}_{idx}", f_hex, 0.62 if "wood" in str(it.get("finishId")) else 0.88)

        if kind == "custom_model" and it.get("modelUrl"):
            rel = str(it["modelUrl"]).lstrip("/")
            full = os.path.join(PUBLIC_DIR, rel)
            imp = import_gltf_normalized(full, f"Model_{idx}", (ix, iy, iz), irot, target_w=iw, target_h=ih, target_d=idp, col=col)
            if imp:
                furn_parts.append(imp)
                continue

        if kind == "sofa":
            imp = import_gltf_normalized(os.path.join(MODELS_DIR, "sofa_03", "sofa_03.gltf"), f"Sofa_{idx}", (ix, iy, iz), irot, target_w=iw, target_d=idp, target_h=ih, col=col)
            if imp:
                furn_parts.append(imp)
                continue
        elif kind == "coffee_table":
            imp = import_gltf_normalized(os.path.join(MODELS_DIR, "modern_coffee_table_02", "modern_coffee_table_02.gltf"), f"CT_{idx}", (ix, iy, iz), irot, target_w=iw, target_d=idp, target_h=ih, col=col)
            if imp:
                furn_parts.append(imp)
                continue
        elif kind == "tv_console":
            imp = import_gltf_normalized(os.path.join(MODELS_DIR, "modern_wooden_cabinet", "modern_wooden_cabinet.gltf"), f"TVC_{idx}", (ix, iy, iz), irot, target_w=iw, target_d=idp, target_h=ih, col=col)
            if imp:
                furn_parts.append(imp)
                continue
        elif kind == "chair":
            imp = import_gltf_normalized(os.path.join(MODELS_DIR, "mid_century_lounge_chair", "mid_century_lounge_chair.gltf"), f"Chair_{idx}", (ix, iy, iz), irot, target_w=iw, col=col)
            if imp:
                furn_parts.append(imp)
                continue
        elif kind == "rug":
            furn_parts.append(make_uv_box(f"Rug_{idx}", (iw, 0.015, idp), (ix, 0.008, iz), mat_rug, col, irot))
            continue
        elif kind == "tv":
            # Feature slatted walnut TV backing + warm recessed LED halo strip + slim bezel!
            bx, bz = local_to_world(ix, iz, irot, 0.0, -0.055)
            back_w = max(iw + 0.9, 2.1)
            back_h = min(ceil_h - 0.15, 2.55)
            tv_wall_parts = [make_uv_box(f"tv_back_{idx}", (back_w, back_h, 0.025), (bx, back_h / 2 + 0.05, bz), mat_slat_back, col, irot)]
            slat_count = max(12, int(back_w / 0.11))
            for si in range(slat_count):
                lx = -back_w / 2 + 0.06 + si * (back_w - 0.12) / max(1, slat_count - 1)
                sx, sz = local_to_world(ix, iz, irot, lx, -0.032)
                tv_wall_parts.append(make_uv_box(f"tv_slat_{idx}_{si}", (0.042, back_h, 0.032), (sx, back_h / 2 + 0.05, sz), mat_walnut, col, irot, uv_tile=(0.2, 1.4)))
            # Warm glowing bias backlight halo around TV edges!
            hx, hz = local_to_world(ix, iz, irot, 0.0, -0.012)
            tv_wall_parts.append(make_uv_box(f"tv_led_{idx}", (iw + 0.14, ih + 0.12, 0.015), (hx, iy + ih / 2, hz), mat_led_warm, col, irot))
            tv_side = nearest_wall_side(bx, bz)
            tv_feat = join_objects(tv_wall_parts, f"WallAttach_{tv_side}_TvFeature_{idx}", col)
            if tv_feat:
                wall_attached_objs.append(tv_feat)
            tv_bez = make_uv_box(f"WallAttach_{tv_side}_TvBezel_{idx}", (iw, ih, max(0.045, idp)), (ix, iy + ih / 2, iz), mat_frame, col, irot)
            wall_attached_objs.append(tv_bez)
            scr = make_uv_box(f"Dynamic_TvScreen", (iw - 0.05, ih - 0.05, 0.01), (ix + math.sin(irot) * 0.038, iy + ih / 2, iz + math.cos(irot) * 0.038), make_color_mat("TvScrMat", "#0f172a", 0.15, 0.2), col, irot)
            dynamic_objs.append(scr)
            tv_light_pos = (ix + math.sin(irot) * 0.24, iy + ih / 2, iz + math.cos(irot) * 0.24)
            continue
        elif kind == "bed":
            # Luxury sculpted bed + slatted walnut headboard wall + recessed warm LED halo!
            mat_sheet = make_color_mat("BedSheet", "#f5f2ec", 0.94)
            mat_duvet = make_color_mat(f"BedDuvet_{idx}", f_hex, 0.95)
            mat_throw = make_color_mat(f"BedThrow_{idx}", "#b5694e" if "rust" not in str(it.get("finishId")) else "#586d80", 0.95)
            mat_pillow = make_color_mat("BedPillow", "#f8f6f2", 0.96)
            mat_head = make_color_mat(f"BedHead_{idx}", f_hex, 0.9)
            sub = []
            # Clamp headboard panel strictly inside room walls so it never clips through!
            px, pz = local_to_world(ix, iz, irot, 0.0, -idp / 2 - 0.015)
            px = max(min_x + 0.12, min(max_x - 0.12, px))
            pz = max(min_z + 0.12, min(max_z - 0.12, pz))
            b_side = nearest_wall_side(px, pz)
            panel_w = min(iw + 0.9, W - 0.35 if b_side in ("north", "south") else D - 0.35)
            panel_h = min(ceil_h - 0.14, 2.32)
            hb_panel_parts = [make_uv_box(f"b_panel_{idx}", (panel_w, panel_h, 0.025), (px, panel_h / 2 + 0.05, pz), mat_slat_back, col, irot)]
            n_slats = max(14, int(panel_w / 0.11))
            for si in range(n_slats):
                lx = -panel_w / 2 + 0.06 + si * (panel_w - 0.12) / max(1, n_slats - 1)
                sx, sz = local_to_world(ix, iz, irot, lx, -idp / 2 - 0.015)
                hb_panel_parts.append(make_uv_box(f"b_slat_{idx}_{si}", (0.052, panel_h, 0.032), (sx, panel_h / 2 + 0.05, sz), mat_walnut, col, irot, uv_tile=(0.25, 1.4)))
            # Warm LED strip glowing out behind headboard edges!
            lhx, lhz = local_to_world(ix, iz, irot, 0.0, -idp / 2 + 0.012)
            hb_panel_parts.append(make_uv_box(f"b_led_{idx}", (iw + 0.22, max(1.0, ih) + 0.1, 0.02), (lhx, max(1.0, ih) / 2 + 0.06, lhz), mat_led_warm, col, irot))
            hb_joined = join_objects(hb_panel_parts, f"WallAttach_{b_side}_HeadPanel_{idx}", col)
            if hb_joined:
                wall_attached_objs.append(hb_joined)
            accent_light_positions.append(local_to_world(ix, iz, irot, 0.0, -idp / 2 + 0.26) + (1.35,))
            # Recessed dark plinth + exact-footprint bed base (zero clipping into nightstands!)
            sub.append(make_bevel_box(f"b_plinth_{idx}", (iw - 0.16, 0.08, idp - 0.18), (ix, 0.04, iz), mat_frame, col, irot, 0.012, 1))
            sub.append(make_bevel_box(f"b_frame_{idx}", (iw - 0.02, 0.22, idp - 0.02), (ix, 0.19, iz), mat_walnut, col, irot, 0.02, 2))
            # Plush mattress + duvet + folded cuff + draped runner throw
            sub.append(make_bevel_box(f"b_matt_{idx}", (iw - 0.06, 0.21, idp - 0.1), (ix, 0.37, iz), mat_sheet, col, irot, 0.032, 2))
            dx, dz = local_to_world(ix, iz, irot, 0.0, idp * 0.14)
            sub.append(make_bevel_box(f"b_duvet_{idx}", (iw - 0.02, 0.13, idp * 0.62), (dx, 0.44, dz), mat_duvet, col, irot, 0.036, 2))
            tx, tz = local_to_world(ix, iz, irot, 0.0, idp * 0.34)
            sub.append(make_bevel_box(f"b_throw_{idx}", (iw, 0.14, idp * 0.21), (tx, 0.45, tz), mat_throw, col, irot, 0.03, 2))
            # Tall vertically fluted upholstered headboard with brass side trim
            hh = max(1.08, ih + 0.12)
            n_flutes = 7
            fw = iw / n_flutes
            for fi in range(n_flutes):
                lx = -iw / 2 + fw * (fi + 0.5)
                fx, fz = local_to_world(ix, iz, irot, lx, -idp / 2 + 0.065)
                sub.append(make_bevel_box(f"b_flute_{idx}_{fi}", (fw - 0.008, hh, 0.1), (fx, hh / 2 + 0.06, fz), mat_head, col, irot, 0.024, 2))
            for side_s in (-1, 1):
                bx_s, bz_s = local_to_world(ix, iz, irot, side_s * (iw / 2), -idp / 2 + 0.07)
                sub.append(make_uv_box(f"b_brass_{idx}_{side_s}", (0.016, hh - 0.06, 0.118), (bx_s, hh / 2 + 0.06, bz_s), mat_brass, col, irot))
            # Smooth sculpted rounded pillows (spheres squashed cleanly into real plush cushions!)
            for sgn in (-1, 1):
                px1, pz1 = local_to_world(ix, iz, irot, sgn * iw * 0.23, -idp * 0.31)
                bpy.ops.mesh.primitive_uv_sphere_add(segments=18, ring_count=12, radius=1.0, location=t2b(px1, 0.55, pz1))
                p1 = bpy.context.active_object
                p1.scale = (iw * 0.21, 0.2, 0.085)
                p1.rotation_euler = Euler((0.28, 0.0, irot), "XYZ")
                p1.data.materials.append(mat_pillow)
                for poly in p1.data.polygons: poly.use_smooth = True
                ensure_uv_names(p1)
                sub.append(p1)
                px2, pz2 = local_to_world(ix, iz, irot, sgn * iw * 0.21, -idp * 0.21)
                bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=1.0, location=t2b(px2, 0.53, pz2))
                p2 = bpy.context.active_object
                p2.scale = (iw * 0.15, 0.13, 0.075)
                p2.rotation_euler = Euler((0.42, 0.0, irot), "XYZ")
                p2.data.materials.append(mat_throw)
                for poly in p2.data.polygons: poly.use_smooth = True
                ensure_uv_names(p2)
                sub.append(p2)
            jbed = join_objects(sub, f"Bed_{idx}", col)
            if jbed:
                furn_parts.append(jbed)
            continue
        elif kind == "nightstand":
            # Designer nightstand with 2 drawers, brass pulls, slim legs & smooth round ceramic table lamp!
            sub = [
                make_bevel_box(f"ns_body_{idx}", (iw, ih * 0.7, idp), (ix, ih * 0.62, iz), mat_oak, col, irot, 0.015, 1),
            ]
            for di, dy in enumerate((ih * 0.46, ih * 0.76)):
                fx, fz = local_to_world(ix, iz, irot, 0.0, idp / 2 + 0.01)
                sub.append(make_bevel_box(f"ns_drw_{idx}_{di}", (iw - 0.04, ih * 0.26, 0.02), (fx, dy, fz), mat_it, col, irot, 0.008, 1))
                hx, hz = local_to_world(ix, iz, irot, 0.0, idp / 2 + 0.03)
                sub.append(make_uv_box(f"ns_pull_{idx}_{di}", (iw * 0.28, 0.016, 0.02), (hx, dy, hz), mat_brass, col, irot))
            for sx_l in (-1, 1):
                for sz_l in (-1, 1):
                    lx, lz = local_to_world(ix, iz, irot, sx_l * (iw / 2 - 0.045), sz_l * (idp / 2 - 0.045))
                    sub.append(make_uv_box(f"ns_leg_{idx}_{sx_l}_{sz_l}", (0.028, ih * 0.28, 0.028), (lx, ih * 0.14, lz), mat_frame, col, irot))
            # Smooth round ceramic vase base + round linen drum lampshade!
            bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=12, radius=1.0, location=t2b(ix, ih + 0.095, iz))
            lb = bpy.context.active_object
            lb.scale = (0.072, 0.072, 0.095)
            lb.data.materials.append(make_color_mat(f"CeramicBase_{idx}", "#e2dbd0", 0.35))
            for poly in lb.data.polygons: poly.use_smooth = True
            ensure_uv_names(lb)
            sub.append(lb)
            bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.115, depth=0.17, location=t2b(ix, ih + 0.25, iz))
            ls = bpy.context.active_object
            ls.data.materials.append(mat_led_warm)
            for poly in ls.data.polygons: poly.use_smooth = True
            ensure_uv_names(ls)
            sub.append(ls)
            jn = join_objects(sub, f"Nightstand_{idx}", col)
            if jn:
                furn_parts.append(jn)
            continue
        elif kind.startswith("wardrobe"):
            # Boutique floor-to-ceiling wardrobe with exact footprint (zero door/handle wall clipping!)
            body_d = max(0.32, idp - 0.04)
            sub = [
                make_bevel_box(f"w_body_{idx}", (iw - 0.02, ih - 0.08, body_d), (ix, iy + 0.08 + (ih - 0.08) / 2, iz), mat_it, col, irot, 0.012, 1),
                make_uv_box(f"w_plinth_{idx}", (iw - 0.04, 0.08, body_d - 0.04), (ix, 0.04, iz), mat_frame, col, irot),
            ]
            kx, kz = local_to_world(ix, iz, irot, 0.0, body_d / 2 - 0.01)
            sub.append(make_uv_box(f"w_led_{idx}", (iw - 0.1, 0.015, 0.015), (kx, 0.078, kz), mat_led_warm, col, irot))
            doors = max(2, min(4, int(round(iw / 0.52))))
            dw = (iw - 0.06) / doors
            for di in range(doors):
                dlx = -(iw - 0.06) / 2 + dw * (di + 0.5)
                dx, dz = local_to_world(ix, iz, irot, dlx, body_d / 2 + 0.012)
                d_mat = mat_mirror if ("sliding" in kind and di == doors // 2) else mat_it
                sub.append(make_bevel_box(f"w_door_{idx}_{di}", (dw - 0.016, ih - 0.12, 0.022), (dx, iy + 0.09 + (ih - 0.12) / 2, dz), d_mat, col, irot, 0.008, 1))
                hlx = dlx + (-dw * 0.34 if di % 2 == 1 else dw * 0.34)
                hx, hz = local_to_world(ix, iz, irot, hlx, body_d / 2 + 0.028)
                sub.append(make_uv_box(f"w_pull_{idx}_{di}", (0.016, 0.4, 0.02), (hx, iy + 1.08, hz), mat_brass, col, irot))
            jw = join_objects(sub, f"Wardrobe_{idx}", col)
            if jw:
                furn_parts.append(jw)
            continue
        elif kind == "desk":
            # Architectural walnut & matte-black writing desk
            sub = [
                make_bevel_box(f"dk_top_{idx}", (iw, 0.045, idp), (ix, ih - 0.022, iz), mat_walnut, col, irot, 0.012, 1),
                make_uv_box(f"dk_apron_{idx}", (iw - 0.12, 0.1, idp - 0.12), (ix, ih - 0.095, iz), mat_frame, col, irot),
            ]
            for sx_l in (-1, 1):
                for sz_l in (-1, 1):
                    lx, lz = local_to_world(ix, iz, irot, sx_l * (iw / 2 - 0.06), sz_l * (idp / 2 - 0.06))
                    sub.append(make_uv_box(f"dk_leg_{idx}_{sx_l}_{sz_l}", (0.035, ih - 0.04, 0.035), (lx, (ih - 0.04) / 2, lz), mat_frame, col, irot))
            jd = join_objects(sub, f"Desk_{idx}", col)
            if jd:
                furn_parts.append(jd)
            continue

        furn_parts.append(make_uv_box(f"Item_{idx}", (iw, ih, idp), (ix, iy + ih / 2, iz), mat_it, col, irot))

    if furn_parts:
        furn_joined = join_objects(furn_parts, "Room_Furniture", col)
        if furn_joined:
            static_objs.append(furn_joined)
    static_objs.extend(wall_attached_objs)

    # Physical pendant fixtures for room lights (up to 4 + optional TV)
    raw_lights = [l for l in scene_in.get("lights", []) if l.get("kind") != "window_daylight"]
    if not raw_lights:
        raw_lights = [{"id": "main", "label": "Ceiling Pendant", "kind": "ceiling_pendant", "x": cx, "z": cz, "height": ceil_h - 0.58, "color": "#ffdfb0", "intensity": 2.4}]
    lamp_defs = []
    brass_p = make_color_mat("PendantBrass", "#c8a35a", 0.25, 0.85)
    for li, l in enumerate(raw_lights[:4]):
        lx, lz = float(l.get("x", cx)), float(l.get("z", cz))
        lh = min(ceil_h - 0.22, max(0.7, float(l.get("height", ceil_h - 0.58))))
        lname = f"lamp_{li}"
        if l.get("kind") == "ceiling_pendant":
            cord_len = max(0.15, ceil_h - lh)
            bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.008, depth=cord_len, location=t2b(lx, ceil_h - cord_len / 2, lz))
            cord = bpy.context.active_object; cord.data.materials.append(mat_frame); ensure_uv_names(cord)
            bpy.ops.mesh.primitive_cone_add(vertices=24, radius1=0.24, radius2=0.06, depth=0.16, location=t2b(lx, lh + 0.08, lz))
            cone = bpy.context.active_object; cone.data.materials.append(brass_p); ensure_uv_names(cone)
            bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.055, location=t2b(lx, lh - 0.01, lz))
            bulb = bpy.context.active_object; bulb.name = f"Dynamic_Bulb_{li}"
            bulb.data.materials.append(make_color_mat(f"Bulb_{li}", "#fff1d0", 0.2, 0.0, emissive_hex="#ffd27a", emissive_str=0.0))
            static_objs.extend([cord, cone])
            dynamic_objs.append(bulb)
        lamp_defs.append({
            "bake_name": lname,
            "id": str(l.get("id", f"lamp-{li}")),
            "label": str(l.get("label", f"Light {li + 1}")),
            "pos": [round(lx, 3), round(lh, 3), round(lz, 3)],
            "color": str(l.get("color", "#ffdfb0")),
            "energy": max(80.0, float(l.get("intensity", 2.2)) * 85.0),
            "radius": 0.16,
            "is_tv": False,
        })

    if tv_light_pos:
        lamp_defs.append({
            "bake_name": "lamp_tv",
            "id": "tv",
            "label": "TV Screen",
            "pos": [round(tv_light_pos[0], 3), round(tv_light_pos[1], 3), round(tv_light_pos[2], 3)],
            "color": "#7fb3ff",
            "energy": 95.0,
            "radius": 0.5,
            "is_tv": True,
        })
    if accent_light_positions:
        ax, az, ay = accent_light_positions[0]
        lamp_defs.append({
            "bake_name": "lamp_accent",
            "id": "accent",
            "label": "Headboard Glow",
            "pos": [round(ax, 3), round(ay, 3), round(az, 3)],
            "color": "#ffc67a",
            "energy": 140.0,
            "radius": 0.35,
            "is_tv": False,
        })

    return static_objs, glass_objs, dynamic_objs, ceil_obj, window_light_positions, lamp_defs, (cx, cz, W, D, ceil_h)


def setup_lm_uv(static_objs):
    for obj in static_objs:
        ensure_uv_names(obj)
        if "LM" not in obj.data.uv_layers:
            obj.data.uv_layers.new(name="LM")
        obj.data.uv_layers.active = obj.data.uv_layers["LM"]
        obj.data.uv_layers["LM"].active_render = False

    bpy.ops.object.select_all(action="DESELECT")
    for obj in static_objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = static_objs[0]

    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.005, scale_to_bounds=False)
    bpy.ops.uv.pack_islands(margin=0.004, rotate=True)
    bpy.ops.object.mode_set(mode="OBJECT")


def configure_cycles(samples):
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    s.cycles.device = "CPU"
    s.cycles.samples = samples
    s.cycles.use_denoising = False
    is_fast = samples <= 10
    s.cycles.max_bounces = 2 if is_fast else 3
    s.cycles.diffuse_bounces = 1 if is_fast else 2
    s.cycles.glossy_bounces = 1
    s.cycles.sample_clamp_indirect = 5.5
    s.cycles.sample_clamp_direct = 9.0
    s.render.bake.margin = 4 if is_fast else 5
    s.render.bake.use_clear = True


def attach_bake_target(static_objs, img):
    created, seen = [], set()
    for obj in static_objs:
        for slot in obj.material_slots:
            mat = slot.material
            if not mat or not mat.use_nodes or mat in seen:
                continue
            seen.add(mat)
            nt = mat.node_tree
            node = nt.nodes.new("ShaderNodeTexImage")
            node.image = img
            node.select = True
            nt.nodes.active = node
            uv_node = nt.nodes.new("ShaderNodeUVMap")
            uv_node.uv_map = "LM"
            nt.links.new(uv_node.outputs["UV"], node.inputs["Vector"])
            created.append((nt, node, uv_node))
    return created


def cleanup_bake_target(created):
    for nt, node, uv_node in created:
        nt.nodes.remove(node)
        nt.nodes.remove(uv_node)


def clear_lights():
    for o in list(bpy.data.objects):
        if o.type == "LIGHT":
            bpy.data.objects.remove(o, do_unlink=True)


def set_world(hex_col, strength):
    s = bpy.context.scene
    if not s.world:
        s.world = bpy.data.worlds.new("World")
    s.world.use_nodes = True
    bg = s.world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = hex_to_linear(hex_col)
        bg.inputs["Strength"].default_value = strength


def add_area(name, pos, rot_deg, hex_col, energy, sx, sy):
    ld = bpy.data.lights.new(name, type="AREA")
    ld.color = hex_to_linear(hex_col)[:3]
    ld.energy = energy
    ld.shape = "RECTANGLE"
    ld.size = sx
    ld.size_y = sy
    lo = bpy.data.objects.new(name, ld)
    lo.location = t2b(*pos)
    lo.rotation_euler = Euler([math.radians(a) for a in rot_deg], "XYZ")
    bpy.context.scene.collection.objects.link(lo)


def add_pt(name, pos, hex_col, energy, rad=0.16):
    ld = bpy.data.lights.new(name, type="POINT")
    ld.color = hex_to_linear(hex_col)[:3]
    ld.energy = energy
    ld.shadow_soft_size = rad
    lo = bpy.data.objects.new(name, ld)
    lo.location = t2b(*pos)
    bpy.context.scene.collection.objects.link(lo)


def bake_pass(objs, raw_dir, out_name, size, samples):
    bpy.context.scene.cycles.samples = samples
    img = bpy.data.images.new(out_name, width=size, height=size, alpha=False, float_buffer=True)
    created = attach_bake_target(objs, img)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objs:
        obj.data.uv_layers.active = obj.data.uv_layers["LM"]
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT"}, use_clear=True, margin=5)
    cleanup_bake_target(created)
    pixels = np.array(img.pixels[:], dtype=np.float32).reshape((size, size, 4))[:, :, :3]
    np.save(os.path.join(raw_dir, f"{out_name}.npy"), pixels)
    bpy.data.images.remove(img)


def main():
    args = parse_args()
    os.makedirs(args.raw_dir, exist_ok=True)
    os.makedirs(args.out_dir, exist_ok=True)

    with open(args.input, "r", encoding="utf-8") as f:
        scene_in = json.load(f)

    stage(5, "Building 3D room & importing Poly Haven models")
    static_objs, glass_objs, dynamic_objs, ceil_obj, win_lights, lamp_defs, bounds = build_room_from_json(scene_in)
    cx, cz, W, D, ceil_h = bounds

    stage(14, "Packing global lightmap UV atlas")
    setup_lm_uv(static_objs)

    for obj in static_objs:
        obj.data.uv_layers.active = obj.data.uv_layers["UVMap"]
        obj.data.uv_layers["UVMap"].active_render = True

    stage(20, "Exporting PBR GLB mesh")
    glb_path = os.path.join(args.out_dir, "home.glb")
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="JPEG",
        export_jpeg_quality=85,
    )

    # Save resolved bake metadata so encoder generates exact zones & pins!
    meta_out = {
        "id": scene_in.get("id", "custom"),
        "name": scene_in.get("name", "Custom Room"),
        "centerX": round(cx, 3),
        "centerZ": round(cz, 3),
        "widthM": round(W, 3),
        "depthM": round(D, 3),
        "ceilingHeight": round(ceil_h, 3),
        "lamps": lamp_defs,
    }
    with open(os.path.join(args.raw_dir, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta_out, f, indent=2)

    for g in glass_objs:
        g.hide_render = True
    configure_cycles(args.samples)

    # Helper to place window portals or gentle skylight fallback for windowless rooms
    def add_window_portals(hex_col, energy):
        if win_lights:
            for idx, (pos, rot, sx, sy) in enumerate(win_lights):
                add_area(f"WP_{idx}", pos, rot, hex_col, energy, sx, sy)
        else:
            add_area("SkylightFallback", (cx, ceil_h - 0.15, cz), (0, 0, 0), hex_col, energy * 0.9, W * 0.6, D * 0.6)

    stage(28, "Path-tracing morning daylight")
    clear_lights(); set_world("#cfe4ff", 1.25); add_window_portals("#fff3e0", 160)
    bake_pass(static_objs, args.raw_dir, "morning", args.size, args.samples)

    stage(42, "Path-tracing golden evening")
    clear_lights(); set_world("#5b4a70", 0.55); add_window_portals("#ffb074", 120)
    bake_pass(static_objs, args.raw_dir, "evening", args.size, args.samples)

    stage(55, "Path-tracing night moonlight")
    clear_lights(); set_world("#182542", 0.28); add_window_portals("#4f74b0", 42)
    bake_pass(static_objs, args.raw_dir, "night", args.size, args.samples)

    stage(66, "Path-tracing overcast daylight")
    clear_lights(); set_world("#cdd6de", 1.1); add_window_portals("#dce6f0", 140)
    bake_pass(static_objs, args.raw_dir, "cloudy", args.size, args.samples)

    stage(74, "Path-tracing open-top dollhouse fill")
    clear_lights(); set_world("#eef2f6", 1.2)
    ceil_obj.hide_render = True
    bake_pass([o for o in static_objs if o != ceil_obj], args.raw_dir, "fill", args.size, max(8, args.samples // 2))
    ceil_obj.hide_render = False

    # Individual per-lamp linear bakes
    n_lamps = max(1, len(lamp_defs))
    for li, ld in enumerate(lamp_defs):
        pct = 78 + int((li / n_lamps) * 14)
        stage(pct, f"Path-tracing {ld['label']}")
        clear_lights(); set_world("#000000", 0.0)
        add_pt(ld["bake_name"], tuple(ld["pos"]), "#ffffff", ld["energy"], rad=ld["radius"])
        bake_pass(static_objs, args.raw_dir, ld["bake_name"], args.size, args.samples)

    stage(92, "Cycles bake complete")


if __name__ == "__main__":
    main()
