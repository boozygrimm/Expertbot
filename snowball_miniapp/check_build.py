#!/usr/bin/env python3
"""Проверить, что `snowball.html` в корне собран из текущих исходников.

Снежная страница — сгенерированный артефакт: `build_snowball.py` хеширует
входы из `SOURCES` и пишет метку `snowball-build` в `<meta>` страницы. Если
страница в git устарела, GitHub Pages отдавал бы старую версию, пока исходники
утверждают, что правка уже есть.
"""
from __future__ import annotations

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))

import build_snowball  # noqa: E402


def main() -> int:
    target = build_snowball.TARGET
    if not target.exists():
        print(f'{target.name}: файла нет — запусти `python snowball_miniapp/build_snowball.py`',
              file=sys.stderr)
        return 1
    want = build_snowball.expected_build_id()
    have = build_snowball.stamped_build_id(target)
    if have != want:
        print(
            f'{target.name}: сборка {have or "?"}, по исходникам {want} — '
            'запусти `python snowball_miniapp/build_snowball.py`',
            file=sys.stderr,
        )
        print('Снежная страница устарела: Pages отдавал бы старую версию.', file=sys.stderr)
        return 1
    html = target.read_text(encoding='utf-8')
    for leftover in ('__SNOWBALL_BUILD__', '/*__STYLE__*/', '/*__SCRIPT__*/'):
        if leftover in html:
            print(f'{target.name}: остался плейсхолдер {leftover}', file=sys.stderr)
            return 1
    print('Снежная страница соответствует исходникам.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
