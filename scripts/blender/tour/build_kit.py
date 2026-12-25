"""
Tour furniture kit. Models every catalog piece and exports, per piece:
  <id>.glb        geometry, metric box-projected UVs (uv0, 1 unit = 1 m), AO unwrap (uv1), named material slots
  <id>.ao.jpg     ambient occlusion for uv1
  <id>.floor.jpg  contact shadow for a floor plane 0.5 m larger than the piece on every side
Material slots are only names ("fabric", "wood", "brass"...): the web runtime binds the real PBR materials, which is
what lets a finish change instantly. Blender axes: X right, Z up, and the front of a piece faces -Y.

  blender --background --python build_kit.py -- --out public/tour/kit [--only a,b]
"""
import bpy, bmesh, math, os, sys, random, json
from mathutils import Vector, Matrix, Euler, noise

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
def arg(name, default=None):
    return argv[argv.index(name) + 1] if name in argv else default
OUT = os.path.abspath(arg("--out", "public/tour/kit"))
ONLY = set(filter(None, (arg("--only", "") or "").split(",")))
HERE = os.path.dirname(os.path.abspath(__file__))
MODELS = os.path.join(HERE, "..", "assets", "models")
os.makedirs(OUT, exist_ok=True)

PARTS = []
def reset(seed):
    global PARTS
    bpy.ops.wm.read_factory_settings(use_empty=True)
    PARTS = []
    random.seed(seed)

def mat(name):
    m = bpy.data.materials.get(name)
    if not m:
        m = bpy.data.materials.new(name)
        m.use_nodes = True
    return m

def add_mesh(me, name, m, part=True):
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    me.materials.clear(); me.materials.append(mat(m))
    if part: PARTS.append(ob)
    return ob

def metric_uv(me, size=None, grain=None):
    """Box projection in metres. The longer box axis runs along V so wood grain follows the board."""
    uv = me.uv_layers.get("UVMap") or me.uv_layers.new(name="UVMap")
    dims = size or [max(v.co[i] for v in me.vertices) - min(v.co[i] for v in me.vertices) for i in range(3)]
    ou, ov = random.random() * 3, random.random() * 3
    for p in me.polygons:
        n = p.normal; ax = max(range(3), key=lambda i: abs(n[i]))
        a, b = [i for i in range(3) if i != ax]
        if (grain is not None and a == grain) or (grain is None and dims[a] > dims[b]): a, b = b, a
        for li in p.loop_indices:
            c = me.vertices[me.loops[li].vertex_index].co
            uv.data[li].uv = (c[a] + ou, c[b] + ov)

def apply_mods(ob):
    dg = bpy.context.evaluated_depsgraph_get(); dg.update()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    ob.modifiers.clear(); ob.data = me
    return ob

def place(ob, loc=(0, 0, 0), rot=(0, 0, 0)):
    ob.data.transform(Matrix.Translation(loc) @ Euler(rot).to_matrix().to_4x4()); return ob

def rbox(size, loc, m, bevel=0.004, segs=2, rot=(0, 0, 0), grain=None, taper=None):
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        k = 1.0 if not taper or v.co.z > 0 else taper
        v.co = Vector((v.co.x * size[0] * k, v.co.y * size[1] * k, v.co.z * size[2]))
    b = min(bevel, min(size) * 0.49)
    if b > 0: bmesh.ops.bevel(bm, geom=bm.edges[:], offset=b, segments=segs, profile=0.5, affect="EDGES")
    me = bpy.data.meshes.new("b"); bm.to_mesh(me); bm.free(); me.update()
    metric_uv(me, size, grain); me.shade_smooth()
    ob = add_mesh(me, "b", m)
    w = ob.modifiers.new("wn", "WEIGHTED_NORMAL"); w.keep_sharp = False; w.weight = 100
    apply_mods(ob); return place(ob, loc, rot)

def lathe(profile, loc, m, seg=40, rot=(0, 0, 0)):
    """profile: [(radius, z)], bottom to top."""
    vs, fs, n = [], [], len(profile)
    for i in range(seg):
        a = 2 * math.pi * i / seg
        vs += [(r * math.cos(a), r * math.sin(a), z) for r, z in profile]
    for i in range(seg):
        j = (i + 1) % seg
        for k in range(n - 1): fs.append((i * n + k, j * n + k, j * n + k + 1, i * n + k + 1))
    me = bpy.data.meshes.new("l"); me.from_pydata(vs, [], fs); me.update()
    uv = me.uv_layers.new(name="UVMap"); R = max(p[0] for p in profile)
    for f in me.polygons:
        i = f.index // (n - 1)
        for li in f.loop_indices:
            vi = me.loops[li].vertex_index; s = vi // n; s = seg if (s == 0 and i == seg - 1) else s
            uv.data[li].uv = (s / seg * 2 * math.pi * R, vs[vi][2] + profile[vi % n][0])
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
    me.shade_smooth(); me.set_sharp_from_angle(angle=math.radians(42))
    return place(add_mesh(me, "l", m), loc, rot)

def cyl(r, h, loc, m, r2=None, seg=28, rot=(0, 0, 0)):
    r2 = r if r2 is None else r2; e = min(0.003, r * .3)
    return lathe([(0.0001, 0), (r2 - e, 0), (r2, e), (r, h - e), (r - e, h), (0.0001, h)], loc, m, seg, rot)

def rounded_rect(w, d, r, n=8):
    r = min(r, w / 2 - 1e-3, d / 2 - 1e-3); pts = []
    for cx, cy, a0 in ((w/2-r, d/2-r, 0), (-w/2+r, d/2-r, 90), (-w/2+r, -d/2+r, 180), (w/2-r, -d/2+r, 270)):
        pts += [(cx + r * math.cos(math.radians(a0 + 90 * i / n)), cy + r * math.sin(math.radians(a0 + 90 * i / n))) for i in range(n + 1)]
    return pts

def slab(w, d, h, r, loc, m, edge=0.006, under=0.0, n=10, rot=(0, 0, 0), grain=0):
    """Rounded-corner table top with a soft edge and an optional undercut."""
    rings = [(under + .001, 0), (under * .35, h * .45), (0, h - edge), (edge * .3, h - edge * .3), (edge, h)]
    vs, fs = [], []
    for ins, z in rings: vs += [(x, y, z) for x, y in rounded_rect(w - 2 * ins, d - 2 * ins, max(.002, r - ins), n)]
    k = len(vs) // len(rings)
    for a in range(len(rings) - 1):
        for i in range(k): j = (i + 1) % k; fs.append((a*k+i, a*k+j, (a+1)*k+j, (a+1)*k+i))
    fs += [tuple(range((len(rings) - 1) * k, len(rings) * k)), tuple(reversed(range(k)))]
    me = bpy.data.meshes.new("s"); me.from_pydata(vs, [], fs); me.update()
    metric_uv(me, (w, d, h), grain); me.shade_smooth(); me.set_sharp_from_angle(angle=math.radians(50))
    return place(add_mesh(me, "s", m), loc, rot)

def tube(points, r, m, closed=False, res=3):
    cu = bpy.data.curves.new("t", "CURVE"); cu.dimensions = "3D"; cu.bevel_depth = r; cu.bevel_resolution = res; cu.use_fill_caps = True
    sp = cu.splines.new("POLY"); sp.points.add(len(points) - 1); sp.use_cyclic_u = closed
    for p, c in zip(sp.points, points): p.co = (*c, 1)
    ob = bpy.data.objects.new("t", cu); bpy.context.scene.collection.objects.link(ob)
    dg = bpy.context.evaluated_depsgraph_get(); me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg)); bpy.data.objects.remove(ob)
    me.uv_layers.new(name="UVMap") if not me.uv_layers else setattr(me.uv_layers[0], "name", "UVMap")
    metric_uv(me); me.shade_smooth(); return add_mesh(me, "t", m)

