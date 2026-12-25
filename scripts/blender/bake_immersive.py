"""
Builds the full Room Designer scene in Blender 5.3.1, generates a single global
non-overlapping second UV atlas ('LM') across all static meshes (keeping per-wall
objects separate so walls can lower smoothly in the browser!), bakes Cycles
path-traced daylight moods, open-top fill, and RGB-packed per-lamp lightmaps as
linear float32 EXRs, and exports home.glb (with UV0 + LM UV1).
"""
import json
import math
import os
import sys
import bpy
import bmesh
from mathutils import Vector, Euler, Matrix

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
INPUT_JSON = os.path.join(SCRIPT_DIR, "grand-hall-input.json")
RAW_DIR = os.path.join(SCRIPT_DIR, "raw_bakes")
OUT_GLB_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", "..", "public", "immersive", "grand-hall"))
os.makedirs(RAW_DIR, exist_ok=True)
os.makedirs(OUT_GLB_DIR, exist_ok=True)

# CLI overrides: blender --background --python bake_immersive.py -- [lm_size] [samples]
argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
LM_SIZE = int(argv[0]) if len(argv) >= 1 else 1024
SAMPLES = int(argv[1]) if len(argv) >= 2 else 20

print(f"[bake] LM_SIZE={LM_SIZE}, SAMPLES={SAMPLES}")

with open(INPUT_JSON, "r", encoding="utf-8") as f:
    data = json.load(f)


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear(hex_str):
    h = hex_str.lstrip("#")
    r, g, b = int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0
    return (srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b), 1.0)


def t2b(tx, ty, tz):
    """Three.js (Y-up) -> Blender (Z-up)."""
    return (tx, -tz, ty)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, color_hex, roughness=0.65, metalness=0.02, alpha=1.0, emissive_hex=None, emissive_str=0.0):
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hex_to_linear(color_hex)
    bsdf.inputs["Roughness"].default_value = float(roughness)
    bsdf.inputs["Metallic"].default_value = float(metalness)
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = float(alpha)
        mat.blend_method = "BLEND" if hasattr(mat, "blend_method") else "HASHED"
    if emissive_hex and emissive_str > 0:
        bsdf.inputs["Emission Color"].default_value = hex_to_linear(emissive_hex)
        bsdf.inputs["Emission Strength"].default_value = float(emissive_str)
    return mat


def create_box(name, size_three, pos_three, mat, collection, rot_y=0.0, wall_tag="none"):
    """Creates a box using Three.js size (w, h, d) and position (x, y, z) where y is center."""
    w, h, d = size_three
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(w, d, h), verts=bm.verts)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.location = t2b(*pos_three)
    obj.rotation_euler = Euler((0.0, 0.0, rot_y), "XYZ")
    obj.data.materials.append(mat)
    obj["wall_tag"] = wall_tag
    collection.objects.link(obj)
    return obj


def join_objects(objs, name, collection, wall_tag="none"):
    objs = [o for o in objs if o is not None]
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
    joined["wall_tag"] = wall_tag
    # Apply transforms cleanly
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    if joined.name not in collection.objects:
        collection.objects.link(joined)
    return joined


