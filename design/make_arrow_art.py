#!/usr/bin/env python3
"""Turn a painted arrow master (white sheet) into the board's WebP sprite.

    python3 design/make_arrow_art.py design/frames-src/arrow_head.png \
        miniapp_preview/assets/raid_weapon_arrow_0.webp

The weapon sprites come from a model sheet: painted object on a flat near-white
background. This strips that sheet into real alpha, keeps only the painted
object, lifts the values to the sword sprites' range (the board draws it at
~40 px over a dark socket) and squares it to 320x320 like raid_weapon_*.webp.

Requires Pillow + scipy (numpy).
"""
from __future__ import annotations

import sys

import numpy as np
from PIL import Image
from scipy import ndimage

SIZE = 320
# The tile is a circle. A blade sprite reaches 0.92 of its radius at its widest
# point, and the idle sway adds another degree and a pixel of lift; the arrow is
# the longest sprite of the set, so at full canvas it touched the mask and came
# out with a shaved tip. Keep it at 0.89 of the canvas to sit like the sword.
CONTENT = 0.89
LUMA = np.array([0.3, 0.59, 0.11])
# The sword sprites sit around this mean luminance; an arrow drawn darker would
# turn into a thin grey needle once the tile shrinks it.
TARGET_LUMA = 150.0


def cut_out(path: str) -> Image.Image:
    rgb = np.asarray(Image.open(path).convert('RGB')).astype(np.float32)
    lum = rgb.mean(axis=2)
    coverage = np.clip((248.0 - lum) / 60.0, 0.0, 1.0)
    coverage = np.maximum(coverage, np.clip((255.0 - rgb.min(axis=2)) / 90.0, 0.0, 1.0) * 0.9)
    mask = coverage > 0.06

    labels, count = ndimage.label(mask)
    if count > 1:  # drop specks; keep the painted object only
        sizes = ndimage.sum(mask, labels, range(1, count + 1))
        mask = labels == (int(np.argmax(sizes)) + 1)
    mask = ndimage.binary_closing(mask, structure=np.ones((5, 5)))
    mask = ndimage.binary_fill_holes(mask)

    alpha = np.clip(ndimage.gaussian_filter(mask.astype(np.float32), 0.8), 0.0, 1.0)
    keep = np.clip(alpha, 1e-3, 1.0)[..., None]
    # The sheet is white: undo that blend to recover the real paint colours.
    paint = np.clip((rgb - 255.0 * (1.0 - keep)) / keep, 0, 255)
    lum = (paint * LUMA).sum(-1, keepdims=True)
    paint = np.clip(paint * np.clip(TARGET_LUMA / np.maximum(lum, 24.0), 1.0, 3.0), 0, 255)
    return Image.fromarray(np.dstack([paint.astype(np.uint8), (alpha * 255.0).round().astype(np.uint8)]), 'RGBA')


def square(image: Image.Image) -> Image.Image:
    image = image.crop(image.getbbox())
    width, height = image.size
    side = int(max(width, height) / CONTENT)
    canvas = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    canvas.paste(image, ((side - width) // 2, (side - height) // 2), image)
    return canvas.resize((SIZE, SIZE), Image.LANCZOS)


def main(argv: list[str]) -> int:
    if len(argv) != 3:
        print(__doc__.strip().splitlines()[2].strip(), file=sys.stderr)
        return 2
    square(cut_out(argv[1])).save(argv[2], 'WEBP', quality=86, method=6)
    print(f'{argv[2]}: {SIZE}x{SIZE} WebP with alpha')
    return 0


if __name__ == '__main__':
    raise SystemExit(main(sys.argv))
