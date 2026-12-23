#!/usr/bin/env python3
"""Knock out the solid dark background from generated dacha prop art.

Generated props (design/mockups/hangar_dacha/props/*.png) sit on a vignetted
very-dark teal-black backdrop. A heavily blurred copy of the image models
that smooth backdrop; a pixel belongs to the backdrop when it is close to
the model. The removal flood-fills from the borders through backdrop-close
pixels only, so flat dark interiors of objects (reached only across a strong
edge) survive. The cut is feathered by ~1px, cropped to the alpha bounding
box and saved as WebP into props_cut/, ready for build_dacha_pack.py.

Run: python3 miniapp_preview/tools/knockout_dacha_props.py [name ...]
Without names it processes every PNG in props/ that has no cut yet.
"""
from __future__ import annotations

import sys
from collections import deque
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / 'design' / 'mockups' / 'hangar_dacha' / 'props'
DST = ROOT / 'design' / 'mockups' / 'hangar_dacha' / 'props_cut'
BLUR_RADIUS = 64
TOL = 26          # summed-channel distance to the backdrop model
PAD = 10          # transparent padding kept around the crop
QUALITY = 88


def knockout(img: Image.Image) -> Image.Image:
    rgb = img.convert('RGB')
    w, h = rgb.size
    model = rgb.filter(ImageFilter.GaussianBlur(BLUR_RADIUS))
    diff = ImageChops.add(ImageChops.add(
        ImageChops.difference(rgb.getchannel(0), model.getchannel(0)),
        ImageChops.difference(rgb.getchannel(1), model.getchannel(1))),
        ImageChops.difference(rgb.getchannel(2), model.getchannel(2)))
    dist = diff.tobytes()

    bg = bytearray(w * h)    # 1 = backdrop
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

    # Eat the soft painted shadow fringe: grow the backdrop a few pixels
    # into nearby-cloth pixels behind a loose gate, then stop. Real object
    # edges jump far past FRINGE_TOL, so the bite stays in the shadow band.
    depth = bytearray(w * h)
    queue = deque(i for i in range(w * h) if bg[i])
    while queue:
        i = queue.popleft()
        if depth[i] >= 6:
            continue
        x, y = i % w, i // w
        for j in (i - 1 if x > 0 else -1, i + 1 if x + 1 < w else -1,
                  i - w if y > 0 else -1, i + w if y + 1 < h else -1):
            if j >= 0 and not bg[j] and not depth[j] and dist[j] <= 70:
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
    # Feather the cut edge by one pixel so props sit softly on the hangar.
    alpha = alpha.filter(ImageFilter.GaussianBlur(0.7))

    out = rgb.convert('RGBA')
    out.putalpha(alpha)
    bbox = alpha.getbbox()
    if bbox is None:
        raise ValueError('knockout removed the whole image')
    x0 = max(0, bbox[0] - PAD)
    y0 = max(0, bbox[1] - PAD)
    x1 = min(w, bbox[2] + PAD)
    y1 = min(h, bbox[3] + PAD)
    return out.crop((x0, y0, x1, y1))


def main() -> None:
    names = sys.argv[1:]
    DST.mkdir(parents=True, exist_ok=True)
    sources = [SRC / f'{n}.png' for n in names] if names else sorted(SRC.glob('*.png'))
    done = 0
    for src in sources:
        if not src.exists():
            print(f'MISSING {src}')
            continue
        dst = DST / (src.stem + '.webp')
        if dst.exists() and not names:
            continue
        cut = knockout(Image.open(src))
        cut.save(dst, 'WEBP', lossless=False, quality=QUALITY, method=6)
        print(f'{src.name} -> {dst.name} {cut.size[0]}x{cut.size[1]} {dst.stat().st_size} B')
        done += 1
    print(f'done: {done} cut')


if __name__ == '__main__':
    main()
