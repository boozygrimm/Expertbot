"""Authenticated owner bridge and atomic JSON exchange for the standalone edition."""
import hmac
import json
import os
import re
import tempfile
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit

import aiohttp
from aiohttp import web
from news_prototype import editorial_channel, editorial_preview, editorial_diagnostics as diagnostics

MAX_PACKET = 512 * 1024


def write_json(path, data):
    """Replace the previous completed artifact only after a successful write."""
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
        temp = Path(out.name)
        try:
            out.write(json.dumps(data, ensure_ascii=False).encode())
            out.flush()
            os.fsync(out.fileno())
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)


def packet(owner, day, slot, messages):
    if type(owner) is not int or owner <= 0 or type(day) is not date or slot not in ('morning', 'evening'):
        raise ValueError('Неверный выпуск')
    if (not isinstance(messages, list) or not 1 <= len(messages) <= 20 or
            not all(isinstance(m, str) and m.startswith('ПРЕДПРОСМОТР · ') and
                    len(m.encode('utf-16-le')) <= 8192 for m in messages)):
        raise ValueError('Неверный предпросмотр')
    return dict(owner=owner, day=day.isoformat(), slot=slot, messages=messages)


def _validate_packet(data, owner, day, slot):
    if not isinstance(data, dict) or data != packet(owner, day, slot, data.get('messages')):
        raise ValueError('Чужой или устаревший выпуск')
    return data


def _auth(secret):
    if not isinstance(secret, str) or not re.fullmatch(r'[a-fA-F0-9]{64}', secret):
        raise ValueError('Нужен отдельный случайный ключ редакции в hex')
    return 'Bearer ' + secret


def read_tone(root):
    try:
        tone = json.loads((root / 'tone.json').read_text())
    except FileNotFoundError:
        return '1'
    editorial_preview.writing_style(tone)
    return tone


def preview_app(path, owner, secret, *, tone_secret=None):
    """Serve a fixed artifact and optionally bounded preferences. No job submission, file paths or network actions."""
    expected = _auth(secret).encode()
    async def read(request):
        if not hmac.compare_digest(request.headers.get('Authorization', '').encode(), expected):
            raise web.HTTPUnauthorized()
        try:
            day = date.fromisoformat(request.match_info['day'])
            with path.open('rb') as stream:
                raw = stream.read(MAX_PACKET + 1)
            if len(raw) > MAX_PACKET:
                raise ValueError
            result = _validate_packet(json.loads(raw), owner, day, request.match_info['slot'])
        except (OSError, ValueError, TypeError):
            raise web.HTTPNotFound() from None
        return web.json_response(result, headers={'Cache-Control': 'no-store'})
    async def diagnostic_report(request):
        if not hmac.compare_digest(request.headers.get('Authorization', '').encode(), expected):
            raise web.HTTPUnauthorized()
        try:
            with path.with_name('diagnostics.json').open('rb') as stream:
                raw = stream.read(diagnostics.LIMIT + 1)
            if len(raw) > diagnostics.LIMIT:
                raise ValueError
            diagnostics.summary(json.loads(raw))
        except (OSError, ValueError, KeyError, AttributeError, TypeError):
            raise web.HTTPNotFound() from None
        return web.Response(body=raw, content_type='application/json', headers={'Cache-Control': 'no-store'})

    async def queue_report(request):
        if not hmac.compare_digest(request.headers.get('Authorization', '').encode(), expected):
            raise web.HTTPUnauthorized()
        from news_prototype.editorial_cycle import queue_summary
        return web.json_response(queue_summary(path.parent), headers={'Cache-Control': 'no-store'})

    app = web.Application()
    app.router.add_get('/queue', queue_report, allow_head=False)
    app.router.add_get('/diagnostics', diagnostic_report, allow_head=False)
    app.router.add_get('/preview/{day}/{slot}', read, allow_head=False)
    if tone_secret is not None:
        token = _auth(tone_secret).encode()
        if token == expected:
            raise ValueError('Для настройки нужен отдельный ключ')

        async def preference(request):
            if not hmac.compare_digest(request.headers.get('Authorization', '').encode(), token):
                raise web.HTTPUnauthorized()
            if request.method == 'PUT':
                level = request.match_info['level']
                if level not in editorial_preview.TONES:
                    raise web.HTTPBadRequest()
                write_json(path.parent / 'tone.json', level)
            return web.Response(text=read_tone(path.parent), headers={'Cache-Control': 'no-store'})

        async def channel_preferences(request):
            if not hmac.compare_digest(request.headers.get('Authorization', '').encode(), token):
                raise web.HTTPUnauthorized()
            try:
                cfg = editorial_channel.settings(path.parent)
                if request.method == 'PUT':
                    field, value = request.match_info['field'], request.match_info['value']
                    if field not in editorial_channel.DEFAULTS:
                        raise ValueError
                    cfg[field] = value if field == 'images' else int(value)
                    cfg = editorial_channel.validated(cfg)
                    if cfg['spacing'] < 30:
                        raise ValueError
                    write_json(path.parent / 'channel.json', cfg)
            except (ValueError, TypeError):
                raise web.HTTPBadRequest() from None
            return web.json_response(cfg, headers={'Cache-Control': 'no-store'})

        app.router.add_get('/paper', channel_preferences, allow_head=False)
        app.router.add_put('/paper/{field}/{value}', channel_preferences)
        app.router.add_get('/tone', preference, allow_head=False)
        app.router.add_put('/tone/{level}', preference)
    return app


