"""
Generates crisp custom architectural textures (geometric woven rug, framed modern wall art,
and exterior city skyline panoramas for Day / Dusk / Night) into scripts/blender/assets/textures/custom/.
"""
import os
import random
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

OUT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "blender", "assets", "textures", "custom"))
os.makedirs(OUT_DIR, exist_ok=True)


def make_geometric_rug():
    size = 1024
    img = Image.new("RGB", (size, size), (235, 228, 214))
    draw = ImageDraw.Draw(img)

    # Outer woven border
    draw.rectangle([28, 28, size - 28, size - 28], outline=(82, 74, 66), width=12)
    draw.rectangle([58, 58, size - 58, size - 58], outline=(168, 128, 98), width=5)

    # Subtle diamond trellis across center
    step = 112
    for y in range(72, size - 72, step):
        for x in range(72, size - 72, step):
            cx, cy = x + step // 2, y + step // 2
            pts = [(cx, y + 8), (x + step - 8, cy), (cx, y + step - 8), (x + 8, cy)]
            draw.polygon(pts, outline=(120, 108, 96), width=4)
            inner = [(cx, cy - 18), (cx + 18, cy), (cx, cy + 18), (cx - 18, cy)]
            draw.polygon(inner, outline=(182, 114, 78), width=3)

    # Fine weave noise
    arr = np.array(img, dtype=np.float32)
    rng = np.random.default_rng(42)
    grain = rng.normal(0, 6.0, (size, size, 1))
    warp = np.sin(np.arange(size)[None, :, None] * 1.1) * 4.5
    weft = np.cos(np.arange(size)[:, None, None] * 1.4) * 4.0
    arr = np.clip(arr + grain + warp + weft, 0, 255).astype(np.uint8)
    Image.fromarray(arr).save(os.path.join(OUT_DIR, "rug_geometric.jpg"), quality=92)
    print("Generated rug_geometric.jpg")


def make_wall_art():
    w, h = 768, 1024
    img = Image.new("RGB", (w, h), (242, 236, 224))
    draw = ImageDraw.Draw(img)

    # Outer mat margin
    draw.rectangle([52, 52, w - 52, h - 52], outline=(48, 44, 40), width=4)
    # Warm mid-century Bauhaus concentric arcs & circles
    draw.ellipse([120, 410, 620, 910], outline=(194, 82, 52), width=32)
    draw.ellipse([200, 490, 540, 830], outline=(156, 72, 48), width=22)
    draw.ellipse([285, 575, 455, 745], fill=(198, 78, 44))
    draw.ellipse([435, 165, 615, 345], fill=(214, 110, 66))
    draw.rectangle([135, 165, 195, 360], fill=(42, 46, 52))
    draw.rectangle([225, 290, 390, 316], fill=(112, 128, 106))

    arr = np.array(img, dtype=np.float32)
    rng = np.random.default_rng(7)
    arr = np.clip(arr + rng.normal(0, 3.5, (h, w, 1)), 0, 255).astype(np.uint8)
    Image.fromarray(arr).save(os.path.join(OUT_DIR, "wall_art_modern.jpg"), quality=92)
    print("Generated wall_art_modern.jpg")


def make_city_skyline(mode):
    w, h = 2048, 768
    rng = random.Random(101)
    img = Image.new("RGB", (w, h), (15, 22, 40))
    draw = ImageDraw.Draw(img)

    # Vertical sky gradient
    for y in range(h):
        t = y / h
        if mode == "night":
            r = int(14 + 28 * (t ** 1.8))
            g = int(20 + 38 * (t ** 1.8))
            b = int(42 + 64 * (t ** 1.6))
        elif mode == "dusk":
            r = int(44 + 185 * (t ** 1.4))
            g = int(48 + 102 * (t ** 1.6))
            b = int(88 + 65 * (1 - t))
        else:
            r = int(148 + 78 * t)
            g = int(188 + 52 * t)
            b = int(235 + 16 * t)
        draw.line([(0, y), (w, y)], fill=(r, g, b))

    # Distant haze layer of skyscrapers
    layers = [
        (int(h * 0.44), (30, 42, 68) if mode == "night" else (92, 82, 108) if mode == "dusk" else (168, 186, 206), 0.35),
        (int(h * 0.56), (20, 28, 46) if mode == "night" else (58, 52, 74) if mode == "dusk" else (138, 156, 176), 0.65),
    ]
    for base_y, bcol, win_prob in layers:
        x = 0
        while x < w:
            bw = rng.randint(56, 148)
            bh = rng.randint(140, 380)
            y0 = max(60, base_y + 180 - bh)
            draw.rectangle([x, y0, x + bw, h], fill=bcol)
            # Window grid
            if mode in ("night", "dusk"):
                for wy in range(y0 + 14, h - 20, 14):
                    for wx in range(x + 8, x + bw - 8, 12):
                        if rng.random() < win_prob * 0.35:
                            wcol = rng.choice([(255, 224, 158), (255, 206, 125), (185, 218, 255), (255, 240, 210)])
                            draw.rectangle([wx, wy, wx + 5, wy + 7], fill=wcol)
            x += bw + rng.randint(4, 24)

    img = img.filter(ImageFilter.GaussianBlur(radius=0.8))
    out_path = os.path.join(OUT_DIR, f"city_skyline_{mode}.jpg")
    img.save(out_path, quality=90)
    print(f"Generated city_skyline_{mode}.jpg")


if __name__ == "__main__":
    make_geometric_rug()
    make_wall_art()
    make_city_skyline("night")
    make_city_skyline("dusk")
    make_city_skyline("day")
