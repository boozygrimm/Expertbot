"""Сборка снежной страницы `snowball.html` из исходников `snowball_miniapp/`.

Страница — отдельный артефакт в корне репозитория (GitHub Pages отдаёт корень):
`https://boozygrimm.github.io/Expertbot/snowball.html`. Сборка RAID
(`miniapp_preview/`) про «Снежки» не знает, а Android Web-OTA её не трогает.

Сборка детерминированная и без обязательных зависимостей: если рядом есть
`esbuild` (`miniapp_preview/node_modules/.bin/esbuild` или в PATH), он сжимает
JS/CSS; без него скрипт сам убирает ESM-экспорт и лишние пробелы. Метка сборки
(`snowball-build`) — sha256 имён и байтов входных файлов из `SOURCES`; та же
формула проверяется в `check_build.py` и тестами.
"""
from __future__ import annotations

import hashlib
import re
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent

#: Все входы страницы. Новый файл-источник обязан попасть сюда, иначе его
#: правка не изменит метку сборки и страница останется «свежей».
SOURCES = (
    'build_snowball.py',
    'snowball.html',
    'snowball.css',
    'app.js',
)

TARGET = ROOT / 'snowball.html'
BUILD_META_RE = re.compile(r'<meta name="snowball-build" content="([0-9a-f]{8,16})">')

_EXPORT_RE = re.compile(r'\n(?:export\s*\{[^}]*\}\s*;?|export\s+default\s+[^;]*;)\s*$')


def _esbuild_bin() -> str | None:
    local = ROOT / 'miniapp_preview' / 'node_modules' / '.bin' / 'esbuild'
    if local.exists():
        return str(local)
    return shutil.which('esbuild') or None


def _strip_esm_exports(code: str) -> str:
    """Убрать из модуля `export { ... };` — в браузере он живёт как IIFE."""
    if not _EXPORT_RE.search(code):
        raise ValueError('app.js: не найден финальный export { ... } для удаления')
    stripped = _EXPORT_RE.sub('\n', code)
    if re.search(r'^\s*(?:import|export)\s', stripped, flags=re.MULTILINE):
        raise ValueError('app.js: в бандле остались import/export')
    return stripped


def _squeeze_js(code: str) -> str:
    """Страховочная минификация без esbuild: пробелы и пустые строки."""
    lines = [line.strip() for line in code.splitlines()]
    return '\n'.join(line for line in lines if line) + '\n'


def bundle_js() -> str:
    """JS-бандл страницы: модуль без экспорта, по возможности сжатый esbuild."""
    source = _strip_esm_exports((HERE / 'app.js').read_text(encoding='utf-8'))
    esbuild = _esbuild_bin()
    if esbuild:
        proc = subprocess.run(
            [esbuild, str(HERE / 'app.js'), '--bundle', '--format=iife',
             '--target=es2020', '--charset=utf8', '--minify-whitespace',
             '--minify-syntax'],
            cwd=str(ROOT), check=True, capture_output=True, text=True,
            encoding='utf-8',
        )
        return proc.stdout
    return _squeeze_js(source)


def minify_css(css: str) -> str:
    """CSS страницы: esbuild, если есть, иначе просто убрать лишние пробелы."""
    esbuild = _esbuild_bin()
    if esbuild:
        proc = subprocess.run(
            [esbuild, '--loader=css', '--charset=utf8', '--minify'],
            input=css, cwd=str(ROOT), check=True, capture_output=True,
            text=True, encoding='utf-8',
        )
        return proc.stdout
    squeezed = re.sub(r'/\*.*?\*/', '', css, flags=re.DOTALL)
    squeezed = re.sub(r'\s+', ' ', squeezed)
    squeezed = re.sub(r'\s*([{}:;,])\s*', r'\1', squeezed)
    return squeezed.strip() + '\n'


def expected_build_id(sources: tuple[str, ...] = SOURCES) -> str:
    digest = hashlib.sha256()
    for name in sources:
        source = HERE / name
        digest.update(name.encode('utf-8') + b'\0' + source.read_bytes() + b'\0')
    return digest.hexdigest()[:12]


def stamped_build_id(target: Path = TARGET) -> str:
    head = target.read_text(encoding='utf-8', errors='replace')[:2048]
    match = BUILD_META_RE.search(head)
    return match.group(1) if match else ''


def build() -> tuple[Path, str, int]:
    """Собрать `snowball.html` в корень; вернуть путь, метку и размер."""
    build_id = expected_build_id()
    template = (HERE / 'snowball.html').read_text(encoding='utf-8')
    css = minify_css((HERE / 'snowball.css').read_text(encoding='utf-8'))
    js = bundle_js()
    html = template.replace('__SNOWBALL_BUILD__', build_id)
    html = html.replace('/*__STYLE__*/', css)
    # `</` внутри JS-строки закрыл бы <script> раньше времени.
    html = html.replace('/*__SCRIPT__*/', js.replace('</', '<\\/'))
    for leftover in ('__SNOWBALL_BUILD__', '/*__STYLE__*/', '/*__SCRIPT__*/'):
        if leftover in html:
            raise ValueError(f'не заполнен плейсхолдер {leftover}')
    TARGET.write_text(html, encoding='utf-8')
    return TARGET, build_id, TARGET.stat().st_size


def main() -> int:
    target, build_id, size = build()
    print(f'Built {target} ({size} bytes, build {build_id})')
    return 0


if __name__ == '__main__':
    sys.exit(main())
