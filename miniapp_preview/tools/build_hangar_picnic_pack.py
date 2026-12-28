#!/usr/bin/env python3
"""Create/check the separate Hangar Picnic pack for GitHub Pages.

The scene art is the approved picnic mockup set: the webp copies produced
from the owner-approved placement sprites in
design/mockups/picnic/placement_tool/assets/*.webp (make_webp.py output).
This builder packs those exact approved bytes so production art cannot
drift from the mockup the owner signed off. The produced files live under
content/ rather than assets/ so the Android OTA manifest will not preload
them. Once published, v1 must stay immutable; fixes need a new version.
Run:
    python3 miniapp_preview/tools/build_hangar_picnic_pack.py
    python3 miniapp_preview/tools/build_hangar_picnic_pack.py --check
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE_DIR = ROOT / 'design' / 'mockups' / 'picnic' / 'placement_tool' / 'assets'
FOUNDATION = ROOT / 'miniapp_preview' / 'holiday_foundation' / 'hangar_picnic.mjs'
PACK = ROOT / 'miniapp_preview' / 'content' / 'holidays' / 'hangar_picnic' / 'v2'
IMAGE = 'image/webp'

# (catalog/foundation id, [pack asset ids]) — every foundation item, the
# brazier artifact and the artificial sun must be covered exactly once.
CATALOG_FILES = [
    ('picnic_mangal', ['stand']),
    ('picnic_artificial_sun', ['sun']),
    ('pic_fire_coal_bucket', ['bucket']),
    ('pic_fire_basalt_grate', ['grate']),
    ('pic_fire_obsidian_skewers', ['skewers']),
    ('pic_fire_kindling_moss', ['moss']),
    ('pic_fire_kipyatilo_kettle', ['kettle']),
    ('pic_air_hand_bellows', ['bellows']),
    ('pic_air_windmill_fan', ['fan_tower', 'fan_blades', 'fan_hub', 'fan']),
    ('pic_air_sail_canopy', ['canopy']),
    ('pic_air_cloudfluff_hammock', ['hammock_poles']),
    ('pic_air_smoke_cap', ['smoke']),
    ('pic_earth_snack_crate', ['crate']),
    ('pic_earth_slab_table', ['table']),
    ('pic_earth_root_chairs', ['chair']),
    ('pic_earth_boulder_seats', ['stones']),
    ('pic_earth_firewood_stack', ['pile']),
    ('pic_water_springwater_can', ['bidon']),
    ('pic_water_ice_box', ['icebox']),
    ('pic_water_magitech_washbasin', ['washbasin']),
    ('pic_water_kvass_supply', ['jug']),
    ('pic_water_cornichon_jar', ['jar']),
]


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def sha_bytes(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def foundation_catalog_ids() -> list[str]:
    text = FOUNDATION.read_text(encoding='utf-8')
    section = text[text.find('HANGAR_PICNIC_ITEMS ='):text.find('HANGAR_PICNIC_ITEM_IDS')]
    ids = re.findall(r"id: '(pic_[a-z_]+)'", section)
    if len(ids) != 20 or len(set(ids)) != 20:
        raise ValueError('The foundation must define exactly 20 unique catalog items')
    return ids


def source_assets() -> list[tuple[str, str, str, bytes]]:
    """(asset id, pack-relative path, mime, approved bytes) in pack order."""
    catalog_ids = [catalog_id for catalog_id, _ in CATALOG_FILES]
    if catalog_ids[2:] != foundation_catalog_ids():
        raise ValueError('CATALOG_FILES order does not match the foundation catalog; refusing to pack')
    specs: list[tuple[str, str, str, bytes]] = []
    for _, asset_ids in CATALOG_FILES:
        for asset_id in asset_ids:
            source = SOURCE_DIR / f'{asset_id}.webp'
            if not source.is_file():
                raise ValueError(f'Missing approved placement sprite: {source}')
            specs.append((asset_id, f'{asset_id}.webp', IMAGE, source.read_bytes()))
    if len(specs) != 25 or len({asset_id for asset_id, *_ in specs}) != 25:
        raise ValueError('The hangar picnic pack must contain exactly 25 unique assets')
    music = (ROOT / 'miniapp_preview/assets/dachamusic.opus').read_bytes()
    if not music.startswith(b'OggS') or music[28:36] != b'OpusHead':
        raise ValueError('Expected the approved Ogg Opus recording')
    specs.append(('music', 'dachamusic.opus', 'audio/ogg', music))
    return specs


def file_specs() -> list[tuple[str, str, str]]:
    return [(asset_id, relative, mime) for asset_id, relative, mime, _ in source_assets()]


def make() -> None:
    PACK.mkdir(parents=True, exist_ok=True)
    assets = []
    for asset_id, relative, mime, raw in source_assets():
        path = PACK / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(raw)
        assets.append({'id': asset_id, 'path': relative, 'mime': mime, 'size': len(raw), 'sha256': sha_bytes(raw)})
    manifest = {'schema': 1, 'event': 'hangar_picnic', 'pack': 'v2', 'assets': assets}
    (PACK / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    check()


def check() -> None:
    expected = source_assets()
    manifest_path = PACK / 'manifest.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    assets = manifest.get('assets')
    if manifest.get('schema') != 1 or manifest.get('event') != 'hangar_picnic' or manifest.get('pack') != 'v2':
        raise ValueError('Unexpected pack metadata')
    if not isinstance(assets, list) or [(a.get('id'), a.get('path'), a.get('mime')) for a in assets] != [(i, p, m) for i, p, m, _ in expected]:
        raise ValueError('Pack does not list the expected artwork')
    for item, (_, _, _, raw) in zip(assets, expected):
        path = PACK / item['path']
        if not path.is_file() or path.stat().st_size != item.get('size') or sha(path) != item.get('sha256'):
            raise ValueError(f'Pack asset failed verification: {item["path"]}')
        if sha_bytes(raw) != item.get('sha256'):
            raise ValueError(f'Approved placement artwork changed: {item["path"]}')
        data = path.read_bytes()
        if item['mime'] == IMAGE and (data[:4] != b'RIFF' or data[8:12] != b'WEBP'):
            raise ValueError(f'Pack image is not WebP: {item["path"]}')
    total = sum(item['size'] for item in assets)
    if total > 5 * 1024 * 1024:
        raise ValueError('Hangar picnic pack exceeds the 5 MiB client cap')
    if any(item['size'] > 3 * 1024 * 1024 for item in assets):
        raise ValueError('Hangar picnic pack has an asset over the 3 MiB client cap')
    print(f'Pack: {len(assets)} assets, {total:,} bytes')
    print(f'Manifest SHA-256: {sha(manifest_path)}')


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    check() if args.check else make()


if __name__ == '__main__':
    main()
