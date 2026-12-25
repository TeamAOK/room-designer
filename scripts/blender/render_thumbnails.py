"""
Renders clean studio product thumbnail PNGs (256x256) for every SKU in FURNITURE_VARIANTS
into public/thumbnails/<variant_id>.png using the exact same Blender 5.3.1 geometry,
Poly Haven models, and PBR materials that appear in the rooms!
"""
import math
import os
import sys
import bpy
import bmesh
from mathutils import Vector, Euler, Matrix

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
MODELS_DIR = os.path.join(SCRIPT_DIR, "assets", "models")
TEX_DIR = os.path.join(SCRIPT_DIR, "assets", "textures")
PUBLIC_DIR = os.path.join(REPO_ROOT, "public")
OUT_DIR = os.path.join(PUBLIC_DIR, "thumbnails")
os.makedirs(OUT_DIR, exist_ok=True)


def srgb_to_lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_lin(h):
    h = h.lstrip("#")
    return (srgb_to_lin(int(h[0:2], 16) / 255), srgb_to_lin(int(h[2:4], 16) / 255), srgb_to_lin(int(h[4:6], 16) / 255), 1.0)


def make_mat(name, color_hex, rough=0.65, metal=0.02):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = hex_lin(color_hex)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    return m


def box(size, pos, mat, bevel=0.015):
    w, h, d = size
    mesh = bpy.data.meshes.new("b")
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(w, d, h), verts=bm.verts)
    if bevel > 0.002:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=min(bevel, min(w, h, d) * 0.25), segments=2, affect="EDGES", clamp_overlap=True)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("b", mesh)
    obj.location = (pos[0], -pos[2], pos[1])
    obj.data.materials.append(mat)
    for p in obj.data.polygons: p.use_smooth = bevel > 0.002
    bpy.context.scene.collection.objects.link(obj)
    return obj


def pillow(size, pos, mat, rot_x=0.3):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=1.0, location=(pos[0], -pos[2], pos[1]))
    o = bpy.context.active_object
    o.scale = size
    o.rotation_euler = Euler((rot_x, 0, 0), "XYZ")
    o.data.materials.append(mat)
    for p in o.data.polygons: p.use_smooth = True
    return o


def clear_and_setup_studio():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    s.cycles.device = "CPU"
    s.cycles.samples = 16
    s.cycles.use_denoising = False
    s.cycles.max_bounces = 2
    s.render.resolution_x = 256
    s.render.resolution_y = 256
    s.render.resolution_percentage = 100
    s.render.image_settings.file_format = "PNG"
    s.view_settings.view_transform = "AgX"

    if not s.world:
        s.world = bpy.data.worlds.new("World")
    s.world.use_nodes = True
    bg = s.world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = hex_lin("#f2efe9")
    bg.inputs["Strength"].default_value = 0.9

    # Studio backdrop floor
    bpy.ops.mesh.primitive_plane_add(size=18, location=(0, 0, 0))
    fl = bpy.context.active_object
    fl.data.materials.append(make_mat("StudioFloor", "#ece8e1", 0.85))

    # Key + fill studio softboxes
    for name, loc, energy, sz in [("Key", (3.2, -3.4, 3.8), 160, 2.5), ("Fill", (-3.5, -2.5, 2.2), 75, 3.0), ("Rim", (0.2, 3.5, 3.2), 110, 2.0)]:
        ld = bpy.data.lights.new(name, type="AREA")
        ld.energy = energy
        ld.size = sz
        lo = bpy.data.objects.new(name, ld)
        lo.location = loc
        direction = Vector((0, 0, 0.5)) - lo.location
        lo.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        s.collection.objects.link(lo)


def aim_camera(objs):
    bpy.context.view_layer.update()
    pts = [o.matrix_world @ Vector(c) for o in objs for c in o.bound_box]
    min_v = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    max_v = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    center = (min_v + max_v) * 0.5
    size = max_v - min_v
    radius = max(0.35, size.length * 0.5)
    cam_d = bpy.data.cameras.new("Cam")
    cam_d.lens = 42
    cam_o = bpy.data.objects.new("Cam", cam_d)
    dist = radius * 2.75
    cam_o.location = center + Vector((dist * 0.68, -dist * 0.85, dist * 0.48))
    cam_o.rotation_euler = (center - cam_o.location).to_track_quat("-Z", "Y").to_euler()
    bpy.context.scene.collection.objects.link(cam_o)
    bpy.context.scene.camera = cam_o


