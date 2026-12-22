#!/usr/bin/env python3
"""Create/check the separate March event pack for GitHub Pages.

The scene art is the approved spring mockup (design/mockups/spring/scene.html):
the four LED shelf towers with pots, the regional seed pods and sprouts, the
20 flower portraits, both battle capsules, the hangar decor and the 41
ikebana compositions. In the mockup every image is embedded as a base64
constant (CABINET_B64, FLOWER_IMGS, IKEBANA_IMGS, ...); this builder decodes
those exact approved bytes into the pack so production art cannot drift from
the mockup the owner signed off. The original approved mockup is never
changed. The produced files live under content/ rather than assets/ so the
Android OTA manifest will not preload them. Once published, v1 must stay
immutable; fixes need a new version.
Run with Pillow installed (requirements.txt):
    python3 miniapp_preview/tools/build_spring_pack.py
    python3 miniapp_preview/tools/build_spring_pack.py --check
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MOCKUP = ROOT / 'design' / 'mockups' / 'spring' / 'scene.html'
FOUNDATION = ROOT / 'miniapp_preview' / 'holiday_foundation' / 'spring.mjs'
PACK = ROOT / 'miniapp_preview' / 'content' / 'holidays' / 'spring' / 'v1'
MOCKUP_HANGAR = ROOT / 'design' / 'mockups' / 'spring' / 'valentine-hangar.webp'
REGIONS = ('fire', 'air', 'earth', 'water')
IMAGE = 'image/webp'


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def sha_bytes(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def mockup_html() -> str:
    return MOCKUP.read_text(encoding='utf-8')


def const_strings(html: str, name: str) -> list[str]:
    match = re.search(rf'const {name} =', html)
    if not match:
        raise ValueError(f'Mockup is missing the {name} artwork constant')
    end = html.find(';', match.end())
    segment = html[match.end():end]
    values = re.findall(r"'([A-Za-z0-9+/=]{80,})'", segment)
    if not values:
        raise ValueError(f'Mockup constant {name} holds no artwork')
    return values


def decor_images(html: str) -> dict[str, bytes]:
    match = re.search(r'const DECOR_IMGS = \{', html)
    if not match:
        raise ValueError('Mockup is missing the DECOR_IMGS artwork')
    end = html.find('};', match.end())
    segment = html[match.end():end]
    pairs = re.findall(r"(\w+):\s*'([A-Za-z0-9+/=]{80,})'", segment)
    if not pairs:
        raise ValueError('Mockup DECOR_IMGS holds no artwork')
    return {key: base64.b64decode(value) for key, value in pairs}


def hangar_bytes(html: str) -> bytes:
    match = re.search(r'class="scene-bg" src="data:image/webp;base64,([^"]+)"', html)
    if not match:
        raise ValueError('Mockup is missing the scene-bg hangar artwork')
    return base64.b64decode(match.group(1))


def foundation_catalog() -> tuple[list[str], list[str], list[str]]:
    text = FOUNDATION.read_text(encoding='utf-8')
    pots_section = text[text.find('SPRING_POTS ='):text.find('SPRING_POT_IDS')]
    pot_ids = re.findall(r'id: "(spr_[a-z_]+)"', pots_section)
    ikebana_section = text[text.find('SPRING_IKEBANAS ='):text.find('SPRING_IKEBANA_IDS')]
    ikebana_ids = re.findall(r'id: "(spr_ikebana_\d+)"', ikebana_section)
    ikebana_names = re.findall(r'nameRu: "([^"]+)"', ikebana_section)
    if len(pot_ids) != 20 or len(set(pot_ids)) != 20:
        raise ValueError('The foundation must define exactly 20 unique pots')
    if len(ikebana_ids) != 41 or len(set(ikebana_ids)) != 41 or len(ikebana_names) != 41:
        raise ValueError('The foundation must define exactly 41 ikebanas')
    return pot_ids, ikebana_ids, ikebana_names


def mockup_order(html: str) -> tuple[list[str], list[str], list[str]]:
    cabinets_at = html.find('const CABINETS =')
    cabinets = html[cabinets_at:html.find('\n];', cabinets_at)]
    mockup_pots = re.findall(r"'(spr_[a-z_]+)'", cabinets)
    cabinet_regions = re.findall(r"region: '(fire|air|earth|water)'", cabinets)
    bouquets_at = html.find('const BOUQUETS =')
    bouquets = html[bouquets_at:html.find('\n];', bouquets_at)]
    mockup_names = re.findall(r'\["(?:pilot|monster)", "[^"]*", "([^"]+)"', bouquets)
    if cabinet_regions != list(REGIONS):
        raise ValueError(f'Unexpected mockup cabinet order: {cabinet_regions}')
    return mockup_pots, mockup_names, cabinet_regions


def source_assets() -> list[tuple[str, str, str, bytes]]:
    """(asset id, pack-relative path, mime, decoded approved bytes) in pack order."""
    html = mockup_html()
    pot_ids, ikebana_ids, ikebana_names = foundation_catalog()
    mockup_pots, mockup_names, _ = mockup_order(html)
    if mockup_pots != pot_ids:
        raise ValueError('Mockup pot order does not match SPRING_POTS; refusing to pack mismatched flowers')
    if mockup_names != ikebana_names:
        raise ValueError('Mockup ikebana order does not match SPRING_IKEBANAS; refusing to pack mismatched art')

    def decoded(values: list[str]) -> list[bytes]:
        return [base64.b64decode(value) for value in values]

    cabinet = decoded(const_strings(html, 'CABINET_B64'))
    pot_front = decoded(const_strings(html, 'POTFRONT_B64'))
    music = decoded(const_strings(html, 'MUSIC_B64'))
    capsules = decoded(const_strings(html, 'CAPSULE_IMGS'))
    seeds = decoded(const_strings(html, 'SEED_IMGS'))
    sprouts = decoded(const_strings(html, 'SPROUT_IMGS'))
    flowers = decoded(const_strings(html, 'FLOWER_IMGS'))
    ikebanas = decoded(const_strings(html, 'IKEBANA_IMGS'))
    decor = decor_images(html)
    if len(cabinet) != 1 or len(pot_front) != 1 or len(music) != 1:
        raise ValueError('Mockup tower/front/music constants must each hold one image')
    if len(capsules) != 2 or len(seeds) != 4 or len(sprouts) != 4:
        raise ValueError('Mockup capsule/seed/sprout arrays have unexpected lengths')
    if len(flowers) != 20 or len(ikebanas) != 41:
        raise ValueError('Mockup flower/ikebana arrays have unexpected lengths')
    if not {'sacks', 'can'} <= set(decor):
        raise ValueError('Mockup DECOR_IMGS must contain sacks and can')

    specs: list[tuple[str, str, str, bytes]] = [
        ('hangar', 'hangar.webp', IMAGE, hangar_bytes(html)),
        ('cabinet', 'cabinet.webp', IMAGE, cabinet[0]),
        ('pot_front', 'pot_front.webp', IMAGE, pot_front[0]),
        ('decor_sacks', 'decor_sacks.webp', IMAGE, decor['sacks']),
        ('decor_can', 'decor_can.webp', IMAGE, decor['can']),
        ('capsule_pilot', 'capsule_pilot.webp', IMAGE, capsules[0]),
        ('capsule_monster', 'capsule_monster.webp', IMAGE, capsules[1]),
        ('music', 'viralikebana.opus', 'audio/ogg', music[0]),
        *[(f'seed_{region}', f'seed_{region}.webp', IMAGE, seeds[index]) for index, region in enumerate(REGIONS)],
        *[(f'sprout_{region}', f'sprout_{region}.webp', IMAGE, sprouts[index]) for index, region in enumerate(REGIONS)],
        *[(pot_id, f'{pot_id}.webp', IMAGE, flowers[index]) for index, pot_id in enumerate(pot_ids)],
        *[(ikebana_id, f'{ikebana_id}.webp', IMAGE, ikebanas[index]) for index, ikebana_id in enumerate(ikebana_ids)],
    ]
    if len(specs) != 77 or len({asset_id for asset_id, *_ in specs}) != 77:
        raise ValueError('The spring pack must contain exactly 77 unique assets')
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
    manifest = {'schema': 1, 'event': 'spring', 'pack': 'v1', 'assets': assets}
    (PACK / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    check()


def check() -> None:
    from PIL import Image

    expected = source_assets()
    manifest_path = PACK / 'manifest.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    assets = manifest.get('assets')
    if manifest.get('schema') != 1 or manifest.get('event') != 'spring' or manifest.get('pack') != 'v1':
        raise ValueError('Unexpected pack metadata')
    if not isinstance(assets, list) or [(a.get('id'), a.get('path'), a.get('mime')) for a in assets] != [(i, p, m) for i, p, m, _ in expected]:
        raise ValueError('Pack does not list the expected artwork and music')
    for item, (_, _, _, raw) in zip(assets, expected):
        path = PACK / item['path']
        if not path.is_file() or path.stat().st_size != item.get('size') or sha(path) != item.get('sha256'):
            raise ValueError(f'Pack asset failed verification: {item["path"]}')
        if sha_bytes(raw) != item.get('sha256'):
            raise ValueError(f'Approved mockup artwork changed: {item["path"]}')
        data = path.read_bytes()
        if item['mime'] == IMAGE and (data[:4] != b'RIFF' or data[8:12] != b'WEBP'):
            raise ValueError(f'Pack image is not WebP: {item["path"]}')
        if item['id'] == 'music' and (data[:4] != b'OggS' or b'OpusHead' not in data[:256]):
            raise ValueError('Pack music is not the approved Ogg Opus track')
    for asset_id, size in (('cabinet', (295, 1409)), ('pot_front', (295, 1409))):
        with Image.open(PACK / f'{asset_id}.webp') as image:
            image.load()
            if image.size != size or 'A' not in image.getbands():
                raise ValueError(f'Unexpected approved {asset_id} sprite: {image.size}')
    if sha(PACK / 'hangar.webp') != sha(MOCKUP_HANGAR):
        raise ValueError('Approved hangar backdrop changed')
    total = sum(item['size'] for item in assets)
    if total > 5 * 1024 * 1024:
        raise ValueError('Spring pack exceeds the 5 MiB client cap')
    if any(item['size'] > 3 * 1024 * 1024 for item in assets):
        raise ValueError('Spring pack has an asset over the 3 MiB client cap')
    print(f'Pack: {len(assets)} assets, {total:,} bytes')
    print(f'Manifest SHA-256: {sha(manifest_path)}')


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    check() if args.check else make()


if __name__ == '__main__':
    main()
