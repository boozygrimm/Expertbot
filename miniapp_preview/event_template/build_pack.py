#!/usr/bin/env python3
"""Build/check the separate <your_event> pack for GitHub Pages (skeleton).

Copy to tools/build_your_event_pack.py, fill SOURCE_ITEMS with
(asset id, pack filename, source path under assets/). The produced files
live under content/ so the Android OTA manifest does not preload them.
Once published, v1 must stay immutable; fixes need a new version.
Run: python3 miniapp_preview/tools/build_your_event_pack.py [--check]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MINIAPP = ROOT / 'miniapp_preview'
PACK = MINIAPP / 'content' / 'holidays' / 'your_event' / 'v1'  # TODO: event name
IMAGE = 'image/webp'

# TODO: (asset id in the loader, filename in the pack, source file)
SOURCE_ITEMS = [
    ('bg', 'bg.webp', MINIAPP / 'assets' / 'your_event_bg.webp'),
    # ('main_art', 'main_art.webp', MINIAPP / 'assets' / 'your_event_main.webp'),
]


def sha(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def sources() -> list[tuple[str, str, Path]]:
    missing = [str(src) for _, _, src in SOURCE_ITEMS if not src.is_file()]
    if missing:
        raise ValueError(f'missing pack source files: {missing}')
    return SOURCE_ITEMS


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
    manifest = {'schema': 1, 'event': 'your_event', 'pack': 'v1', 'assets': assets}  # TODO: event name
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
            raise SystemExit('pack manifest is stale; rerun without --check')
        for _, filename, src in items:
            if (PACK / filename).read_bytes() != src.read_bytes():
                raise SystemExit(f'pack file {filename} differs from {src}')
        print(f'pack OK: {len(manifest["assets"])} assets, manifest sha256 {sha(expected)}')
        return 0
    PACK.mkdir(parents=True, exist_ok=True)
    for _, filename, src in items:
        shutil.copyfile(src, PACK / filename)
    (PACK / 'manifest.json').write_bytes(expected)
    total = sum(a['size'] for a in manifest['assets'])
    print(f'built pack: {len(manifest["assets"])} assets, {total} bytes, manifest sha256 {sha(expected)}')
    print('TODO: pin this sha256 as MANIFEST_SHA in pack_loader.mjs')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
