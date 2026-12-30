"""Unscheduled general-news discovery. No editor, renderer or Telegram sends.

Only the new editorial registry includes Crypto Sensei by default. Source categories are provisional hints, not classifications of individual
stories; the auto queue applies additional approximate headline rules. External material is untrusted.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import json
import logging
from urllib.parse import urlencode, urlsplit

from news_prototype import editorial_diagnostics as diagnostics
import aiohttp
from news_prototype import article_fetch, news_sources, owner_discovery

logger = logging.getLogger(__name__)

# (display name, channel username, provisional topic). Candidates, not an
# assertion that a source is reachable or that every post belongs to its topic.
CHANNELS = {
    'nplusone': ('N + 1', 'nplusone', 'science'),
    'ras': ('РАН', 'rasofficial', 'science'),
    'space': ('Pro Космос', 'prokosmosru', 'space'),
    'archeocode': ('АрхеоКод', 'archeocode', 'history'),
    'igromania': ('Игромания', 'igromania', 'games'),
    '3dnews': ('3DNews', 'ru3dnews', 'technology'),
    'kinopoisk': ('Кинопоиск', 'kinopoisk', 'culture'),
    'afisha': ('Афиша Daily', 'afishadaily', 'culture'),
    'kommersant': ('Коммерсантъ', 'kommersant', 'general'),
    'tass': ('ТАСС', 'tass_agency', 'general'),
    'doctor': ('Доктор', 'doctv_official', 'health'),
    # Topic-focused additions; availability and editorial suitability must be
    # monitored on the bot server, not assumed from the registry.
    'habr_news': ('Хабр Новости', 'habr_com_news', 'technology'),
    'rozetked': ('Rozetked', 'rozetked', 'technology'),
    'd_code': ('Код.ру', 'kod_ru', 'internet'),
    'stopgame': ('StopGame', 'stopgamenews', 'games'),
    'nakedscience': ('Naked Science', 'nsmag', 'science'),
    'rgo': ('РГО', 'rgo1845', 'nature'),
    'mospriroda': ('Природа Москвы', 'mospriroda', 'animals'),
    'vetlife': ('Ветеринария и жизнь', 'vizhuvizh', 'animals'),
}
FEEDS = {
    'openai': (*news_sources.FEEDS['openai'], 'technology'),
    'deepmind': (*news_sources.FEEDS['deepmind'], 'technology'),
    'huggingface': (*news_sources.FEEDS['huggingface'], 'technology'),
    'cointelegraph': (*news_sources.FEEDS['cointelegraph'], 'crypto'),
    'decrypt': (*news_sources.FEEDS['decrypt'], 'crypto'),
    'nasa': ('NASA', 'https://www.nasa.gov/news-release/feed/', 'space'),
    'sciencedaily': ('ScienceDaily', 'https://www.sciencedaily.com/rss/all.xml', 'science'),
    'nature': ('Nature', 'https://feeds.nature.com/nature/rss/current', 'science'),
    'quanta': ('Quanta Magazine', 'https://www.quantamagazine.org/feed/', 'science'),
    # International editorial sources across regions and topics, not a claim of
    # uptime, complete texts, independent verification, or permission for media.
    'verge': ('The Verge', 'https://www.theverge.com/rss/index.xml', 'internet'),
    'techcrunch': ('TechCrunch', 'https://techcrunch.com/feed/', 'technology'),
    'wired': ('WIRED', 'https://www.wired.com/feed/rss', 'technology'),
    'engadget': ('Engadget', 'https://www.engadget.com/rss.xml', 'technology'),
    'techcabal': ('TechCabal', 'https://techcabal.com/feed/', 'technology'),
    'inc42': ('Inc42', 'https://inc42.com/feed/', 'technology'),
    'science_japan': ('Science Japan', 'https://sj.jst.go.jp/feed/rss.xml', 'science'),
    'scmp_tech': ('South China Morning Post: технологии', 'https://www.scmp.com/rss/36/feed', 'technology'),
    'pcgamer': ('PC Gamer', 'https://www.pcgamer.com/feeds.xml', 'games'),
    'polygon': ('Polygon: игры', 'https://www.polygon.com/rss/gaming/index.xml', 'games'),
    'guardian_animals': ('The Guardian: животные', 'https://www.theguardian.com/world/animals/rss', 'animals'),
    'mongabay': ('Mongabay', 'https://news.mongabay.com/feed/', 'nature'),
    'space_com': ('Space.com', 'https://www.space.com/feeds.xml', 'space'),
    'variety_film': ('Variety: кино', 'https://variety.com/v/film/feed/', 'cinema'),
    'billboard_music': ('Billboard: музыка', 'https://www.billboard.com/c/music/feed/', 'culture'),
    'positive_news': ('Positive News', 'https://www.positive.news/feed/', 'general'),
}
PARSE_FEEDS = {key: (name, url) for key, (name, url, _) in FEEDS.items()}
SOURCE_IDS = frozenset(CHANNELS) | frozenset(FEEDS)
SOURCE_TIMEOUT = 12  # Overall per-source cap, including redirects and parsing.
SOURCE_CONCURRENCY = 8
PER_HOST_CONCURRENCY = 4


def _new_projects(data, since, now):
    from news_prototype.general_sources import valid_repository
    response = json.loads(data)
    if not isinstance(response, dict) or not isinstance(response.get('items'), list):
        raise ValueError('Нет списка проектов GitHub')
    items = []
    for repo in response['items'][:30]:
        if not isinstance(repo, dict) or not valid_repository(repo.get('full_name')):
            continue
        if any(repo.get(key) is not False for key in ('fork', 'private', 'archived', 'disabled')):
            continue
        created = repo.get('created_at')
        date = news_sources.parse_date(created) if isinstance(created, str) else None
        description = repo.get('description')
        if not date or not since <= date <= now or not isinstance(description, str) or not description.strip():
            continue
        name = repo['full_name']
        # Star counts change on every poll. They order discovery, never identify a revision.
        items.append(dict(source='GitHub', title=name, url='https://github.com/' + name.lower(),
                          published_at=date.isoformat(), summary=' '.join(description.split())[:1200]))
    return items


async def collect(*, now: datetime | None = None, fetch=None, sources=None, cycle=None) -> tuple[list[dict], list[str]]:
    """Collect bounded public pages. A failing source doesn't hide the others.

    `fetch` is a test seam with signature (session, url); the default validates
    DNS, HTTPS and same-host redirects using owner_discovery._fetch. The 24-hour
    window and available page contents cannot fill gaps during long outages.
    """
    from news_prototype import general_sources
    sources = general_sources.builtin_sources() if sources is None else sources
    # Revalidate every record at the network boundary, including persisted ones.
    records = []
    for source in sources:
        if source.get('enabled') is not True:
            continue
        valid = general_sources.validate_source(source['kind'], source['name'], source['location'], source['topic_hint'])
        records.append(valid | {'id': source['id']})
    return await _collect_records(records, now=now, fetch=fetch, cycle=cycle)


async def _collect_records(records, *, now, fetch=None, cycle=None, concurrency=None, errors=None, scout=None):
    """Only validated registry entries or the fixed legacy source list."""
    now = now or datetime.now(timezone.utc)
    if now.tzinfo is None or now.utcoffset() is None:
        raise ValueError('Нужно время с часовым поясом')
    now = now.astimezone(timezone.utc)
    since = now - timedelta(days=1)
    # A scheduled cycle reads the fixed list first. Reuse only parsed results,
    # never source labels, topic settings or the previous cycle's data.
    from news_prototype.general_sources import identity
    registry = {identity(record): record for record in records}
    by_address = {} if cycle is None else cycle
    pending = {key: record for key, record in registry.items() if key not in by_address}
    concurrency = min(concurrency or SOURCE_CONCURRENCY, SOURCE_CONCURRENCY)
    resolver = article_fetch.PublicResolver()
    connector = aiohttp.TCPConnector(resolver=resolver, use_dns_cache=False,
                                     limit=concurrency, limit_per_host=PER_HOST_CONCURRENCY)
    semaphore = asyncio.Semaphore(concurrency)
    host_semaphores = {
        host: asyncio.Semaphore(PER_HOST_CONCURRENCY)
        for host in {('t.me' if source['kind'] == 'telegram' else urlsplit(source['location']).hostname)
                     for source in records}
    }
    get = fetch or owner_discovery._fetch
    try:
        async with aiohttp.ClientSession(connector=connector, timeout=aiohttp.ClientTimeout(total=15, connect=7, sock_read=8),
                trust_env=False, auto_decompress=False, cookie_jar=aiohttp.DummyCookieJar(),
                headers={'User-Agent': 'Expertbot-NewsTrial/1.0', 'Accept-Encoding': 'identity'}) as session:
            async def read_source(source):
                source_id, name = source['id'], source['name']
                location = source['location']
                if scout is not None:
                    rows = await scout.read(source, lambda url: get(session, url), since, now)
                    if rows is not None:
                        return owner_discovery._clean_feed(rows, now)
                if source['kind'] == 'github':
                    start = since.strftime('%Y-%m-%dT%H:%M:%SZ')
                    params = urlencode({'q': f'created:>={start} fork:false archived:false is:public',
                                        'sort': 'stars', 'order': 'desc', 'per_page': 30})
                    items = _new_projects(await get(session, location + '?' + params), since, now)
                elif source['kind'] == 'telegram':
                    data = await get(session, 'https://t.me/s/' + location)
                    items = owner_discovery.parse_channel(data, since=since, now=now, channel=location, source=name)
                else:
                    data = await get(session, location)
                    items = news_sources.parse_feed(data, source_id, since=since, now=now,
                        max_items=5000, feeds={source_id: (name, location)})
                cleaned = owner_discovery._clean_feed(items, now)
                return cleaned

            async def one(source):
                host = 't.me' if source['kind'] == 'telegram' else urlsplit(source['location']).hostname
                # Do not occupy a global slot while waiting for the per-host
                # limit: slow Telegram requests must not starve unrelated RSS.
                async with host_semaphores[host]:
                    async with semaphore:
                        with diagnostics.request('feed', source=source['id']):
                            return await asyncio.wait_for(read_source(source), timeout=SOURCE_TIMEOUT)
            results = await asyncio.gather(*(one(source) for source in pending.values()), return_exceptions=True)
    finally:
        await resolver.close()
    combined, failed = [], []
    by_address.update(zip(pending, results))
    for source in records:
        result = by_address[identity(source)]
        source_id = source['id']
        if isinstance(result, BaseException):
            reason = type(result).__name__
            logger.warning('Источник %s недоступен: %s', source_id, reason)
            if errors is not None:
                errors[source_id] = reason
            failed.append(source_id)
        else:
            combined.extend(item | {'source': source['name'], 'source_id': source_id,
                                    'topic_hint': source['topic_hint']} for item in result)
    return combined, failed
