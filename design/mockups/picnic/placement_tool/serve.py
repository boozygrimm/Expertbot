#!/usr/bin/env python3
"""Отдать инструмент расстановки и сохранять расстановку в файл рядом.

Зачем: автосохранение в браузере живёт только по одному адресу и умирает вместе
с песочницей. Владелец однажды уже остался без расстановки: превью переехало на
другой адрес, и localStorage оказался пустым, а «скачать JSON» в iframe браузер
блокирует. Поэтому страница дополнительно кладёт расстановку на сервер:

    GET  /api/placement   -> saved_placement.json (или 404, если ещё не сохраняли)
    POST /api/placement   -> записать тело в saved_placement.json

Файл лежит рядом и попадает в репозиторий — расстановка переживает и перезапуск
песочницы, и смену браузера, и агент может выгрузить её в
assets/placements_default.js.

    python3 design/mockups/picnic/placement_tool/serve.py [--port 8000]

Обычный `python3 -m http.server` тоже работает: страница увидит 404 на
/api/placement и честно скажет, что копия только в браузере.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import tempfile
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
SAVE = HERE / 'saved_placement.json'
API = '/api/placement'
MAX_BYTES = 512 * 1024


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(HERE), **kwargs)

    def _json(self, code: int, payload: dict | None) -> None:
        body = b'' if payload is None else json.dumps(payload, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        if body:
            self.wfile.write(body)

    # Метка сборки: хеш от (имя, время, размер) всех файлов инструмента. Меняется от любой
    # правки, поэтому спрайты и скрипты никогда не залипают в кэше — без переименований.
    _stamp = ('', 0.0)

    @classmethod
    def build_stamp(cls) -> str:
        now = time.time()
        if now - cls._stamp[1] < 1.5 and cls._stamp[0]:
            return cls._stamp[0]
        h = hashlib.sha1()
        for p in sorted(HERE.rglob('*')):
            if p.is_dir() or p.name.startswith('.') or p.suffix == '.pyc':
                continue
            if p.name == 'saved_placement.json':      # расстановка меняется постоянно
                continue
            st = p.stat()
            h.update(f'{p.relative_to(HERE)}:{int(st.st_mtime)}:{st.st_size}'.encode())
        stamp = h.hexdigest()[:10]
        cls._stamp = (stamp, now)
        return stamp

    def send_page(self, name: str) -> None:
        try:
            body = (HERE / name).read_text(encoding='utf-8') \
                .replace('@@BUILD@@', self.build_stamp()) \
                .replace('@@TS@@', str(int(time.time() * 1000))).encode('utf-8')
        except OSError:
            self.send_error(404, 'нет такой страницы')
            return
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store, must-revalidate')
        self.end_headers()
        self.wfile.write(body)

    # Старое имя спрайта гамака: у кого-то в браузере ещё живёт старый app.js,
    # а прокси превью умеет кэшировать адрес вместе с ?v=. Переадресуем на новый файл.
    MOVED = {'/assets/hammock.webp': '/assets/hammock_poles.webp',
             '/assets/hammock.png': '/assets/hammock_poles.png'}

    def do_GET(self):  # noqa: N802 — имя задано http.server
        path = self.path.split('?')[0]
        if path in self.MOVED:
            self.send_response(302)
            self.send_header('Location', self.MOVED[path])
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        if path == '/api/build':
            self._json(200, {'stamp': self.build_stamp()})
            return
        if path == '/app.html':
            self.send_page('app.html')
            return
        if path == API:
            if not SAVE.exists():
                self._json(404, {'error': 'ещё не сохраняли'})
                return
            try:
                data = json.loads(SAVE.read_text(encoding='utf-8'))
            except (OSError, ValueError) as err:
                self._json(500, {'error': f'файл сохранения не читается: {err}'})
                return
            self._json(200, data)
            return
        super().do_GET()

    def do_HEAD(self):  # noqa: N802 — браузеры иногда проверяют наличие до GET
        path = self.path.split('?')[0]
        if path in self.MOVED:
            self.send_response(302)
            self.send_header('Location', self.MOVED[path])
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        super().do_HEAD()

    def do_POST(self):  # noqa: N802
        if self.path.split('?')[0] != API:
            self._json(404, {'error': 'нет такого адреса'})
            return
        try:
            length = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_BYTES:
            self._json(400, {'error': 'пустое или слишком большое тело'})
            return
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode('utf-8'))
        except (UnicodeDecodeError, ValueError) as err:
            self._json(400, {'error': f'это не JSON: {err}'})
            return
        items = data.get('items') if isinstance(data, dict) else data
        if not isinstance(items, list) or not items:
            self._json(400, {'error': 'нет items'})
            return
        payload = {'v': 2, 't': data.get('t') if isinstance(data, dict) else None, 'items': items}
        # Пишем через временный файл: оборванная запись не должна съесть прошлую копию.
        fd, tmp = tempfile.mkstemp(dir=str(HERE), prefix='.placement-', suffix='.json')
        try:
            with os.fdopen(fd, 'w', encoding='utf-8') as fh:
                json.dump(payload, fh, ensure_ascii=False, indent=1)
            os.chmod(tmp, 0o644)   # mkstemp делает 600 — файлу в репозитории это ни к чему
            os.replace(tmp, SAVE)
        except OSError as err:
            Path(tmp).unlink(missing_ok=True)
            self._json(500, {'error': f'не записалось: {err}'})
            return
        self._json(200, {'t': payload['t'], 'items': len(items), 'file': SAVE.name})

    def end_headers(self):
        """Кэш: страница и скрипты не должны залипать, спрайты с ?v= — можно навсегда.

        Владелец уже видел старый спрайт после правки: браузер держал старый index.html,
        тот просил app.js старой версии, а в нём был старый ?v= у картинки. Теперь HTML,
        JS и CSS переспрашиваются каждый раз, а /assets/ с версией в адресе — immutable.
        """
        path = (self.path or '').split('?')[0]
        if path != API:
            if path.startswith('/assets/'):
                if '?' in (self.path or ''):
                    self.send_header('Cache-Control', 'public, max-age=31536000, immutable')
                else:
                    self.send_header('Cache-Control', 'no-cache')
            else:
                self.send_header('Cache-Control', 'no-store, must-revalidate')
                self.send_header('Pragma', 'no-cache')
        super().end_headers()

    log_all = False               # --log-all: писать все запросы (диагностика кэша)

    def log_message(self, fmt, *args):  # без шума на каждый спрайт
        if self.log_all or API in (self.path or ''):
            super().log_message(fmt, *args)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--port', type=int, default=8000)
    ap.add_argument('--host', default='0.0.0.0')  # превью приходит извне песочницы
    ap.add_argument('--log-all', action='store_true', help='писать в лог все запросы (диагностика кэша)')
    args = ap.parse_args()
    Handler.log_all = args.log_all
    srv = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f'Инструмент расстановки: http://{args.host}:{args.port}/  (сохранение — {SAVE.name})')
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