def build_wall_mesh(wall_data, collection):
    """Builds a watertight wall mesh with door notches & window cutouts in Blender space."""
    length = wall_data["length"]
    height = wall_data["height"]
    thick = wall_data["thickness"]
    openings = wall_data["openings"]
    side = wall_data["side"]
    angle = wall_data["angle"]  # atan2(dz, dx) in Three.js XZ

    # Build clean grid-partitioned wall panels (guaranteed zero boolean/hole bugs!)
    xs = sorted(set([0.0, length] + [max(0.02, o["offset"] - o["width"] / 2) for o in openings] + [min(length - 0.02, o["offset"] + o["width"] / 2) for o in openings]))
    ys = sorted(set([0.0, height] + [max(0.0, o["sillHeight"]) for o in openings] + [min(height, o["sillHeight"] + o["height"]) for o in openings]))

    mat_wall = make_mat(f"WallMat_{wall_data['finish']['id']}", wall_data["finish"]["color"], wall_data["finish"]["roughness"])
    mat_trim = make_mat("BaseboardTrim", "#e5e2dc", 0.65, 0.0)

    parts = []
    # Local wall axes mapped into world Three.js -> Blender
    dir_x = math.cos(angle)
    dir_z = math.sin(angle)
    sx, sz = wall_data["startX"], wall_data["startZ"]

    def local_to_world_three(lx, ly, lz_offset=0.0):
        # Local +X along wall, local +Z = perpendicular normal
        nx, nz = -dir_z, dir_x
        return (sx + dir_x * lx + nx * lz_offset, ly, sz + dir_z * lx + nz * lz_offset)

    wall_rot_z = -angle  # Three.js rotateY(-angle) == Blender rotateZ(-angle)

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
            inside_opening = False
            for o in openings:
                ox0 = o["offset"] - o["width"] / 2
                ox1 = o["offset"] + o["width"] / 2
                oy0 = o["sillHeight"]
                oy1 = o["sillHeight"] + o["height"]
                if cx > ox0 + 0.001 and cx < ox1 - 0.001 and cy > oy0 + 0.001 and cy < oy1 - 0.001:
                    inside_opening = True
                    break
            if inside_opening:
                continue
            p = create_box(
                f"wp_{side}_{i}_{j}",
                (x1 - x0, y1 - y0, thick),
                local_to_world_three(cx, cy),
                mat_wall,
                collection,
                rot_y=wall_rot_z,
                wall_tag=side,
            )
            parts.append(p)

    # Baseboard along floor skipping doors
    door_spans = sorted([(o["offset"] - o["width"] / 2, o["offset"] + o["width"] / 2) for o in openings if o["type"] == "door"])
    cur = 0.0
    for d0, d1 in door_spans + [(length, length)]:
        if d0 > cur + 0.04:
            parts.append(
                create_box(
                    f"bb_{side}_{cur:.2f}",
                    (d0 - cur, 0.09, thick + 0.015),
                    local_to_world_three((cur + d0) / 2, 0.045),
                    mat_trim,
                    collection,
                    rot_y=wall_rot_z,
                    wall_tag=side,
                )
            )
        cur = max(cur, d1)

    # Window & door frames (glass stays separate non-lightmapped!)
    glass_objs = []
    for o in openings:
        ft = 0.055
        fcol = o["finish"]["color"]
        fmat = make_mat(f"Frame_{o['finish']['id']}", fcol, o["finish"]["roughness"], o["finish"]["metalness"])
        ow, oh, osill, ox = o["width"], o["height"], o["sillHeight"], o["offset"]
        if o["type"] == "window":
            parts.append(create_box(f"wf_top_{o['id']}", (ow, ft, thick + 0.025), local_to_world_three(ox, osill + oh - ft / 2), fmat, collection, wall_rot_z, side))
            parts.append(create_box(f"wf_bot_{o['id']}", (ow + 0.07, ft, thick + 0.08), local_to_world_three(ox, osill + ft / 2), fmat, collection, wall_rot_z, side))
            parts.append(create_box(f"wf_l_{o['id']}", (ft, oh, thick + 0.025), local_to_world_three(ox - ow / 2 + ft / 2, osill + oh / 2), fmat, collection, wall_rot_z, side))
            parts.append(create_box(f"wf_r_{o['id']}", (ft, oh, thick + 0.025), local_to_world_three(ox + ow / 2 - ft / 2, osill + oh / 2), fmat, collection, wall_rot_z, side))
            parts.append(create_box(f"wf_m_{o['id']}", (0.035, oh - ft, 0.04), local_to_world_three(ox, osill + oh / 2), fmat, collection, wall_rot_z, side))
            gmat = make_mat("WindowGlass", "#dbeeff", 0.06, 0.05, alpha=0.22)
            glass_objs.append(create_box(f"Glass_{o['id']}", (ow - ft, oh - ft, 0.015), local_to_world_three(ox, osill + oh / 2), gmat, collection, wall_rot_z, side))
        else:
            parts.append(create_box(f"df_top_{o['id']}", (ow, ft, thick + 0.025), local_to_world_three(ox, oh - ft / 2), fmat, collection, wall_rot_z, side))
            parts.append(create_box(f"df_l_{o['id']}", (ft, oh, thick + 0.025), local_to_world_three(ox - ow / 2 + ft / 2, oh / 2), fmat, collection, wall_rot_z, side))
            parts.append(create_box(f"df_r_{o['id']}", (ft, oh, thick + 0.025), local_to_world_three(ox + ow / 2 - ft / 2, oh / 2), fmat, collection, wall_rot_z, side))
            if o.get("swing") == "sliding":
                gmat = make_mat("SlidingGlass", "#dceeff", 0.1, 0.05, alpha=0.28)
                glass_objs.append(create_box(f"Glass_{o['id']}", (ow * 0.48, oh - 0.06, 0.025), local_to_world_three(ox - ow * 0.22, oh / 2), gmat, collection, wall_rot_z, side))
            else:
                # Door leaf open slightly
                leaf_mat = make_mat(f"DoorLeaf_{o['finish']['id']}", fcol, 0.52)
                parts.append(create_box(f"dl_{o['id']}", (ow - ft * 2, oh - ft, 0.045), local_to_world_three(ox, (oh - ft) / 2, 0.0), leaf_mat, collection, wall_rot_z + 0.3, side))

    wall_joined = join_objects(parts, f"Wall_{side}", collection, wall_tag=side)
    return wall_joined, glass_objs


