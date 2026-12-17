#!/usr/bin/env python3
"""Превью сцены «Снежков» по манифесту арт-кита.

Собирает PNG-кадр по размеру сцены из `manifest.json` (1080×1920): фон + слои на стадиях,
которые заданы через `--steps branch=step,...` (уровень ветки 0..5 берётся
из `level_to_stage`). Нужен, чтобы проверять раскладку и вид сцены без
запуска Mini App; в репозиторий не коммитится (это проверочный кадр).

Пример: `python snowball_art/preview.py --steps warehouse=12,workshop=25 out.png`
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from build_art import LEVEL_TO_STAGE  # noqa: E402


def stage_for_level(level: int, table=LEVEL_TO_STAGE) -> int:
    return table[max(0, min(int(level), len(table) - 1))]


def compose(steps: dict[str, int], out_path: Path, manifest: dict | None = None) -> Path:
    manifest = manifest or json.loads((HERE / 'manifest.json').read_text(encoding='utf-8'))
    scene = manifest['scene']
    w, h = scene['width'], scene['height']
    canvas = Image.open(HERE / scene['background']).convert('RGBA')
    if canvas.size != (w, h):
        canvas = canvas.resize((w, h), Image.LANCZOS)
    available = {st for layer in manifest['layers'] for st in layer.get('sprites', {})}
    for layer in manifest['layers']:
        if layer['kind'] == 'character':
            spec = layer.get('sprite')
            if not spec:
                continue
        else:
            want = stage_for_level(steps.get(layer['branch'], 0))
            spec = layer.get('sprites', {}).get(str(want))
            if spec is None:
                lower = [int(s) for s in layer.get('sprites', {}) if int(s) <= want]
                want_key = str(max(lower)) if lower else None
                spec = layer.get('sprites', {}).get(want_key) if want_key else None
            if spec is None:
                continue
        sprite = Image.open(HERE / spec['file']).convert('RGBA')
        sw, sh = round(spec['w'] * w), round(spec['h'] * h)
        if sprite.size != (sw, sh):
            sprite = sprite.resize((sw, sh), Image.LANCZOS)
        x = round(layer['cx'] * w - sw / 2)
        y = round(layer['base'] * h - sh)
        canvas.alpha_composite(sprite, (max(0, x), max(0, y)))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.convert('RGB').save(out_path)
    return out_path


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument('out', type=Path)
    parser.add_argument('--steps', default='', help='например warehouse=12,workshop=25')
    args = parser.parse_args()
    steps = {}
    for part in filter(None, args.steps.split(',')):
        key, _, val = part.partition('=')
        steps[key.strip()] = int(val)
    print(compose(steps, args.out))
    return 0


if __name__ == '__main__':
    sys.exit(main())
