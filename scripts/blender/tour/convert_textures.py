"""Turns the CC0 sources into web textures for the tour. Run: blender --background --python convert_textures.py"""
import bpy, os, sys, numpy as np
ONLY = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
H = os.path.dirname(os.path.abspath(__file__)); SRC = os.path.join(H, "..", "assets"); OUT = os.path.join(H, "..", "..", "..", "public", "tour", "tex"); os.makedirs(OUT, exist_ok=True)
def load(p, raw=True):
    i = bpy.data.images.load(p)
    if raw: i.colorspace_settings.name = "Non-Color"
    w, h = i.size; a = np.empty(w * h * 4, np.float32); i.pixels.foreach_get(a); bpy.data.images.remove(i); return a.reshape(h, w, 4)[..., :3]
def save(a, name, q=88):
    h, w = a.shape[:2]; i = bpy.data.images.new("o", w, h); i.colorspace_settings.name = "Non-Color"; p = np.ones((h, w, 4), np.float32); p[..., :3] = np.clip(a, 0, 1); i.pixels.foreach_set(p.ravel()); i.filepath_raw = os.path.join(OUT, name + ".webp"); i.file_format = "WEBP"; i.save(quality=q); bpy.data.images.remove(i)
half = lambda a: (a[::2, ::2] + a[1::2, ::2] + a[::2, 1::2] + a[1::2, 1::2]) / 4
lin = lambda c: np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
enc = lambda c: np.where(c <= .0031308, c * 12.92, 1.055 * np.clip(c, 1e-6, None) ** (1 / 2.4) - .055)
TINT = {"curly_teddy_natural", "rough_linen", "poly_wool_herringbone", "white_stucco", "smooth_concrete_floor"}
for t in sorted(os.listdir(os.path.join(SRC, "tour_tex"))):
    if ONLY and t not in ONLY: continue
    d = os.path.join(SRC, "tour_tex", t)
    for k in ("diff", "nor", "rough"):
        p = os.path.join(d, k + ".jpg")
        if not os.path.exists(p): continue
        a = load(p)
        if k == "diff":
            l = lin(a)
            if t in TINT: g = l @ np.array([.2126, .7152, .0722], np.float32); l = np.repeat((g / g.mean() * .5)[..., None], 3, -1); a = enc(l)
            print("[TEX]", t, "mean", [round(float(x), 4) for x in l.reshape(-1, 3).mean(0)])
        save(a, f"{t}_{k}", 90 if k == "nor" else 84)
for n in () if ONLY else ("morning", "noon", "sunset", "night"):
    a = load(os.path.join(SRC, "hdri", f"qwantani_{n}.hdr")); g = a @ np.array([.2126, .7152, .0722], np.float32); k = float(np.median(g[g.shape[0] // 2:])); m = 6.0; b = a / k * .5
    save(np.sqrt(np.clip(b / m, 0, 1)), f"sky_{n}", 90); print("[SKY]", n, "median", k)
for src, dst in (("rug_geometric.jpg", "rug"), ("wall_art_modern.jpg", "art0")):
    p = os.path.join(SRC, "textures", "custom", src)
    if os.path.exists(p): save(load(p), dst)