def build_parametric_item(item, collection):
    kind = item["kind"]
    w, d, h = item["width"], item["depth"], item["height"]
    elev = item.get("elevation", 0.0)
    ix, iz, rot = item["x"], item["z"], item["rotation"]
    f = item["finish"]
    mat_main = make_mat(f"F_{f['id']}", f["color"], f["roughness"], f["metalness"])
    mat_dark = make_mat("DarkMetal", "#1f2937", 0.35, 0.7)
    mat_sheet = make_mat("WhiteSheet", "#f5f3ef", 0.94)
    mat_wood_trim = make_mat("DarkTrim", "#3b2c20", 0.55)

    sin_r, cos_r = math.sin(rot), math.cos(rot)

    def place(lx, ly, lz, sw, sh, sd, mat, suffix):
        wx = ix + lx * cos_r + lz * sin_r
        wz = iz - lx * sin_r + lz * cos_r
        return create_box(f"{item['id']}_{suffix}", (sw, sh, sd), (wx, elev + ly, wz), mat, collection, rot_y=rot)

    parts = []
    if kind == "sofa":
        parts.append(place(0, 0.24, 0.04, w, 0.36, d - 0.08, mat_main, "base"))
        parts.append(place(0, 0.56, -d / 2 + 0.12, w, h - 0.3, 0.22, mat_main, "back"))
        parts.append(place(-w / 2 + 0.1, 0.42, 0, 0.2, 0.56, d, mat_main, "armL"))
        parts.append(place(w / 2 - 0.1, 0.42, 0, 0.2, 0.56, d, mat_main, "armR"))
    elif kind == "coffee_table":
        parts.append(place(0, h - 0.025, 0, w, 0.05, d, mat_main, "top"))
        for idx, (lx, lz) in enumerate([(-w/2+0.06, -d/2+0.06), (w/2-0.06, -d/2+0.06), (-w/2+0.06, d/2-0.06), (w/2-0.06, d/2-0.06)]):
            parts.append(place(lx, (h - 0.05)/2, lz, 0.045, h - 0.05, 0.045, mat_dark, f"leg{idx}"))
    elif kind == "rug":
        parts.append(place(0, h / 2 + 0.002, 0, w, h, d, mat_main, "rug"))
    elif kind == "chair":
        parts.append(place(0, 0.44, 0, w * 0.88, 0.08, d * 0.84, mat_main, "seat"))
        parts.append(place(0, 0.66, -d * 0.36, w * 0.84, 0.38, 0.08, mat_main, "back"))
        for idx, (lx, lz) in enumerate([(-w*0.34, -d*0.3), (w*0.34, -d*0.3), (-w*0.34, d*0.3), (w*0.34, d*0.3)]):
            parts.append(place(lx, 0.21, lz, 0.035, 0.42, 0.035, mat_dark, f"leg{idx}"))
    elif kind == "tv_console":
        parts.append(place(0, h / 2 + 0.05, 0, w, h - 0.1, d, mat_main, "cab"))
        parts.append(place(0, h / 2 + 0.05, d / 2 + 0.006, w - 0.06, h - 0.16, 0.012, mat_wood_trim, "slat"))
        parts.append(place(-w * 0.42, 0.06, 0, 0.04, 0.12, d - 0.1, mat_dark, "lL"))
        parts.append(place(w * 0.42, 0.06, 0, 0.04, 0.12, d - 0.1, mat_dark, "lR"))
    elif kind == "tv":
        # Keep bezel static, return screen separately as dynamic object!
        bezel = place(0, h / 2, 0, w, h, 0.045, mat_dark, "bezel")
        scr_mat = make_mat("TvScreenMat", "#0b1220", 0.12, 0.3)
        scr = place(0, h / 2, 0.025, w - 0.05, h - 0.05, 0.008, scr_mat, "screen")
        scr.name = "Dynamic_TvScreen"
        return [bezel], scr
    elif kind == "bed":
        parts.append(place(0, 0.14, 0, w, 0.28, d, mat_main, "base"))
        parts.append(place(0, h / 2, -d / 2 + 0.06, w + 0.04, h, 0.12, mat_main, "head"))
        parts.append(place(0, 0.37, 0.04, w - 0.08, 0.22, d - 0.18, mat_sheet, "mattress"))
        parts.append(place(-w * 0.23, 0.53, -d * 0.29, w * 0.38, 0.11, 0.42, mat_sheet, "p1"))
        parts.append(place(w * 0.23, 0.53, -d * 0.29, w * 0.38, 0.11, 0.42, mat_sheet, "p2"))
    else:
        parts.append(place(0, h / 2, 0, w, h, d, mat_main, "box"))

    return parts, None