def import_norm(gltf_path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=gltf_path)
    imp = [o for o in bpy.data.objects if o not in before and o.type == "MESH"]
    bpy.context.view_layer.update()
    pts = [o.matrix_world @ Vector(c) for o in imp for c in o.bound_box]
    min_z = min(p.z for p in pts)
    cx = (min(p.x for p in pts) + max(p.x for p in pts)) / 2
    cy = (min(p.y for p in pts) + max(p.y for p in pts)) / 2
    for o in imp:
        o.location -= Vector((cx, cy, min_z))
    return imp


def build_bed(w, d, h, head_hex, duvet_hex, throw_hex):
    m_wood = make_mat("Wood", "#5c402c", 0.45)
    m_sheet = make_mat("Sheet", "#f5f2ec", 0.94)
    m_duv = make_mat("Duv", duvet_hex, 0.94)
    m_thr = make_mat("Thr", throw_hex, 0.95)
    m_head = make_mat("Head", head_hex, 0.9)
    m_brass = make_mat("Brass", "#c8a35a", 0.25, 0.88)
    objs = [
        box((w, 0.22, d), (0, 0.14, 0), m_wood, 0.02),
        box((w - 0.04, 0.2, d - 0.08), (0, 0.34, 0), m_sheet, 0.03),
        box((w + 0.04, 0.12, d * 0.62), (0, 0.41, d * 0.15), m_duv, 0.035),
        box((w + 0.06, 0.13, d * 0.22), (0, 0.42, d * 0.34), m_thr, 0.03),
    ]
    fw = (w + 0.06) / 6
    for i in range(6):
        objs.append(box((fw - 0.01, h, 0.1), (-(w + 0.06) / 2 + fw * (i + 0.5), h / 2 + 0.05, -d / 2 + 0.06), m_head, 0.022))
    for sgn in (-1, 1):
        objs.append(box((0.018, h - 0.06, 0.12), (sgn * (w / 2 + 0.04), h / 2 + 0.05, -d / 2 + 0.06), m_brass, 0.0))
        objs.append(pillow((w * 0.21, 0.18, 0.08), (sgn * w * 0.23, 0.52, -d * 0.3), m_sheet, 0.28))
        objs.append(pillow((w * 0.15, 0.12, 0.07), (sgn * w * 0.21, 0.5, -d * 0.2), m_thr, 0.42))
    return objs


