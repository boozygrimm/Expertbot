#!/usr/bin/env python3
"""PNG-мастер рамки -> готовый 440x440 WebP с прозрачным центром.

Шаги: убрать светлый фон снаружи и внутри, съесть белые остатки у кромки,
обрезать по непрозрачному, дополнить до квадрата, сжать до 440x440.
"""
import sys
from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image


def _flood(light, starts, h, w, blocked=None):
    seen = np.zeros((h, w), bool)
    dq = deque()
    for y, x in starts:
        if light[y, x] and not seen[y, x] and not (blocked is not None and blocked[y, x]):
            seen[y, x] = True
            dq.append((y, x))
    while dq:
        y, x = dq.popleft()
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            ny, nx = y + dy, x + dx
            if 0 <= ny < h and 0 <= nx < w and light[ny, nx] and not seen[ny, nx] \
                    and not (blocked is not None and blocked[ny, nx]):
                seen[ny, nx] = True
                dq.append((ny, nx))
    return seen


def convert(src: Path, dst: Path, size: int = 440, quality: int = 92) -> None:
    im = Image.open(src).convert('RGB')
    w, h = im.size
    arr = np.array(im)
    rgb = arr.astype(int)
    mx = rgb.max(axis=2)
    mn = rgb.min(axis=2)
    light = (mx >= 238) & ((mx - mn) <= 12)

    border = ([(0, x) for x in range(w)] + [(h - 1, x) for x in range(w)]
              + [(y, 0) for y in range(h)] + [(y, w - 1) for y in range(h)])
    outer = _flood(light, border, h, w)
    inner = _flood(light, [(h // 2, w // 2)], h, w, blocked=outer)
    alpha = np.where(outer | inner, 0, 255).astype(np.uint8)

    whiteish = (mx >= 242) & ((mx - mn) <= 9)
    for _ in range(2):
        edge = np.zeros_like(whiteish)
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1)):
            edge |= np.roll(np.roll(alpha == 0, dy, 0), dx, 1)
        alpha[whiteish & edge] = 0

    canvas = Image.fromarray(np.dstack([arr, alpha]), 'RGBA')
    ys, xs = np.where(alpha > 10)
    crop = canvas.crop((xs.min(), ys.min(), xs.max() + 1, ys.max() + 1))
    cw, ch = crop.size
    side = max(cw, ch)
    square = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    square.paste(crop, ((side - cw) // 2, (side - ch) // 2))
    out = square.resize((size, size), Image.LANCZOS)
    dst.parent.mkdir(parents=True, exist_ok=True)
    out.save(dst, 'WEBP', quality=quality, method=6)

    px = out.getchannel('A').load()
    row, col = size // 2, size // 2
    left = next(x for x in range(size) if px[x, row] >= 128)
    right = next(x for x in range(size - 1, -1, -1) if px[x, row] >= 128)
    top = next(y for y in range(size) if px[col, y] >= 128)
    bottom = next(y for y in range(size - 1, -1, -1) if px[col, y] >= 128)
    print(f'{dst.name}: {out.size} band l/r/t/b={left}/{size - 1 - right}/{top}/{size - 1 - bottom} '
          f'center_alpha={px[col, row]} {dst.stat().st_size}B')


if __name__ == '__main__':
    if len(sys.argv) != 3:
        print(__doc__)
        raise SystemExit(2)
    convert(Path(sys.argv[1]), Path(sys.argv[2]))