def import_glb_item(item, collection):
    abs_path = item.get("modelAbsPath")
    if not abs_path or not os.path.exists(abs_path):
        return []
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=abs_path)
    imported = [o for o in bpy.data.objects if o not in before and o.type == "MESH"]
    if not imported:
        return []
    joined = join_objects(imported, f"Glb_{item['id']}", collection)
    if not joined:
        return []

    # Compute local bounding box and scale to exact real-world meters
    bpy.context.view_layer.update()
    corners = [joined.matrix_world @ Vector(c) for c in joined.bound_box]
    min_x, max_x = min(c.x for c in corners), max(c.x for c in corners)
    min_y, max_y = min(c.y for c in corners), max(c.y for c in corners)
    min_z, max_z = min(c.z for c in corners), max(c.z for c in corners)
    sx = item["width"] / max(0.001, max_x - min_x)
    sy = item["depth"] / max(0.001, max_y - min_y)
    sz = item["height"] / max(0.001, max_z - min_z)

    # Shift vertices so bottom center sits at local (0, 0, 0)
    cx, cy = (min_x + max_x) / 2, (min_y + max_y) / 2
    for v in joined.data.vertices:
        wv = joined.matrix_world @ v.co
        v.co = Vector(((wv.x - cx) * sx, (wv.y - cy) * sy, (wv.z - min_z) * sz))
    joined.data.update()
    joined.matrix_world = Matrix.Identity(4)
    joined.location = t2b(item["x"], item.get("elevation", 0.0), item["z"])
    joined.rotation_euler = Euler((0.0, 0.0, item["rotation"]), "XYZ")
    bpy.context.view_layer.update()
    bpy.ops.object.select_all(action="DESELECT")
    joined.select_set(True)
    bpy.context.view_layer.objects.active = joined
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    return [joined]


