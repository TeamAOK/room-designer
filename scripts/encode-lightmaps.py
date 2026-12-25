"""
Encodes raw Blender linear lightmaps (.npy) into square-root WebP atlases
(lm_morning, lm_evening, lm_night, lm_cloudy, lm_fill, lm_lamps_a, lm_lamps_b)
and writes scene.json with exact linear max ranges, lamp anchors, and smart camera zones.

Supports any room via CLI flags:
  python scripts/encode-lightmaps.py --raw-dir ... --out-dir ... --slug my-room
"""
import argparse
import json
import os
import numpy as np
from PIL import Image
from scipy import ndimage

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))


def parse_args():
    p = argparse.ArgumentParser()
    p.add_argument("--raw-dir", default=os.path.join(SCRIPT_DIR, "blender", "raw_bakes"))
    p.add_argument("--out-dir", default=os.path.abspath(os.path.join(SCRIPT_DIR, "..", "public", "immersive", "grand-hall")))
    p.add_argument("--slug", default="grand-hall")
    return p.parse_args()


def load_npy(raw_dir, name):
    path = os.path.join(raw_dir, f"{name}.npy")
    if os.path.exists(path):
        return np.load(path).astype(np.float32)
    return None


def clean_and_dilate(arr, sigma=1.15):
    lum = arr.max(axis=2)
    mask = lum > 1e-6
    if not mask.any():
        return arr
    w = ndimage.gaussian_filter(mask.astype(np.float32), sigma=sigma)
    out = np.zeros_like(arr)
    for c in range(3):
        num = ndimage.gaussian_filter(arr[:, :, c] * mask, sigma=sigma)
        out[:, :, c] = np.where(w > 1e-4, num / np.maximum(w, 1e-4), 0.0)
    _, indices = ndimage.distance_transform_edt(~mask, return_indices=True)
    dilated = np.where(mask[:, :, None], out, out[indices[0], indices[1]])
    return np.clip(dilated, 0.0, None)


def save_sqrt_webp(arr, out_path, percentile=99.6):
    max_val = float(np.percentile(arr, percentile))
    max_val = max(max_val, 0.05)
    norm = np.clip(arr / max_val, 0.0, 1.0)
    enc = np.sqrt(norm)
    img_u8 = np.clip(enc * 255.0 + 0.5, 0, 255).astype(np.uint8)
    img_u8 = np.flipud(img_u8)
    Image.fromarray(img_u8, mode="RGB").save(out_path, format="WEBP", quality=88, method=4)
    size_kb = os.path.getsize(out_path) / 1024
    print(f"[encode] {os.path.basename(out_path)}: max={max_val:.3f}, size={size_kb:.1f} kB", flush=True)
    return round(max_val, 4)


