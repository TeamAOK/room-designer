"""Catalog thumbnails of the kit, rendered with Cycles. blender --background --python render_thumbs.py -- --ids a,b"""
import bpy, math, os, sys
from mathutils import Vector
A = sys.argv[sys.argv.index("--") + 1:]; IDS = A[A.index("--ids") + 1].split(","); R = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "public", "tour"))
lin = lambda c: c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4
hx = lambda h: tuple(lin(int(h[i:i + 2], 16) / 255) for i in (1, 3, 5))
FAB = {"fabric-linen": "#d8cfc2", "fabric-cream": "#ece7de", "fabric-slate": "#5f7386", "fabric-olive": "#6d785e", "fabric-rust": "#b06c53", "fabric-charcoal": "#3f464e"}
PAINT = {"wood-matte-white": "#eef0f2", "wood-greige": "#bfb7ac"}
FIN = {"bed-queen-linen": "fabric-linen", "bed-king-suite": "fabric-cream", "bed-single-compact": "fabric-slate", "bed-platform-charcoal": "fabric-charcoal", "sofa-slate-3seat": "fabric-slate", "sofa-boucle-lounge": "fabric-cream", "sofa-loveseat-2seat": "fabric-rust", "chair-modern-armchair": "fabric-olive", "chair-accent-olive": "fabric-olive", "chair-lounge-rust": "fabric-rust",
       "table-dining-oak": "wood-oak", "table-study-desk": "wood-oak", "table-nightstand": "wood-oak", "wardrobe-hinged-4d": "wood-matte-white", "wardrobe-sliding-mirror": "wood-oak", "wardrobe-corner-l": "wood-greige", "storage-sideboard-3d": "wood-oak", "table-nightstand-drum": "wood-oak"}
FLAT = {"brass": ("#c79a55", 1, .3), "alu": ("#a9adb0", 1, .4), "black": ("#17181a", 0, .45), "marble": ("#e9e5dd", 0, .2), "mirror": ("#e6e9ea", 1, .03), "screen": ("#050608", 0, .12), "shade": ("#efe3cd", 0, .9), "bulb": ("#fff4e0", 0, .4), "ceramic": ("#e5dccb", 0, .5), "ceramic_dark": ("#4a4640", 0, .4), "paper": ("#e8dfcc", 0, .9), "stem": ("#6f5a3c", 0, .9), "dried": ("#c79b6b", 0, .9), "book1": ("#7d3b2a", 0, .7), "book2": ("#d9cdb8", 0, .7), "book3": ("#2e4450", 0, .7), "book4": ("#a9814a", 0, .7), "book5": ("#4c5a48", 0, .7)}
def dress(m, fin):
    s = m.name.split(".")[0]; nt = m.node_tree; p = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    if p.inputs["Base Color"].is_linked: return
    def tex(name, rep, col, bump):
        uv = nt.nodes.new("ShaderNodeUVMap"); uv.uv_map = "UVMap"; mp = nt.nodes.new("ShaderNodeMapping"); mp.inputs["Scale"].default_value = (rep,) * 3; nt.links.new(uv.outputs[0], mp.inputs[0]); t = nt.nodes.new("ShaderNodeTexImage"); t.image = bpy.data.images.load(f"{R}/tex/{name}_diff.webp", check_existing=True); nt.links.new(mp.outputs[0], t.inputs[0])
        x = nt.nodes.new("ShaderNodeVectorMath"); x.operation = "MULTIPLY"; x.inputs[1].default_value = col; nt.links.new(t.outputs[0], x.inputs[0]); nt.links.new(x.outputs[0], p.inputs["Base Color"])
        n = nt.nodes.new("ShaderNodeTexImage"); n.image = bpy.data.images.load(f"{R}/tex/{name}_nor.webp", check_existing=True); n.image.colorspace_settings.name = "Non-Color"; nt.links.new(mp.outputs[0], n.inputs[0]); nm = nt.nodes.new("ShaderNodeNormalMap"); nm.uv_map = "UVMap"; nm.inputs[0].default_value = bump; nt.links.new(n.outputs[0], nm.inputs[1]); nt.links.new(nm.outputs[0], p.inputs["Normal"])
    cloth = lambda n, h, r, b=.8: tex(n, r, tuple(c * 2 for c in hx(h)), b); f = fin if fin.startswith("fabric") else "fabric-linen"; w = fin if fin.startswith("wood") else "wood-walnut"; p.inputs["Metallic"].default_value = 0; p.inputs["Roughness"].default_value = .9
    if s == "fabric": cloth({"fabric-cream": "curly_teddy_natural", "fabric-charcoal": "poly_wool_herringbone"}.get(f, "rough_linen"), FAB[f], 3.4)
    elif s == "accent": cloth("rough_linen", "#ad5c3c", 3.4)
    elif s in ("linen", "duvet"): cloth("rough_linen", "#e8e1d5", 2.4, .35)
    elif s == "linen2": cloth("poly_wool_herringbone", "#a2957f", 5)
    elif s == "throw": cloth("curly_teddy_natural", "#a65a3e", 4)
    elif s == "stone": cloth("smooth_concrete_floor", "#cbb89c", 1.6, .2)
    elif s == "wood" and w not in PAINT: tex("oak_veneer_01" if w == "wood-oak" else "american_walnut_veneer", 1.1, (1.1, 1.08, 1.04) if w == "wood-oak" else (.92, .5, .28), .4); p.inputs["Roughness"].default_value = .5
    elif s == "wood": p.inputs["Base Color"].default_value = (*hx(PAINT[w]), 1); p.inputs["Roughness"].default_value = .45
    elif s in FLAT: c, me, ro = FLAT[s]; p.inputs["Base Color"].default_value = (*hx(c), 1); p.inputs["Metallic"].default_value = me; p.inputs["Roughness"].default_value = ro
