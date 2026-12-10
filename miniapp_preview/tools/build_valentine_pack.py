#!/usr/bin/env python3
"""Create/check the separate February event pack for GitHub Pages.

The original approved preview and music are never changed. The produced files
live under content/ rather than assets/ so the Android OTA manifest will not
preload them. Once published, v1 must stay immutable; fixes need a new version.
Run with Pillow installed (requirements.txt):
    python3 miniapp_preview/tools/build_valentine_pack.py
    python3 miniapp_preview/tools/build_valentine_pack.py --check
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DESIGN = ROOT / 'design' / 'seasonal_holidays'
FEBRUARY_MOCKUP = ROOT / 'design' / 'mockups' / 'february'
PACK = ROOT / 'miniapp_preview' / 'content' / 'holidays' / 'valentine' / 'v1'
MUSIC = ROOT / 'miniapp_preview' / 'assets' / 'valentinemusicbox.opus'
REGIONS = ('fire', 'air', 'earth', 'water')
BOX = 'val_water_shell_box'
CARDS = DESIGN / 'post_collection' / 'valentine_cards.json'
ENVELOPE = DESIGN / 'post_collection' / 'samples' / 'val_pilot_card_drop.webp'
PILOTS = {'adventurer', 'barbarian', 'mage', 'ranger', 'rogue', 'paladin', 'priest', 'raider', 'warrior', 'assassin'}

# Same timings, opacities and keyboard-only focus as the approved V3 preview.
# Scope selectors so the remotely delivered scene cannot style the rest of RAID.
SCENE_CSS = '''.valentine-scene .art{display:block;width:100%;height:100%}
.valentine-scene .art>image,.valentine-scene .light-layer,.valentine-scene .cabinet-glow-layer,.valentine-scene .gift-aura,.valentine-scene .gift-glint{pointer-events:none}
.valentine-scene .light-layer[data-visible="false"],.valentine-scene .cabinet-glow-layer[data-visible="false"]{display:none}
.valentine-scene .cabinet-glow-layer{opacity:.78;animation:val-warm-glow 6s ease-in-out infinite;animation-delay:var(--glow-delay,0s)}
.valentine-scene .gift-aura{opacity:.42;animation:val-gift-shimmer 4.8s ease-in-out infinite;animation-delay:var(--aura-delay,0s)}
.valentine-scene .gift-glint{opacity:0;animation:val-micro-glint 7.2s ease-in-out infinite;animation-delay:var(--glint-delay,0s)}
.valentine-scene .shelf-item{cursor:pointer;-webkit-tap-highlight-color:transparent}
.valentine-scene .shelf-hit{fill:transparent;stroke:transparent;stroke-width:4;pointer-events:all}
.valentine-scene .shelf-item:focus-visible .shelf-hit{fill:#ffe6bc12;stroke:#ffd68b}
.valentine-scene .shelf-item:focus{outline:none}
@keyframes val-warm-glow{0%,100%{opacity:.52}50%{opacity:1}}
@keyframes val-gift-shimmer{0%,100%{opacity:.08}50%{opacity:1}}
@keyframes val-micro-glint{0%,68%,100%{opacity:0}78%{opacity:1}88%{opacity:0}}
@media(prefers-reduced-motion:reduce){.valentine-scene .cabinet-glow-layer{animation:none;opacity:.78}.valentine-scene .gift-aura{animation:none;opacity:.42}.valentine-scene .gift-glint{animation:none;opacity:.18}}
html[data-raid-motion="off"] .valentine-scene .cabinet-glow-layer,html[data-raid-perf="lite"] .valentine-scene .cabinet-glow-layer{animation:none;opacity:.78}
html[data-raid-motion="off"] .valentine-scene .gift-aura,html[data-raid-perf="lite"] .valentine-scene .gift-aura{animation:none;opacity:.42}
html[data-raid-motion="off"] .valentine-scene .gift-glint,html[data-raid-perf="lite"] .valentine-scene .gift-glint{animation:none;opacity:.18}
html[data-raid-idle="1"] .garage-valentine-overlay .cabinet-glow-layer,html[data-raid-idle="1"] .garage-valentine-overlay .gift-aura,html[data-raid-idle="1"] .garage-valentine-overlay .gift-glint{animation-play-state:paused}
'''


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def gift_catalog() -> tuple[dict, list[str]]:
    catalog = json.loads((DESIGN / 'gift_catalog.json').read_text(encoding='utf-8'))
    regions = catalog.get('regions')
    if not isinstance(regions, list) or [r.get('id') for r in regions] != list(REGIONS):
        raise ValueError('The catalog must contain the four approved regions in order')
    ids: list[str] = []
    for region in regions:
        gifts = region.get('gifts')
        if not isinstance(gifts, list) or len(gifts) != 5:
            raise ValueError('Each region must have five approved gifts')
        for gift in gifts:
            gift_id = gift.get('id')
            if not isinstance(gift_id, str) or not re.fullmatch(rf"val_{region['id']}_[a-z0-9_]+", gift_id):
                raise ValueError(f'Invalid gift ID: {gift_id!r}')
            if gift.get('ready') is not True or gift_id in ids:
                raise ValueError(f'Missing or duplicate artwork: {gift_id}')
            ids.append(gift_id)
    if len(ids) != 20 or BOX not in ids:
        raise ValueError('The collection must have 20 gifts including the music box')
    return catalog, ids


def card_catalog() -> dict:
    catalog = json.loads(CARDS.read_text(encoding='utf-8'))
    cards = catalog.get('cards')
    if catalog.get('schema') != 1 or not isinstance(cards, list) or len(cards) != 29:
        raise ValueError('The card catalog must contain 29 bilingual monster messages')
    if [c.get('id') for c in cards] != [f'val_card_{i:02d}' for i in range(1, 30)]:
        raise ValueError('Card IDs must be stable and unique')
    for card in cards:
        if card.get('pilot') not in PILOTS:
            raise ValueError(f'Unknown card recipient: {card.get("pilot")}')
        for field in ('author_ru', 'author_en', 'symbol', 'text_ru', 'text_en', 'reaction_ru', 'reaction_en'):
            value = card.get(field)
            limit = 600 if field.startswith('text_') or field.startswith('reaction_') else 80
            if not isinstance(value, str) or not value.strip() or len(value) > limit:
                raise ValueError(f'Missing or oversized card field: {card["id"]} {field}')
    return catalog


def scene_template(ids: list[str]) -> str:
    source = (DESIGN / 'index.html').read_text(encoding='utf-8')
    start = source.index('          <svg class="art" id="art"')
    end = source.index('</svg>', start) + len('</svg>')
    svg = source[start:end].strip() + '\n'
    # The original HTML is design data; the packaged SVG contains no code and
    # names assets instead of issuing requests. A future renderer maps them to
    # verified Blob URLs, hides uncollected gifts and uses the unchanged layout.
    replacements = {
        'valentine_mail_sorting_concept.png': 'background',
        'sorting_cabinet_v2.webp': 'cabinet',
        'sorting_cabinet_velvet.webp': 'velvet',
        'sorting_cabinet_pillow.webp': 'cushion',
        **{f'samples/{gift_id}.webp': gift_id for gift_id in ids},
    }
    references = re.findall(r'\bhref="([^"]+)"', svg)
    external = {ref for ref in references if not ref.startswith('#')}
    if external != set(replacements):
        raise ValueError(f'Unexpected scene references: {external ^ set(replacements)}')
    for path, asset_id in replacements.items():
        svg = svg.replace(f'href="{path}"', f'href="asset:{asset_id}"')
    if re.search(r'<\s*(script|foreignObject|iframe)\b|\son\w+\s*=|javascript:', svg, re.I):
        raise ValueError('Scene template must not contain executable content')
    return svg


def file_specs(ids: list[str]) -> list[tuple[str, str, str]]:
    return [
        ('background', 'background.webp', 'image/webp'),
        ('cabinet', 'cabinet.webp', 'image/webp'),
        ('velvet', 'velvet.webp', 'image/webp'),
        ('cushion', 'cushion.webp', 'image/webp'),
        *[(gift_id, f'gifts/{gift_id}.webp', 'image/webp') for gift_id in ids],
        ('music', 'valentinemusicbox.opus', 'audio/ogg'),
        ('catalog', 'catalog.json', 'application/json'),
        ('card_catalog', 'cards.json', 'application/json'),
        ('envelope', 'envelope.webp', 'image/webp'),
        ('scene', 'scene.svg', 'image/svg+xml'),
        ('scene_css', 'scene.css', 'text/css'),
        *[(f'truck_stage_{i}', f'truck/truck_stage_{i}.webp', 'image/webp') for i in range(7)],
    ]


def make() -> None:
    from PIL import Image

    catalog, ids = gift_catalog()
    cards = card_catalog()
    PACK.mkdir(parents=True, exist_ok=True)
    (PACK / 'gifts').mkdir(exist_ok=True)
    with Image.open(DESIGN / 'valentine_mail_sorting_concept.png') as image:
        if image.size != (1152, 2064):
            raise ValueError('Unexpected approved background dimensions')
        image.resize((768, 1376), Image.Resampling.LANCZOS).save(
            PACK / 'background.webp', 'WEBP', quality=82, method=6,
        )
    for source, dest in (
        ('sorting_cabinet_v2.webp', 'cabinet.webp'),
        ('sorting_cabinet_velvet.webp', 'velvet.webp'),
        ('sorting_cabinet_pillow.webp', 'cushion.webp'),
    ):
        shutil.copyfile(DESIGN / source, PACK / dest)
    for gift_id in ids:
        shutil.copyfile(DESIGN / 'samples' / f'{gift_id}.webp', PACK / 'gifts' / f'{gift_id}.webp')
    shutil.copyfile(MUSIC, PACK / 'valentinemusicbox.opus')
    shutil.copyfile(ENVELOPE, PACK / 'envelope.webp')
    (PACK / 'cards.json').write_text(json.dumps(cards, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    (PACK / 'catalog.json').write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    (PACK / 'scene.svg').write_text(scene_template(ids), encoding='utf-8')
    (PACK / 'scene.css').write_text(SCENE_CSS, encoding='utf-8')
    truck_dir = PACK / 'truck'
    truck_dir.mkdir(exist_ok=True)
    for stage in range(7):
        source = FEBRUARY_MOCKUP / f'post_truck_stage_{stage}.webp'
        with Image.open(source) as truck:
            if truck.size != (1568, 1003) or 'A' not in truck.getbands():
                raise ValueError(f'Unexpected truck stage art: {source.name}')
            truck = truck.convert('RGBA')
            truck.thumbnail((640, 410), Image.Resampling.LANCZOS)
            truck.save(truck_dir / f'truck_stage_{stage}.webp', 'WEBP', quality=84, method=6)
    assets = []
    for asset_id, relative, mime in file_specs(ids):
        path = PACK / relative
        assets.append({'id': asset_id, 'path': relative, 'mime': mime, 'size': path.stat().st_size, 'sha256': sha(path)})
    manifest = {'schema': 1, 'event': 'valentine', 'pack': 'v1', 'assets': assets}
    (PACK / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    check()


def check() -> None:
    _, ids = gift_catalog()
    cards = card_catalog()
    manifest_path = PACK / 'manifest.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    expected = file_specs(ids)
    assets = manifest.get('assets')
    if manifest.get('schema') != 1 or manifest.get('event') != 'valentine' or manifest.get('pack') != 'v1':
        raise ValueError('Unexpected pack metadata')
    if not isinstance(assets, list) or [(a.get('id'), a.get('path'), a.get('mime')) for a in assets] != expected:
        raise ValueError('Pack does not list the expected artwork, layout, catalog and music')
    for item in assets:
        path = PACK / item['path']
        if not path.is_file() or path.stat().st_size != item.get('size') or sha(path) != item.get('sha256'):
            raise ValueError(f'Pack asset failed verification: {item["path"]}')
    for gift_id in ids:
        if sha(PACK / 'gifts' / f'{gift_id}.webp') != sha(DESIGN / 'samples' / f'{gift_id}.webp'):
            raise ValueError(f'Approved gift changed: {gift_id}')
    for design_name, pack_name in (
        ('sorting_cabinet_v2.webp', 'cabinet.webp'),
        ('sorting_cabinet_velvet.webp', 'velvet.webp'),
        ('sorting_cabinet_pillow.webp', 'cushion.webp'),
    ):
        if sha(DESIGN / design_name) != sha(PACK / pack_name):
            raise ValueError(f'Approved cabinet layer changed: {design_name}')
    if sha(ENVELOPE) != sha(PACK / 'envelope.webp'):
        raise ValueError('Approved common envelope changed')
    from PIL import Image
    for stage in range(7):
        source = FEBRUARY_MOCKUP / f'post_truck_stage_{stage}.webp'
        packed = PACK / 'truck' / f'truck_stage_{stage}.webp'
        with Image.open(source) as image:
            if image.size != (1568, 1003) or 'A' not in image.getbands():
                raise ValueError(f'Unexpected approved truck stage: {source.name}')
        with Image.open(packed) as image:
            if image.size != (640, 409) or 'A' not in image.getbands():
                raise ValueError(f'Invalid optimized truck stage: {packed.name}')
    if sum(item['size'] for item in assets) > 5 * 1024 * 1024:
        raise ValueError('Valentine pack exceeds the 5 MiB client cap')
    if json.loads((PACK / 'cards.json').read_text(encoding='utf-8')) != cards:
        raise ValueError('Bilingual monster messages do not match the source catalog')
    if sha(MUSIC) != sha(PACK / 'valentinemusicbox.opus'):
        raise ValueError('Music is not the original user file')
    if (PACK / 'scene.svg').read_text(encoding='utf-8') != scene_template(ids):
        raise ValueError('The scene no longer matches the approved layout')
    if (PACK / 'scene.css').read_text(encoding='utf-8') != SCENE_CSS:
        raise ValueError('The approved animation styles changed')
    print(f'Pack: {len(assets)} assets, {sum(x["size"] for x in assets):,} bytes')
    print(f'Manifest SHA-256: {sha(manifest_path)}')


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    check() if args.check else make()


if __name__ == '__main__':
    main()