def _validate_host(base_url):
    parsed = urlsplit(base_url)
    if (parsed.scheme != 'https' or not parsed.hostname or parsed.username is not None
            or parsed.path not in ('', '/') or parsed.query or parsed.fragment):
        raise ValueError('Нужен HTTPS-адрес редакции')


async def panel_diagnostics():
    base = os.getenv('NEWS_EDITORIAL_URL', '')
    _validate_host(base)
    headers = {'Authorization': _auth(os.getenv('NEWS_EDITORIAL_READ_KEY'))}
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=10), trust_env=False) as session:
        async with session.get(base.rstrip('/') + '/diagnostics', headers=headers, allow_redirects=False) as response:
            if response.status != 200:
                raise ValueError('Нет отчёта')
            raw = bytearray()
            async for chunk in response.content.iter_chunked(8192):
                raw.extend(chunk)
                if len(raw) > diagnostics.LIMIT:
                    raise ValueError('Слишком большой отчёт')
            return json.loads(raw)


async def panel_paper(field=None, value=None):
    base = os.getenv('NEWS_EDITORIAL_URL', '')
    _validate_host(base)
    url = base.rstrip('/') + '/paper'
    if field is not None:
        if field not in editorial_channel.DEFAULTS or not re.fullmatch('[a-z0-9]{1,10}', str(value)):
            raise ValueError('Неверная настройка')
        url += f'/{field}/{value}'
    headers = {'Authorization': _auth(os.getenv('NEWS_TONE_KEY'))}
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=8), trust_env=False) as session:
        async with session.request('PUT' if field else 'GET', url, headers=headers, allow_redirects=False) as response:
            if response.status != 200:
                raise ValueError('Настройки не подтверждены')
            raw = bytearray()
            async for chunk in response.content.iter_chunked(2048):
                raw.extend(chunk)
                if len(raw) > 4096:
                    raise ValueError('Слишком большой ответ')
            cfg = json.loads(raw)
            if set(cfg) != set(editorial_channel.DEFAULTS) or (field and str(cfg[field]) != str(value)):
                raise ValueError('Неполный ответ')
            return editorial_channel.validated(cfg)


