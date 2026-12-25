"""
Builds the AAA-grade Grand Living & Dining Hall in Blender 5.3.1 using REAL CC0 Poly Haven
1k furniture models & PBR textures (herringbone parquet, plaster, walnut veneer), pleated
floor-to-ceiling curtains, slatted walnut TV feature wall, framed modern art, geometric woven
rug, arched brass floor lamp, and exports home.glb (preserving UV0 PBR maps + UV1 global LM atlas)
plus 10 linear Cycles lightmap passes (.npy) for instant 24h & per-lamp GPU blending!
"""
import math
import os
import sys
import numpy as np
import bpy
import bmesh
from mathutils import Vector, Euler, Matrix

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ASSETS_DIR = os.path.join(SCRIPT_DIR, "assets")
MODELS_DIR = os.path.join(ASSETS_DIR, "models")
TEX_DIR = os.path.join(ASSETS_DIR, "textures")
CUSTOM_TEX = os.path.join(TEX_DIR, "custom")
RAW_DIR = os.path.join(SCRIPT_DIR, "raw_bakes")
OUT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", "..", "public", "immersive", "grand-hall"))
os.makedirs(RAW_DIR, exist_ok=True)
os.makedirs(OUT_DIR, exist_ok=True)

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
LM_SIZE = int(argv[0]) if len(argv) >= 1 else 1536
SAMPLES = int(argv[1]) if len(argv) >= 2 else 24

W, D, H = 9.0, 6.2, 3.1
THICK = 0.16

print(f"[aaa-bake] LM_SIZE={LM_SIZE}, SAMPLES={SAMPLES}")


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear(hex_str):
    h = hex_str.lstrip("#")
    return (
        srgb_to_linear(int(h[0:2], 16) / 255.0),
        srgb_to_linear(int(h[2:4], 16) / 255.0),
        srgb_to_linear(int(h[4:6], 16) / 255.0),
        1.0,
    )


def t2b(tx, ty, tz):
    """Three.js Y-up -> Blender Z-up."""
    return (tx, -tz, ty)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_color_mat(name, color_hex, roughness=0.65, metalness=0.02, alpha=1.0, emissive_hex=None, emissive_str=0.0):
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


def make_textured_mat(name, diff_path, rough_path=None, norm_path=None, tint_hex=None, roughness=0.6, metalness=0.02, uv_scale=(1.0, 1.0)):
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
        nmap.inputs["Strength"].default_value = 0.55
        nt.links.new(mapping.outputs["Vector"], ntex.inputs["Vector"])
        nt.links.new(ntex.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def make_uv_box(name, size_three, pos_three, mat, collection, rot_z=0.0, uv_tile=(1.0, 1.0)):
    """Creates a box with clean box-projected UVMap coordinates scaled in world meters."""
    w, h, d = size_three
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
                loop[uv_layer].uv = ((v.x / max(0.001, w) + 0.5) * uv_tile[0], (v.y / max(0.001, d) + 0.5) * uv_tile[1])
            elif abs(n.y) > 0.7:
                loop[uv_layer].uv = ((v.x / max(0.001, w) + 0.5) * uv_tile[0], (v.z / max(0.001, h) + 0.5) * uv_tile[1])
            else:
                loop[uv_layer].uv = ((v.y / max(0.001, d) + 0.5) * uv_tile[0], (v.z / max(0.001, h) + 0.5) * uv_tile[1])
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.location = t2b(*pos_three)
    obj.rotation_euler = Euler((0.0, 0.0, rot_z), "XYZ")
    obj.data.materials.append(mat)
    collection.objects.link(obj)
    return obj


def join_objects(objs, name, collection):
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
    if joined.name not in collection.objects:
        collection.objects.link(joined)
    return joined


def ensure_uv_names(obj):
    if len(obj.data.uv_layers) == 0:
        obj.data.uv_layers.new(name="UVMap")
    else:
        obj.data.uv_layers[0].name = "UVMap"


def import_polyhaven(model_id, name, pos_three, rot_y, target_w=None, target_h=None, target_d=None, collection=None):
    gltf_path = os.path.join(MODELS_DIR, model_id, f"{model_id}.gltf")
    if not os.path.exists(gltf_path):
        print(f"[warn] missing Poly Haven model: {gltf_path}")
        return None
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=gltf_path)
    imported = [o for o in bpy.data.objects if o not in before and o.type == "MESH"]
    if not imported:
        return None
    for o in imported:
        ensure_uv_names(o)
    joined = join_objects(imported, name, collection)
    if not joined:
        return None

    # Normalize origin to bottom-center & apply desired real-world scale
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
    for v in joined.data.vertices:
        wv = joined.matrix_world @ v.co
        v.co = Vector(((wv.x - cx) * sx, (wv.y - cy) * sy, (wv.z - min_z) * sz))
    joined.data.update()
    joined.matrix_world = Matrix.Identity(4)
    joined.location = t2b(*pos_three)
    joined.rotation_euler = Euler((0.0, 0.0, rot_y), "XYZ")
    bpy.ops.object.select_all(action="DESELECT")
    joined.select_set(True)
    bpy.context.view_layer.objects.active = joined
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    return joined


