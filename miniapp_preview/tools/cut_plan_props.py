#!/usr/bin/env python3
"""Cut catalog props straight out of the approved scene plan.

The plan (design/mockups/hangar_dacha/scene_mockup.png) already contains
finished objects painted over the hangar background. For well-separated
objects a crop + alpha flood (same backdrop-model trick as
knockout_dacha_props.py, tuned looser for the painted scene) keeps the
owner-approved pixels byte-for-byte instead of redrawing look-alikes.
Output: design/mockups/hangar_dacha/props_cut_plan/{catalog_id}.webp.
"""
from __future__ import annotations

from collections import deque
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter

ROOT = Path(__file__).resolve().parents[2]
PLAN = ROOT / 'design' / 'mockups' / 'hangar_dacha' / 'scene_mockup.png'
DST = ROOT / 'design' / 'mockups' / 'hangar_dacha' / 'props_cut_plan'
BLUR_RADIUS = 24
TOL = 42
FRINGE_DEPTH = 8
FRINGE_TOL = 95
PAD = 8
QUALITY = 88

# Crop boxes as fractions of the plan (x0, y0, x1, y1), measured on the
# approved mockup. Generous on purpose: the flood trims to true edges.
CROPS = {
    'sun':            (0.425, 0.02, 0.575, 0.205),
    'dac_earth_wood': (0.00, 0.70, 0.22, 0.94),
    'dac_water_barrel': (0.06, 0.83, 0.28, 1.00),
    'dac_water_icebox': (0.56, 0.77, 0.76, 0.91),
    'dac_air_hammock':  (0.655, 0.705, 1.00, 0.875),
    'dac_earth_beds':   (0.61, 0.83, 1.00, 1.00),
    'mangal':           (0.30, 0.76, 0.59, 0.925),
}


def cutout(rgb: Image.Image) -> Image.Image:
    w, h = rgb.size
    model = rgb.filter(ImageFilter.GaussianBlur(BLUR_RADIUS))
    diff = ImageChops.add(ImageChops.add(
        ImageChops.difference(rgb.getchannel(0), model.getchannel(0)),
        ImageChops.difference(rgb.getchannel(1), model.getchannel(1))),
        ImageChops.difference(rgb.getchannel(2), model.getchannel(2)))
    dist = diff.tobytes()
    bg = bytearray(w * h)
    seen = bytearray(w * h)
    queue: deque[int] = deque()

    def try_push(i: int) -> None:
        if not seen[i] and dist[i] <= TOL:
            seen[i] = 1
            queue.append(i)

    for x in range(w):
        try_push(x)
        try_push((h - 1) * w + x)
    for y in range(h):
        try_push(y * w)
        try_push(y * w + w - 1)
    while queue:
        i = queue.popleft()
        bg[i] = 1
        x, y = i % w, i // w
        if x > 0:
            try_push(i - 1)
        if x + 1 < w:
            try_push(i + 1)
        if y > 0:
            try_push(i - w)
        if y + 1 < h:
            try_push(i + w)

    depth = bytearray(w * h)
    queue = deque(i for i in range(w * h) if bg[i])
    while queue:
        i = queue.popleft()
        if depth[i] >= FRINGE_DEPTH:
            continue
        x, y = i % w, i // w
        for j in (i - 1 if x > 0 else -1, i + 1 if x + 1 < w else -1,
                  i - w if y > 0 else -1, i + w if y + 1 < h else -1):
            if j >= 0 and not bg[j] and not depth[j] and dist[j] <= FRINGE_TOL:
                depth[j] = depth[i] + 1
                bg[j] = 1
                queue.append(j)

    alpha = Image.new('L', (w, h), 255)
    apx = alpha.load()
    for y in range(h):
        row = y * w
        for x in range(w):
            if bg[row + x]:
                apx[x, y] = 0
    alpha = alpha.filter(ImageFilter.GaussianBlur(0.7))
    out = rgb.convert('RGBA')
    out.putalpha(alpha)
    bbox = alpha.getbbox()
    if bbox is None:
        raise ValueError('cut removed everything')
    x0 = max(0, bbox[0] - PAD)
    y0 = max(0, bbox[1] - PAD)
    x1 = min(w, bbox[2] + PAD)
    y1 = min(h, bbox[3] + PAD)
    return out.crop((x0, y0, x1, y1))


def main() -> None:
    DST.mkdir(parents=True, exist_ok=True)
    plan = Image.open(PLAN).convert('RGB')
    W, H = plan.size
    for name, (fx0, fy0, fx1, fy1) in CROPS.items():
        box = (int(fx0 * W), int(fy0 * H), int(fx1 * W), int(fy1 * H))
        cut = cutout(plan.crop(box))
        dst = DST / f'{name}.webp'
        cut.save(dst, 'WEBP', lossless=False, quality=QUALITY, method=6)
        print(f'{name}: crop {box[2]-box[0]}x{box[3]-box[1]} -> {cut.size[0]}x{cut.size[1]} {dst.stat().st_size} B')


if __name__ == '__main__':
    main()
