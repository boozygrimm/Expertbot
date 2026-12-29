"""Owner-configurable sources for the future general-news workflow.

This is storage/business logic only, not an authorization boundary or a panel.
Callers must authenticate the owner. No network request is made here.
"""
from __future__ import annotations

import hashlib
import re
from urllib.parse import urlencode, urlsplit
from news_prototype import article_fetch


def builtin_sources() -> list[dict]:
    # Imported lazily to avoid binding a mutable test registry at import time.
    from news_prototype import general_discovery
    channels = [{'id': key, 'kind': 'telegram', 'name': name, 'location': channel,
                 'topic_hint': topic, 'enabled': True, 'builtin': True}
                for key, (name, channel, topic) in general_discovery.CHANNELS.items()]
    feeds = [{'id': key, 'kind': 'rss', 'name': name, 'location': url,
              'topic_hint': topic, 'enabled': True, 'builtin': True}
             for key, (name, url, topic) in general_discovery.FEEDS.items()]
    return channels + feeds


def validate_source(kind: str, name: str, location: str, topic_hint: str = 'general', *, editorial=False) -> dict:
    if not isinstance(name, str) or not name.strip() or len(name.strip()) > 100 or any(ord(c) < 32 for c in name):
        raise ValueError('Нужно название источника до 100 символов')
    if not isinstance(topic_hint, str) or not re.fullmatch(r'[a-z0-9_-]{1,32}', topic_hint):
        raise ValueError('Неверная тема')
    if not isinstance(location, str):
        raise ValueError('Неверный адрес')
    if kind == 'telegram':
        # Accept a username or a public channel link, never a post or private invite.
        location = location.strip()
        if location.startswith('@'):
            location = location[1:]
        elif '://' in location:
            try:
                url = article_fetch.validate_url(location)
                parts = urlsplit(url)
            except article_fetch.ArticleError:
                raise ValueError('Неверная ссылка на канал') from None
            segments = parts.path.strip('/').split('/')
            if len(segments) == 2 and segments[0].lower() == 's':
                segments = segments[1:]
            if parts.hostname not in ('t.me', 'www.t.me', 'telegram.me', 'www.telegram.me') or len(segments) != 1 or parts.query:
                raise ValueError('Нужна ссылка на публичный канал')
            location = segments[0]
        if not re.fullmatch(r'[A-Za-z0-9_]{4,32}', location) or (not editorial and location.casefold() == 'senseidurova'):
            raise ValueError('Неверный канал или отдельный Crypto Sensei')
        location = location.lower()
    elif kind == 'rss':
        try:
            location = article_fetch.validate_url(location.strip())
        except article_fetch.ArticleError:
            raise ValueError('Нужна публичная HTTPS RSS-лента') from None
        # A Telegram page is not an RSS feed and must not bypass channel rules.
        if urlsplit(location).hostname in ('t.me', 'www.t.me', 'telegram.me', 'www.telegram.me'):
            raise ValueError('Добавьте Telegram как канал')
    else:
        raise ValueError('Нужен Telegram-канал или RSS-лента')
    return {'kind': kind, 'name': name.strip(), 'location': location, 'topic_hint': topic_hint}


def identity(source: dict) -> str:
    location = source['location'].casefold() if source['kind'] == 'telegram' else source['location']
    return source['kind'] + ':' + location


async def list_sources(db, *, include_removed: bool = False) -> list[dict]:
    overrides = await db.news_general_sources.find({}).to_list(length=1000)
    by_id = {row['_id']: row for row in overrides}
    # If a newly introduced built-in was already added manually, keep the
    # owner's existing custom entry (including disabled state) authoritative.
    custom_identities = set()
    for row in overrides:
        if not str(row.get('_id', '')).startswith('custom:'):
            continue
        try:
            custom_identities.add(identity(validate_source(row['kind'], row['name'], row['location'], row['topic_hint'])))
        except (KeyError, ValueError, TypeError):
            continue
    sources = []
    for builtin in builtin_sources():
        if identity(builtin) in custom_identities:
            continue
        state = by_id.get('builtin:' + builtin['id'], {})
        builtin['enabled'] = state.get('enabled') is not False
        from news_prototype import general_editorial
        if isinstance(state.get('topic_hint'), str) and state['topic_hint'] in general_editorial.LABELS:
            builtin['topic_hint'] = state['topic_hint']
        sources.append(builtin)
    for row in overrides:
        if not str(row.get('_id', '')).startswith('custom:'):
            continue
        try:
            validated = validate_source(row['kind'], row['name'], row['location'], row['topic_hint'])
        except (KeyError, ValueError, TypeError):
            continue  # Corrupt or unsafe records never reach the fetcher.
        validated.update(id=row['_id'], enabled=row.get('enabled') is True, builtin=False)
        sources.append(validated)
    return sources if include_removed else [source for source in sources if source['enabled']]


async def add_source(db, kind: str, name: str, location: str, topic_hint: str = 'general') -> str:
    source = validate_source(kind, name, location, topic_hint)
    key = 'custom:' + hashlib.sha256(identity(source).encode()).hexdigest()
    existing = await db.news_general_sources.find_one({'_id': key})
    if existing:
        await db.news_general_sources.update_one({'_id': key}, {'$set': {**source, 'enabled': True}})
        return key
    for builtin in builtin_sources():
        if identity(builtin) == identity(source):
            # Re-add a removed built-in, keeping its original name and topic.
            await db.news_general_sources.update_one({'_id': 'builtin:' + builtin['id']},
                                                       {'$set': {'enabled': True}}, upsert=True)
            return builtin['id']
    await db.news_general_sources.update_one({'_id': key},
        {'$set': {**source, 'enabled': True}}, upsert=True)
    return key


