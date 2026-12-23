#!/usr/bin/env python3
"""Create/check the separate May dacha event pack for GitHub Pages.

Art sources: the approved scene hangs over the existing hangar background
(assets/mech_garage_bg.webp, copied byte-for-byte as `hangar`); the mangal,
the artificial sun, the loungers, scroll/book art and the 20 catalog props
are the cut-outs in design/mockups/hangar_dacha/props_cut (produced by
knockout_dacha_props.py from the generated props). Music is the owner's file
assets/dachamusic.opus. The produced files live under content/ so the
Android OTA manifest will not preload them. Once published, v1 must stay
immutable; fixes need a new version. After building, pin the printed
manifest SHA-256 into DACHA_PACK_MANIFEST_SHA in src/dacha_pack.mjs.
Run with Pillow installed (requirements.txt):
    python3 miniapp_preview/tools/build_dacha_pack.py
    python3 miniapp_preview/tools/build_dacha_pack.py --check
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PACK = ROOT / 'miniapp_preview' / 'content' / 'holidays' / 'dacha' / 'v1'
PROPS_CUT = ROOT / 'design' / 'mockups' / 'hangar_dacha' / 'props_cut'
HANGAR_SRC = ROOT / 'miniapp_preview' / 'assets' / 'mech_garage_bg.webp'
MUSIC_SRC = ROOT / 'miniapp_preview' / 'assets' / 'dachamusic.opus'
FOUNDATION = ROOT / 'miniapp_preview' / 'holiday_foundation' / 'dacha.mjs'
IMAGE = 'image/webp'
FIXED = ('mangal', 'sun', 'loungers', 'recipe_scroll', 'tale_book')


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def sha_bytes(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def catalog_ids() -> list[str]:
    text = FOUNDATION.read_text(encoding='utf-8')
    block = re.search(r'DACHA_ITEMS = Object\.freeze\(\[(.*?)\]\);', text, re.S)
    if not block:
        raise ValueError('Foundation is missing the DACHA_ITEMS catalog')
    ids = re.findall(r"\{\s*id: '(dac_[a-z_]+)'", block.group(1))
    if len(ids) != 20 or len(set(ids)) != 20:
        raise ValueError(f'Catalog must hold 20 unique items, parsed {len(ids)}')
    return ids


def source_assets() -> list[tuple[str, str, str, bytes]]:
    missing = []
    specs: list[tuple[str, str, str, bytes]] = []
    if not HANGAR_SRC.exists():
        missing.append(str(HANGAR_SRC))
    else:
        specs.append(('hangar', 'hangar.webp', IMAGE, HANGAR_SRC.read_bytes()))
    for asset_id in FIXED:
        path = PROPS_CUT / f'{asset_id}.webp'
        if not path.exists():
            missing.append(str(path))
        else:
            specs.append((asset_id, f'{asset_id}.webp', IMAGE, path.read_bytes()))
    for item_id in catalog_ids():
        path = PROPS_CUT / f'{item_id}.webp'
        if not path.exists():
            missing.append(str(path))
        else:
            specs.append((item_id, f'{item_id}.webp', IMAGE, path.read_bytes()))
    if not MUSIC_SRC.exists():
        missing.append(str(MUSIC_SRC))
    else:
        specs.append(('music', 'music.opus', 'audio/ogg', MUSIC_SRC.read_bytes()))
    if missing:
        raise ValueError('Missing pack sources:\n' + '\n'.join(f'  {m}' for m in missing))
    if len(specs) != 27 or len({asset_id for asset_id, *_ in specs}) != 27:
        raise ValueError(f'The dacha pack must contain exactly 27 unique assets, got {len(specs)}')
    return specs


def make() -> None:
    PACK.mkdir(parents=True, exist_ok=True)
    assets = []
    for asset_id, relative, mime, raw in source_assets():
        path = PACK / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(raw)
        assets.append({'id': asset_id, 'path': relative, 'mime': mime, 'size': len(raw), 'sha256': sha_bytes(raw)})
    manifest = {'schema': 1, 'event': 'dacha', 'pack': 'v1', 'assets': assets}
    (PACK / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    check()


def check() -> None:
    from PIL import Image

    manifest_path = PACK / 'manifest.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    assets = manifest.get('assets')
    if manifest.get('schema') != 1 or manifest.get('event') != 'dacha' or manifest.get('pack') != 'v1':
        raise ValueError('Manifest header mismatch')
    expected = {'hangar', 'music', *FIXED, *catalog_ids()}
    if not isinstance(assets, list) or len(assets) != 27:
        raise ValueError('Manifest must list exactly 27 assets')
    total = 0
    seen = set()
    for asset in assets:
        asset_id = asset.get('id')
        path = PACK / asset['path']
        raw = path.read_bytes()
        if asset_id != path.stem and asset_id != 'music':
            raise ValueError(f'{asset_id}: path stem mismatch')
        if asset.get('size') != len(raw) or asset.get('sha256') != sha_bytes(raw):
            raise ValueError(f'{asset_id}: size/sha mismatch')
        if asset_id == 'music':
            if not raw.startswith(b'OggS') or b'OpusHead' not in raw[:256]:
                raise ValueError('music: not an Ogg Opus file')
        else:
            with Image.open(io.BytesIO(raw)) as image:
                image.verify()
        total += len(raw)
        seen.add(asset_id)
    if seen != expected:
        raise ValueError(f'Manifest ids mismatch: missing {sorted(expected - seen)}, extra {sorted(seen - expected)}')
    if total > 10 * 1024 * 1024:
        raise ValueError(f'Pack too large: {total} B')
    print(f'Pack OK: 27 assets, {total} B total')
    print(f'Manifest SHA-256: {sha(manifest_path)}')


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='verify the built pack only')
    args = parser.parse_args()
    if args.check:
        check()
    else:
        make()


if __name__ == '__main__':
    main()