async def panel_tone(level=None):
    base = os.getenv('NEWS_EDITORIAL_URL', '')
    _validate_host(base)
    if level is not None and level not in editorial_preview.TONES:
        raise ValueError('Неверный уровень')
    url = base.rstrip('/') + '/tone' + (('/' + level) if level else '')
    headers = {'Authorization': _auth(os.getenv('NEWS_TONE_KEY'))}
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=8), trust_env=False) as session:
        async with session.request('PUT' if level else 'GET', url, headers=headers, allow_redirects=False) as response:
            if response.status != 200:
                raise ValueError('Редакция не ответила')
            value = (await response.content.readexactly(1)).decode()
            if await response.content.read(1) or value not in editorial_preview.TONES or (level and level != value):
                raise ValueError('Нет подтверждения настройки')
            return value


async def read_preview(base_url, secret, owner, day, slot):
    """Render side. One authenticated GET, no redirects, retries or dispatch."""
    _validate_host(base_url)
    if type(day) is not date or slot not in ('morning', 'evening'):
        raise ValueError('Неверный выпуск')
    url = f'{base_url.rstrip("/")}/preview/{day.isoformat()}/{slot}'
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=60), trust_env=False) as session:
        async with session.get(url, headers={'Authorization': _auth(secret)}, allow_redirects=False) as response:
            response.raise_for_status()
            if response.status != 200:
                raise ValueError('Нет предпросмотра')
            raw = bytearray()
            async for chunk in response.content.iter_chunked(8192):
                raw.extend(chunk)
                if len(raw) > MAX_PACKET:
                    raise ValueError('Слишком большой ответ')
            return _validate_packet(json.loads(raw), owner, day, slot)


def enable_story(app, root, secret, other_keys):
    """Optional write capability separate from preview and preference credentials."""
    import asyncio
    from news_prototype import article_fetch
    token = _auth(secret).encode()
    if secret in other_keys:
        raise ValueError('Нужен отдельный ключ ручного выпуска')
    busy = asyncio.Lock()

    async def draft(request):
        if not hmac.compare_digest(request.headers.get('Authorization', '').encode(), token):
            raise web.HTTPUnauthorized()
        if busy.locked():
            raise web.HTTPConflict()
        try:
            params = await request.json()
            topic = params['topic']
            url = article_fetch.validate_url(params['url'])
            if topic not in editorial_preview.SECTIONS:
                raise ValueError
        except (article_fetch.ArticleError, KeyError, TypeError, ValueError):
            raise web.HTTPBadRequest() from None
        async with busy:
            # Invoke only the pinned draft action; no shell or delivery arguments.
            import sys
            child = await asyncio.create_subprocess_exec(sys.executable, '-m', 'news_prototype.editorial_manual',
                str(root), topic, url, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
                env={**os.environ, 'NEWS_STORY_LOCK': '1'})
            try:
                body, _ = await asyncio.wait_for(child.communicate(), 480)
            finally:
                if child.returncode is None:
                    child.kill()
                    await child.wait()
            if child.returncode or not body or len(body) > 24000:
                raise web.HTTPUnprocessableEntity()
            return web.json_response({'story':body.decode().strip()}, headers={'Cache-Control':'no-store'})
    app.router.add_post('/story', draft)


async def panel_story(topic, url):
    base = os.getenv('NEWS_EDITORIAL_URL', '')
    _validate_host(base)
    headers = {'Authorization': _auth(os.getenv('NEWS_STORY_KEY'))}
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=500), trust_env=False) as session:
        async with session.post(base.rstrip('/')+'/story', headers=headers, json=dict(topic=topic, url=url),
                                allow_redirects=False) as response:
            if response.status != 200:
                raise ValueError('Черновик не получен')
            return (await response.json())['story']


async def panel_queue():
    base = os.getenv('NEWS_EDITORIAL_URL', '')
    _validate_host(base)
    headers = {'Authorization': _auth(os.getenv('NEWS_EDITORIAL_READ_KEY'))}
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=8), trust_env=False) as session:
        async with session.get(base.rstrip('/')+'/queue', headers=headers, allow_redirects=False) as response:
            if response.status != 200:
                raise ValueError('Нет ответа очереди')
            return (await response.json())['text'][:3500]
