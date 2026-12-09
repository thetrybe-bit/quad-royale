#!/usr/bin/env python3
"""Extract clean transparent RGBA game sprites from solid chroma-keyed JPGs,
and generate an audit contact sheet over green campus grass."""

import os
import sys
import math
import numpy as np
import cv2
from PIL import Image, ImageDraw
from scipy import ndimage


def sample_corner_color(rgb: np.ndarray) -> np.ndarray:
    h, w, _ = rgb.shape
    p = 14
    corners = np.concatenate([
        rgb[:p, :p].reshape(-1, 3),
        rgb[:p, -p:].reshape(-1, 3),
        rgb[-p:, :p].reshape(-1, 3),
        rgb[-p:, -p:].reshape(-1, 3),
    ], axis=0)
    return np.median(corners, axis=0)


def extract_sprite(input_path: str, output_path: str, out_size: int, chroma: str) -> None:
    img = Image.open(input_path).convert("RGB")
    rgb = np.array(img, dtype=np.float32)
    h, w, _ = rgb.shape

    bg_rgb = sample_corner_color(rgb)
    bgr_u8 = rgb[:, :, ::-1].astype(np.uint8)
    hsv = cv2.cvtColor(bgr_u8, cv2.COLOR_BGR2HSV).astype(np.float32)
    hue = hsv[:, :, 0] * 2.0  # 0..360
    sat = hsv[:, :, 1] / 255.0
    val = hsv[:, :, 2] / 255.0

    color_dist = np.linalg.norm(rgb - bg_rgb[None, None, :], axis=2)

    if chroma == "magenta":
        # Magenta / hot pink background: hue ~ 275..335
        hue_match = (hue >= 270.0) & (hue <= 340.0)
        bg_strict = (hue_match & (sat >= 0.42) & (val >= 0.35)) | (color_dist < 58.0)
        bg_soft = (hue_match & (sat >= 0.22) & (val >= 0.28)) | (color_dist < 88.0)
        interior_chroma = (hue >= 282.0) & (hue <= 325.0) & (sat >= 0.62) & (val >= 0.55) & (color_dist < 75.0)
    elif chroma == "green":
        # Lime green background: hue ~ 85..155
        hue_match = (hue >= 80.0) & (hue <= 160.0)
        bg_strict = (hue_match & (sat >= 0.42) & (val >= 0.35)) | (color_dist < 58.0)
        bg_soft = (hue_match & (sat >= 0.22) & (val >= 0.28)) | (color_dist < 88.0)
        interior_chroma = (hue >= 92.0) & (hue <= 148.0) & (sat >= 0.62) & (val >= 0.50) & (color_dist < 75.0)
    else:
        raise ValueError(f"Unsupported chroma mode: {chroma}")

    # Connected components from border for bg_soft
    labeled, _ = ndimage.label(bg_soft)
    border_labels = set()
    border_labels.update(np.unique(labeled[0, :]))
    border_labels.update(np.unique(labeled[-1, :]))
    border_labels.update(np.unique(labeled[:, 0]))
    border_labels.update(np.unique(labeled[:, -1]))
    border_labels.discard(0)

    border_mask = np.isin(labeled, list(border_labels))
    # Also include strict interior chroma holes (e.g. between arms/legs/rotors)
    bg_mask = border_mask | interior_chroma | (bg_strict & ndimage.binary_dilation(border_mask, iterations=2))

    # Build alpha channel with smooth anti-aliased boundary
    fg_mask = ~bg_mask
    # Remove tiny isolated dust specks
    fg_labeled, num_fg = ndimage.label(fg_mask)
    if num_fg > 1:
        sizes = ndimage.sum(fg_mask, fg_labeled, range(1, num_fg + 1))
        max_sz = max(sizes)
        keep_labels = [i + 1 for i, sz in enumerate(sizes) if sz >= max(40, max_sz * 0.015)]
        fg_mask = np.isin(fg_labeled, keep_labels)

    dist_from_bg = ndimage.distance_transform_edt(fg_mask)
    alpha = np.clip((dist_from_bg - 0.3) / 1.4, 0.0, 1.0)

    # Edge chroma de-spill on semi-transparent & outer 2px boundary
    edge_band = fg_mask & (dist_from_bg <= 3.0)
    out_rgb = rgb.copy()
    if chroma == "magenta":
        # Clamp R and B toward G so magenta fringe disappears
        max_rb = np.minimum(out_rgb[:, :, 0], out_rgb[:, :, 2])
        cap = out_rgb[:, :, 1] + 22.0
        spill = edge_band & ((out_rgb[:, :, 0] > cap) & (out_rgb[:, :, 2] > cap))
        out_rgb[:, :, 0] = np.where(spill, np.minimum(out_rgb[:, :, 0], cap), out_rgb[:, :, 0])
        out_rgb[:, :, 2] = np.where(spill, np.minimum(out_rgb[:, :, 2], cap), out_rgb[:, :, 2])
        _ = max_rb
    elif chroma == "green":
        avg_rb = 0.5 * (out_rgb[:, :, 0] + out_rgb[:, :, 2]) + 18.0
        spill = edge_band & (out_rgb[:, :, 1] > avg_rb)
        out_rgb[:, :, 1] = np.where(spill, avg_rb, out_rgb[:, :, 1])

    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    rgba[:, :, :3] = np.clip(out_rgb, 0, 255).astype(np.uint8)
    rgba[:, :, 3] = np.clip(alpha * 255.0, 0, 255).astype(np.uint8)

    # Tight crop around visible pixels
    ys, xs = np.where(rgba[:, :, 3] > 18)
    if len(xs) == 0 or len(ys) == 0:
        raise RuntimeError(f"No foreground pixels extracted from {input_path}")

    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    cropped = Image.fromarray(rgba[y0:y1, x0:x1], mode="RGBA")

    # Fit into square canvas with ~6% margin, horizontally centered, bottom-aligned
    pad = max(4, int(out_size * 0.05))
    avail = out_size - pad * 2
    cw, ch = cropped.size
    scale = min(avail / cw, avail / ch)
    nw = max(1, int(round(cw * scale)))
    nh = max(1, int(round(ch * scale)))
    resized = cropped.resize((nw, nh), Image.Resampling.LANCZOS)

    canvas = Image.new("RGBA", (out_size, out_size), (0, 0, 0, 0))
    px = (out_size - nw) // 2
    py = out_size - pad - nh
    canvas.paste(resized, (px, py), resized)

    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    canvas.save(output_path, "PNG")
    print(f"OK {os.path.basename(output_path)} ({cw}x{ch} -> {nw}x{nh} in {out_size}x{out_size})")