def cushion(size, loc, m, puff=0.03, wrinkle=0.004, r=0.05, rot=(0, 0, 0), piping=True, pipe_m=None, div=22, flat_bottom=False):
    div = max(10, int(div * .74))
    """Upholstered block: rounded box, crowned faces, low-frequency sag and pinched seam wrinkles."""
    w, d, h = size; seed = random.random() * 50
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=div, use_grid_fill=True)
    hs = Vector((w / 2, d / 2, h / 2)); rr = min(r, *(x * .98 for x in hs))
    for v in bm.verts:
        q = Vector((math.copysign(1 - (1 - abs(c) * 2) ** 1.25, c) if abs(c) < .5 else math.copysign(1, c) for c in v.co))
        p = Vector((q[i] * hs[i] for i in range(3)))
        inner = Vector((max(-hs[i] + rr, min(hs[i] - rr, p[i])) for i in range(3)))
        dv = p - inner
        if dv.length > 1e-6: p = inner + dv.normalized() * min(rr, dv.length)
        e = [max(0, 1 - q[i] ** 2) for i in range(3)]
        k = puff * (.75 + .5 * noise.noise(p * 2.2 + Vector((seed, 0, 0))))
        p.z += math.copysign(1, q.z) * k * (e[0] * e[1]) ** .55 * abs(q.z) ** 3 * (0 if flat_bottom and q.z < 0 else 1)
        p.y += math.copysign(1, q.y) * k * .5 * (e[0] * e[2]) ** .6 * abs(q.y) ** 3
        p.x += math.copysign(1, q.x) * k * .5 * (e[1] * e[2]) ** .6 * abs(q.x) ** 3
        edge = 1 - min(1, min(1 - abs(q.x), 1 - abs(q.y)) * 3.2)
        wr = noise.noise(Vector((p.x * 17 + seed, p.y * 17, p.z * 5))) * edge + .45 * noise.noise(p * 7 + Vector((seed, 3, 1)))
        v.co = p + p.normalized() * wr * wrinkle
    me = bpy.data.meshes.new("c"); bm.normal_update(); bm.to_mesh(me); bm.free(); me.update(); metric_uv(me, (w, d, h)); me.shade_smooth()
    ob = place(add_mesh(me, "c", m), loc, rot)
    if piping:
        for sgn in (1, -1):
            if sgn < 0 and flat_bottom: continue
            t = tube([(x, y, sgn * (h / 2 - rr * .30)) for x, y in rounded_rect(w - rr * .56, d - rr * .56, rr * 1.0, 6)], .0045, pipe_m or m, True, 2)
            place(t, loc, rot)
    return ob

def pillow(w, h, t, loc, m, rot=(0, 0, 0), n=20):
    seed = random.random() * 40; vs, fs = [], []
    for s in (1, -1):
        for j in range(n + 1):
            for i in range(n + 1):
                u, v = i / n * 2 - 1, j / n * 2 - 1
                pinch = 1 - .07 * (1 - u * u) * abs(v) ** 6; pv = 1 - .07 * (1 - v * v) * abs(u) ** 6
                z = t / 2 * ((1 - abs(u) ** 2.6) * (1 - abs(v) ** 2.6)) ** .5
                wr = noise.noise(Vector((u * 3 + seed, v * 3, s))) * .012 + noise.noise(Vector((u * 9 + seed, v * 9, s * 3))) * .005 * (1 + 2 * max(abs(u), abs(v)) ** 4)
                vs.append((u * w / 2 * pv, v * h / 2 * pinch, s * (z + wr * min(1, z * 40)) + .0))
    N = (n + 1) ** 2
    for k in range(2):
        for j in range(n):
            for i in range(n):
                a = k * N + j * (n + 1) + i; q = (a, a + 1, a + n + 2, a + n + 1); fs.append(q if k == 0 else q[::-1])
    me = bpy.data.meshes.new("p"); me.from_pydata(vs, [], fs); me.update(); metric_uv(me, (w, h, t))
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5); bm.to_mesh(me); bm.free(); me.shade_smooth()
    return place(add_mesh(me, "p", m), loc, rot)

def sweep(path, width, height, m, r=None, loc=(0, 0, 0), lean=0.0, hfun=None, seg=6):
    """Pill cross-section (width across, height up) along an XY path: tub chairs and curved sofa backs."""
    r = r or width * .5; prof = [(x, z + height / 2) for x, z in rounded_rect(width, height, r, seg)]; n = len(prof); vs, fs = [], []
    for i, (x, y) in enumerate(path):
        a, b = Vector(path[max(0, i - 1)]), Vector(path[min(len(path) - 1, i + 1)]); t = (b - a).normalized(); nx, ny = -t.y, t.x
        k = i / (len(path) - 1); end = min(1, min(k, 1 - k) * len(path) / 3.0); s = math.sqrt(max(.02, 1 - (1 - end) ** 2)); hf = hfun(k) if hfun else 1
        for px, pz in prof:
            z = pz * hf; o = px * s + lean * z; vs.append((x - nx * o, y - ny * o, z * (.86 + .14 * s)))
    for i in range(len(path) - 1):
        for j in range(n): q = (j + 1) % n; fs.append((i*n+j, i*n+q, (i+1)*n+q, (i+1)*n+j))
    fs += [tuple(range(n))[::-1], tuple(range((len(path) - 1) * n, len(path) * n))]
    me = bpy.data.meshes.new("w"); me.from_pydata(vs, [], fs); me.update()
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
    metric_uv(me); me.shade_smooth(); return place(add_mesh(me, "w", m), loc)

def drape(w, d, loc, m, colliders, div=70, frames=45, thick=0.022, stiff=18, ripple=0.012):
    """Cloth-simulates a sheet over the colliders and freezes it."""
    nx, ny = div, max(8, int(div * d / w)); seed = random.random() * 30
    vs = [((i / nx - .5) * w, (j / ny - .5) * d, noise.noise(Vector((i * .13 + seed, j * .13, 0))) * ripple) for j in range(ny + 1) for i in range(nx + 1)]
    fs = [(j*(nx+1)+i, j*(nx+1)+i+1, (j+1)*(nx+1)+i+1, (j+1)*(nx+1)+i) for j in range(ny) for i in range(nx)]
    me = bpy.data.meshes.new("d"); me.from_pydata(vs, [], fs); me.update(); uv = me.uv_layers.new(name="UVMap")
    for l in me.loops: uv.data[l.index].uv = vs[l.vertex_index][:2]
    me.shade_smooth(); ob = add_mesh(me, "d", m); ob.location = loc
    for c in colliders:
        if not any(x.type == "COLLISION" for x in c.modifiers): c.modifiers.new("col", "COLLISION")
        c.collision.thickness_outer = .012; c.collision.cloth_friction = 25
    cl = ob.modifiers.new("cloth", "CLOTH"); s = cl.settings; s.quality = 7; s.mass = .35; s.tension_stiffness = s.compression_stiffness = 25; s.bending_stiffness = stiff; s.air_damping = 3
    cl.collision_settings.distance_min = .012; cl.collision_settings.collision_quality = 3; cl.collision_settings.use_self_collision = False
    sc = bpy.context.scene; sc.frame_start = 1; sc.frame_end = frames; cl.point_cache.frame_start = 1; cl.point_cache.frame_end = frames
    for f in range(1, frames + 1): sc.frame_set(f)
    apply_mods(ob); ob.data.transform(ob.matrix_world.copy()); ob.location = (0, 0, 0)
    so = ob.modifiers.new("s", "SOLIDIFY"); so.thickness = thick; so.offset = 1; so.use_rim = True
    sm = ob.modifiers.new("sm", "SMOOTH"); sm.factor = .5; sm.iterations = 2
    apply_mods(ob); ob.data.shade_smooth(); return ob

