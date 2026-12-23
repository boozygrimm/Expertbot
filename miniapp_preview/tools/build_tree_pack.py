#!/usr/bin/env python3
"""Build/check the separate New Year tree pack for GitHub Pages.

The tree art used to ship inside the app (OTA assets). It now lives in the
same remote-pack arrangement as the February and spring events: 20 ornaments,
the garage tree background, the festive hat/garland art and the 10 festive
pilot portraits. The game code only contains the loader; the pack is fetched
lazily from late November and dropped from the device cache after the season
(2027-02-01). Source files stay under assets/ as the pack's source of truth;
copies live under content/ so the Android OTA manifest does not preload them.
Once published, v1 must stay immutable; fixes need a new version.
Run: python3 miniapp_preview/tools/build_tree_pack.py [--check]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MINIAPP = ROOT / 'miniapp_preview'
SEASONAL = MINIAPP / 'src' / 'seasonal_event.js'
PACK = MINIAPP / 'content' / 'holidays' / 'tree' / 'v1'
IMAGE = 'image/webp'


def sha(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def ornament_ids() -> list[str]:
    text = SEASONAL.read_text(encoding='utf-8')
    block = text[text.index('export const TREE_ORNAMENTS = ['):text.index('export const TREE_GARLAND_LIGHTS')]
    ids = re.findall(r"id:\s*'(\w+)'", block)
    if len(ids) != 20:
        raise ValueError(f'expected 20 tree ornaments, found {len(ids)}')
    return ids


def pilot_slugs() -> list[str]:
    slugs = sorted(p.name[:-len('_festive.webp')] for p in (MINIAPP / 'assets' / 'pilots').glob('*_festive.webp'))
    if not slugs:
        raise ValueError('no festive pilot portraits under assets/pilots/')
    return slugs


def sources() -> list[tuple[str, str, Path]]:
    """(asset id, pack filename, source path) in manifest order."""
    items = [
        ('tree_bg', 'tree_bg.webp', MINIAPP / 'assets' / 'mech_garage_tree_bg.webp'),
        ('hat', 'hat.webp', MINIAPP / 'assets' / 'festive' / 'pilot_santa_hat.webp'),
        ('garland', 'garland.webp', MINIAPP / 'assets' / 'festive' / 'mech_garland.webp'),
    ]
    for oid in ornament_ids():
        items.append((oid, f'{oid}.webp', MINIAPP / 'assets' / 'ornaments' / f'{oid}.webp'))
    for slug in pilot_slugs():
        items.append((f'pilot_festive_{slug}', f'pilot_festive_{slug}.webp',
                      MINIAPP / 'assets' / 'pilots' / f'{slug}_festive.webp'))
    missing = [str(src) for _, _, src in items if not src.is_file()]
    if missing:
        raise ValueError(f'missing pack source files: {missing}')
    return items


def manifest_bytes(items: list[tuple[str, str, Path]]) -> bytes:
    assets = []
    for asset_id, filename, src in items:
        raw = src.read_bytes()
        if raw[:4] != b'RIFF' or raw[8:12] != b'WEBP':
            raise ValueError(f'{src} is not a WebP image')
        assets.append({
            'id': asset_id,
            'path': filename,
            'mime': IMAGE,
            'size': len(raw),
            'sha256': sha(raw),
        })
    manifest = {'schema': 1, 'event': 'tree', 'pack': 'v1', 'assets': assets}
    return (json.dumps(manifest, indent=2) + '\n').encode('utf-8'), manifest


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true', help='verify the committed pack matches the sources')
    args = parser.parse_args()
    items = sources()
    expected, manifest = manifest_bytes(items)
    if args.check:
        current = (PACK / 'manifest.json').read_bytes()
        if current != expected:
            raise SystemExit('tree pack manifest is stale; rerun without --check')
        for _, filename, src in items:
            if (PACK / filename).read_bytes() != src.read_bytes():
                raise SystemExit(f'tree pack file {filename} differs from {src}')
        print(f'tree pack OK: {len(manifest["assets"])} assets, manifest sha256 {sha(expected)}')
        return 0
    PACK.mkdir(parents=True, exist_ok=True)
    for _, filename, src in items:
        shutil.copyfile(src, PACK / filename)
    (PACK / 'manifest.json').write_bytes(expected)
    total = sum(a['size'] for a in manifest['assets'])
    print(f'built tree pack: {len(manifest["assets"])} assets, {total} bytes, manifest sha256 {sha(expected)}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
