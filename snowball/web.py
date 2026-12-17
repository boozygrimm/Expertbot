"""«Снежки» — адреса снежной Mini App (Этап E): страница на GitHub Pages и запуск.

Снежная страница — отдельный артефакт `snowball.html` в корне репозитория
(его собирает `snowball_miniapp/build_snowball.py` из исходников
`snowball_miniapp/`). GitHub Pages отдаёт корень ветки, поэтому страница лежит
рядом с RAID-страницей, но собрана и проверяется отдельно: сборка RAID
(`miniapp_preview/`) её не знает и Web-OTA Android её не трогает.

Переменные окружения:

- `SNOWBALL_PUBLIC_URL` — публичный адрес страницы (по умолчанию
  `https://boozygrimm.github.io/Expertbot/snowball.html`);
- `SNOWBALL_API_URL` — адрес API бота для параметра `?api=` (по умолчанию
  страница сама ходит на сервер бота `https://expertbot-mgiw.onrender.com`).

Параметр `?api=` на странице принимается только для локальной разработки и
предпросмотра (localhost/127.0.0.1/*.e2b.app) — как у RAID: по ссылке из бота
подменить сервер нельзя.
"""
from __future__ import annotations

import os
import re
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from snowball.languages import draft_ui_languages

ROOT = Path(__file__).resolve().parent.parent

#: Собранная страница «крепости» (источник — `snowball_miniapp/`).
SNOWBALL_PAGE_PATH = ROOT / 'snowball.html'
#: Публичный адрес страницы на GitHub Pages (корень ветки).
DEFAULT_SNOWBALL_PUBLIC_URL = 'https://boozygrimm.github.io/Expertbot/snowball.html'
#: Метка сборки в собранной странице (`<meta name="snowball-build">`).
SNOWBALL_BUILD_RE = re.compile(r'<meta name="snowball-build" content="([0-9a-f]{8,16})">')


def snowball_current_build_id() -> str:
    """Метка текущей сборки снежной страницы ('' — страницы или метки нет)."""
    try:
        text = SNOWBALL_PAGE_PATH.read_text(encoding='utf-8', errors='ignore')[:2048]
    except OSError:
        return ''
    match = SNOWBALL_BUILD_RE.search(text)
    return match.group(1) if match else ''


def snowball_public_launch_url() -> str:
    """URL запуска снежной Mini App: публичная страница + `v=<сборка>` (+ `api=`)."""
    raw = (os.getenv('SNOWBALL_PUBLIC_URL') or DEFAULT_SNOWBALL_PUBLIC_URL).strip()
    if not raw:
        raw = DEFAULT_SNOWBALL_PUBLIC_URL
    parts = urlsplit(raw)
    query = dict(parse_qsl(parts.query, keep_blank_values=True))
    if 'v' not in query:
        build_id = snowball_current_build_id()
        if build_id:
            query['v'] = build_id
    if draft_ui_languages():
        query['locale_preview'] = '1'
    api_override = (os.getenv('SNOWBALL_API_URL') or '').strip().rstrip('/')
    if api_override:
        query['api'] = api_override
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))