# ---------------------------------------------------------------- decor
def books(x, y, z, n=3, spin=.1):
    for i in range(n):
        h = random.uniform(.018, .032); w = random.uniform(.17, .23); d = w * 1.32; r = (0, 0, random.uniform(-spin, spin) + .15)
        rbox((w - .006, d - .008, h - .006), (x, y, z + h / 2), "paper", .001, 1, r); c = f"book{random.randint(1, 5)}"
        for s in (-1, 1): rbox((w, d, .003), (x, y, z + h / 2 + s * (h / 2 - .0015)), c, .001, 1, r)
        rbox((.004, d, h), (x - math.cos(r[2]) * w / 2, y - math.sin(r[2]) * w / 2, z + h / 2), c, .001, 1, r); z += h
    return z
def smooth(p, n=5):
    """Catmull-Rom through a coarse lathe profile, so silhouettes read as curves."""
    q = [p[0]] + list(p) + [p[-1]]; out = []
    for i in range(1, len(q) - 2):
        for k in range(n):
            t = k / n; out.append(tuple(.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - e) * t * t + (3 * b - a - 3 * c + e) * t ** 3) for a, b, c, e in zip(q[i - 1], q[i], q[i + 1], q[i + 2])))
    return [(max(.0001, r), z) for r, z in out + [p[-1]]]
def vase(x, y, z, s=1.0, m="ceramic", stems=True):
    lathe(smooth([(.0001, 0), (.035*s, 0), (.06*s, .03*s), (.075*s, .09*s), (.06*s, .15*s), (.028*s, .19*s), (.026*s, .22*s), (.033*s, .235*s), (.028*s, .236*s), (.02*s, .22*s), (.02*s, .15*s)]), (x, y, z), m, 56)
    if not stems: return
    for i in range(6):
        a, t = random.random() * 6.28, random.uniform(.12, .32); h = random.uniform(.28, .45) * s; p = []
        for k in range(9): u = k / 8; p.append((x + math.cos(a) * t * u * u * s, y + math.sin(a) * t * u * u * s, z + .12 * s + h * u))
        tube(p, .0016, "stem", res=1)
        for k in range(5, 9):
            for _ in range(3):
                o = Vector(p[k]) + Vector((random.uniform(-.014, .014), random.uniform(-.014, .014), random.uniform(-.012, .012)))
                b = lathe([(.0001, -.011), (.006, -.004), (.007, .003), (.0001, .012)], o, "dried", 6, (random.random(), random.random(), 0))
def bowl(x, y, z, r=.15):
    lathe(smooth([(.0001, 0), (r*.35, 0), (r*.7, .02), (r*.95, .055), (r, .075), (r*.97, .077), (r*.9, .055), (r*.6, .022), (.0001, .014)]), (x, y, z), "ceramic_dark", 56)
def tapered_legs(w, d, h, m="wood", r=.022, r2=.013, inset=.08, splay=.06, z=0):
    for sx in (-1, 1):
        for sy in (-1, 1): cyl(r, h, (sx * (w / 2 - inset + splay * h * .3), sy * (d / 2 - inset + splay * h * .3), z), m, r2, 20, (splay * sy, -splay * sx, 0))

# ---------------------------------------------------------------- beds
def bed(w, d, h, style):
    H = h; hb = .10; base_h = .30; fd = d - hb; y0 = -hb / 2
    legs = {"queen": "wood", "king": "brass", "single": "wood", "platform": "black"}[style]
    if style == "platform":
        rbox((w + .02, fd + .04, .07), (0, y0, .165), "wood", .012, 3); rbox((w - .3, fd - .3, .13), (0, y0, .065), "black", .004)
        base_top = .20
    else:
        cushion((w, fd, .2), (0, y0, .21), "fabric", .006, .0015, .03, div=20, piping=True)
        for sx in (-1, 1):
            for sy in (-1, 1): cyl(.024, .115, (sx * (w / 2 - .1), y0 + sy * (fd / 2 - .1), 0), legs, .017)
        base_top = .31
    mt = cushion((w - .05, fd - .06, .24), (0, y0, base_top + .115), "linen", .012, .0015, .05, div=24); top = base_top + .24
    # headboard
    yb = d / 2 - hb / 2
    if style == "queen":
        n = 7
        for i in range(n): cushion((w / n - .003, hb, H - .12), (-w / 2 + w / n * (i + .5), yb, .12 + (H - .12) / 2), "fabric", .018, .0012, .035, piping=False, div=12)
    elif style == "king":
        for i in range(3): cushion((w / 3 - .004, hb, H - .5), (-w / 2 + w / 3 * (i + .5), yb - .01, .5 + (H - .5) / 2), "fabric", .03, .002, .045, div=16)
        rbox((w, hb * .7, .42), (0, yb, .3), "fabric", .02, 3)
    elif style == "single":
        cushion((w, hb, H - .14), (0, yb, .14 + (H - .14) / 2), "fabric", .02, .002, .05, div=20)
    else:
        rbox((w + .02, .035, H - .1), (0, yb + .03, .1 + (H - .1) / 2), "wood", .008, 3)
        for s in (-1, 1): cushion((w / 2 - .04, .07, H - .52), (s * w / 4, yb - .02, .5 + (H - .52) / 2), "fabric", .022, .002, .03, div=16)
    # pillows leaning on the headboard
    ph = d / 2 - hb; n = 1 if w < 1.3 else 2; pw = min(.72, (w - .1) / n)
    for i in range(n):
        x = (i - (n - 1) / 2) * (w - .04) / n if n > 1 else 0
        pillow(pw, .46, .17, (x, ph - .13, top + .20), "linen", (math.radians(62), 0, random.uniform(-.04, .04)))
        pillow(pw * .95, .44, .16, (x + random.uniform(-.02, .02), ph - .27, top + .17), "fabric" if style != "queen" else "linen2", (math.radians(50), 0, random.uniform(-.06, .06)))
    if n > 1: pillow(.5, .32, .13, (0, ph - .42, top + .12), "accent", (math.radians(48), 0, .03))
    else: pillow(.36, .34, .12, (.05, ph - .38, top + .12), "accent", (math.radians(48), 0, .1))
    # duvet: simulated over mattress and base, then a throw over the duvet
    box = rbox((w - .03, fd - .04, top - .02), (0, y0, (top - .02) / 2), "linen", .03, 3); PARTS.remove(box)
    dl = fd * .72; duvet = drape(w + .62, dl + .30, (0, -d / 2 + dl / 2 - .10, top + .05), "duvet", [box], 72, 60, stiff=5)
    fold = cushion((w + .03, .26, .05), (0, -d / 2 + dl + .10 - .03, top + .035), "linen", .012, .006, .024, piping=False, div=22)
    cv = duvet.copy(); cv.data = duvet.data.copy(); bpy.context.scene.collection.objects.link(cv)
    throw = drape(w + .66, .60, (.02, -d / 2 + .52, top + .11), "throw", [box, cv], 64, 50, .008, 2, .02)
    for o in (box, cv): bpy.data.objects.remove(o)
    # nothing may sink below the floor
    for o in (duvet, throw):
        for v in o.data.vertices: v.co.z = max(v.co.z, .02)

