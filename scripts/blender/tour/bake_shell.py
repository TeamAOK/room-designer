"""
Bakes an EMPTY room shell for the tour from RoomScene JSON.

Mixed lighting: the lightmaps hold only what is static whatever the furniture does, namely sky light and the bounce
of the sun and of each lamp group. Direct sun/lamp light and all shadows are live in the browser, so a swapped piece
is lit correctly with no re-bake. Every wall is one continuous chart, so there are no seams between wall panels.

  blender --background --python bake_shell.py -- --out public/tour/rooms --samples 512 a.json b.json
"""
import bpy, json, math, os, sys
import numpy as np
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:]
def opt(n, d):
    if n in argv: i = argv.index(n); v = argv[i + 1]; del argv[i:i + 2]; return v
    return d
OUT = os.path.abspath(opt("--out", "public/tour/rooms")); SAMPLES = int(opt("--samples", 512)); SIZE = int(opt("--size", 1024))
FIN = {"wall-warm-white": "#f2eee7", "wall-crisp-white": "#f8fafc", "wall-sand": "#e6d8c3", "wall-sage": "#c9d4c5", "wall-slate": "#b7c2cd", "wall-terracotta": "#d9b5a6", "wall-charcoal": "#47515c",
       "floor-oak": "#a87c50", "floor-walnut": "#5d412c", "floor-ash": "#c9b99f", "floor-concrete": "#8f9398", "floor-tile": "#cfc5b5"}
ACCENT = {"living": "#6f7a63", "hall": "#6f7a63", "bedroom": "#b98a72", "studio": "#6f7a63", "dining": "#5f6f78", "office": "#5f6f78", "wardrobe": "#a89a8a"}
lin = lambda c: c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4
rgb = lambda h: tuple(lin(int(h[i:i + 2], 16) / 255) for i in (1, 3, 5))
B = lambda x, y, z: Vector((x, -z, y))  # three.js (y up) -> Blender (z up)

def material(name, hexc):
    m = bpy.data.materials.get(name)
    if not m:
        m = bpy.data.materials.new(name); m.use_nodes = True
        p = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"); p.inputs["Base Color"].default_value = (*rgb(hexc), 1); p.inputs["Roughness"].default_value = 1; p.inputs["Metallic"].default_value = 0
        next(i for i in p.inputs if i.identifier in ("Specular IOR Level", "Specular")).default_value = 0
    return m

