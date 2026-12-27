#!/usr/bin/env python3
"""Собрать лёгкие WebP-копии спрайтов инструмента расстановки.

Страница грузит только assets/*.webp: 22 спрайта в исходных PNG весили 10,5 МБ,
в WebP (≤900 px по большей стороне, quality 88) — около 1,3 МБ. На телефоне
владельца это разница между «минуту смотреть на пустую сцену» и мгновенной
загрузкой. Исходные вырезки — assets/*.png рядом; они остаются источником правды.

Правило: пересобирать после любой замены спрайта и поднимать VERSION (или
ASSET_V для одного файла) в app.js — иначе браузер отдаст старую копию.

    python3 design/mockups/picnic/placement_tool/make_webp.py
"""
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
SRC = HERE / 'assets'
OUT = HERE / 'assets'
MAX_SIDE = 900
QUALITY = 88
# Derived fan layers must keep their source coordinates: fan_blades.png and
# fan_hub.png are 1200×1200 padded canvases, and fan_tower.png shares the original
# 476×926 frame. Resizing them independently would misalign rotor, hub and tower.
PRESERVE_SIZE = {'fan_tower.png', 'fan_blades.png', 'fan_hub.png'}


def main() -> None:
    sources = sorted(SRC.glob('*.png'))  # .webp рядом — результат, его не читаем
    if not sources:
        raise SystemExit(f'Нет исходников в {SRC}')
    total_before = total_after = 0
    for path in sources:
        with Image.open(path) as raw:
            image = raw.convert('RGBA')
            scale = 1.0 if path.name in PRESERVE_SIZE else min(1.0, MAX_SIDE / max(image.size))
            if scale < 1:
                image = image.resize(
                    (max(1, round(image.width * scale)), max(1, round(image.height * scale))),
                    Image.LANCZOS,
                )
            target = OUT / (path.stem + '.webp')
            image.save(target, 'WEBP', quality=QUALITY, method=6)
        before = path.stat().st_size
        after = target.stat().st_size
        total_before += before
        total_after += after
        print(f'{target.name:16} {image.width}x{image.height:<5} {after // 1024:5} КБ (источник {before // 1024} КБ)')
    print(f'\nИтого: {total_before / 1048576:.1f} МБ → {total_after / 1048576:.1f} МБ')


if __name__ == '__main__':
    main()