for pid in IDS:
    bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene; sc.render.engine = "CYCLES"; pr = bpy.context.preferences.addons["cycles"].preferences; pr.compute_device_type = "OPTIX"; pr.get_devices(); [setattr(d, "use", d.type == "OPTIX") for d in pr.devices]; sc.cycles.device = "GPU"; sc.cycles.samples = 96; sc.cycles.use_denoising = True
    bpy.ops.import_scene.gltf(filepath=f"{R}/kit/{pid}.glb"); ob = [o for o in sc.objects if o.type == "MESH"]
    for o in ob: [dress(m, FIN.get(pid, "wood-walnut")) for m in o.data.materials]
    pts = [o.matrix_world @ Vector(c) for o in ob for c in o.bound_box]; lo = Vector([min(p[i] for p in pts) for i in range(3)]); hi = Vector([max(p[i] for p in pts) for i in range(3)]); c = (lo + hi) / 2; rad = (hi - lo).length / 2
    # seamless warm backdrop
    bm = bpy.data.meshes.new("bg"); n = 16; pr_ = [(-20, 0)] + [(hi.y + 1.6 + 2 * math.sin(a * math.pi / 2 / n), 2 - 2 * math.cos(a * math.pi / 2 / n)) for a in range(n + 1)] + [(hi.y + 3.6, 20)]; vs = [(x, y, z) for y, z in pr_ for x in (-30, 30)]; bm.from_pydata(vs, [], [(i * 2, i * 2 + 1, i * 2 + 3, i * 2 + 2) for i in range(len(pr_) - 1)]); bm.shade_smooth(); b = bpy.data.objects.new("bg", bm); b.location.z = lo.z - (.35 if "tv" in pid else 0); sc.collection.objects.link(b); m = bpy.data.materials.new("bgm"); m.use_nodes = True; q = next(x for x in m.node_tree.nodes if x.type == "BSDF_PRINCIPLED"); q.inputs["Base Color"].default_value = (*hx("#cdbfae"), 1); q.inputs["Roughness"].default_value = .9; bm.materials.append(m)
    def area(p, e, s, col): l = bpy.data.lights.new("a", "AREA"); l.energy = e * rad * rad; l.size = s * rad; l.color = col; o = bpy.data.objects.new("a", l); o.location = c + Vector(p) * rad; o.rotation_euler = (c - o.location).to_track_quat("-Z", "Y").to_euler(); sc.collection.objects.link(o)
    area((-2.4, -2.2, 2.6), 330, 1.6, (1, .87, .7)); area((3, -1.6, 1.2), 70, 3, (.75, .86, 1)); area((.5, 1.5, 3.2), 110, 1.5, (1, .9, .8)); W = bpy.data.worlds.new("w"); sc.world = W; W.use_nodes = True; k = next(x for x in W.node_tree.nodes if x.type == "BACKGROUND"); k.inputs[0].default_value = (.8, .82, .9, 1); k.inputs[1].default_value = .28
    cam = bpy.data.cameras.new("c"); co = bpy.data.objects.new("c", cam); sc.collection.objects.link(co); sc.camera = co; cam.lens = 70; d = Vector((.75 if "corner" in pid else -.62, -1, .42)).normalized() if "tv" not in pid else Vector((-.45, -1, .12)).normalized(); co.location = c + d * rad * 4.6; co.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler(); sc.render.resolution_x = 480; sc.render.resolution_y = 300
    bpy.context.view_layer.update(); co_, _ = co.camera_fit_coords(bpy.context.evaluated_depsgraph_get(), [x for p in pts for x in p]); co.location = c + d * ((co_ - c).dot(d) * 1.14)
    sc.view_settings.view_transform = "AgX"; sc.view_settings.exposure = .1; os.makedirs(f"{R}/thumbs", exist_ok=True); sc.render.image_settings.file_format = "WEBP"; sc.render.image_settings.quality = 88; sc.render.filepath = f"{R}/thumbs/{pid}.webp"; bpy.ops.render.render(write_still=True); print("[THUMB]", pid, flush=True)