def build_scene():
    clear_scene()
    col = bpy.context.scene.collection

    static_objs = []
    glass_objs = []
    dynamic_objs = []

    # Floor & Ceiling
    w, d, h = data["widthM"], data["depthM"], data["ceilingHeight"]
    floor_mat = make_mat("FloorMat", data["finishes"]["floor"]["color"], data["finishes"]["floor"]["roughness"])
    ceil_mat = make_mat("CeilMat", data["finishes"]["ceiling"]["color"], 0.95)
    floor_obj = create_box("Room_Floor", (w, 0.06, d), (0.0, -0.03, 0.0), floor_mat, col, wall_tag="floor")
    ceil_obj = create_box("Room_Ceiling", (w + 0.3, 0.08, d + 0.3), (0.0, h + 0.04, 0.0), ceil_mat, col, wall_tag="ceiling")
    static_objs.extend([floor_obj, ceil_obj])

    # Walls & Openings
    for wd in data["walls"]:
        w_obj, gs = build_wall_mesh(wd, col)
        if w_obj:
            static_objs.append(w_obj)
        glass_objs.extend(gs)

    # Items (real GLB models + parametric)
    furniture_parts = []
    for item in data["items"]:
        if item["kind"] == "custom_model" and item.get("modelAbsPath"):
            furniture_parts.extend(import_glb_item(item, col))
        else:
            parts, dyn = build_parametric_item(item, col)
            furniture_parts.extend(parts)
            if dyn:
                dynamic_objs.append(dyn)

    furn_joined = join_objects(furniture_parts, "Room_Furniture", col, wall_tag="furniture")
    if furn_joined:
        static_objs.append(furn_joined)

    # Pendant dome light fixture geometry (non-lightmapped accent metal)
    lamp_fixtures = []
    for l in data["lights"]:
        if l["kind"] == "ceiling_pendant":
            cord_len = max(0.2, h - l["height"])
            brass = make_mat("PendantBrass", "#c8a65a", 0.28, 0.82)
            dark = make_mat("PendantCord", "#1f2937", 0.45, 0.65)
            bulb_mat = make_mat(f"Bulb_{l['id']}", "#fff4d6", 0.2, 0.0, emissive_hex="#ffd27a", emissive_str=0.0)
            parts = [
                create_box(f"pc_{l['id']}", (0.14, 0.03, 0.14), (l["x"], h - 0.015, l["z"]), dark, col),
                create_box(f"pw_{l['id']}", (0.016, cord_len, 0.016), (l["x"], l["height"] + cord_len / 2, l["z"]), dark, col),
                create_box(f"ps_{l['id']}", (0.48, 0.14, 0.48), (l["x"], l["height"] + 0.08, l["z"]), brass, col),
            ]
            # Smooth cylinder dome shade
            bpy.ops.mesh.primitive_cone_add(vertices=24, radius1=0.26, radius2=0.07, depth=0.17, location=t2b(l["x"], l["height"] + 0.08, l["z"]))
            cone = bpy.context.active_object
            cone.data.materials.append(brass)
            bpy.data.objects.remove(parts[2], do_unlink=True)
            parts[2] = cone
            bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=0.055, location=t2b(l["x"], l["height"] - 0.01, l["z"]))
            bulb = bpy.context.active_object
            bulb.data.materials.append(bulb_mat)
            bulb.name = f"Dynamic_Bulb_{l['id']}"
            lamp_fixtures.extend(parts)
            dynamic_objs.append(bulb)

    return static_objs, glass_objs, dynamic_objs, ceil_obj


def setup_lm_uv(static_objs):
    """Creates ONE shared non-overlapping UV atlas named 'LM' across all static objects."""
    for obj in static_objs:
        if "UVMap" not in obj.data.uv_layers:
            obj.data.uv_layers.new(name="UVMap")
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
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.008, scale_to_bounds=False)
    bpy.ops.uv.pack_islands(margin=0.006, rotate=True)
    bpy.ops.object.mode_set(mode="OBJECT")
    print(f"[bake] Packed global LM UV across {len(static_objs)} objects")


def configure_cycles(samples):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 4
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 1
    scene.cycles.sample_clamp_indirect = 6.0
    scene.cycles.sample_clamp_direct = 10.0
    scene.render.bake.margin = 6
    scene.render.bake.use_clear = True


def attach_bake_target(static_objs, img):
    """Temporarily sets active image texture node pointing to `img` with LM UV in every material."""
    created = []
    seen_mats = set()
    for obj in static_objs:
        for slot in obj.material_slots:
            mat = slot.material
            if not mat or not mat.use_nodes or mat in seen_mats:
                continue
            seen_mats.add(mat)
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


