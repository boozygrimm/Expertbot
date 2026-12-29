"""Publication revisions for the newspaper. No legacy reads, AI or delivery.

A canonical URL identifies a publication, not an event. Multiple feeds can
report the same revision. Content referenced by revision ID never changes;
only the set of reporting sources and observation times can grow.
"""
from datetime import datetime, timezone
import hashlib
import json

from news_prototype import article_fetch, news_sources, owner_discovery


async def ensure_indexes(db):
    revisions = db.news_publications
    await revisions.create_index([('url', 1), ('first_seen_at', -1), ('_id', -1)])
    await revisions.create_index([('published_at', -1), ('_id', -1)])


async def record_publication(db, item: dict, *, observed_at: datetime) -> str:
    """Save one validated collector observation; return a stable revision ID."""
    if observed_at.utcoffset() is None:
        raise ValueError('Нужно время с часовым поясом')
    observed_at = observed_at.astimezone(timezone.utc)
    date = item.get('published_at')
    published = news_sources.parse_date(date) if isinstance(date, str) else None
    if not published or published > observed_at:
        raise ValueError('Нет достоверной даты публикации')
    source = item.get('source_id')
    if not isinstance(source, str) or not source.strip() or len(source) > 128:
        raise ValueError('Неверный источник')
    original = article_fetch.validate_url(item.get('original_url', item.get('url')))
    url = owner_discovery.canonical_url(original)
    title, summary = item.get('title'), item.get('summary', '')
    if not isinstance(title, str) or not title.strip() or not isinstance(summary, str):
        raise ValueError('Неверный текст публикации')
    title, summary = ' '.join(title.split()), ' '.join(summary.split())
    if len(title) > 300 or len(summary) > 1200:
        raise ValueError('Превышен размер материала ленты')
    payload = json.dumps([url, published.isoformat(), title, summary], ensure_ascii=False)
    revision = hashlib.sha256(payload.encode()).hexdigest()
    await db.news_publications.update_one({'_id': revision}, {
        '$setOnInsert': {'url': url, 'original_url': original, 'published_at': published,
                         'title': title, 'summary': summary},
        '$min': {'first_seen_at': observed_at}, '$max': {'last_seen_at': observed_at},
        '$addToSet': {'source_ids': source},
    }, upsert=True)
    return revision
