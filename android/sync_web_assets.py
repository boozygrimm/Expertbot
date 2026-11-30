#!/usr/bin/env python3
"""Copy the built RAID web bundle & hashed assets into android/app/src/main/assets/web/."""
from __future__ import annotations

import json
from pathlib import Path
import shutil
import sys

ANDROID_DIR = Path(__file__).resolve().parent
ROOT = ANDROID_DIR.parent
MANIFEST_PATH = ROOT / 'raid-manifest.json'
OUT_DIR = ANDROID_DIR / 'app' / 'src' / 'main' / 'assets' / 'web'


def main() -> int:
    if not MANIFEST_PATH.is_file():
        print('raid-manifest.json not found — run `python3 miniapp_preview/build_raid_magitech.py` first.', file=sys.stderr)
        return 1

    manifest = json.loads(MANIFEST_PATH.read_text(encoding='utf-8'))
    if OUT_DIR.exists():
        shutil.rmtree(OUT_DIR)
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    shutil.copy2(MANIFEST_PATH, OUT_DIR / 'raid-manifest.json')

    entry_rel = manifest['entry']['path']
    entry_src = ROOT / entry_rel
    if not entry_src.is_file():
        print(f'Missing entry file: {entry_src}', file=sys.stderr)
        return 1
    shutil.copy2(entry_src, OUT_DIR / entry_rel)

    copied = 1
    for item in manifest.get('files', []):
        rel = item['path']
        src = ROOT / rel
        if not src.is_file():
            print(f'Missing asset listed in manifest: {src}', file=sys.stderr)
            return 1
        dst = OUT_DIR / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)
        copied += 1

    print(f'Synced {copied} web files (build {manifest.get("build_id")}) into {OUT_DIR}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
