"""Trial-only telemetry. Never log request paths, headers, bodies or exception messages."""
from contextlib import closing, contextmanager
from contextvars import ContextVar
from datetime import datetime
import json
import socket
import sqlite3
import ssl
import time
from urllib.parse import urlsplit

import aiohttp

_run = ContextVar('newspaper_run', default=None)
_current = ContextVar('newspaper_request', default=None)
LIMIT = 256 * 1024
SNAPSHOT_LIMIT = 16 * 1024**2


@contextmanager
def capture(rows):
    token = _run.set(rows)
    try:
        yield
    finally:
        _run.reset(token)


def failure(exc):
    for _ in range(5):
        if isinstance(exc, (ssl.SSLError, aiohttp.ClientSSLError)):
            return 'tls'
        if isinstance(exc, socket.gaierror) or type(exc).__name__ == 'ClientConnectorDNSError':
            return 'dns'
        if isinstance(exc, TimeoutError):
            return 'timeout'
        if isinstance(exc, aiohttp.ClientConnectorError):
            exc = exc.os_error
        else:
            exc = exc.__cause__ or exc.__context__
        if not exc:
            break
    return 'failed'


@contextmanager
def request(kind, *, source=None, url=None):
    rows = _run.get()
    if rows is None or len(rows) >= 256:
        yield
        return
    row = dict(kind=kind, http=[], redirects=0)
    if source:
        row['source'] = source
    if url:
        row['host'] = urlsplit(url).hostname
    rows.append(row)
    token = _current.set(row)
    start = time.monotonic()
    try:
        yield
    except Exception as exc:
        row['error'] = failure(exc)
        if kind == 'feed':
            detail = {'перенаправление на другой хост': 'different_host', 'неподдерживаемое сжатие': 'compression',
                      'лента больше лимита': 'oversize', 'лента больше двух мегабайт': 'oversize', 'Небезопасный формат ленты': 'unsafe_xml',
                      'Не удалось прочитать ленту': 'invalid_xml', 'Неподдерживаемый формат ленты': 'feed_format',
                      'слишком много перенаправлений': 'redirect_limit'}.get(str(exc))
            if detail:
                row['detail'] = detail
        raise
    finally:
        row['ms'] = round((time.monotonic() - start) * 1000)
        _current.reset(token)


def response(status):
    row = _current.get()
    if row is not None:
        row['http'].append(status)
        row['redirects'] += int(status in (301, 302, 303, 307, 308))
        if status in (401, 402, 403, 429):
            row['access_hint'] = 'restricted_or_rate_limited'


def search_hit(url, refs, outcome):
    rows = _run.get()
    if rows is not None and len(rows) < 256:
        rows.append(dict(kind='search_hit', host=urlsplit(url).hostname,
                         related=[r[:12] for r in refs], outcome=outcome))


def inspect_body(data):
    row = _current.get()
    if row is None:
        return
    sample = data[:65536].lower()
    if any(marker in sample for marker in (b'cf-chl-', b'challenge-platform', b'<title>just a moment', b'g-recaptcha')):
        row['access_hint'] = 'possible_challenge'
    elif b'"isaccessibleforfree":false' in b''.join(sample.split()):
        row['access_hint'] = 'possible_paywall'


def report_for_panel(report, rows, collection, documents, events):
    # Explicit projection, not a copy of trial.json or provider responses.
    calls = [{k: c[k] for k in ('provider', 'stage', 'model', 'key_number', 'status', 'reason', 'reserved', 'elapsed_ms', 'finish_reason', 'thinking_tokens',
                                'prompt_tokens', 'completion_tokens', 'total_tokens') if k in c}
             for c in report['model_calls']]
    usage = {}
    for call in calls:
        stage = usage.setdefault(call['provider'] + '/' + call['stage'], dict(calls=0, known=0, tokens=0))
        stage['calls'] += 1
        if 'total_tokens' in call:
            stage['known'] += 1
            stage['tokens'] += call['total_tokens']
    details = {k: report[k] for k in ('started', 'result', 'stage', 'seconds', 'stage_seconds', 'document_audit_error', 'sources', 'shortlist', 'candidates',
                                      'prepare', 'preview', 'flags', 'skipped', 'search') if k in report}
    details['switches'] = {p: report[p]['switches'] for p in ('groq', 'gemini', 'openrouter') if p in report}
    details.update(network=rows, feeds=collection, documents=documents, events=events, calls=calls, usage=usage)
    return details