# ---------------------------------------------------------------- seating
def sofa(w, d, h, style):
    if style == "boucle":
        a = w / 2 - .17; path = []; R = .34; yb = d / 2 - .14; yf = -d / 2 + .3
        path += [(-a, y) for y in [yf + (yb - R - yf) * i / 5 for i in range(5)]]
        path += [(-a + R - R * math.cos(math.radians(t)), yb - R + R * math.sin(math.radians(t))) for t in range(0, 91, 10)]
        path += [(-a + R + (2 * a - 2 * R) * i / 10, yb) for i in range(1, 10)]
        path += [(a - R + R * math.sin(math.radians(t)), yb - R + R * math.cos(math.radians(t))) for t in range(0, 91, 10)]
        path += [(a, y) for y in [yb - R - (yb - R - yf) * i / 5 for i in range(1, 6)]]
        sweep(path, .27, h - .07, "fabric", .13, (0, 0, .06), 0, lambda k: .78 + .22 * min(1, max(0, min(k, 1 - k) * 4.6 - .35)) ** .7)
        slab(w - .34, d - .18, .2, .30, (0, -.06, .08), "fabric", .03, .03)
        n = 2
        for i in range(n): cushion(((w - .52) / n - .008, d - .30, .19), ((i - .5) * (w - .52) / n, -.135, .355), "fabric", .035, .004, .085, piping=False, div=26)
        rbox((w - .6, d - .4, .07), (0, 0, .035), "black", .004)
        for x, r, m in ((-.82, .28, "accent"), (.80, -.3, "linen2"), (.52, -.12, "fabric")): pillow(.46, .46, .16, (x, .13, .64), m, (math.radians(68), 0, r))
        return
    love = style == "love"; n = 2 if love else 3; leg = .15 if love else .11; arm = .13 if love else .2; ah = .60 if love else .62
    if love: tapered_legs(w, d, leg, "wood", .02, .012, .1, .12)
    else:
        rbox((w - .1, .05, .03), (0, -d / 2 + .1, leg - .015), "black", .003); rbox((w - .1, .05, .03), (0, d / 2 - .1, leg - .015), "black", .003)
        for sx in (-1, 1):
            for sy in (-1, 1): rbox((.03, .05, leg), (sx * (w / 2 - .12), sy * (d / 2 - .1), leg / 2), "black", .003)
    cushion((w - .02, d - .03, .17), (0, 0, leg + .085), "fabric", .004, .0015, .03, div=22)
    for s in (-1, 1): cushion((arm, d - .01, ah - leg), (s * (w / 2 - arm / 2), 0, leg + (ah - leg) / 2), "fabric", .012, .002, .05 if love else .07, div=20)
    cushion((w - .03, .17, h - leg - .06), (0, d / 2 - .1, leg + (h - leg - .06) / 2), "fabric", .008, .002, .06, div=22, piping=not love)
    iw = w - 2 * arm; cw = iw / n
    for i in range(n):
        x = -iw / 2 + cw * (i + .5)
        cushion((cw - .006, d - .24, .17), (x, -.085, leg + .17 + .08), "fabric", .03, .0045, .05, (0, random.uniform(-.008, .008), 0), div=26)
        cushion((cw - .012, .18, .44), (x, d / 2 - .245, leg + .33 + .20), "fabric", .045, .006, .07, (math.radians(-13), 0, random.uniform(-.02, .02)), div=26)
    if love: pillow(.44, .44, .15, (-iw / 2 + .2, .02, leg + .54), "accent", (math.radians(66), 0, .3)); return
    pillow(.48, .48, .16, (-iw / 2 + .2, 0, leg + .56), "accent", (math.radians(65), 0, .32)); pillow(.42, .42, .15, (-iw / 2 + .5, -.03, leg + .53), "linen2", (math.radians(60), 0, .1))
    pillow(.48, .48, .16, (iw / 2 - .22, 0, leg + .56), "linen2", (math.radians(65), 0, -.3))

