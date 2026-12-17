#!/usr/bin/env python3
"""Сборка арт-кита «Снежков» из исходников с пурпурным фоном.

Исходники (PNG, фон #FF00FF) лежат локально в `design/snowball_art_src/`
(каталог `design/**/*.png` не коммитится — см. `.gitignore`). Скрипт
вырезает спрайты, убирает пурпурную кайму (decontamination), уменьшает их
под макет сцены 1080×1920 (портрет 9:16, решение владельца 2026-12-17) и
пишет в `snowball_art/`:

- `bg.webp` — общий фон (город на горизонте, снежное поле);
- `sprites/<имя>.webp` — робот-мастер и 7 построек по стадиям I/III/V;
- `manifest.json` — раскладка сцены: где стоит слой (`cx`, `base`), каким
  размером (`w`, `h` — доли ширины/высоты сцены) и какой файл на какой
  стадии; `level_to_stage` переводит уровень ветки 0..5 в стадию арта.

Сборка идемпотентна: при тех же исходниках даёт те же файлы. Тесты
`tests/test_snowball_art.py` проверяют манифест, размеры и вес набора.

Запуск: `python snowball_art/build_art.py`

В репозитории PNG-исходников нет, поэтому при смене макета сцены достаточно
`python snowball_art/build_art.py --manifest-only`: он пересчитывает доли
`w`/`h` в `manifest.json` по уже лежащим WebP-файлам, не трогая спрайты.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
DEFAULT_SOURCES = ROOT / 'design' / 'snowball_art_src'

SCENE_W, SCENE_H = 1080, 1920
WEBP_QUALITY = 82
#: Пурпурный ключ: d = min(R, B) - G. У фона d ≈ 190..240, у палитры < 45.
KEY_LO, KEY_HI = 45.0, 150.0
#: Бюджет владельца: весь набор WebP — до ~2 МБ.
MAX_TOTAL_BYTES = 2 * 1024 * 1024

STAGES = (1, 3, 5)
BRANCHES = ('warehouse', 'workshop', 'range', 'polygon', 'press', 'heater', 'walls')
#: Уровень ветки (0..5) → стадия арта. I–II → 1, III–IV → 3, V → 5.
LEVEL_TO_STAGE = (1, 1, 1, 3, 3, 5, 5)
#: Насколько вырастает постройка к следующей стадии (доля к высоте стадии I).
STAGE_SCALE = {1: 1.0, 3: 1.05, 5: 1.10}

#: Раскладка сцены: порядок = порядок отрисовки (сзади вперёд).
#: `h` — высота слоя на стадии I в долях высоты сцены; ширина считается
#: из пропорции исходного спрайта. `base` — доля от верха сцены, где стоит
#: нижняя кромка слоя; `cx` — горизонтальный центр.
#: Портрет 9:16 (правка владельца 2026-12-17): постройки — КРУПНЫЕ кнопки
#: в две ровные колонки по бокам (левая cx=0.19, правая cx=0.81, ряды на
#: одной высоте), крепость в центре сверху, робот в центре снизу. Под каждой
#: кнопкой остаётся место под подпись, нижняя зона — под рельс (base ≤ 0.855).
LAYOUT = (
    {'id': 'walls', 'kind': 'building', 'branch': 'walls', 'cx': 0.50, 'base': 0.36, 'h': 0.17},
    {'id': 'range', 'kind': 'building', 'branch': 'range', 'cx': 0.19, 'base': 0.49, 'h': 0.11},
    {'id': 'polygon', 'kind': 'building', 'branch': 'polygon', 'cx': 0.81, 'base': 0.49, 'h': 0.10},
    {'id': 'warehouse', 'kind': 'building', 'branch': 'warehouse', 'cx': 0.19, 'base': 0.65, 'h': 0.11},
    {'id': 'workshop', 'kind': 'building', 'branch': 'workshop', 'cx': 0.81, 'base': 0.65, 'h': 0.105},
    {'id': 'heater', 'kind': 'building', 'branch': 'heater', 'cx': 0.19, 'base': 0.81, 'h': 0.10},
    {'id': 'press', 'kind': 'building', 'branch': 'press', 'cx': 0.81, 'base': 0.81, 'h': 0.10},
    {'id': 'robot', 'kind': 'character', 'branch': None, 'cx': 0.50, 'base': 0.855, 'h': 0.15},
)


def magenta_distance(rgb: np.ndarray) -> np.ndarray:
    """`min(R, B) - G`: на пурпурном фоне ~190..240, в палитре снега/льда < 45."""
    r, g, b = (rgb[..., i].astype(np.int16) for i in range(3))
    return np.minimum(r, b) - g


def key_alpha(d: np.ndarray) -> np.ndarray:
    return np.clip((KEY_HI - d.astype(np.float32)) / (KEY_HI - KEY_LO), 0.0, 1.0)


def decontaminate(rgb: np.ndarray, alpha: np.ndarray, iterations: int = 8) -> np.ndarray:
    """Заменить цвет полупрозрачной кромки цветом ближайшей непрозрачной краски.

    Иначе на краях остаётся розовая кайма от смеси с пурпурным фоном.
    """
    solid = alpha >= 0.999
    color = rgb.astype(np.float32).copy()
    known = solid.copy()
    for _ in range(iterations):
        acc = np.zeros_like(color)
        cnt = np.zeros(alpha.shape, np.float32)
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1)):
            rolled_c = np.roll(color, (dy, dx), axis=(0, 1))
            rolled_k = np.roll(known, (dy, dx), axis=(0, 1))
            # np.roll заворачивает края — гасим перенос через противоположную сторону
            if dy == 1:
                rolled_k[0, :] = False
            elif dy == -1:
                rolled_k[-1, :] = False
            if dx == 1:
                rolled_k[:, 0] = False
            elif dx == -1:
                rolled_k[:, -1] = False
            mask = rolled_k & ~known
            acc[mask] += rolled_c[mask]
            cnt[mask] += 1
        take = cnt > 0
        color[take] = acc[take] / cnt[take][:, None]
        known |= take
        if known.all():
            break
    return color


def cut_sprite(path: Path) -> Image.Image:
    im = Image.open(path).convert('RGB')
    rgb = np.asarray(im)
    d = magenta_distance(rgb)
    alpha = key_alpha(d)
    color = decontaminate(rgb, alpha)
    alpha = np.where(alpha <= 0.02, 0.0, alpha)
    color[alpha == 0] = 0
    rgba = np.dstack([np.clip(color, 0, 255).round().astype(np.uint8),
                      (alpha * 255).round().astype(np.uint8)])
    img = Image.fromarray(rgba, 'RGBA')
    bbox = img.getbbox()
    pad = 6
    x0, y0, x1, y1 = bbox
    img = img.crop((max(0, x0 - pad), max(0, y0 - pad),
                    min(img.width, x1 + pad), min(img.height, y1 + pad)))
    return img


def resize_rgba(img: Image.Image, width: int, height: int) -> Image.Image:
    """LANCZOS с предумноженной альфой — без тёмной/светлой каймы на краях."""
    arr = np.asarray(img).astype(np.float32)
    arr[..., :3] *= arr[..., 3:4] / 255.0
    premul = Image.fromarray(arr.round().astype(np.uint8), 'RGBA')
    resized = np.asarray(premul.resize((width, height), Image.LANCZOS)).astype(np.float32)
    a = resized[..., 3:4] / 255.0
    resized[..., :3] = np.where(a > 0, resized[..., :3] / np.maximum(a, 1e-6), 0)
    return Image.fromarray(np.clip(resized, 0, 255).round().astype(np.uint8), 'RGBA')


def save_webp(img: Image.Image, target: Path, lossless: bool = False) -> int:
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        target.unlink()
    params = {'lossless': True, 'method': 4} if lossless else {
        'quality': WEBP_QUALITY, 'method': 6, 'alpha_quality': 90}
    img.save(target, 'WEBP', **params)
    return target.stat().st_size


def source_name(kind: str, branch: str | None, stage: int | None) -> str:
    if kind == 'background':
        return 'bg.png'
    if kind == 'character':
        return f'{branch or "robot"}.png'
    return f'{branch}_{stage}.png'


def build(sources: Path = DEFAULT_SOURCES, out: Path = HERE) -> dict:
    if not sources.is_dir():
        raise SystemExit(f'Нет каталога исходников {sources}')
    sizes: dict[str, int] = {}

    bg_src = sources / 'bg.png'
    if not bg_src.exists():
        raise SystemExit(f'Нет фона {bg_src}')
    bg = Image.open(bg_src).convert('RGB')
    if bg.size != (SCENE_W, SCENE_H):
        bg = bg.resize((SCENE_W, SCENE_H), Image.LANCZOS)
    sizes['bg.webp'] = save_webp(bg, out / 'bg.webp', lossless=False)

    layers = []
    missing: list[str] = []
    missing_stages: set[int] = set()
    for slot in LAYOUT:
        entry = {'id': slot['id'], 'kind': slot['kind'], 'branch': slot['branch'],
                 'cx': slot['cx'], 'base': slot['base']}
        if slot['kind'] == 'character':
            src = sources / source_name('character', slot['branch'], None)
            if not src.exists():
                missing.append(src.name)
                continue
            img = cut_sprite(src)
            height_px = round(slot['h'] * SCENE_H)
            width_px = round(height_px * img.width / img.height)
            img = resize_rgba(img, width_px, height_px)
            rel = f'sprites/{slot["id"]}.webp'
            sizes[rel] = save_webp(img, out / rel)
            entry['sprite'] = {'file': rel, 'w': round(width_px / SCENE_W, 4),
                               'h': round(height_px / SCENE_H, 4)}
        else:
            sprites = {}
            for stage in STAGES:
                src = sources / source_name('building', slot['branch'], stage)
                if not src.exists():
                    missing.append(src.name)
                    missing_stages.add(stage)
                    continue
                img = cut_sprite(src)
                height_px = round(slot['h'] * STAGE_SCALE[stage] * SCENE_H)
                width_px = round(height_px * img.width / img.height)
                img = resize_rgba(img, width_px, height_px)
                rel = f'sprites/{slot["branch"]}_{stage}.webp'
                sizes[rel] = save_webp(img, out / rel)
                sprites[str(stage)] = {'file': rel, 'w': round(width_px / SCENE_W, 4),
                                       'h': round(height_px / SCENE_H, 4)}
            if sprites:
                entry['sprites'] = sprites
                entry['stage_scale'] = STAGE_SCALE
        layers.append(entry)

    total = sum(sizes.values())
    present_stages = [stage for stage in STAGES if stage not in missing_stages]
    manifest = {
        'version': 1,
        'generated_by': 'snowball_art/build_art.py',
        'scene': {'width': SCENE_W, 'height': SCENE_H, 'background': 'bg.webp'},
        # Целевые стадии I/III/V, готовые стадии у всех семи построек и
        # список ещё не собранных исходников.
        'stages': list(STAGES),
        'stages_ready': present_stages,
        'complete': not missing,
        'missing': sorted(missing),
        'level_to_stage': list(LEVEL_TO_STAGE),
        'stage_scale': STAGE_SCALE,
        'layers': layers,
        'bytes': sizes,
        'total_bytes': total,
    }
    (out / 'manifest.json').write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    if missing:
        print('Нет исходников: ' + ', '.join(missing), file=sys.stderr)
    print(f'Арт-кит: {len(sizes)} файлов, {total} байт '
          f'({total / 1024:.0f} КБ, бюджет {MAX_TOTAL_BYTES // 1024} КБ)')
    return manifest


def rebuild_manifest(out: Path) -> dict:
    """Пересобрать `manifest.json` по уже лежащим в `out` WebP-файлам.

    Нужно при смене макета сцены: доли `w`/`h` считаются от текущих
    SCENE_W/SCENE_H, а PNG-исходников в репозитории нет — готовые спрайты
    и фон не трогаем, только геометрию и веса.
    """
    sizes: dict[str, int] = {}
    bg = out / 'bg.webp'
    if bg.exists():
        sizes['bg.webp'] = bg.stat().st_size
    layers = []
    missing: list[str] = []
    missing_stages: set[int] = set()
    for slot in LAYOUT:
        entry = {'id': slot['id'], 'kind': slot['kind'], 'branch': slot['branch'],
                 'cx': slot['cx'], 'base': slot['base']}
        if slot['kind'] == 'character':
            rel = f'sprites/{slot["id"]}.webp'
            path = out / rel
            if not path.exists():
                missing.append(rel)
                continue
            with Image.open(path) as img:
                fw, fh = img.size
            h = round(slot['h'], 4)
            w = round(h * (SCENE_H / SCENE_W) * (fw / fh), 4)
            sizes[rel] = path.stat().st_size
            entry['sprite'] = {'file': rel, 'w': w, 'h': h}
        else:
            sprites = {}
            for stage in STAGES:
                rel = f'sprites/{slot["branch"]}_{stage}.webp'
                path = out / rel
                if not path.exists():
                    missing_stages.add(stage)
                    missing.append(rel)
                    continue
                with Image.open(path) as img:
                    fw, fh = img.size
                h = round(slot['h'] * STAGE_SCALE[stage], 4)
                w = round(h * (SCENE_H / SCENE_W) * (fw / fh), 4)
                sizes[rel] = path.stat().st_size
                sprites[str(stage)] = {'file': rel, 'w': w, 'h': h}
            if sprites:
                entry['sprites'] = sprites
                entry['stage_scale'] = STAGE_SCALE
        layers.append(entry)
    total = sum(sizes.values())
    present_stages = [stage for stage in STAGES if stage not in missing_stages]
    manifest = {
        'version': 1,
        'generated_by': 'snowball_art/build_art.py',
        'scene': {'width': SCENE_W, 'height': SCENE_H, 'background': 'bg.webp'},
        'stages': list(STAGES),
        'stages_ready': present_stages,
        'complete': not missing,
        'missing': sorted(missing),
        'level_to_stage': list(LEVEL_TO_STAGE),
        'stage_scale': STAGE_SCALE,
        'layers': layers,
        'bytes': sizes,
        'total_bytes': total,
    }
    (out / 'manifest.json').write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    if missing:
        print('Нет файлов: ' + ', '.join(missing), file=sys.stderr)
    print(f'Арт-кит: {len(sizes)} файлов, {total} байт '
          f'({total / 1024:.0f} КБ, бюджет {MAX_TOTAL_BYTES // 1024} КБ)')
    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--sources', type=Path, default=DEFAULT_SOURCES)
    parser.add_argument('--out', type=Path, default=HERE)
    parser.add_argument('--allow-incomplete', action='store_true',
                        help='не падать, если каких-то стадий ещё нет')
    parser.add_argument('--manifest-only', action='store_true',
                        help='пересчитать manifest.json по готовым WebP (без PNG-исходников)')
    args = parser.parse_args()
    if args.manifest_only:
        manifest = rebuild_manifest(args.out)
    else:
        manifest = build(args.sources, args.out)
    if manifest['total_bytes'] > MAX_TOTAL_BYTES:
        print('Набор тяжелее бюджета WebP', file=sys.stderr)
        return 1
    if not manifest['complete'] and not args.allow_incomplete:
        print('Набор неполный: не хватает стадий/спрайтов', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
