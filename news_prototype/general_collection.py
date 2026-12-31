"""Collection only. Keep prior opt-in, but never enable an older bot's script scheduler.

The old `automatic.enabled` is a read fallback. On explicit toggle we atomically
retire it and store collect_enabled under the same version fence.
"""
import asyncio
from functools import partial


async def enabled(db) -> bool:
    settings = await db.news_general_state.find_one({'_id': 'automatic'}) or {}
    return settings.get('collect_enabled', settings.get('enabled')) is True


async def setting_version(db) -> int:
    row = await db.news_general_state.find_one({'_id': 'automatic'}) or {}
    version = row.get('version', 0)
    return version if type(version) is int and version >= 0 else 0


async def set_enabled(db, value: bool, *, expected_version=None) -> bool:
    if type(value) is not bool:
        raise ValueError('Неверная настройка')
    await db.news_general_state.update_one({'_id': 'automatic'},
        {'$setOnInsert': {'enabled': False, 'version': 0}}, upsert=True)
    await db.news_general_state.update_one({'_id': 'automatic', 'version': {'$exists': False}},
                                           {'$set': {'version': 0}})
    query = {'_id': 'automatic'}
    if expected_version is not None:
        if type(expected_version) is not int or expected_version < 0:
            raise ValueError('Неверная версия')
        query.update(version=expected_version, collect_enabled={'$ne': True}, enabled=False)
    changed = await db.news_general_state.update_one(query, {'$set': {'collect_enabled': value, 'enabled': False}, '$inc': {'version': 1}})
    return bool(changed.matched_count)


async def collect(db, *, cycle=None):
    """Share the bounded collector lock with the owner-initiated poll."""
    from news_prototype import general_queue, news_scheduler
    if not await enabled(db):
        return 'off'
    result = {}
    async def work():
        if await enabled(db):
            from news_prototype import general_discovery
            fetch = partial(general_discovery.collect, cycle=cycle)
            result['poll'] = await asyncio.wait_for(general_queue.poll(db, fetch=fetch), timeout=140)
    await news_scheduler._locked(db.news_general_locks, 'manual-collect', work)
    return 'collected' if 'poll' in result else 'busy_or_off'


async def collect_editorial(path, *, sources=None, google_queries=(), github_repos=(), github_new=True,
                            hacker_news=True, sensei=True, now=None, fetch=None, max_bytes=None, scout=None):
    """One standalone InstaBox cycle. No Mongo, scheduling, AI or Telegram delivery."""
    from datetime import datetime, timezone
    from news_prototype import editorial_store, general_discovery, general_sources

    now = now or datetime.now(timezone.utc)
    registry = general_sources.editorial_sources(sources=sources, google_queries=google_queries,
        github_repos=github_repos, github_new=github_new, hacker_news=hacker_news, sensei=sensei)
    errors = {}
    items, _ = await general_discovery._collect_records(registry, now=now, fetch=fetch,
                                                       concurrency=3, errors=errors, scout=scout)
    if scout is not None:
        for row in items:
            scout.origins.setdefault(row['url'], {})[row['source_id']] = scout.threads.get(row['url'], {}).get(row['source_id'])
    return await asyncio.to_thread(editorial_store.save_collection, path, registry, items, errors, now,
                                   max_bytes=max_bytes)