def arc(r, a0, a1, n, sx=1, sy=1): return [(sx * r * math.cos(math.radians(a0 + (a1 - a0) * i / n)), sy * r * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]
def accent_chair(w, d, h):
    tapered_legs(w * .86, d * .86, .43, "wood", .019, .011, .07, .1)
    rbox((w * .72, .022, .045), (0, -d * .28, .40), "wood", .004); rbox((w * .72, .022, .045), (0, d * .28, .40), "wood", .004)
    slab(w * .9, d * .86, .04, .16, (0, -.01, .405), "wood", .01, .015); c = cushion((w * .9, d * .86, .09), (0, -.01, .475), "fabric", .022, .003, .044, div=20)
    sweep(arc(w * .44, 12, 168, 26, 1, .96), .055, .27, "fabric", .027, (0, -.0, h - .30), .10, lambda k: .62 + .38 * math.sin(math.pi * k) ** .6)
    for s in (-1, 1): tube([(s * w * .34, d * .26, .42), (s * w * .355, d * .325, .55), (s * w * .33, d * .37, h - .16)], .011, "wood")
def tub_chair(w, d, h):
    lathe([(.0001, 0), (w * .30, 0), (w * .31, .015), (w * .31, .05), (.0001, .055)], (0, 0, 0), "wood", 48)
    lathe([(.0001, .05), (w * .36, .05), (w * .43, .09), (w * .45, .17), (w * .45, .27), (w * .42, .31), (.0001, .31)], (0, -.0, 0), "fabric", 56)
    sweep(arc(w * .40, -28, 208, 40, 1, .97), .15, h - .13, "fabric", .074, (0, 0, .13), .03, lambda k: .66 + .34 * math.sin(math.pi * k) ** .8)
    c = cushion((w * .70, d * .74, .15), (0, -.065, .375), "fabric", .04, .004, .07, div=24, piping=False); pillow(.38, .30, .12, (0, .13, .55), "accent", (math.radians(66), 0, .05))
def armchair(w, d, h):
    for s in (-1, 1):
        x = s * (w / 2 - .02); tube([(x, -d / 2 + .05, 0), (x, -d / 2 + .075, .3), (x, -d / 2 + .085, .57)], .016, "wood"); tube([(x, d / 2 - .02, 0), (x, d / 2 - .1, .3), (x, d / 2 - .13, .55), (x, d / 2 - .07, h - .08)], .016, "wood")
        slab(.062, d - .05, .024, .03, (x, -.02, .565), "wood", .008, .006, grain=1); rbox((.022, d - .16, .04), (x, -.01, .30), "wood", .008, 3)
    for y, z in ((-d / 2 + .08, .30), (d / 2 - .1, .28), (d / 2 - .075, h - .12)): rbox((w - .05, .022, .045), (0, y, z), "wood", .008, 3)
    for i in range(7): rbox((.014, .014, .46), (-w / 2 + .1 + i * (w - .2) / 6, d / 2 - .085, .5), "wood", .005, 2, (math.radians(-9), 0, 0))
    cushion((w - .09, d - .12, .13), (0, -.03, .375), "fabric", .03, .004, .05, (math.radians(3), 0, 0), div=24); cushion((w - .1, .13, .42), (0, d / 2 - .17, .62), "fabric", .035, .005, .055, (math.radians(-12), 0, 0), div=24)

# ---------------------------------------------------------------- tables
def coffee_table(w, d, h):
    slab(w, d, .032, .09, (0, 0, h - .032), "wood", .006, .012); slab(w - .22, d - .2, .018, .06, (0, 0, .12), "wood", .004, .004)
    tapered_legs(w, d, h - .03, "wood", .021, .013, .09, .07); z = books(-w * .24, .04, h, 3); lathe([(.0001, 0), (.03, 0), (.033, .004), (.033, .05), (.029, .052), (.027, .012), (.0001, .01)], (-w * .24, .03, z), "brass", 28)
    bowl(w * .16, -.05, h, .13); books(w * .1, .03, .138, 3, .3)
def coffee_travertine(w, d, h):
    slab(w, d, .075, .16, (0, 0, h - .075), "stone", .012, .012, 14)
    for x, r in ((-w * .27, .17), (w * .25, .13)): lathe([(.0001, 0), (r - .008, 0), (r, .008), (r, h - .07), (.0001, h - .07)], (x, 0, 0), "stone", 56)
    books(-w * .22, .06, h, 2); bowl(w * .2, -.04, h, .13)
def coffee_round(w, d, h):
    R = w / 2; lathe([(.0001, h - .03), (R - .03, h - .03), (R - .006, h - .014), (R, h - .008), (R - .004, h), (.0001, h)], (0, 0, 0), "wood", 80)
    lathe([(.0001, 0), (R * .60, 0), (R * .60, h - .028), (.0001, h - .028)], (0, 0, 0), "wood", 64); n = 52
    for i in range(n): a = 2 * math.pi * i / n; cyl(.0125, h - .032, (R * .60 * math.cos(a), R * .60 * math.sin(a), 0), "wood", seg=12)
    vase(-.12, .08, h, .9); books(.14, -.08, h, 3)
def nightstand_drum(w, d, h):
    R = w / 2; lathe([(.0001, 0), (R - .03, 0), (R - .03, .035), (.0001, .035)], (0, 0, 0), "black", 48); lathe([(.0001, .03), (R - .012, .03), (R - .012, h - .02), (.0001, h - .02)], (0, 0, 0), "wood", 64); n = 44
    for i in range(n): a = 2 * math.pi * i / n; cyl(.0135, h - .06, ((R - .014) * math.cos(a), (R - .014) * math.sin(a), .034), "wood", seg=12)
    lathe([(.0001, h - .024), (R - .004, h - .024), (R, h - .018), (R, h - .006), (R - .006, h), (.0001, h)], (0, 0, 0), "marble", 72)
    lathe([(.0001, 0), (.055, 0), (.058, .006), (.058, .02), (.012, .03), (.009, .2), (.0001, .2)], (.02, .04, h), "brass", 40); lathe([(max(.0001, .083 * math.sin(math.pi * k / 24)), .083 - .083 * math.cos(math.pi * k / 24)) for k in range(25)], (.02, .04, h + .18), "shade", 48); books(-.09, -.09, h, 1)
def dining_table(w, d, h):
    slab(w, d, .036, d * .42, (0, 0, h - .036), "wood", .008, .02, 16)
    for s in (-1, 1):
        rbox((.09, d * .5, .035), (s * w * .28, 0, .0175), "wood", .012, 3, grain=1); rbox((.07, d * .56, .035), (s * w * .28, 0, h - .054), "wood", .01, 3, grain=1)
        for t in (-1, 1): rbox((.055, .05, h - .08), (s * w * .28, t * d * .12, h / 2 - .01), "wood", .014, 3, (t * .10, 0, 0))
    rbox((w * .54, .035, .07), (0, 0, .30), "wood", .01, 3); vase(-.05, .02, h, 1.0); bowl(.30, -.04, h, .14)
def desk(w, d, h):
    slab(w, d, .028, .02, (0, 0, h - .028), "wood", .005, .004); rbox((w - .1, d - .1, .1), (0, .02, h - .08), "wood", .004)
    for s in (-1, 1): rbox((w / 2 - .07, .016, .086), (s * (w / 4 - .025), -d / 2 + .066, h - .08), "wood", .003, 2, grain=0); rbox((.11, .012, .008), (s * (w / 4 - .025), -d / 2 + .05, h - .052), "brass", .003)
    tapered_legs(w, d, h - .03, "wood", .023, .014, .07, .05)
    rbox((.32, .22, .012), (-.05, -.06, h + .007), "alu", .005, 3); rbox((.27, .10, .002), (-.05, -.025, h + .0135), "black", .001, 1); rbox((.32, .008, .21), (-.05, .085, h + .11), "alu", .003, 2, (math.radians(-14), 0, 0)); rbox((.30, .002, .19), (-.05, .0795, h + .112), "screen", .0005, 1, (math.radians(-14), 0, 0))
    cyl(.075, .014, (w / 2 - .2, .14, h), "brass", .075, 36); tube([(w / 2 - .2, .14, h + .01), (w / 2 - .2, .15, h + .3), (w / 2 - .24, .1, h + .4), (w / 2 - .32, .03, h + .4)], .006, "brass"); lathe([(.02, .06), (.045, .045), (.075, 0), (.072, 0), (.042, .042), (.0001, .05)], (w / 2 - .33, .02, h + .35), "brass", 32); lathe([(.0001, -.02), (.018, -.012), (.022, .01), (.0001, .03)], (w / 2 - .33, .02, h + .36), "bulb", 16)
    books(-w / 2 + .2, .12, h, 4); cyl(.036, .10, (-w / 2 + .42, .19, h), "ceramic_dark")
def nightstand(w, d, h):
    top = h; leg = .14; slab(w, d, .02, .03, (0, 0, top - .02), "wood", .005, .002); bh = top - leg - .02
    rbox((w - .01, d - .02, .016), (0, .0, leg + .008), "wood", .003); rbox((w - .01, .014, bh), (0, d / 2 - .02, leg + bh / 2), "wood", .002)
    for s in (-1, 1): rbox((.018, d - .02, bh), (s * (w / 2 - .014), 0, leg + bh / 2), "wood", .003)
    dh = bh * .52; rbox((w - .05, d - .05, dh - .006), (0, 0, top - .022 - dh / 2), "wood", .003); n = int((w - .05) / .022)
    for i in range(n): rbox((.014, .012, dh - .008), (-(w - .05) / 2 + (i + .5) * (w - .05) / n, -d / 2 + .02, top - .022 - dh / 2), "wood", .005, 2, grain=2)
    cyl(.011, .022, (0, -d / 2 - .008, top - .022 - dh / 2), "brass", rot=(math.radians(-90), 0, 0)); tapered_legs(w, d, leg + .005, "wood", .017, .011, .05, .08); books(.02, 0, leg + .016, 2)
    x = 0.04; lathe(smooth([(.0001, 0), (.05, 0), (.075, .03), (.082, .08), (.06, .135), (.02, .16), (.012, .19), (.0001, .19)]), (x, .04, h), "ceramic", 56); lathe([(.098, 0), (.078, .15), (.076, .15), (.096, 0)], (x, .04, h + .18), "shade", 40); lathe([(.0001, -.02), (.022, 0), (.022, .02), (.0001, .045)], (x, .04, h + .23), "bulb", 14)

# ---------------------------------------------------------------- storage
def door(w, h, x, y, z, shaker=True):
    rbox((w, .018, h), (x, y, z), "wood", .002, 2, grain=2)
    if shaker:
        f = .055
        for s in (-1, 1): rbox((f, .008, h), (x + s * (w - f) / 2, y - .012, z), "wood", .002, 2, grain=2); rbox((w - 2 * f, .008, f), (x, y - .012, z + s * (h - f) / 2), "wood", .002, 2, grain=0)
def handle(x, y, z, L=.32):
    tube([(x, y - .034, z - L / 2), (x, y - .034, z + L / 2)], .0065, "brass")
    for s in (-1, 1): tube([(x, y, z + s * (L / 2 - .04)), (x, y - .034, z + s * (L / 2 - .04))], .005, "brass")
def carcass(w, d, h, x=0, y=0): rbox((w - .04, d - .06, .07), (x, y + .01, .035), "black", .002); rbox((w, d - .03, h - .07), (x, y + .015, .07 + (h - .07) / 2), "wood", .003, 2, grain=2); rbox((w + .012, d + .004, .024), (x, y, h - .012), "wood", .004, 2, grain=0)
def wardrobe_hinged(w, d, h):
    carcass(w, d, h); n = 4; dw = w / n; dh = h - .11; yf = -d / 2 + .02
    for i in range(n): x = -w / 2 + dw * (i + .5); door(dw - .005, dh, x, yf, .078 + dh / 2); handle(x + (dw / 2 - .035) * (1 if i % 2 == 0 else -1), yf - .016, 1.05)
def wardrobe_sliding(w, d, h):
    carcass(w, d, h); n = 3 if w > 2 else 2; dw = w / n + .02; dh = h - .13; yf = -d / 2 + .01
    for z in (.082, h - .032): rbox((w, .05, .014), (0, yf + .005, z), "brass", .002)
    for i in range(n):
        x = -w / 2 + (i + .5) * w / n; y = yf + (0 if i % 2 else .022); mirror = i == n // 2 if n == 3 else i == 1
        if mirror: rbox((dw - .03, .008, dh - .03), (x, y - .012, .09 + dh / 2), "mirror", .001, 1)
        else:
            k = int(dw / .045); rbox((dw, .012, dh), (x, y, .09 + dh / 2), "wood", .002, 1, grain=2)
            for j in range(k): rbox((.030, .014, dh - .05), (x - dw / 2 + .02 + (j + .5) * (dw - .04) / k, y - .010, .09 + dh / 2), "wood", .006, 2, grain=2)
        for s in (-1, 1): rbox((.018, .026, dh), (x + s * (dw / 2 - .009), y - .008, .09 + dh / 2), "brass", .002)
        for s in (-1, 1): rbox((dw, .026, .018), (x, y - .008, .09 + dh / 2 + s * (dh / 2 - .009)), "brass", .002)
def wardrobe_corner(w, d, h):
    t = .58; carcass(w, t, h, 0, d / 2 - t / 2)
    rbox((t - .06, d - t, .07), (-w / 2 + t / 2, -t / 2, .035), "black", .002); rbox((t - .03, d - t, h - .07), (-w / 2 + t / 2 - .015, -t / 2, .07 + (h - .07) / 2), "wood", .003, grain=2); rbox((t, d - t, .024), (-w / 2 + t / 2, -t / 2, h - .012), "wood", .004)
    dh = h - .11; L = w - t; door(L - .008, dh, w / 2 - L / 2, d / 2 - t + .02, .078 + dh / 2); handle(w / 2 - .05, d / 2 - t + .004, 1.05)
    s0 = len(PARTS); door(d - t - .008, dh, 0, 0, 0); handle((d - t) / 2 - .05, -.016, 1.05 - .078 - dh / 2)
    for o in PARTS[s0:]: place(o, (-w / 2 + t - .02, -d / 2 + (d - t) / 2, .078 + dh / 2), (0, 0, math.radians(90)))
def console(w, d, h):
    leg = .13; bh = h - leg; T = .022
    for z in (leg + T / 2, h - T / 2): rbox((w, d, T), (0, 0, z), "wood", .004, 2, grain=0)
    for x in (-w / 2 + T / 2, w / 2 - T / 2, -w / 6, w / 6): rbox((T, d - .01, bh - 2 * T), (x, 0, leg + bh / 2), "wood", .002, 2, grain=2)
    rbox((w - .01, .01, bh - .01), (0, d / 2 - .012, leg + bh / 2), "wood", .001, 1, grain=0); ih = bh - 2 * T
    for c in (-1, 1):
        cw = w / 3 - T; n = int(cw / .024); rbox((cw, .01, ih), (c * w / 3, -d / 2 + .03, leg + bh / 2), "black", .001, 1)
        for i in range(n): rbox((.014, .016, ih - .006), (c * w / 3 - cw / 2 + (i + .5) * cw / n, -d / 2 + .018, leg + bh / 2), "wood", .003, 1, grain=2)
    rbox((w / 3 - T, d - .05, .014), (0, 0, leg + bh * .52), "wood", .002, grain=0); rbox((.40, .22, .055), (0, -.02, leg + bh * .52 + .04), "black", .006, 3); books(-.1, 0, leg + T, 3)
    tapered_legs(w, d, leg + .005, "wood", .018, .011, .1, .12); vase(-w / 2 + .2, 0, h, .85); books(w / 2 - .25, 0, h, 3)
def sideboard(w, d, h):
    leg = .15; bh = h - leg - .024; slab(w + .01, d + .006, .024, .012, (0, 0, h - .024), "marble", .005, .002); rbox((w - .02, d - .04, bh), (0, .01, leg + bh / 2), "wood", .004, 2, grain=2); n = int((w - .02) / .034)
    for i in range(n): cyl(.0155, bh - .012, (-(w - .02) / 2 + (i + .5) * (w - .02) / n, -d / 2 + .032, leg + .006), "wood", seg=14)
    for i in range(1, 4): rbox((.003, .05, bh), (-w / 2 + w * i / 4, -d / 2 + .03, leg + bh / 2), "black", .0005, 1)
    for s in (-1, 1): handle(s * w / 4 - .03, -d / 2 + .018, leg + bh * .58, .16); handle(s * w / 4 + .03, -d / 2 + .018, leg + bh * .58, .16)
    for sx in (-1, 1): tube([(sx * (w / 2 - .06), -d / 2 + .05, .008), (sx * (w / 2 - .06), -d / 2 + .05, leg), (sx * (w / 2 - .06), d / 2 - .05, leg), (sx * (w / 2 - .06), d / 2 - .05, .008)], .009, "brass")
    vase(-w * .3, .02, h, 1.15); bowl(w * .05, 0, h, .15); books(w * .32, .02, h, 4)
def bookshelf(w, d, h):
    T = .024
    for s in (-1, 1): rbox((T, d, h), (s * (w - T) / 2, 0, h / 2), "wood", .004, 2, grain=2)
    rbox((w - 2 * T, .008, h - .06), (0, d / 2 - .008, h / 2 + .03), "wood", .001, 1, grain=2); n = 5; pitch = (h - .06 - T) / n
    for i in range(n + 1): rbox((w - 2 * T, d - .01, T), (0, 0, .06 + T / 2 + i * pitch), "wood", .003, 2, grain=0)
    rbox((w - 2 * T, .014, .058), (0, -d / 2 + .04, .03), "wood", .002, grain=0)
    for i in range(n):
        z = .06 + T + i * pitch; x = -w / 2 + T + .015; lim = w / 2 - T - .03; gap = random.uniform(.25, .75) * w - w / 2; k = i % 3
        while x < lim:
            if gap < x < gap + .24:
                if k == 0: vase(x + .10, -.02, z, .8, "ceramic_dark", False)
                elif k == 1: books(x + .11, -.01, z, 3)
                else: bowl(x + .11, -.01, z, .09)
                x += .26; gap = 9; continue
            t = random.uniform(.016, .042); bh = random.uniform(.6, .86) * (pitch - T); bd = random.uniform(.16, .21); lean = random.choice([0] * 9 + [.10]); c = f"book{random.randint(1, 5)}"
            rbox((t, bd, bh), (x + t / 2, -.03 + (.21 - bd) / 2, z + bh / 2), c, .003, 2, (0, lean, 0)); rbox((t - .005, bd - .006, .002), (x + t / 2, -.03 + (.21 - bd) / 2 + .002, z + bh + .0005), "paper", .0005, 1); x += t + .0015 + (bh * .1 if lean else 0)

# ---------------------------------------------------------------- media, lamps, dressing
def tv(w, d, h):
    rbox((w, .012, h), (0, -d / 2 + .012, h / 2), "black", .004, 3); rbox((w * .72, .032, h * .55), (0, .0, h * .36), "black", .01, 3); rbox((w - .012, .002, h - .018), (0, -d / 2 + .0055, h / 2 + .003), "screen", .0004, 1); rbox((w * .3, .02, h * .3), (0, d / 2 - .012, h / 2), "black", .003)
    me = PARTS[2].data; uv = me.uv_layers["UVMap"]
    for l in me.loops: c = me.vertices[l.vertex_index].co; uv.data[l.index].uv = (c.x / (w - .012) + .5, (c.z - h / 2 - .003) / (h - .018) + .5)
def floor_lamp(w, d, h):
    cyl(.14, .022, (0, 0, 0), "brass", .145, 48); tube([(0, 0, .02), (0, 0, h - .16)], .0095, "brass", res=4); lathe([(.0001, 0), (.02, 0), (.022, .03), (.012, .05), (.0001, .05)], (0, 0, h - .2), "brass"); lathe([(w / 2, 0), (w * .36, .27), (w * .355, .27), (w / 2 - .004, 0)], (0, 0, h - .27), "shade", 56); lathe([(.0001, -.03), (.03, 0), (.03, .02), (.0001, .06)], (0, 0, h - .14), "bulb", 18)
    for r, z in ((w / 2, h - .27), (w * .36, h)): tube([(r * math.cos(a / 24 * math.pi), r * math.sin(a / 24 * math.pi), z) for a in range(48)], .003, "brass", True, 2)
def pendant(w, d, h):
    R = w / 2; out = [(R * math.sin(t), R * .62 * math.cos(t)) for t in [math.radians(90 - i * 7.5) for i in range(12)]]; prof = [(r, z) for r, z in out] + [(.018, R * .62), (.018, R * .62 + .06), (.0001, R * .62 + .065)]
    lathe(prof, (0, 0, 0), "brass", 72); lathe([(r * .985, z * .985) for r, z in out][::-1], (0, 0, 0), "shade_inner", 72); lathe([(.0001, -.045), (.04, -.02), (.045, .01), (.02, .06), (.0001, .07)], (0, 0, .05), "bulb", 24)
def curtain(w, d, h):
    nx, nz = 90, 14; vs, fs = [], []
    for j in range(nz + 1):
        z = j / nz
        for i in range(nx + 1):
            u = i / nx; a = u * math.pi * 2 * 7 + math.sin(u * 9) * .8; amp = d / 2 * (.62 + .38 * (1 - z)) * (.85 + .15 * math.sin(u * 23)); pinch = 1 - .06 * z
            vs.append(((u - .5) * w * pinch + math.cos(a) * .008, math.sin(a) * amp + math.sin(z * 5 + u * 11) * .006 * (1 - z), .012 + z * (h - .012)))
    fs = [(j*(nx+1)+i, j*(nx+1)+i+1, (j+1)*(nx+1)+i+1, (j+1)*(nx+1)+i) for j in range(nz) for i in range(nx)]
    me = bpy.data.meshes.new("cu"); me.from_pydata(vs, [], fs); me.update(); uv = me.uv_layers.new(name="UVMap")
    for l in me.loops: v = l.vertex_index; uv.data[l.index].uv = ((v % (nx + 1)) / nx * w * 2.2, v // (nx + 1) / nz * h)
    me.shade_smooth(); add_mesh(me, "cu", "curtain")
def rug(w, d, h):
    nx, ny = 40, 28; vs = []
    for j in range(ny + 1):
        for i in range(nx + 1):
            x, y = (i / nx - .5) * w, (j / ny - .5) * d; e = min(i, nx - i, j, ny - j); vs.append((x + noise.noise(Vector((y * 3, 1, 0))) * .004, y + noise.noise(Vector((x * 3, 5, 0))) * .004, (h if e else .002) + noise.noise(Vector((x * 2.5, y * 2.5, 0))) * .0015 * (e > 0)))
    fs = [(j*(nx+1)+i, j*(nx+1)+i+1, (j+1)*(nx+1)+i+1, (j+1)*(nx+1)+i) for j in range(ny) for i in range(nx)]
    me = bpy.data.meshes.new("r"); me.from_pydata(vs, [], fs); me.update(); uv = me.uv_layers.new(name="UVMap")
    for l in me.loops: v = l.vertex_index; uv.data[l.index].uv = ((v % (nx + 1)) / nx, v // (nx + 1) / ny)
    me.shade_smooth(); add_mesh(me, "r", "rug"); n = int(d / .022)
    for s in (-1, 1):
        for i in range(n): y = -d / 2 + (i + .5) * d / n; tube([(s * w / 2 * .999, y, .006), (s * (w / 2 + .03), y + random.uniform(-.006, .006), .004), (s * (w / 2 + .055), y + random.uniform(-.012, .012), .0025)], .0022, "fringe", res=0)
def art(w, d, h):
    f = .022
    for s in (-1, 1): rbox((f, d, h), (s * (w - f) / 2, 0, h / 2), "wood", .003, 2, grain=2); rbox((w - 2 * f, d, f), (0, 0, h / 2 + s * (h - f) / 2), "wood", .003, 2, grain=0)
    rbox((w - f, .004, h - f), (0, .004, h / 2), "canvas", .0005, 1); me = PARTS[-1].data
    for l in me.loops: c = me.vertices[l.vertex_index].co; me.uv_layers["UVMap"].data[l.index].uv = (c.x / (w - f) + .5, (c.z - h / 2) / (h - f) + .5)

def imported(name, w, d, h, tris=None):
    """Poly Haven model (CC0) scaled to the catalog size; keeps its own textures."""
    bpy.ops.import_scene.gltf(filepath=os.path.join(MODELS, name, f"{name}.gltf")); obs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    for o in obs:
        o.data = o.data.copy(); o.data.transform(o.matrix_world); o.parent = None; o.matrix_world = Matrix(); o.data.uv_layers[0].name = "UVMap"
        for l in list(o.data.uv_layers)[1:]: o.data.uv_layers.remove(l)
    lo = [min(v.co[i] for o in obs for v in o.data.vertices) for i in range(3)]; hi = [max(v.co[i] for o in obs for v in o.data.vertices) for i in range(3)]
    k = min(w / (hi[0] - lo[0]), h / (hi[2] - lo[2])) if h else w / (hi[0] - lo[0]); T = Matrix.Scale(k, 4) @ Matrix.Translation((-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2]))
    for o in obs:
        o.data.transform(T)
        if tris and "leaves" in o.data.materials[0].name: o.modifiers.new("d", "DECIMATE").ratio = tris; apply_mods(o)
        PARTS.append(o)

KIT = {
    "bed-queen-linen": (1.68, 2.12, 1.0, lambda *s: bed(*s, "queen")), "bed-king-suite": (1.98, 2.18, 1.08, lambda *s: bed(*s, "king")),
    "bed-single-compact": (1.06, 2.0, .92, lambda *s: bed(*s, "single")), "bed-platform-charcoal": (1.62, 2.08, .88, lambda *s: bed(*s, "platform")),
    "sofa-slate-3seat": (2.2, .92, .82, lambda *s: sofa(*s, "three")), "sofa-boucle-lounge": (2.65, 1.0, .84, lambda *s: sofa(*s, "boucle")), "sofa-loveseat-2seat": (1.65, .88, .8, lambda *s: sofa(*s, "love")),
    "table-coffee-walnut": (1.2, .6, .4, coffee_table), "table-dining-oak": (1.9, .96, .76, dining_table), "table-study-desk": (1.4, .65, .75, desk), "table-nightstand": (.5, .42, .54, nightstand),
    "wardrobe-hinged-4d": (1.8, .6, 2.2, wardrobe_hinged), "wardrobe-sliding-mirror": (2.2, .62, 2.25, wardrobe_sliding), "wardrobe-corner-l": (1.2, 1.2, 2.2, wardrobe_corner),
    "chair-modern-armchair": (.74, .68, .84, armchair), "chair-accent-olive": (.56, .56, .82, accent_chair), "chair-lounge-rust": (.76, .74, .78, tub_chair),
    "table-coffee-travertine": (1.1, .7, .36, coffee_travertine), "table-coffee-round": (.9, .9, .38, coffee_round), "table-nightstand-drum": (.46, .46, .52, nightstand_drum),
    "chair-midcentury-leather": (.8, .84, 1.0, lambda w, d, h: imported("mid_century_lounge_chair", w, d, h)), "chair-tufted-dining": (.5, .54, .8, lambda w, d, h: imported("dining_chair_02", w, d, h)),
    "media-tv-55": (1.24, .08, .72, tv), "media-tv-65": (1.46, .08, .84, tv), "media-console-walnut": (1.8, .42, .52, console), "storage-sideboard-3d": (1.6, .44, .78, sideboard), "storage-bookshelf-3d": (1.0, .34, 1.85, bookshelf),
    "decor-floor-lamp": (.42, .42, 1.62, floor_lamp), "decor-pendant": (.52, .52, .3, pendant), "decor-curtain": (.62, .15, 2.7, curtain), "decor-rug": (2.4, 1.6, .012, rug), "decor-art": (.7, .035, .95, art),
    "decor-plant": (.62, .62, 1.24, lambda w, d, h: imported("potted_plant_01", 9, 9, h, .3)),
}
NO_AO = {"decor-curtain", "decor-rug", "decor-pendant", "decor-plant"}

def bake_image(ob, img, samples):
    for m in ob.data.materials:
        nt = m.node_tree; n = nt.nodes.new("ShaderNodeTexImage"); n.image = img; nt.nodes.active = n
    bpy.ops.object.select_all(action="DESELECT"); ob.select_set(True); bpy.context.view_layer.objects.active = ob
    sc = bpy.context.scene; sc.cycles.samples = samples; bpy.ops.object.bake(type="AO", margin=6)
    for m in ob.data.materials: m.node_tree.nodes.remove(m.node_tree.nodes.active)
def save(img, path, q=88):
    img.filepath_raw = path; img.file_format = "JPEG"; bpy.context.scene.render.image_settings.quality = q; img.save(quality=q)

def finish(pid, w, d, h):
    bpy.ops.object.select_all(action="DESELECT")
    for o in PARTS: o.modifiers.clear(); o.select_set(True)
    bpy.context.view_layer.objects.active = PARTS[0]
    if len(PARTS) > 1: bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active; ob.name = pid; ob.data.name = pid
    for o in list(bpy.context.scene.objects):
        if o is not ob: bpy.data.objects.remove(o)
    ob.data.materials.update() if hasattr(ob.data.materials, "update") else None
    sc = bpy.context.scene; sc.render.engine = "CYCLES"; prefs = bpy.context.preferences.addons["cycles"].preferences
    try: prefs.compute_device_type = "OPTIX"; prefs.get_devices(); [setattr(x, "use", x.type == "OPTIX") for x in prefs.devices]; sc.cycles.device = "GPU"
    except Exception as e: print("CPU bake", e)
    sc.world = bpy.data.worlds.new("w"); sc.world.light_settings.distance = .6
    if pid not in NO_AO:
        ob.data.uv_layers.new(name="AO"); ob.data.uv_layers.active = ob.data.uv_layers["AO"]
        bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT"); bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=.0, area_weight=0); bpy.ops.uv.select_all(action="SELECT"); bpy.ops.uv.pack_islands(margin=.0025, rotate=True, shape_method="AABB"); bpy.ops.object.mode_set(mode="OBJECT")
        img = bpy.data.images.new("ao", 1024, 1024); bpy.ops.mesh.primitive_plane_add(size=6); fl = bpy.context.object; bake_image(ob, img, 48); save(img, os.path.join(OUT, f"{pid}.ao.jpg"), 84)
        bpy.data.objects.remove(fl); ob.data.uv_layers.active = ob.data.uv_layers["UVMap"]; ob.data.uv_layers["UVMap"].active_render = True
    if pid not in {"media-tv-55", "media-tv-65", "decor-pendant", "decor-curtain", "decor-art", "decor-rug"}:
        bpy.ops.mesh.primitive_plane_add(size=1); pl = bpy.context.object; pl.scale = (w + 1, d + 1, 1); pl.data.materials.append(mat("_floor")); img = bpy.data.images.new("fl", 256, 256); sc.world.light_settings.distance = .9; bake_image(pl, img, 128); save(img, os.path.join(OUT, f"{pid}.floor.jpg"), 90); bpy.data.objects.remove(pl)
    bpy.ops.object.select_all(action="DESELECT"); ob.select_set(True)
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, f"{pid}.glb"), export_format="GLB", use_selection=True, export_yup=True, export_image_format="JPEG", export_jpeg_quality=86, export_animations=False, export_tangents=False)
    ob.data.calc_loop_triangles(); print(f"[KIT] {pid} tris={len(ob.data.loop_triangles)} kb={os.path.getsize(os.path.join(OUT, pid + '.glb')) // 1024} mats={[m.name for m in ob.data.materials]} dims={[round(x, 2) for x in ob.dimensions]}", flush=True)

for i, (pid, (w, d, h, fn)) in enumerate(KIT.items()):
    if ONLY and pid not in ONLY: continue
    try: reset(i + 7); fn(w, d, h); finish(pid, w, d, h)
    except Exception as e:
        import traceback; traceback.print_exc(); print(f"[KIT-FAIL] {pid} {e}", flush=True)
