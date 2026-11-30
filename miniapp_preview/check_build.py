#!/usr/bin/env python3
"""Fail the build when the committed RAID page is older than its ES/CSS/HTML sources.

`lunapark-raid-magitech.html` is a generated artifact: `build_raid_magitech.py`
hashes all inputs (including modular ES sources under `src/` and assets) and
stamps the result into the page as `raid-build`. If the page in git is stale,
GitHub Pages keeps serving the old game while the sources claim the fix is in.
"""
from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent


def expected_build_id(names: tuple[str, ...]) -> str:
    digest = hashlib.sha256()
    for name in names:
        source = HERE / name
        digest.update(name.encode('utf-8') + b'\0' + source.read_bytes() + b'\0')
    return digest.hexdigest()[:12]


def magitech_sources() -> tuple[str, ...]:
    sys.path.insert(0, str(HERE))
    import build_raid_magitech
    return tuple(build_raid_magitech.SOURCES)


def stamped(target: Path) -> str:
    head = target.read_text(encoding='utf-8', errors='replace')[:2048]
    marker = '<meta name="raid-build" content="'
    start = head.find(marker)
    if start < 0:
        return ''
    start += len(marker)
    return head[start:start + 12]


def main() -> int:
    target = ROOT / 'lunapark-raid-magitech.html'
    if not target.exists():
        print(f'{target.name}: файла нет — запусти `npm run build --prefix miniapp_preview`', file=sys.stderr)
        return 1
    want, have = expected_build_id(magitech_sources()), stamped(target)
    if have != want:
        print(
            f'{target.name}: сборка {have or "?"}, по исходникам {want} — '
            f'запусти `npm run build --prefix miniapp_preview`',
            file=sys.stderr,
        )
        print('Страница RAID устарела: Pages отдавал бы старую игру.', file=sys.stderr)
        return 1
    manifest_path = ROOT / 'raid-manifest.json'
    if not manifest_path.exists():
        print('raid-manifest.json отсутствует — запусти сборку RAID', file=sys.stderr)
        return 1
    try:
        manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    except Exception as exc:
        print(f'raid-manifest.json повреждён: {exc}', file=sys.stderr)
        return 1
    if manifest.get('build_id') != want:
        print(
            f'raid-manifest.json: сборка {manifest.get("build_id") or "?"}, ожидается {want}',
            file=sys.stderr,
        )
        return 1
    entry_sha = hashlib.sha256(target.read_bytes()).hexdigest()
    if manifest.get('entry', {}).get('sha256') != entry_sha:
        print('raid-manifest.json: sha256 entry не совпадает с lunapark-raid-magitech.html', file=sys.stderr)
        return 1
    print('Страница RAID соответствует исходникам.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
