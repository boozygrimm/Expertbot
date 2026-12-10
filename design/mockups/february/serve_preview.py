#!/usr/bin/env python3
"""Serve the February showcase mockup (design/mockups/february) for review.

Static file server for the handoff page: `/` maps to `scene.html`.
Specification comes from design/mockups/february/HANDOFF.md — backlog 256,
HTTP/1.1 keep-alive, Cache-Control (`no-cache` for html, `max-age=3600` for
assets), `/healthz` endpoint. Sandbox-only helper: not part of the app, the
build, or Android OTA; it serves files read-only.

Run: PORT=8770 python3 design/seasonal_holidays/serve_preview.py
"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit
import os

DOCROOT = Path(__file__).resolve().parent
PORT = int(os.environ.get('PORT', '8770'))

MIME = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.webp': 'image/webp',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.gif': 'image/gif',
    '.opus': 'audio/ogg',
    '.md': 'text/markdown; charset=utf-8',
}
NO_CACHE_SUFFIXES = {'.html', '.md'}


class FebruaryPreviewHandler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'          # keep-alive, as the handoff requires
    server_version = 'february-serve-preview/1.0'
    request_queue_size = 256               # backlog 256

    def do_GET(self):
        self._serve(head=False)

    def do_HEAD(self):
        self._serve(head=True)

    def _serve(self, head: bool) -> None:
        path = unquote(urlsplit(self.path).path)
        if path == '/healthz':
            return self._send(b'ok\n', 'text/plain; charset=utf-8', head, cache=None)
        rel = 'scene.html' if path in ('/', '') else path.lstrip('/')
        target = (DOCROOT / rel).resolve()
        if not target.is_relative_to(DOCROOT) or not target.is_file():
            return self._send(b'404 not found\n', 'text/plain; charset=utf-8', head,
                              status=404, cache=None)
        try:
            data = target.read_bytes()
        except OSError:
            return self._send(b'500 read error\n', 'text/plain; charset=utf-8', head,
                              status=500, cache=None)
        suffix = target.suffix.lower()
        mime = MIME.get(suffix, 'application/octet-stream')
        cache = 'no-cache' if suffix in NO_CACHE_SUFFIXES else 'max-age=3600'
        self._send(data, mime, head, cache=cache)

    def _send(self, data: bytes, mime: str, head: bool,
              status: int = 200, cache: str | None = 'no-cache') -> None:
        try:
            self.send_response(status)
            self.send_header('Content-Type', mime)
            self.send_header('Content-Length', str(len(data)))
            if cache:
                self.send_header('Cache-Control', cache)
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.end_headers()
            if not head:
                self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass  # the phone closed the socket mid-response

    def log_message(self, fmt: str, *args) -> None:
        print(f'[serve_preview] {self.address_string()} {fmt % args}', flush=True)


def main() -> None:
    server = ThreadingHTTPServer(('0.0.0.0', PORT), FebruaryPreviewHandler)
    print(f'February showcase preview listening on 0.0.0.0:{PORT} '
          f'-> {DOCROOT}', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