async def remove_source(db, source_id: str) -> bool:
    """Disable future collection; do not alter existing candidates or drafts."""
    if not isinstance(source_id, str):
        raise ValueError('Неверный источник')
    for builtin in builtin_sources():
        if builtin['id'] == source_id:
            await db.news_general_sources.update_one({'_id': 'builtin:' + source_id},
                                                       {'$set': {'enabled': False}}, upsert=True)
            return True
    if not re.fullmatch(r'custom:[0-9a-f]{64}', source_id):
        return False
    result = await db.news_general_sources.update_one({'_id': source_id}, {'$set': {'enabled': False}})
    return bool(result.matched_count)


async def set_source_topic(db, source_id: str, topic: str) -> bool:
    """Set a provisional category for the source and its collected records."""
    from news_prototype import general_editorial
    if topic not in general_editorial.LABELS:
        raise ValueError('Неверная категория')
    sources = await list_sources(db, include_removed=True)
    source = next((s for s in sources if s['id'] == source_id), None)
    if not source:
        return False
    key = 'builtin:' + source_id if source['builtin'] else source_id
    await db.news_general_sources.update_one({'_id': key}, {'$set': {'topic_hint': topic}}, upsert=source['builtin'])
    await db.news_general_candidates.update_many({'source_id': source_id}, {'$set': {'topic_hint': topic}})
    return True


GITHUB_SEARCH = 'https://api.github.com/search/repositories'


def valid_repository(repo):
    return (isinstance(repo, str) and re.fullmatch(r'[\w-]{1,39}/[\w.-]{1,100}', repo, re.ASCII)
            and not repo.endswith(('/.', '/..')))


# Newspaper only; the legacy owner registry and archived issues remain intact.
DISABLED_EDITORIAL_CHANNELS = frozenset({'igromania'})


def disabled_editorial_post(url):
    parsed = urlsplit(url)
    channel = parsed.path.strip('/').casefold().removeprefix('s/').split('/')[0]
    return parsed.hostname in ('t.me', 'www.t.me', 'telegram.me') and channel in DISABLED_EDITORIAL_CHANNELS


def editorial_sources(*, sources=None, google_queries=(), github_repos=(), github_new=True, hacker_news=True,
                      sensei=True) -> list[dict]:
    """Compile the collector registry from an owner snapshot plus explicit subscriptions.

    Pass list_sources(include_removed=True) as sources when exporting old settings.
    Disabled entries veto generated subscriptions to the same address.
    """
    entries = list(builtin_sources() if sources is None else sources)
    if sensei:
        entries.append(dict(id='sensei', kind='telegram', name='Crypto Sensei', location='SenseiDurova'))
    if hacker_news:
        entries.append(dict(id='hacker_news', kind='rss', name='Hacker News',
                            location='https://news.ycombinator.com/rss', topic_hint='technology'))
    for query in google_queries:
        hint = 'general'
        if isinstance(query, dict):
            hint = query.get('topic')
            if hint not in ('science', 'technology', 'github', 'games', 'humor'):
                raise ValueError('Неизвестная рубрика поиска')
            query = query.get('query')
        if not isinstance(query, str) or not query.strip() or len(query) > 80:
            raise ValueError('Неверный запрос Google News')
        query = ' '.join(query.split())
        params = urlencode({'q': query, 'hl': 'ru', 'gl': 'RU', 'ceid': 'RU:ru'})
        entries.append(dict(id='google:' + hashlib.sha256(query.encode()).hexdigest(), kind='rss',
                            name='Google News: ' + query, topic_hint=hint, location='https://news.google.com/rss/search?' + params))
    for repo in github_repos:
        if not valid_repository(repo):
            raise ValueError('Нужен проект GitHub в формате owner/repo')
        repo = repo.lower()
        entries.append(dict(id='github:' + hashlib.sha256(repo.encode()).hexdigest(), kind='rss',
                            name=('GitHub: ' + repo)[:100], location=f'https://github.com/{repo}/releases.atom',
                            topic_hint='github'))
    registry, disabled, ids = {}, set(), {}
    for row in entries:
        valid = validate_source(row['kind'], row['name'], row['location'], row.get('topic_hint', 'general'), editorial=True)
        if valid['kind'] == 'telegram' and valid['location'].casefold() in DISABLED_EDITORIAL_CHANNELS:
            continue
        key = identity(valid)
        if row.get('enabled', True) is not True:
            disabled.add(key)
            continue
        source_id = row['id']
        if not isinstance(source_id, str) or not re.fullmatch(r'[A-Za-z0-9_.:-]{1,128}', source_id):
            raise ValueError('Неверный идентификатор источника')
        if ids.setdefault(source_id, key) != key:
            raise ValueError('Один идентификатор у разных источников')
        registry.setdefault(key, valid | {'id': source_id, 'enabled': True})
    if github_new and 'rss:' + GITHUB_SEARCH not in disabled:
        if 'github_new' in ids:
            raise ValueError('Идентификатор github_new зарезервирован')
        registry['rss:' + GITHUB_SEARCH] = dict(id='github_new', kind='github', location=GITHUB_SEARCH,
                                                name='Новые проекты GitHub', topic_hint='github', enabled=True)
    return [row for key, row in registry.items() if key not in disabled]