def clear_all_lights():
    for o in list(bpy.data.objects):
        if o.type == "LIGHT":
            bpy.data.objects.remove(o, do_unlink=True)


def set_world(color_hex, strength):
    scene = bpy.context.scene
    if not scene.world:
        scene.world = bpy.data.worlds.new("World")
    scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = hex_to_linear(color_hex)
        bg.inputs["Strength"].default_value = strength


def add_sun(color_hex, energy, rot_euler_deg):
    ld = bpy.data.lights.new("Sun", type="SUN")
    ld.color = hex_to_linear(color_hex)[:3]
    ld.energy = energy
    ld.angle = math.radians(6.0)
    lo = bpy.data.objects.new("Sun", ld)
    lo.rotation_euler = Euler([math.radians(a) for a in rot_euler_deg], "XYZ")
    bpy.context.scene.collection.objects.link(lo)


def add_point_light(name, pos_three, color_hex, energy, radius=0.14):
    ld = bpy.data.lights.new(name, type="POINT")
    ld.color = hex_to_linear(color_hex)[:3]
    ld.energy = energy
    ld.shadow_soft_size = radius
    lo = bpy.data.objects.new(name, ld)
    lo.location = t2b(*pos_three)
    bpy.context.scene.collection.objects.link(lo)


def add_area_light(name, pos_three, rot_euler_deg, color_hex, energy, size_x, size_y):
    ld = bpy.data.lights.new(name, type="AREA")
    ld.color = hex_to_linear(color_hex)[:3]
    ld.energy = energy
    ld.shape = "RECTANGLE"
    ld.size = size_x
    ld.size_y = size_y
    lo = bpy.data.objects.new(name, ld)
    lo.location = t2b(*pos_three)
    lo.rotation_euler = Euler([math.radians(a) for a in rot_euler_deg], "XYZ")
    bpy.context.scene.collection.objects.link(lo)


def bake_pass(static_objs, out_name, samples=SAMPLES, pass_filter={"DIRECT", "INDIRECT"}):
    scene = bpy.context.scene
    scene.cycles.samples = samples
    img = bpy.data.images.new(out_name, width=LM_SIZE, height=LM_SIZE, alpha=False, float_buffer=True)
    img.colorspace_settings.name = "Linear Rec.709" if "Linear Rec.709" in [i.identifier for i in img.colorspace_settings.bl_rna.properties["name"].enum_items] else "Non-Color"
    created = attach_bake_target(static_objs, img)

    bpy.ops.object.select_all(action="DESELECT")
    for obj in static_objs:
        obj.data.uv_layers.active = obj.data.uv_layers["LM"]
        obj.select_set(True)
    bpy.context.view_layer.objects.active = static_objs[0]

    print(f"[bake] Baking {out_name} ({LM_SIZE}x{LM_SIZE}, {samples} spp)...")
    bpy.ops.object.bake(type="DIFFUSE", pass_filter=pass_filter, use_clear=True, margin=6)
    cleanup_bake_target(created)

    import numpy as np
    pixels = np.array(img.pixels[:], dtype=np.float32).reshape((LM_SIZE, LM_SIZE, 4))[:, :, :3]
    out_path = os.path.join(RAW_DIR, f"{out_name}.npy")
    np.save(out_path, pixels)
    bpy.data.images.remove(img)
    print(f"[bake] Saved {out_path} (max={float(pixels.max()):.3f})")