def make_pleated_curtain(name, pos_three, width, height, rot_z, mat, collection):
    """Builds soft floor-to-ceiling pleated linen curtain drapery."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    segs_x = max(14, int(width * 24))
    segs_y = 6
    verts_grid = []
    for iy in range(segs_y + 1):
        row = []
        v_frac = iy / segs_y
        y = v_frac * height
        for ix in range(segs_x + 1):
            u_frac = ix / segs_x
            x = (u_frac - 0.5) * width
            pleat = math.sin(u_frac * math.pi * 10.0) * (0.055 + 0.02 * (1.0 - v_frac))
            row.append(bm.verts.new((x, pleat, y)))
        verts_grid.append(row)
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for iy in range(segs_y):
        for ix in range(segs_x):
            f = bm.faces.new([verts_grid[iy][ix], verts_grid[iy][ix + 1], verts_grid[iy + 1][ix + 1], verts_grid[iy + 1][ix]])
            f.smooth = True
            for loop in f.loops:
                loop[uv_layer].uv = (loop.vert.co.x / max(0.01, width) + 0.5, loop.vert.co.z / max(0.01, height))
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = t2b(*pos_three)
    obj.rotation_euler = Euler((0.0, 0.0, rot_z), "XYZ")
    obj.data.materials.append(mat)
    collection.objects.link(obj)
    return obj


def make_arc_floor_lamp(pos_three, collection):
    """Sculptural curved brass arc floor lamp with linen drum shade."""
    brass = make_color_mat("ArcBrass", "#c8a35a", 0.25, 0.88)
    marble = make_color_mat("ArcMarble", "#252629", 0.28, 0.1)
    shade = make_color_mat("ArcShade", "#f7efe0", 0.82, 0.0, emissive_hex="#ffd28a", emissive_str=0.0)
    parts = []
    bpy.ops.mesh.primitive_cylinder_add(vertices=28, radius=0.19, depth=0.04, location=t2b(pos_three[0], 0.02, pos_three[2]))
    base = bpy.context.active_object
    base.data.materials.append(marble)
    ensure_uv_names(base)
    parts.append(base)

    # Curved stem arcing toward room center (+X)
    curve_data = bpy.data.curves.new("ArcCurve", type="CURVE")
    curve_data.dimensions = "3D"
    curve_data.bevel_depth = 0.014
    curve_data.bevel_resolution = 4
    spline = curve_data.splines.new("BEZIER")
    pts = [
        (pos_three[0], 0.04, pos_three[2]),
        (pos_three[0], 1.55, pos_three[2]),
        (pos_three[0] + 0.35, 2.08, pos_three[2] + 0.18),
        (pos_three[0] + 0.72, 1.88, pos_three[2] + 0.38),
    ]
    spline.bezier_points.add(len(pts) - 1)
    for idx, p in enumerate(pts):
        bp = spline.bezier_points[idx]
        bp.co = t2b(*p)
        bp.handle_left_type = "AUTO"
        bp.handle_right_type = "AUTO"
    curve_obj = bpy.data.objects.new("ArcStem", curve_data)
    curve_obj.data.materials.append(brass)
    collection.objects.link(curve_obj)
    bpy.ops.object.select_all(action="DESELECT")
    curve_obj.select_set(True)
    bpy.context.view_layer.objects.active = curve_obj
    bpy.ops.object.convert(target="MESH")
    stem = bpy.context.active_object
    ensure_uv_names(stem)
    parts.append(stem)

    # Drum shade (dynamic glowing bulb stays separate!)
    shade_pos = (pos_three[0] + 0.72, 1.72, pos_three[2] + 0.38)
    bpy.ops.mesh.primitive_cylinder_add(vertices=28, radius=0.22, depth=0.26, location=t2b(*shade_pos))
    sh = bpy.context.active_object
    sh.data.materials.append(shade)
    sh.name = "Dynamic_ArcShade"
    ensure_uv_names(sh)
    return parts, sh, (shade_pos[0], 1.62, shade_pos[2])


def build_wall_side(side, start_three, end_three, openings, mat_wall, mat_trim, mat_frame, mat_glass, col):
    sx, sz = start_three
    ex, ez = end_three
    dx, dz = ex - sx, ez - sz
    length = math.hypot(dx, dz)
    angle = math.atan2(dz, dx)
    dir_x, dir_z = dx / length, dz / length
    nx, nz = -dir_z, dir_x
    rot_z = -angle

    def wpos(lx, ly, off=0.0):
        return (sx + dir_x * lx + nx * off, ly, sz + dir_z * lx + nz * off)

    xs = sorted(set([0.0, length] + [max(0.02, o["at"] - o["w"] / 2) for o in openings] + [min(length - 0.02, o["at"] + o["w"] / 2) for o in openings]))
    ys = sorted(set([0.0, H] + [max(0.0, o["sill"]) for o in openings] + [min(H, o["sill"] + o["h"]) for o in openings]))
    parts = []
    glass_objs = []

    for i in range(len(xs) - 1):
        x0, x1 = xs[i], xs[i + 1]
        if x1 - x0 < 0.005:
            continue
        cx = (x0 + x1) / 2
        for j in range(len(ys) - 1):
            y0, y1 = ys[j], ys[j + 1]
            if y1 - y0 < 0.005:
                continue
            cy = (y0 + y1) / 2
            if any(cx > o["at"] - o["w"] / 2 + 0.001 and cx < o["at"] + o["w"] / 2 - 0.001 and cy > o["sill"] + 0.001 and cy < o["sill"] + o["h"] - 0.001 for o in openings):
                continue
            parts.append(make_uv_box(f"wp_{side}_{i}_{j}", (x1 - x0, y1 - y0, THICK), wpos(cx, cy), mat_wall, col, rot_z=rot_z, uv_tile=((x1 - x0) / 2.2, (y1 - y0) / 2.2)))

    # Baseboard
    doors = sorted([(o["at"] - o["w"] / 2, o["at"] + o["w"] / 2) for o in openings if o["type"] == "door"])
    cur = 0.0
    for d0, d1 in doors + [(length, length)]:
        if d0 > cur + 0.04:
            parts.append(make_uv_box(f"bb_{side}_{cur:.2f}", (d0 - cur, 0.1, THICK + 0.016), wpos((cur + d0) / 2, 0.05), mat_trim, col, rot_z=rot_z))
        cur = max(cur, d1)

    for o in openings:
        ft = 0.055
        ow, oh, osill, ox = o["w"], o["h"], o["sill"], o["at"]
        if o["type"] == "window":
            parts.append(make_uv_box(f"wf_t_{o['id']}", (ow, ft, THICK + 0.03), wpos(ox, osill + oh - ft / 2), mat_frame, col, rot_z))
            parts.append(make_uv_box(f"wf_b_{o['id']}", (ow + 0.08, ft, THICK + 0.09), wpos(ox, osill + ft / 2), mat_frame, col, rot_z))
            parts.append(make_uv_box(f"wf_l_{o['id']}", (ft, oh, THICK + 0.03), wpos(ox - ow / 2 + ft / 2, osill + oh / 2), mat_frame, col, rot_z))
            parts.append(make_uv_box(f"wf_r_{o['id']}", (ft, oh, THICK + 0.03), wpos(ox + ow / 2 - ft / 2, osill + oh / 2), mat_frame, col, rot_z))
            parts.append(make_uv_box(f"wf_m_{o['id']}", (0.035, oh - ft, 0.04), wpos(ox, osill + oh / 2), mat_frame, col, rot_z))
            glass_objs.append(make_uv_box(f"Glass_{side}_{o['id']}", (ow - ft, oh - ft, 0.012), wpos(ox, osill + oh / 2), mat_glass, col, rot_z))
        else:
            parts.append(make_uv_box(f"df_t_{o['id']}", (ow, ft, THICK + 0.03), wpos(ox, oh - ft / 2), mat_frame, col, rot_z))
            parts.append(make_uv_box(f"df_l_{o['id']}", (ft, oh, THICK + 0.03), wpos(ox - ow / 2 + ft / 2, oh / 2), mat_frame, col, rot_z))
            parts.append(make_uv_box(f"df_r_{o['id']}", (ft, oh, THICK + 0.03), wpos(ox + ow / 2 - ft / 2, oh / 2), mat_frame, col, rot_z))
            if o.get("sliding"):
                parts.append(make_uv_box(f"df_m_{o['id']}", (0.04, oh - ft, 0.04), wpos(ox, oh / 2), mat_frame, col, rot_z))
                glass_objs.append(make_uv_box(f"Glass_{side}_{o['id']}", (ow - ft, oh - ft, 0.02), wpos(ox, oh / 2), mat_glass, col, rot_z))
            else:
                mat_oak_door = make_textured_mat("DoorOak", os.path.join(TEX_DIR, "american_walnut_veneer", "diffuse.jpg"), os.path.join(TEX_DIR, "american_walnut_veneer", "roughness.jpg"), None, None, 0.45, 0.02, (1.0, 2.0))
                parts.append(make_uv_box(f"dl_{o['id']}", (ow - ft * 2, oh - ft, 0.045), wpos(ox, (oh - ft) / 2), mat_oak_door, col, rot_z + 0.25))

    return join_objects(parts, f"Wall_{side}", col), glass_objs


def build_scene():
    clear_scene()
    col = bpy.context.scene.collection
    static_objs, glass_objs, dynamic_objs = [], [], []

    # Rich PBR Materials from Poly Haven CC0!
    mat_floor = make_textured_mat(
        "HerringboneFloor",
        os.path.join(TEX_DIR, "herringbone_parquet", "diffuse.jpg"),
        os.path.join(TEX_DIR, "herringbone_parquet", "roughness.jpg"),
        os.path.join(TEX_DIR, "herringbone_parquet", "normal.jpg"),
        roughness=0.45,
        metalness=0.02,
        uv_scale=(1.0, 1.0),
    )
    mat_wall_cream = make_textured_mat(
        "PlasterCream",
        os.path.join(TEX_DIR, "painted_plaster_wall", "diffuse.jpg"),
        os.path.join(TEX_DIR, "painted_plaster_wall", "roughness.jpg"),
        os.path.join(TEX_DIR, "painted_plaster_wall", "normal.jpg"),
        tint_hex="#f3eee4",
        roughness=0.88,
    )
    mat_wall_sage = make_textured_mat(
        "PlasterSage",
        os.path.join(TEX_DIR, "painted_plaster_wall", "diffuse.jpg"),
        os.path.join(TEX_DIR, "painted_plaster_wall", "roughness.jpg"),
        os.path.join(TEX_DIR, "painted_plaster_wall", "normal.jpg"),
        tint_hex="#738068",
        roughness=0.9,
    )
    mat_walnut = make_textured_mat(
        "WalnutSlats",
        os.path.join(TEX_DIR, "american_walnut_veneer", "diffuse.jpg"),
        os.path.join(TEX_DIR, "american_walnut_veneer", "roughness.jpg"),
        os.path.join(TEX_DIR, "american_walnut_veneer", "normal.jpg"),
        roughness=0.48,
    )
    mat_ceil = make_color_mat("CeilingMat", "#f5f1ea", 0.94)
    mat_trim = make_color_mat("BaseboardTrim", "#e8e2d8", 0.65)
    mat_frame = make_color_mat("BlackAluminum", "#1f2329", 0.34, 0.72)
    mat_glass = make_color_mat("ClearGlass", "#d4ecff", 0.05, 0.04, alpha=0.18)
    mat_curtain = make_color_mat("LinenCurtain", "#ebe4d6", 0.94)
    mat_rug = make_textured_mat("GeometricRug", os.path.join(CUSTOM_TEX, "rug_geometric.jpg"), None, None, None, 0.95)
    mat_art = make_textured_mat("ModernArt", os.path.join(CUSTOM_TEX, "wall_art_modern.jpg"), None, None, None, 0.55)

    # Floor & Ceiling
    floor = make_uv_box("Room_Floor", (W, 0.06, D), (0, -0.03, 0), mat_floor, col, uv_tile=(5.0, 3.4))
    ceil = make_uv_box("Room_Ceiling", (W + 0.02, 0.06, D + 0.02), (0, H + 0.03, 0), mat_ceil, col)
    static_objs.extend([floor, ceil])

    # Walls with real openings (north = sage accent wall!)
    hw, hd = W / 2, D / 2
    walls_spec = [
        ("north", (-hw, -hd), (hw, -hd), [
            {"id": "n1", "type": "window", "at": 2.6, "w": 2.3, "h": 1.85, "sill": 0.65},
            {"id": "n2", "type": "window", "at": 6.4, "w": 2.1, "h": 1.85, "sill": 0.65},
        ], mat_wall_sage),
        ("east", (hw, -hd), (hw, hd), [
            {"id": "balcony", "type": "door", "at": 3.1, "w": 2.8, "h": 2.45, "sill": 0.0, "sliding": True},
        ], mat_wall_cream),
        ("south", (hw, hd), (-hw, hd), [], mat_wall_cream),
        ("west", (-hw, hd), (-hw, -hd), [
            {"id": "entry", "type": "door", "at": 1.2, "w": 1.0, "h": 2.25, "sill": 0.0},
        ], mat_wall_cream),
    ]
    for side, s_pt, e_pt, ops, mat in walls_spec:
        wobj, gs = build_wall_side(side, s_pt, e_pt, ops, mat, mat_trim, mat_frame, mat_glass, col)
        static_objs.append(wobj)
        glass_objs.extend(gs)

    # Vertical slatted walnut TV feature wall (south wall lounge zone!)
    slat_parts = [make_uv_box("slat_back", (3.2, H - 0.1, 0.03), (-2.0, H / 2, hd - 0.1), make_color_mat("SlatDark", "#1c1917", 0.9), col)]
    for i in range(28):
        sx = -3.52 + i * 0.115
        slat_parts.append(make_uv_box(f"slat_{i}", (0.048, H - 0.1, 0.04), (sx, H / 2, hd - 0.13), mat_walnut, col, uv_tile=(0.2, 1.5)))
    static_objs.append(join_objects(slat_parts, "Wall_south_slats", col))

    # Pleated floor-to-ceiling curtains framing windows & balcony door!
    static_objs.append(make_pleated_curtain("Curtain_n1L", (-3.22, 0, -hd + 0.22), 0.72, H - 0.05, 0.0, mat_curtain, col))
    static_objs.append(make_pleated_curtain("Curtain_n1R", (-0.58, 0, -hd + 0.22), 0.72, H - 0.05, 0.0, mat_curtain, col))
    static_objs.append(make_pleated_curtain("Curtain_n2L", (0.62, 0, -hd + 0.22), 0.72, H - 0.05, 0.0, mat_curtain, col))
    static_objs.append(make_pleated_curtain("Curtain_n2R", (3.18, 0, -hd + 0.22), 0.72, H - 0.05, 0.0, mat_curtain, col))
    static_objs.append(make_pleated_curtain("Curtain_eL", (hw - 0.24, 0, -1.68), 0.85, H - 0.05, -math.pi / 2, mat_curtain, col))
    static_objs.append(make_pleated_curtain("Curtain_eR", (hw - 0.24, 0, 1.68), 0.85, H - 0.05, -math.pi / 2, mat_curtain, col))

    # Framed Modern Art on north sage wall between the two windows!
    art_frame = make_uv_box("ArtFrame", (0.86, 1.12, 0.04), (0.0, 1.68, -hd + 0.11), mat_frame, col)
    art_canvas = make_uv_box("ArtCanvas", (0.78, 1.04, 0.015), (0.0, 1.68, -hd + 0.135), mat_art, col)
    static_objs.extend([art_frame, art_canvas])

    # Geometric Woven Area Rug
    rug = make_uv_box("LoungeRug", (3.5, 0.014, 2.45), (-2.0, 0.008, 0.25), mat_rug, col)
    static_objs.append(rug)

    # Real Poly Haven CC0 Furniture Models!
    ph_objs = [
        import_polyhaven("sofa_03", "Sofa_Main", (-2.0, 0, -0.95), 0.0, target_w=2.65, collection=col),
        import_polyhaven("mid_century_lounge_chair", "Chair_Lounge", (-3.55, 0, 0.35), math.pi / 2.4, target_w=0.82, collection=col),
        import_polyhaven("modern_coffee_table_02", "CoffeeTable", (-2.0, 0, 0.28), 0.0, target_w=1.35, collection=col),
        import_polyhaven("dining_table", "DiningTable", (2.15, 0, 0.15), 0.0, target_w=1.95, collection=col),
        import_polyhaven("dining_chair_02", "DChair_1", (1.5, 0, -0.68), 0.0, target_h=0.85, collection=col),
        import_polyhaven("dining_chair_02", "DChair_2", (2.75, 0, -0.68), 0.0, target_h=0.85, collection=col),
        import_polyhaven("dining_chair_02", "DChair_3", (1.5, 0, 0.98), math.pi, target_h=0.85, collection=col),
        import_polyhaven("dining_chair_02", "DChair_4", (2.75, 0, 0.98), math.pi, target_h=0.85, collection=col),
        import_polyhaven("modern_wooden_cabinet", "Sideboard", (2.25, 0, hd - 0.36), math.pi, target_w=1.75, collection=col),
        import_polyhaven("modern_wooden_cabinet", "MediaConsole", (-2.0, 0, hd - 0.38), math.pi, target_w=2.15, collection=col),
        import_polyhaven("calathea_orbifolia_01", "Plant_North", (-0.15, 0, -hd + 0.55), 0.4, target_h=1.18, collection=col),
        import_polyhaven("potted_plant_02", "Plant_Corner", (3.85, 0, -hd + 0.65), 1.2, target_h=1.32, collection=col),
    ]
    static_objs.extend([o for o in ph_objs if o])

    # TV bezel (static) + dynamic glowing screen!
    tv_bezel = make_uv_box("TvBezel", (1.76, 1.0, 0.05), (-2.0, 1.56, hd - 0.19), mat_frame, col)
    static_objs.append(tv_bezel)
    tv_scr = make_uv_box("Dynamic_TvScreen", (1.68, 0.92, 0.01), (-2.0, 1.56, hd - 0.222), make_color_mat("TvScrMat", "#0f172a", 0.15, 0.2), col)
    dynamic_objs.append(tv_scr)

    # Sculptural Brass Arc Floor Lamp beside sofa!
    arc_parts, arc_shade, arc_light_pos = make_arc_floor_lamp((-3.75, 0, -1.35), col)
    static_objs.extend(arc_parts)
    dynamic_objs.append(arc_shade)

    # Designer Ceiling Pendant Fixtures (lounge + dining)
    brass_p = make_color_mat("PendantBrass", "#c8a35a", 0.25, 0.85)
    for lid, lx, lz in [("lounge", -2.0, 0.2), ("dining", 2.15, 0.15)]:
        bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.008, depth=0.62, location=t2b(lx, H - 0.31, lz))
        cord = bpy.context.active_object
        cord.data.materials.append(mat_frame)
        ensure_uv_names(cord)
        bpy.ops.mesh.primitive_cone_add(vertices=28, radius1=0.28, radius2=0.07, depth=0.18, location=t2b(lx, H - 0.62, lz))
        cone = bpy.context.active_object
        cone.data.materials.append(brass_p)
        ensure_uv_names(cone)
        bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=0.06, location=t2b(lx, H - 0.72, lz))
        bulb = bpy.context.active_object
        bulb.name = f"Dynamic_Bulb_{lid}"
        bulb.data.materials.append(make_color_mat(f"Bulb_{lid}", "#fff1d0", 0.2, 0.0, emissive_hex="#ffd27a", emissive_str=0.0))
        static_objs.extend([cord, cone])
        dynamic_objs.append(bulb)

    # Join furniture cleanly so UV pack is fast while keeping walls, ceiling, slats, TV bezel, art, and curtains separate for clean cutaway!
    keep_sep = {
        "Room_Floor",
        "Room_Ceiling",
        "Wall_north",
        "Wall_east",
        "Wall_south",
        "Wall_west",
        "Wall_south_slats",
        "TvBezel",
        "ArtFrame",
        "ArtCanvas",
        "Curtain_n1L",
        "Curtain_n1R",
        "Curtain_n2L",
        "Curtain_n2R",
        "Curtain_eL",
        "Curtain_eR",
    }
    kept = [o for o in static_objs if o.name in keep_sep]
    to_join = [o for o in static_objs if o.name not in keep_sep]
    furn = join_objects(to_join, "Room_Furniture", col)
    static_objs = kept + ([furn] if furn else [])

    return static_objs, glass_objs, dynamic_objs, ceil, arc_light_pos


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
    print(f"[aaa-bake] Packed global LM UV across {len(static_objs)} objects")


def configure_cycles(samples):
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    s.cycles.device = "CPU"
    s.cycles.samples = samples
    s.cycles.use_denoising = False
    s.cycles.max_bounces = 4
    s.cycles.diffuse_bounces = 3
    s.cycles.glossy_bounces = 1
    s.cycles.sample_clamp_indirect = 6.0
    s.cycles.sample_clamp_direct = 10.0
    s.render.bake.margin = 6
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


def add_sun(hex_col, energy, rot_deg):
    ld = bpy.data.lights.new("Sun", type="SUN")
    ld.color = hex_to_linear(hex_col)[:3]
    ld.energy = energy
    ld.angle = math.radians(5.5)
    lo = bpy.data.objects.new("Sun", ld)
    lo.rotation_euler = Euler([math.radians(a) for a in rot_deg], "XYZ")
    bpy.context.scene.collection.objects.link(lo)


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


def add_pt(name, pos, hex_col, energy, rad=0.14):
    ld = bpy.data.lights.new(name, type="POINT")
    ld.color = hex_to_linear(hex_col)[:3]
    ld.energy = energy
    ld.shadow_soft_size = rad
    lo = bpy.data.objects.new(name, ld)
    lo.location = t2b(*pos)
    bpy.context.scene.collection.objects.link(lo)


def bake_pass(objs, out_name, samples=SAMPLES):
    bpy.context.scene.cycles.samples = samples
    img = bpy.data.images.new(out_name, width=LM_SIZE, height=LM_SIZE, alpha=False, float_buffer=True)
    created = attach_bake_target(objs, img)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objs:
        obj.data.uv_layers.active = obj.data.uv_layers["LM"]
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]

    print(f"[aaa-bake] Baking {out_name} ({LM_SIZE}x{LM_SIZE}, {samples} spp)...")
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT"}, use_clear=True, margin=6)
    cleanup_bake_target(created)

    pixels = np.array(img.pixels[:], dtype=np.float32).reshape((LM_SIZE, LM_SIZE, 4))[:, :, :3]
    np.save(os.path.join(RAW_DIR, f"{out_name}.npy"), pixels)
    bpy.data.images.remove(img)
    print(f"[aaa-bake] Saved {out_name}.npy (max={float(pixels.max()):.3f})")


def main():
    static_objs, glass_objs, dynamic_objs, ceil_obj, arc_light_pos = build_scene()
    setup_lm_uv(static_objs)

    for obj in static_objs:
        obj.data.uv_layers.active = obj.data.uv_layers["UVMap"]
        obj.data.uv_layers["UVMap"].active_render = True

    glb_path = os.path.join(OUT_DIR, "home.glb")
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
    print(f"[aaa-export] Wrote {glb_path} ({os.path.getsize(glb_path)/1024/1024:.2f} MB)")

    for g in glass_objs:
        g.hide_render = True

    configure_cycles(SAMPLES)

    # 4 daylight moods
    clear_lights(); set_world("#cfe4ff", 1.25)
    add_sun("#ffe6c0", 5.2, (52, 0, -28))
    add_area("WN1", (-1.9, 1.55, -2.92), (90, 0, 0), "#fff2dc", 170, 2.2, 1.7)
    add_area("WN2", (1.9, 1.55, -2.92), (90, 0, 0), "#fff2dc", 170, 2.2, 1.7)
    add_area("DE", (4.35, 1.25, 0.0), (90, 0, 90), "#d9ecff", 240, 2.6, 2.3)
    bake_pass(static_objs, "morning")

    clear_lights(); set_world("#5b4a70", 0.52)
    add_sun("#ff9f5a", 4.2, (70, 0, -45))
    add_area("WN1", (-1.9, 1.55, -2.92), (90, 0, 0), "#ffb074", 125, 2.2, 1.7)
    add_area("WN2", (1.9, 1.55, -2.92), (90, 0, 0), "#ffb074", 125, 2.2, 1.7)
    add_area("DE", (4.35, 1.25, 0.0), (90, 0, 90), "#8d99c7", 110, 2.6, 2.3)
    bake_pass(static_objs, "evening")

    clear_lights(); set_world("#182542", 0.28)
    add_area("WN1", (-1.9, 1.55, -2.92), (90, 0, 0), "#4b6fa8", 38, 2.2, 1.7)
    add_area("WN2", (1.9, 1.55, -2.92), (90, 0, 0), "#4b6fa8", 38, 2.2, 1.7)
    add_area("DE", (4.35, 1.25, 0.0), (90, 0, 90), "#355387", 36, 2.6, 2.3)
    bake_pass(static_objs, "night")

    clear_lights(); set_world("#cdd6de", 1.1)
    add_area("WN1", (-1.9, 1.55, -2.92), (90, 0, 0), "#dce6f0", 155, 2.2, 1.7)
    add_area("WN2", (1.9, 1.55, -2.92), (90, 0, 0), "#dce6f0", 155, 2.2, 1.7)
    add_area("DE", (4.35, 1.25, 0.0), (90, 0, 90), "#dce6f0", 165, 2.6, 2.3)
    bake_pass(static_objs, "cloudy")

    # Fill (open-top)
    clear_lights(); set_world("#eef2f6", 1.25)
    ceil_obj.hide_render = True
    bake_pass([o for o in static_objs if o != ceil_obj], "fill", samples=max(12, SAMPLES // 2))
    ceil_obj.hide_render = False

    # 5 individual white per-lamp linear bakes
    for lname, lpos, lenergy, lrad in [
        ("lamp_lounge", (-2.0, H - 0.78, 0.2), 230.0, 0.16),
        ("lamp_dining", (2.15, H - 0.78, 0.15), 230.0, 0.16),
        ("lamp_floor", arc_light_pos, 150.0, 0.16),
        ("lamp_tv", (-2.0, 1.56, 2.75), 95.0, 0.55),
        ("lamp_accent", (2.25, 1.45, 2.5), 90.0, 0.18),
    ]:
        clear_lights(); set_world("#000000", 0.0)
        add_pt(lname, lpos, "#ffffff", lenergy, rad=lrad)
        bake_pass(static_objs, lname, samples=SAMPLES)

    print("[aaa-bake] ALL DONE!")


if __name__ == "__main__":
    main()