class Quads:
    """Quad soup in three.js space. uv0 is metric; `chart` is (chart id, u, v) in metres for lightmapped faces."""
    def __init__(s, name, m): s.name, s.m, s.v, s.f, s.uv, s.ch = name, m, [], [], [], []
    def quad(s, pts, uv, chart=None):
        i = len(s.v); s.v += [B(*p) for p in pts]; s.f.append((i, i + 1, i + 2, i + 3)); s.uv.append(uv); s.ch.append(chart)
    def box(s, c, ax, half, flip=False):
        X, Y, Z = ax; hx, hy, hz = half
        for a, b, n, ha, hb, hn in ((X, Y, Z, hx, hy, hz), (Z, Y, X, hz, hy, hx), (X, Z, Y, hx, hz, hy)):
            for sg in (-1, 1):
                q = [c + a * (ha * i) + b * (hb * j) + n * (hn * sg) for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
                if (a.cross(b)).dot(n) * sg < 0: q = q[::-1]
                g = ha > hb; s.quad([tuple(p) for p in q], [((p.dot(b), p.dot(a)) if g else (p.dot(a), p.dot(b))) for p in q])
    def build(s, rects=None):
        if not s.f: return None
        me = bpy.data.meshes.new(s.name); me.from_pydata(s.v, [], s.f); me.update(); u = me.uv_layers.new(name="UVMap")
        for i, q in enumerate(s.uv):
            for k in range(4): u.data[i * 4 + k].uv = q[k]
        if rects:
            l = me.uv_layers.new(name="LM")
            for i, c in enumerate(s.ch):
                x, y, k = rects[c[0]]
                for j in range(4): l.data[i * 4 + j].uv = (x + c[1][j][0] * k, y + c[1][j][1] * k)
        me.materials.append(s.m); o = bpy.data.objects.new(s.name, me); bpy.context.scene.collection.objects.link(o); return o

def pack(charts, pad):
    """Shelf packing at the largest metres->uv scale that fits."""
    order = sorted(charts, key=lambda c: -charts[c][1]); k = 1.0
    while k > .001:
        x = y = pad; row = 0; out = {}
        for c in order:
            w, h = charts[c][0] * k, charts[c][1] * k
            if x + w + pad > 1: x = pad; y += row + pad; row = 0
            if x + w + pad > 1 or y + h + pad > 1: out = None; break
            out[c] = (x, y, k); x += w + pad; row = max(row, h)
        if out: return out
        k *= .985
    raise RuntimeError("lightmap does not fit")

def bake_room(path):
    R = json.load(open(path)); slug = R["slug"]; out = os.path.join(OUT, slug); os.makedirs(out, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene; sc.render.engine = "CYCLES"
    pr = bpy.context.preferences.addons["cycles"].preferences
    try: pr.compute_device_type = "OPTIX"; pr.get_devices(); [setattr(d, "use", d.type == "OPTIX") for d in pr.devices]; sc.cycles.device = "GPU"
    except Exception: pass
    sc.cycles.max_bounces = 10; sc.cycles.diffuse_bounces = 10; sc.cycles.sample_clamp_indirect = 0; sc.cycles.use_adaptive_sampling = False
    N = {n["id"]: Vector((n["x"], 0, n["z"])) for n in R["nodes"]}; H = R["ceilingHeight"]; UP = Vector((0, 1, 0))
    walls = [w for w in R["walls"] if (N[w["startId"]] - N[w["endId"]]).length > .05]
    ring = [N[w["startId"]] for w in walls]; area = sum(ring[i].x * ring[(i + 1) % len(ring)].z - ring[(i + 1) % len(ring)].x * ring[i].z for i in range(len(ring))) / 2
    info = []
    for w in walls:
        a, b = N[w["startId"]], N[w["endId"]]; d = (b - a).normalized(); n = Vector((-d.z, 0, d.x)) * (1 if area > 0 else -1)
        info.append(dict(a=a, b=b, d=d, n=n, t=w.get("thickness", .15), L=(b - a).length, w=w))
    def corner(i):  # inner corner between wall i-1 and i
        p, q = info[i - 1], info[i]; A = p["a"] + p["n"] * p["t"] / 2; C = q["a"] + q["n"] * q["t"] / 2; den = p["d"].x * q["d"].z - p["d"].z * q["d"].x
        if abs(den) < 1e-6: return C
        s = ((C.x - A.x) * q["d"].z - (C.z - A.z) * q["d"].x) / den; return A + p["d"] * s
    inner = [corner(i) for i in range(len(info))]; x0, x1 = min(p.x for p in inner), max(p.x for p in inner); z0, z1 = min(p.z for p in inner), max(p.z for p in inner); cen = Vector(((x0 + x1) / 2, 0, (z0 + z1) / 2))
    # accent wall: behind the bed or sofa, otherwise the wall with the most uninterrupted surface
    def near(it): p = Vector((it["x"], 0, it["z"])); return min(range(len(info)), key=lambda i: abs((p - info[i]["a"]).dot(info[i]["n"])))
    key = next((i for i in R["items"] if i["kind"] == "bed"), None) or next((i for i in R["items"] if i["kind"] == "sofa"), None); ops = {i: [o for o in R["openings"] if o["wallId"] == f["w"]["id"]] for i, f in enumerate(info)}
    acc = near(key) if key else max(range(len(info)), key=lambda i: info[i]["L"] - 3 * len(ops[i])); plain = all(w["finishId"] in ("wall-warm-white", "wall-crisp-white") for w in walls)
    charts, lm, extra, man_w, props, wins = {}, [], [], [], [], []
    if len(inner) == 4: tris = [inner]
    else:
        from mathutils.geometry import tessellate_polygon
        tris = [[inner[i] for i in t] + [inner[t[2]]] for t in tessellate_polygon([[Vector((p.x, p.z, 0)) for p in inner]])]
    for nm, y, hx, fl in (("floor", 0, FIN.get(R["floorFinishId"], "#a87c50"), 0), ("ceiling", H, FIN.get(R["ceilingFinishId"], "#f8fafc"), 1)):
        q = Quads(nm, material(nm, hx)); charts[nm] = (x1 - x0, z1 - z0)
        for t in tris:
            nrm = (t[1] - t[0]).cross(t[2] - t[0]).y; t = t if (nrm > 0) != bool(fl) else t[::-1]
            q.quad([(p.x, y, p.z) for p in t], [(p.x, p.z) for p in t], (nm, [(p.x - x0, p.z - z0) for p in t]))
        lm.append(q)
    for i, f in enumerate(info):
        A, C = inner[i], inner[(i + 1) % len(inner)]; d, n, t = f["d"], f["n"], f["t"]; L = (C - A).length; off = (A - f["a"]).dot(d)
        hx = ACCENT.get(R["category"], "#6f7a63") if (i == acc and plain) else FIN.get(f["w"]["finishId"], "#f2eee7"); W = Quads(f"wall_{i}", material(f"wall_{hx}", hx)); O = Quads(f"cap_{i}", material("cap", "#8d8478")); T = Quads(f"trim_{i}", material("trim", "#f2efe9")); F = Quads(f"frame_{i}", material("frame", "#23272d")); G = Quads(f"glass_{i}", material("glass", "#ffffff")); D = Quads(f"door_{i}", material("doorwood", "#8a6242"))
        charts[W.name] = (L, H); oo = []
        for o in ops[i]:
            c = o["offset"] - off; s0 = o.get("sillHeight", 0) if o["type"] == "window" else 0; oo.append((max(.02, c - o["width"] / 2), min(L - .02, c + o["width"] / 2), s0, min(H - .05, s0 + o["height"]), o))
        xs = sorted({0, L, *[v for o in oo for v in o[:2]]}); ys = sorted({0, H, *[v for o in oo for v in o[2:4]]}); P = lambda u, v, k=0: tuple(A + d * u + UP * v - n * k)
        flip = lambda pts: (Vector(pts[1]) - Vector(pts[0])).cross(Vector(pts[2]) - Vector(pts[0])).dot(n) < 0
        for a, b in zip(xs, xs[1:]):
            for v0, v1 in zip(ys, ys[1:]):
                if any(a >= o[0] - 1e-4 and b <= o[1] + 1e-4 and v0 >= o[2] - 1e-4 and v1 <= o[3] + 1e-4 for o in oo): continue
                uv = [(a, v0), (b, v0), (b, v1), (a, v1)]; pts = [P(*u) for u in uv]; fl = flip(pts); W.quad(pts[::-1] if fl else pts, uv[::-1] if fl else uv, (W.name, uv[::-1] if fl else uv))
                back = [P(*u, t) for u in uv]; O.quad(back if fl else back[::-1], uv)
        cap = [P(-t, H), P(L + t, H), P(L + t, H, t), P(-t, H, t)]; cap = cap if (Vector(cap[1]) - Vector(cap[0])).cross(Vector(cap[2]) - Vector(cap[0])).y > 0 else cap[::-1]; O.quad(cap, [(0, 0), (L, 0), (L, t), (0, t)])
        solid = [0.0]
        for a, b, v0, v1, o in sorted(oo, key=lambda o: o[0]):
            m = A + d * ((a + b) / 2) + UP * ((v0 + v1) / 2)
            for k, (p, q) in enumerate((((a, v0), (a, v1)), ((b, v1), (b, v0)), ((a, v1), (b, v1)), ((b, v0), (a, v0)))):
                ch = f"{W.name}_{o['id']}_{k}"; ln = math.dist(p, q); charts[ch] = (ln, t); pts = [P(*p), P(*q), P(*q, t), P(*p, t)]; uv = [(0, 0), (ln, 0), (ln, t), (0, t)]
                if (Vector(pts[1]) - Vector(pts[0])).cross(Vector(pts[2]) - Vector(pts[0])).dot(m - Vector(pts[0])) < 0: pts, uv = pts[::-1], uv[::-1]
                W.quad(pts, uv, (ch, uv))
            ax = (d, UP, n); fw = .045; mid = m - n * (t * .62); w, h = b - a, v1 - v0; glazed = o["type"] == "window" or o.get("swing") == "sliding"
            if glazed:
                for s in (-1, 1): F.box(mid + d * (s * (w - fw) / 2), ax, (fw / 2, h / 2, .03)); F.box(mid + UP * (s * (h - fw) / 2), ax, (w / 2, fw / 2, .03))
                nm = max(1, round(w / .95)) if o["type"] == "window" else 2
                for k in range(1, nm): F.box(mid + d * (-w / 2 + w * k / nm), ax, (.018, h / 2 - fw, .022))
                g = [tuple(mid + d * (sx * w / 2) + UP * (sy * h / 2)) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]; G.quad(g if not flip(g) else g[::-1], [(0, 0), (1, 0), (1, 1), (0, 1)])
                if o["type"] == "window": T.box(m - UP * (h / 2 + .012) + n * .02, ax, (w / 2 + .05, .014, .045))
                wins.append(dict(c=[round(v, 3) for v in m], n=[round(v, 3) for v in n], d=[round(v, 3) for v in d], w=round(w, 3), h=round(h, 3), wall=i))
                cw = min(.62, max(.42, w * .26))
                for s in (-1, 1):
                    u = (a + b) / 2 + s * (w / 2 + cw * .22); lo, hi = u - cw / 2, u + cw / 2
                    if lo > .02 and hi < L - .02 and not any(q[4] is not o and lo < q[1] and hi > q[0] for q in oo): p = A + d * u + n * .10; props.append(dict(model="decor-curtain", x=p.x, y=0, z=p.z, rot=math.atan2(n.x, n.z), w=cw, d=.13, h=H - .06, wall=i))
                r = A + d * ((a + b) / 2) + n * .10 + UP * (H - .05); F.box(r, ax, (min(L / 2, w / 2 + cw), .012, .012))
            else:
                D.box(m - n * (t * .35), ax, (w / 2 - .03, h / 2 - .015, .02)); k = m - n * (t * .35) + n * .022
                for sy, hh in ((-.25, .19), (.22, .2)):
                    for s in (-1, 1): D.box(k + UP * (h * (sy + s * hh)), ax, (w / 2 - .13, .008, .006)); D.box(k + d * (s * (w / 2 - .13)) + UP * (h * sy), ax, (.008, h * hh, .006))
                F.box(k + d * (w / 2 - .09) - UP * (h / 2 - 1.02) + n * .03, ax, (.055, .008, .008))
                for s in (-1, 1): T.box(m + d * (s * (w / 2 + .03)) + n * .009, ax, (.04, h / 2 + .03, .009))
                T.box(m + UP * (h / 2 + .03) + n * .009, ax, (w / 2 + .07, .04, .009))
            if v0 < .1: solid += [a - (0 if glazed else .07), b + (0 if glazed else .07)]
        solid.append(L)
        for a, b in zip(solid[::2], solid[1::2]):
            if b - a > .03: T.box(A + d * ((a + b) / 2) + UP * .045 + n * .007, (d, UP, n), ((b - a) / 2, .045, .007))
        lm.append(W); extra += [O, T, F, G, D]; man_w.append(dict(i=i, n=[round(v, 3) for v in n], p=[round(v, 3) for v in (A + C) / 2], L=round(L, 3), color=hx, t=t))
        # slatted feature panel behind a television
        for it in R["items"]:
            if it["kind"] == "tv" and near(it) == i:
                u = (Vector((it["x"], 0, it["z"])) - A).dot(d); half = min(it["width"] / 2 + .55, u - .03, L - u - .03)
                for a, b, *_ in oo: half = min(half, *( [a - u - .05] if a > u else [u - b - .05]))
                if half < .5: continue
                S = Quads(f"slats_{i}", material("slat", "#5b3f2b")); K = Quads(f"slatback_{i}", material("slatback", "#1c1917")); K.box(A + d * u + UP * (H / 2) + n * .004, (d, UP, n), (half, H / 2, .003)); c = int(half * 2 / .045)
                for k in range(c): S.box(A + d * (u - half + (k + .5) * half * 2 / c) + UP * (H / 2) + n * .013, (d, UP, n), (.0135, H / 2 - .002, .009))
                extra += [S, K]
        # framed art on the widest clear stretch of wall
        busy = [(o[0] - .55, o[1] + .55) for o in oo]
        for it in R["items"]:
            p = Vector((it["x"], 0, it["z"])) - A; c, s = abs(math.cos(it["rotation"])), abs(math.sin(it["rotation"])); ex = abs(d.x) * (it["width"] * c + it["depth"] * s) / 2 + abs(d.z) * (it["width"] * s + it["depth"] * c) / 2
            if p.dot(n) < 1.0 and it.get("elevation", 0) + it["height"] > 1.15: busy.append((p.dot(d) - ex - .1, p.dot(d) + ex + .1))
            if it["kind"] == "tv" and p.dot(n) < .5: busy.append((p.dot(d) - ex - .6, p.dot(d) + ex + .6))
        for li in R["lights"]:
            p = Vector((li["x"], 0, li["z"])) - A
            if li["kind"] == "floor_lamp" and p.dot(n) < .7: busy.append((p.dot(d) - .3, p.dot(d) + .3))
        cur, best = .2, (0, 0)
        for a, b in sorted(busy) + [(L - .2, L)]:
            if a - cur > best[1] - best[0]: best = (cur, a)
            cur = max(cur, b)
        sp = best[1] - best[0]
        if sp > .85:
            m = 2 if sp > 2.0 else 1
            for k in range(m): p = A + d * ((best[0] + best[1]) / 2 + (k - (m - 1) / 2) * .86) + n * .02; props.append(dict(model="decor-art", x=p.x, y=1.18 if H < 3 else 1.3, z=p.z, rot=math.atan2(n.x, n.z), w=.7, d=.035, h=.95, wall=i, art=len([q for q in props if q["model"] == "decor-art"])))
    rects = pack(charts, 5 / SIZE); lmo = [q.build(rects) for q in lm]; ext = [o for o in (q.build() for q in extra) if o]
    # sun aimed through the largest opening
    best = max(wins, key=lambda w: w["w"] * w["h"], default=None); bn = Vector(best["n"]) if best else Vector((0, 0, 1))
    def sun(az, el): a = math.radians(az); h = Vector((bn.x * math.cos(a) - bn.z * math.sin(a), 0, bn.x * math.sin(a) + bn.z * math.cos(a))); return (h * math.cos(math.radians(el)) - UP * math.sin(math.radians(el))).normalized()
    suns = dict(sunAm=sun(34, 33), sunPm=sun(-30, 17))
    groups = {}
    def spot(g, p, dr, ang, k, blend=.55, shadow=False): groups.setdefault(g, []).append(dict(type="spot", p=[round(v, 3) for v in p], dir=[round(v, 3) for v in dr], angle=ang, k=k, penumbra=blend, shadow=shadow))
    fix = []
    for li in R["lights"]:
        p = Vector((li["x"], li["height"], li["z"]))
        if li["kind"] == "ceiling_pendant": y = min(li["height"], H - .45); p.y = y; fix.append(dict(model="decor-pendant", x=p.x, y=y, z=p.z, cord=round(H - y - .22, 3), group="ceiling")); spot("ceiling", p - UP * .02, -UP, 72, 1, .7, True)
        elif li["kind"] == "floor_lamp":
            fix.append(dict(model="decor-floor-lamp", x=p.x, y=0, z=p.z, group="floor")); y = min(li["height"], 1.62) - .14 if li["height"] > 1 else 1.4; q = Vector((p.x, y, p.z)); spot("floor", q, -UP, 58, .8, .6, True); spot("floor", q, UP, 50, .7, .8)
        elif li["kind"] == "spotlight": p.y = H - .03; spot("accent", p, -UP, 40, .8, .8, True)
        elif li["kind"] == "wall_sconce": spot("accent", p, UP, 52, .5, .8); spot("accent", p, -UP, 52, .5, .8)
    for it in R["items"]:
        if it["kind"] == "nightstand": q = Vector((it["x"], it.get("elevation", 0) + it["height"] + .25, it["z"])); spot("bedside", q, -UP, 60, .22, .7); spot("bedside", q, UP, 48, .26, .8)
        if it["kind"] == "tv": f = Vector((math.sin(it["rotation"]), 0, math.cos(it["rotation"]))); groups.setdefault("tv", []).append(dict(type="area", p=[round(v, 3) for v in Vector((it["x"], it["elevation"] + it["height"] / 2, it["z"])) + f * .06], dir=[round(v, 3) for v in f], w=it["width"], h=it["height"], k=1))
    world = bpy.data.worlds.new("w"); sc.world = world; world.use_nodes = True; bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    for o in ext: o.hide_render = o.name.startswith("glass")
    img = bpy.data.images.new("lm", SIZE, SIZE, float_buffer=True); img.colorspace_settings.name = "Non-Color"
    for m in {o.data.materials[0] for o in lmo}: n = m.node_tree.nodes.new("ShaderNodeTexImage"); n.image = img; m.node_tree.nodes.active = n; u = m.node_tree.nodes.new("ShaderNodeUVMap"); u.uv_map = "LM"; m.node_tree.links.new(u.outputs[0], n.inputs[0])
    for o in lmo: o.data.uv_layers.active = o.data.uv_layers["LM"]
    cover = np.zeros((SIZE, SIZE), bool)
    for c, (x, y, k) in rects.items(): w, h = charts[c]; cover[int(y * SIZE):int(math.ceil((y + h * k) * SIZE)), int(x * SIZE):int(math.ceil((x + w * k) * SIZE))] = True
    def bake(name, filt):
        img.pixels.foreach_set(np.zeros(SIZE * SIZE * 4, np.float32)); bpy.ops.object.select_all(action="DESELECT")
        for o in lmo: o.select_set(True)
        bpy.context.view_layer.objects.active = lmo[0]; sc.cycles.samples = SAMPLES; bpy.ops.object.bake(type="DIFFUSE", pass_filter=filt, margin=3, use_clear=True)
        a = np.empty(SIZE * SIZE * 4, np.float32); img.pixels.foreach_get(a); a = a.reshape(SIZE, SIZE, 4)[..., :3] * math.pi
        # small blur that never reads across chart borders
        w = (a.sum(-1) > 1e-7).astype(np.float32)[..., None]; s, ws = np.zeros_like(a), np.zeros_like(w)
        for dy in range(-2, 3):
            for dx in range(-2, 3): g = math.exp(-(dx * dx + dy * dy) / 2.6); s += g * np.roll(a * w, (dy, dx), (0, 1)); ws += g * np.roll(w, (dy, dx), (0, 1))
        a = np.where(ws > 0, s / np.maximum(ws, 1e-6), 0)
        for c, (x, y, k) in rects.items():  # border texels straddle the wall line: replace them with their inner neighbours
            w_, h_ = charts[c]; X0, Y0, X1, Y1 = int(x * SIZE), int(y * SIZE), int(math.ceil((x + w_ * k) * SIZE)), int(math.ceil((y + h_ * k) * SIZE))
            if X1 - X0 < 10 or Y1 - Y0 < 10: continue
            a[Y0 - 2:Y0 + 2, X0:X1] = a[Y0 + 2, X0:X1]; a[Y1 - 2:Y1 + 2, X0:X1] = a[Y1 - 3, X0:X1]; a[Y0 - 2:Y1 + 2, X0 - 2:X0 + 2] = a[Y0 - 2:Y1 + 2, X0 + 2:X0 + 3]; a[Y0 - 2:Y1 + 2, X1 - 2:X1 + 2] = a[Y0 - 2:Y1 + 2, X1 - 3:X1 - 2]
        mx = float(np.percentile(a[cover], 99.9)) * 1.02 + 1e-5; rng = np.random.default_rng(1); e = np.sqrt(np.clip(a / mx, 0, 1)); e = np.clip(np.round(e * 255 + rng.random(e.shape) - .5), 0, 255) / 255
        b = bpy.data.images.new("e", SIZE, SIZE); b.colorspace_settings.name = "Non-Color"; px = np.ones((SIZE, SIZE, 4), np.float32); px[..., :3] = e; b.pixels.foreach_set(px.ravel()); b.filepath_raw = os.path.join(out, f"lm_{name}.webp"); b.file_format = "WEBP"; b.save(quality=94); bpy.data.images.remove(b); return dict(url=f"lm_{name}.webp", max=round(mx, 5))
    maps = {}; bg.inputs[0].default_value = (1, 1, 1, 1); bg.inputs[1].default_value = 1; maps["sky"] = bake("sky", {"DIRECT", "INDIRECT"}); bg.inputs[1].default_value = 0
    def lamp(kind, p, dr, **kw):
        l = bpy.data.lights.new("l", kind); [setattr(l, a, v) for a, v in kw.items()]; o = bpy.data.objects.new("l", l); o.location = B(*p); o.rotation_mode = "QUATERNION"; o.rotation_quaternion = B(*dr).to_track_quat("-Z", "Y"); sc.collection.objects.link(o); return o
    def clear(): [bpy.data.objects.remove(o) for o in list(sc.objects) if o.type == "LIGHT"]
    if best:
        for nm, v in suns.items(): lamp("SUN", (0, 0, 0), v, energy=1.0, angle=math.radians(1)); maps[nm] = bake(nm, {"INDIRECT"}); clear()
    for g, ls in groups.items():
        for l in ls:
            if l["type"] == "spot": lamp("SPOT", l["p"], l["dir"], energy=4 * math.pi * l["k"], spot_size=math.radians(min(178, 2 * l["angle"])), spot_blend=l["penumbra"], shadow_soft_size=.05)
            else: lamp("AREA", l["p"], l["dir"], energy=10 * l["w"] * l["h"], shape="RECTANGLE", size=l["w"], size_y=l["h"])
        maps[g] = bake(g, {"DIRECT", "INDIRECT"} if g == "tv" else {"INDIRECT"}); clear()
    for o in lmo:
        for n in [n for n in o.data.materials[0].node_tree.nodes if n.type in ("TEX_IMAGE", "UVMAP")]: o.data.materials[0].node_tree.nodes.remove(n)
        o.data.uv_layers.active = o.data.uv_layers["UVMap"]; o.data.uv_layers["UVMap"].active_render = True
    bpy.ops.object.select_all(action="DESELECT"); [(setattr(o, "hide_render", False), o.select_set(True)) for o in lmo + ext]
    bpy.ops.export_scene.gltf(filepath=os.path.join(out, "shell.glb"), export_format="GLB", use_selection=True, export_yup=True, export_animations=False)
    items = R["items"]
    if not any("plant" in (i.get("modelUrl") or "") for i in items):
        boxes = [(i["x"], i["z"], max(i["width"], i["depth"]) / 2) for i in items if i["kind"] != "rug"] + [(l["x"], l["z"], .3) for l in R["lights"] if l["kind"] == "floor_lamp"]
        dr = [A + (C - A).normalized() * o["offset"] for i, f in enumerate(info) for A, C in [(f["a"], f["b"])] for o in ops[i] if not o.get("sillHeight")]
        cs = [(cen.x + sx * ((x1 - x0) / 2 - .42), cen.z + sz * ((z1 - z0) / 2 - .42)) for sx in (-1, 1) for sz in (-1, 1)]; free = lambda c: min([math.dist(c, b[:2]) - b[2] for b in boxes] + [math.dist(c, (p.x, p.z)) - .75 for p in dr] + [9])
        c = max(cs, key=free)
        if free(c) > .28: props.append(dict(model="decor-plant", x=c[0], y=0, z=c[1], rot=.7, w=.54, d=.58, h=1.24))
    for p in props: [p.__setitem__(k, round(p[k], 3)) for k in ("x", "y", "z", "rot", "h", "w")]
    M = dict(version=1, slug=slug, name=R["name"], category=R["category"], height=H, bounds=[round(v, 3) for v in (x0, z0, x1, z1)], poly=[[round(p.x, 3), round(p.z, 3)] for p in inner], floorFinishId=R["floorFinishId"], walls=man_w, windows=wins, suns={k: [round(c, 4) for c in v] for k, v in suns.items()} if best else {}, lightmaps=maps, lights=groups, fixtures=fix, props=props, sourceHash=R.get("sourceHash", ""))
    json.dump(M, open(os.path.join(out, "room.json"), "w"), indent=1); print(f"[SHELL] {slug} scale={rects['floor'][2] * SIZE:.0f}px/m maps={[(k, v['max']) for k, v in maps.items()]} props={len(props)}", flush=True)

for f in argv:
    try: bake_room(f)
    except Exception as e:
        import traceback; traceback.print_exc(); print(f"[SHELL-FAIL] {f} {e}", flush=True)