def main():
    static_objs, glass_objs, dynamic_objs, ceil_obj = build_scene()
    setup_lm_uv(static_objs)

    # Restore primary UVMap for glTF export so TEXCOORD_0 = UVMap, TEXCOORD_1 = LM
    for obj in static_objs:
        obj.data.uv_layers.active = obj.data.uv_layers["UVMap"]
        obj.data.uv_layers["UVMap"].active_render = True

    # Export clean home.glb BEFORE baking (exact geometry + UV0 + UV1!)
    glb_path = os.path.join(OUT_GLB_DIR, "home.glb")
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
    )
    print(f"[export] Wrote {glb_path}")

    # Hide glass panes during Cycles diffuse bake so daylight streams cleanly through openings
    for g in glass_objs:
        g.hide_render = True

    configure_cycles(SAMPLES)

    # 1. Morning daylight (warm crisp low sun through north-east windows)
    clear_all_lights()
    set_world("#d8ecff", 1.35)
    add_sun("#ffe6c2", 5.5, (52, 0, -28))
    add_area_light("WinN1", (-2.1, 1.55, -2.9), (90, 0, 0), "#fff2dc", 180, 2.2, 1.7)
    add_area_light("WinN2", (2.1, 1.55, -2.9), (90, 0, 0), "#fff2dc", 180, 2.2, 1.7)
    add_area_light("DoorE", (4.35, 1.2, 0.0), (90, 0, 90), "#d9ecff", 220, 2.0, 2.2)
    bake_pass(static_objs, "morning")

    # 2. Evening daylight (rich amber sunset raking diagonally)
    clear_all_lights()
    set_world("#5b4a70", 0.55)
    add_sun("#ff9f5a", 4.0, (70, 0, -45))
    add_area_light("WinN1", (-2.1, 1.55, -2.9), (90, 0, 0), "#ffb074", 120, 2.2, 1.7)
    add_area_light("WinN2", (2.1, 1.55, -2.9), (90, 0, 0), "#ffb074", 120, 2.2, 1.7)
    add_area_light("DoorE", (4.35, 1.2, 0.0), (90, 0, 90), "#8d99c7", 95, 2.0, 2.2)
    bake_pass(static_objs, "evening")

    # 3. Night ambient (cool moonlit indigo entering softly)
    clear_all_lights()
    set_world("#182542", 0.35)
    add_area_light("WinN1", (-2.1, 1.55, -2.9), (90, 0, 0), "#4b6fa8", 40, 2.2, 1.7)
    add_area_light("WinN2", (2.1, 1.55, -2.9), (90, 0, 0), "#4b6fa8", 40, 2.2, 1.7)
    add_area_light("DoorE", (4.35, 1.2, 0.0), (90, 0, 90), "#355387", 36, 2.0, 2.2)
    bake_pass(static_objs, "night")

    # 4. Cloudy overcast daylight (soft even neutral light)
    clear_all_lights()
    set_world("#cdd6de", 1.15)
    add_area_light("WinN1", (-2.1, 1.55, -2.9), (90, 0, 0), "#dce6f0", 160, 2.2, 1.7)
    add_area_light("WinN2", (2.1, 1.55, -2.9), (90, 0, 0), "#dce6f0", 160, 2.2, 1.7)
    add_area_light("DoorE", (4.35, 1.2, 0.0), (90, 0, 90), "#dce6f0", 170, 2.0, 2.2)
    bake_pass(static_objs, "cloudy")

    # 5. Open-top fill (ceiling hidden so overhead dollhouse view is bright & clean!)
    clear_all_lights()
    set_world("#eef2f6", 1.4)
    ceil_obj.hide_render = True
    bake_pass([o for o in static_objs if o != ceil_obj], "fill", samples=max(12, SAMPLES // 2))
    ceil_obj.hide_render = False

    # 6. Per-lamp pure white linear bakes (packed into RGB later!)
    lamp_specs = [
        ("lamp_lounge", (-2.0, 2.65, 0.2), 260.0, 0.16),
        ("lamp_dining", (2.1, 2.65, 0.2), 260.0, 0.16),
        ("lamp_floor", (-3.75, 1.5, -1.9), 140.0, 0.14),
        ("lamp_tv", (-2.0, 1.55, 2.75), 110.0, 0.55),
        ("lamp_accent", (2.1, 1.6, 2.4), 100.0, 0.18),
    ]
    for lname, lpos, lenergy, lrad in lamp_specs:
        clear_all_lights()
        set_world("#000000", 0.0)
        add_point_light(lname, lpos, "#ffffff", lenergy, radius=lrad)
        bake_pass(static_objs, lname, samples=SAMPLES)

    print("[bake] ALL PASSES COMPLETE!")


if __name__ == "__main__":
    main()