def summary(data):
    stamp = datetime.fromisoformat(data['started']).strftime('%d.%m.%Y %H:%M')
    sources = data.get('sources', {})
    preview = data.get('preview', {})
    states = {'preview': 'предпросмотр готов', 'collection_only': 'только сбор', 'failed': 'сбой',
              'no_verified_stories': 'нет проверенных заметок', 'no_candidates': 'нет кандидатов',
              'rate_limited': 'исчерпана квота', 'empty_collection': 'сбор пуст', 'interrupted': 'не завершён'}
    lines = ['📰 Диагностика · ' + stamp + ' НСК', states.get(data['result'], data['result']),
             f"Источники с материалами: {sources.get('with_items', '—')} / {sources.get('total', '—')}",
             f"Уникальных публикаций: {sources.get('unique', '—')}"]
    if 'leads' in sources:
        lines.append(f"Адресов из обсуждений и каналов: {sources['leads']} · Комментариев в досье: {preview.get('comments', 0)}")
    if 'shortlist' in data:
        lines.append(f"Отсеяно фильтрами: {data['shortlist'].get('filtered', 0)}")
    if 'candidates' in data:
        lines.append(f"Кандидатов: {sum(data['candidates'].values())}")
    if preview:
        lines.extend([f"Документов допущено: {preview['approved_documents']}",
                      f"Заметок в выпуске: {preview['stats'].get('included', 0)}"])
    labels = {'medical_evidence': 'Недостаточно медицинских доказательств',
              'insufficient_facts': 'Недостаточно фактов', 'unsupported_claim': 'Нет опоры для утверждения',
              'missing_documents': 'Не хватает документов', 'missing_primary': 'Нет первоисточника',
              'insufficient_corroboration': 'Нет независимого подтверждения', 'contradiction': 'Противоречия',
              'no_material_change': 'Без изменений', 'review_budget': 'Лимит проверки', 'no_review_route': 'Нет доступных моделей для написания', 'review_api_error': 'Сбой API при написании', 'review_failed': 'Сбой проверки'}
    for name, count in data.get('skipped', {}).items():
        lines.append(f'{labels.get(name, name)}: {count}')
    for stage, counts in data.get('usage', {}).items():
        tokens = str(counts['tokens']) if counts['known'] else 'нет данных'
        lines.append(f"{stage}: {tokens} токенов (учтено {counts['known']}/{counts['calls']})")
    if 'search' in data:
        lines.append(f"Поиск: Tavily {data['search']['tavily']} · Firecrawl {data['search']['firecrawl']}")
    lines.append('Бюджет: $0 · только бесплатные тарифы')
    return '\n'.join(lines)


@contextmanager
def publication_db(root, snapshot=None):
    if snapshot is None:
        uri = (root / 'editorial.db').resolve().as_uri() + '?mode=ro'
        with closing(sqlite3.connect(uri, uri=True)) as db:
            db.row_factory = sqlite3.Row
            db.execute('BEGIN')
            yield db
        return
    from news_prototype import editorial_store
    with editorial_store.open_store(':memory:') as db:
        for item in json.loads((snapshot / 'publications.json').read_text()):
            ref = editorial_store.record_publication(db, item, observed_at=datetime.fromisoformat(item['last_seen_at']))
            if ref != item['revision']:
                raise ValueError('Повреждён снимок публикации')
        yield db


def retain(root):
    """Three local dossiers; no credentials, model responses, database copy or arbitrary paths."""
    import os
    import shutil
    import tempfile
    folder = root / 'snapshots'
    folder.mkdir(mode=0o700, exist_ok=True)
    if folder.is_symlink():
        return 'unsafe_directory'
    paths = [root / name for name in ('selection.json', 'sources.json')]
    if not all(p.is_file() and not p.is_symlink() for p in paths):
        return 'no_dossier'
    if sum(p.stat().st_size for p in paths) > SNAPSHOT_LIMIT:
        return 'too_large'
    refs = json.loads(paths[1].read_text())
    with publication_db(root) as db:
        rows = [dict(row) for ref in refs for row in db.execute('''
            SELECT revision, url, published_at, title, summary, last_seen_at, source_id
            FROM publications JOIN publication_sources USING(revision) WHERE revision=?''', (ref,))]
    encoded = json.dumps(rows, ensure_ascii=False).encode()
    if sum(p.stat().st_size for p in paths) + len(encoded) > SNAPSHOT_LIMIT:
        return 'too_large'
    number = str(time.time_ns())
    with tempfile.TemporaryDirectory(dir=folder) as temp:
        with open(os.path.join(temp, 'publications.json'), 'wb') as output:
            output.write(encoded)
        for path in paths:
            shutil.copyfile(path, os.path.join(temp, path.name))
        os.rename(temp, folder / number)
    names = {'selection.json', 'sources.json', 'publications.json'}
    saved = [p for p in folder.iterdir() if p.name.isdecimal() and 16 <= len(p.name) <= 21
             and not p.is_symlink() and p.is_dir() and {f.name for f in p.iterdir()} == names]
    for old in sorted(saved, reverse=True)[3:]:
        for name in names:
            (old / name).unlink()
        old.rmdir()
    return number


def scout_summary(root):
    """Funnel by exact URL, not a claim that different links are different events."""
    def read(name, default):
        path = root / (name + '.json')
        return json.loads(path.read_text()) if path.exists() else default

    sources = read('collection', {}).get('sources', {})
    threads = read('leads', {})
    selected = {row['url'] for group in read('selection', []) for row in group['reports']}
    included = {url for event in read('evidence', {}).values() for url in event['sources'].values()}
    discussion = read('discussion', {})
    lines = ['Разведка · последний сбор', 'Получено / адресов в отборе / в выпуске']
    for key, row in sources.items():
        if not key.startswith(('trend_', 'watch_', 'reddit_', 'github:')) and key not in (
                'exploitex', 'ulta_games', 'github_new', 'hacker_news'):
            continue
        urls = {url for url, by in threads.items() if key in by}
        if row['error_type']:
            label = 'недоступен: ' + row['error_type']
        else:
            label = f"{row['received']} / {len(urls & selected)} / {len(urls & included)}"
        lines.append(f'{key}: {label}')
    status = discussion.get('status', {})
    lines.append(f"Обсуждений: {len(status)}, ошибок: {sum(isinstance(x, str) for x in status.values())}, "
                 f"комментариев в досье: {sum(map(len, discussion.get('comments', {}).values()))}")
    lines.append(f"Новых ссылок из обсуждений для проверки: {len(discussion.get('suggestions', []))}")
    return '\n'.join(lines)