def main():
    args = parse_args()
    os.makedirs(args.out_dir, exist_ok=True)
    url_base = f"/immersive/{args.slug}"

    # Read metadata written by bake_room_scene.py (or fall back for grand-hall)
    meta_path = os.path.join(args.raw_dir, "meta.json")
    if os.path.exists(meta_path):
        with open(meta_path, "r", encoding="utf-8") as f:
            meta = json.load(f)
    else:
        meta = {
            "id": args.slug,
            "name": "Grand Living & Dining Hall",
            "centerX": 0.0,
            "centerZ": 0.0,
            "widthM": 9.0,
            "depthM": 6.2,
            "ceilingHeight": 3.1,
            "lamps": [
                {"bake_name": "lamp_lounge", "id": "lounge", "label": "Lounge Pendant", "pos": [-2.0, 2.38, 0.2], "color": "#ffdca8"},
                {"bake_name": "lamp_dining", "id": "dining", "label": "Dining Pendant", "pos": [2.15, 2.38, 0.15], "color": "#ffe2b8"},
                {"bake_name": "lamp_floor", "id": "floor", "label": "Arc Floor Lamp", "pos": [-3.03, 1.72, -0.97], "color": "#ffc878"},
                {"bake_name": "lamp_tv", "id": "tv", "label": "TV Screen", "pos": [-2.0, 1.56, 2.82], "color": "#7fb3ff", "is_tv": True},
                {"bake_name": "lamp_accent", "id": "accent", "label": "Sideboard Accent", "pos": [2.25, 1.15, 2.65], "color": "#ffd29a"},
            ],
        }

    ranges = {}
    sample_shape = None
    for name in ("morning", "evening", "night", "cloudy", "fill"):
        raw = load_npy(args.raw_dir, name)
        if raw is None:
            raise FileNotFoundError(f"Missing lightmap pass: {os.path.join(args.raw_dir, name + '.npy')}")
        sample_shape = raw.shape[:2]
        cleaned = clean_and_dilate(raw, sigma=1.15)
        ranges[name] = save_sqrt_webp(cleaned, os.path.join(args.out_dir, f"lm_{name}.webp"))

    zero_chan = np.zeros(sample_shape, dtype=np.float32)

    def lamp_gray(bake_name):
        raw = load_npy(args.raw_dir, bake_name)
        if raw is None:
            return zero_chan
        gray = raw.mean(axis=2, keepdims=True)
        cleaned = clean_and_dilate(np.repeat(gray, 3, axis=2), sigma=1.2)
        return cleaned[:, :, 0]

    raw_lamps = meta.get("lamps", [])[:5]
    channels = [lamp_gray(ld["bake_name"]) for ld in raw_lamps]
    while len(channels) < 6:
        channels.append(zero_chan)

    lamps_a = np.stack([channels[0], channels[1], channels[2]], axis=2)
    lamps_b = np.stack([channels[3], channels[4], channels[5]], axis=2)

    ranges["lampsA"] = save_sqrt_webp(lamps_a, os.path.join(args.out_dir, "lm_lamps_a.webp"), percentile=99.8)
    ranges["lampsB"] = save_sqrt_webp(lamps_b, os.path.join(args.out_dir, "lm_lamps_b.webp"), percentile=99.8)

    lamps_manifest = []
    for idx, ld in enumerate(raw_lamps):
        atlas = "lampsA" if idx < 3 else "lampsB"
        chan = idx if idx < 3 else idx - 3
        lamps_manifest.append({
            "id": ld["id"],
            "label": ld["label"],
            "atlas": atlas,
            "channel": chan,
            "defaultColor": ld.get("color", "#ffdfb0"),
            "defaultPower": 0.95,
            "defaultOn": True,
            "pos": ld.get("pos", [meta["centerX"], meta["ceilingHeight"] * 0.72, meta["centerZ"]]),
        })

    cx, cz = float(meta["centerX"]), float(meta["centerZ"])
    W, D, H = float(meta["widthM"]), float(meta["depthM"]), float(meta["ceilingHeight"])
    span = max(3.6, float(np.hypot(W, D)))
    hw, hd = W / 2.0, D / 2.0

    # Auto-frame gorgeous dollhouse & interior showcase zones for ANY room shape/size!
    if args.slug == "grand-hall" and not os.path.exists(meta_path):
        zones = [
            {"id": "overview", "label": "Whole hall", "pos": [-7.4, 7.2, 8.8], "target": [0.2, 0.75, -0.2], "lowerWalls": True},
            {"id": "lounge", "label": "Lounge", "pos": [2.85, 1.78, 2.05], "target": [-2.15, 1.08, -0.65], "lowerWalls": False},
            {"id": "dining", "label": "Dining", "pos": [-1.05, 1.78, -2.05], "target": [2.45, 0.98, 0.35], "lowerWalls": False},
            {"id": "tv", "label": "TV wall", "pos": [-1.75, 1.56, -0.95], "target": [-2.0, 1.32, 2.88], "lowerWalls": False},
            {"id": "entry", "label": "Entry", "pos": [-3.75, 1.65, 2.05], "target": [1.15, 1.12, -0.55], "lowerWalls": False},
        ]
    else:
        eye_y = min(1.72, max(1.45, H * 0.56))
        zones = [
            {"id": "overview", "label": "Overview", "pos": [round(cx - span * 0.72, 2), round(max(4.4, span * 0.72), 2), round(cz + span * 0.85, 2)], "target": [round(cx, 2), round(H * 0.26, 2), round(cz, 2)], "lowerWalls": True},
            {"id": "corner-se", "label": "Corner A", "pos": [round(cx + max(0.5, hw - 0.55), 2), round(eye_y, 2), round(cz + max(0.5, hd - 0.55), 2)], "target": [round(cx - hw * 0.25, 2), round(H * 0.38, 2), round(cz - hd * 0.25, 2)], "lowerWalls": False},
            {"id": "corner-nw", "label": "Corner B", "pos": [round(cx - max(0.5, hw - 0.55), 2), round(eye_y, 2), round(cz - max(0.5, hd - 0.55), 2)], "target": [round(cx + hw * 0.25, 2), round(H * 0.38, 2), round(cz + hd * 0.25, 2)], "lowerWalls": False},
            {"id": "corner-sw", "label": "Corner C", "pos": [round(cx - max(0.5, hw - 0.55), 2), round(eye_y, 2), round(cz + max(0.5, hd - 0.55), 2)], "target": [round(cx + hw * 0.25, 2), round(H * 0.38, 2), round(cz - hd * 0.25, 2)], "lowerWalls": False},
        ]

    manifest = {
        "id": meta["id"],
        "slug": args.slug,
        "name": meta["name"],
        "centerX": round(cx, 3),
        "centerZ": round(cz, 3),
        "widthM": round(W, 2),
        "depthM": round(D, 2),
        "ceilingHeight": round(H, 2),
        "model": f"{url_base}/home.glb",
        "skyline": {
            "day": "/immersive/grand-hall/city_skyline_day.jpg",
            "dusk": "/immersive/grand-hall/city_skyline_dusk.jpg",
            "night": "/immersive/grand-hall/city_skyline_night.jpg",
        },
        "lightmaps": {
            "morning": {"url": f"{url_base}/lm_morning.webp", "max": ranges["morning"]},
            "evening": {"url": f"{url_base}/lm_evening.webp", "max": ranges["evening"]},
            "night": {"url": f"{url_base}/lm_night.webp", "max": ranges["night"]},
            "cloudy": {"url": f"{url_base}/lm_cloudy.webp", "max": ranges["cloudy"]},
            "fill": {"url": f"{url_base}/lm_fill.webp", "max": ranges["fill"]},
            "lampsA": {"url": f"{url_base}/lm_lamps_a.webp", "max": ranges["lampsA"]},
            "lampsB": {"url": f"{url_base}/lm_lamps_b.webp", "max": ranges["lampsB"]},
        },
        "lamps": lamps_manifest,
        "zones": zones,
    }

    manifest_path = os.path.join(args.out_dir, "scene.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
    print(f"[encode] Wrote {manifest_path}", flush=True)


if __name__ == "__main__":
    main()