def build_audit_sheet(sprites_dir: str, arena_path: str, out_path: str) -> None:
    files = sorted(f for f in os.listdir(sprites_dir) if f.endswith(".png"))
    cols = 5
    rows = math.ceil(len(files) / cols)
    cell = 220

    # Sample green grass tile from arena if available
    if os.path.exists(arena_path):
        arena = Image.open(arena_path).convert("RGB")
        aw, ah = arena.size
        patch = arena.crop((int(aw * 0.25), int(ah * 0.25), int(aw * 0.65), int(ah * 0.42)))
        bg = patch.resize((cols * cell, rows * cell), Image.Resampling.BILINEAR)
    else:
        bg = Image.new("RGB", (cols * cell, rows * cell), (92, 168, 72))

    sheet = bg.convert("RGBA")
    draw = ImageDraw.Draw(sheet)

    for idx, fname in enumerate(files):
        r = idx // cols
        c = idx % cols
        x = c * cell
        y = r * cell
        draw.rectangle([x, y, x + cell - 1, y + cell - 1], outline=(255, 255, 255, 110), width=1)
        sp = Image.open(os.path.join(sprites_dir, fname)).convert("RGBA")
        sp_fit = sp.resize((cell - 26, cell - 26), Image.Resampling.LANCZOS)
        sheet.paste(sp_fit, (x + 13, y + 4), sp_fit)
        draw.rectangle([x + 6, y + cell - 24, x + cell - 6, y + cell - 4], fill=(15, 23, 42, 200))
        draw.text((x + 12, y + cell - 20), fname.replace(".png", ""), fill=(253, 224, 71, 255))

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    sheet.convert("RGB").save(out_path, "PNG")
    print(f"Audit sheet saved to {out_path} ({len(files)} sprites)")


if __name__ == "__main__":
    if len(sys.argv) >= 2 and sys.argv[1] == "--audit":
        build_audit_sheet(sys.argv[2], sys.argv[3], sys.argv[4])
    elif len(sys.argv) == 5:
        extract_sprite(sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4])
    else:
        print("Usage: extract_sprite.py <in.jpg> <out.png> <size> <magenta|green>")
        sys.exit(1)