def build_wardrobe(w, d, h, body_hex, mirror_mid=False):
    m_body = make_mat("Body", body_hex, 0.48)
    m_dark = make_mat("Dark", "#252930", 0.5)
    m_brass = make_mat("Brass", "#c8a35a", 0.25, 0.88)
    m_mir = make_mat("Mir", "#b0bcc7", 0.08, 0.85)
    objs = [
        box((w, h - 0.08, d), (0, 0.08 + (h - 0.08) / 2, 0), m_body, 0.012),
        box((w - 0.04, 0.08, d - 0.04), (0, 0.04, 0), m_dark, 0.005),
    ]
    doors = max(2, min(4, int(round(w / 0.55))))
    dw = (w - 0.04) / doors
    for i in range(doors):
        lx = -(w - 0.04) / 2 + dw * (i + 0.5)
        dm = m_mir if (mirror_mid and i == doors // 2) else m_body
        objs.append(box((dw - 0.015, h - 0.12, 0.025), (lx, 0.09 + (h - 0.12) / 2, d / 2 + 0.012), dm, 0.008))
        objs.append(box((0.018, 0.42, 0.025), (lx + (-dw * 0.34 if i % 2 else dw * 0.34), 1.05, d / 2 + 0.03), m_brass, 0.0))
    return objs


def build_tv(w, h):
    m_bez = make_mat("Bez", "#1a1e24", 0.25, 0.6)
    m_scr = make_mat("Scr", "#284a7a", 0.12, 0.1)
    m_slat = make_mat("Slat", "#63432c", 0.48)
    objs = [
        box((w + 0.45, h + 0.55, 0.03), (0, h / 2 + 0.28, -0.05), make_mat("Back", "#24201d", 0.9), 0.0),
        box((w, h, 0.05), (0, h / 2 + 0.28, 0.0), m_bez, 0.01),
        box((w - 0.05, h - 0.05, 0.015), (0, h / 2 + 0.28, 0.025), m_scr, 0.0),
    ]
    for i in range(12):
        lx = -(w + 0.4) / 2 + i * (w + 0.4) / 11
        objs.append(box((0.045, h + 0.55, 0.035), (lx, h / 2 + 0.28, -0.03), m_slat, 0.0))
    return objs


SPECS = [
    ("bed-queen-linen", lambda: build_bed(1.68, 2.1, 1.08, "#d8cfc2", "#ede8df", "#b5694e")),
    ("bed-king-suite", lambda: build_bed(1.98, 2.16, 1.15, "#f2eee6", "#f5f2ec", "#8f9e8d")),
    ("bed-single-compact", lambda: build_bed(1.06, 1.98, 0.98, "#586d80", "#d8e0e8", "#586d80")),
    ("bed-platform-charcoal", lambda: build_bed(1.62, 2.08, 0.95, "#3b424a", "#525a64", "#c48d75")),
    ("sofa-slate-3seat", lambda: import_norm(os.path.join(MODELS_DIR, "sofa_03", "sofa_03.gltf"))),
    ("sofa-boucle-lounge", lambda: import_norm(os.path.join(MODELS_DIR, "sofa_03", "sofa_03.gltf"))),
    ("sofa-loveseat-2seat", lambda: import_norm(os.path.join(MODELS_DIR, "sofa_03", "sofa_03.gltf"))),
    ("table-coffee-walnut", lambda: import_norm(os.path.join(MODELS_DIR, "modern_coffee_table_02", "modern_coffee_table_02.gltf"))),
    ("table-dining-oak", lambda: import_norm(os.path.join(MODELS_DIR, "dining_table", "dining_table.gltf"))),
    ("table-study-desk", lambda: [box((1.4, 0.045, 0.65), (0, 0.73, 0), make_mat("Oak", "#6b4c35", 0.45), 0.012)] + [box((0.04, 0.72, 0.04), (sx * 0.62, 0.36, sz * 0.25), make_mat("Blk", "#1f2329", 0.35, 0.7), 0.0) for sx in (-1, 1) for sz in (-1, 1)]),
    ("table-nightstand", lambda: [box((0.5, 0.36, 0.42), (0, 0.36, 0), make_mat("Oak", "#c49c6c", 0.48), 0.015), box((0.46, 0.14, 0.02), (0, 0.27, 0.22), make_mat("Drw", "#dfd7cb", 0.5), 0.008), box((0.46, 0.14, 0.02), (0, 0.44, 0.22), make_mat("Drw2", "#dfd7cb", 0.5), 0.008), box((0.14, 0.016, 0.02), (0, 0.44, 0.24), make_mat("Br", "#c8a35a", 0.25, 0.88), 0.0)] + [box((0.028, 0.18, 0.028), (sx * 0.2, 0.09, sz * 0.16), make_mat("Lg", "#1f2329", 0.4, 0.7), 0.0) for sx in (-1, 1) for sz in (-1, 1)]),
    ("wardrobe-hinged-4d", lambda: build_wardrobe(1.8, 0.6, 2.2, "#efede9", False)),
    ("wardrobe-sliding-mirror", lambda: build_wardrobe(2.2, 0.62, 2.25, "#c49c6c", True)),
    ("wardrobe-corner-l", lambda: build_wardrobe(1.2, 0.9, 2.2, "#bdb4a8", False)),
    ("chair-modern-armchair", lambda: import_norm(os.path.join(MODELS_DIR, "mid_century_lounge_chair", "mid_century_lounge_chair.gltf"))),
    ("chair-accent-olive", lambda: import_norm(os.path.join(MODELS_DIR, "dining_chair_02", "dining_chair_02.gltf"))),
    ("chair-lounge-rust", lambda: import_norm(os.path.join(MODELS_DIR, "mid_century_lounge_chair", "mid_century_lounge_chair.gltf"))),
    ("media-tv-55", lambda: build_tv(1.24, 0.72)),
    ("media-tv-65", lambda: build_tv(1.46, 0.84)),
    ("media-console-walnut", lambda: import_norm(os.path.join(MODELS_DIR, "modern_wooden_cabinet", "modern_wooden_cabinet.gltf"))),
    ("storage-sideboard-3d", lambda: import_norm(os.path.join(PUBLIC_DIR, "models", "accent_sideboard.glb"))),
    ("storage-bookshelf-3d", lambda: import_norm(os.path.join(PUBLIC_DIR, "models", "bookshelf.glb"))),
]


def main():
    for vid, builder in SPECS:
        out = os.path.join(OUT_DIR, f"{vid}.png")
        clear_and_setup_studio()
        objs = builder()
        if not objs:
            continue
        aim_camera(objs)
        bpy.context.scene.render.filepath = out
        bpy.ops.render.render(write_still=True)
        print(f"[thumb] wrote {vid}.png", flush=True)


if __name__ == "__main__":
    main()
