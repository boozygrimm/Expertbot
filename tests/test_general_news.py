import asyncio
from datetime import datetime, timedelta, timezone
import os
from unittest.mock import AsyncMock, patch

import pytest
from tests._testmongo import AVAILABLE, make_test_client, make_test_db

os.environ.setdefault('MONGO_URI', 'mongodb://localhost:27017')
os.environ.setdefault('TELEGRAM_TOKEN', '123456:TESTTOKEN')
from news_prototype import general_discovery as discovery, general_queue as queue, owner_discovery

NOW = datetime(2026, 1, 2, 12, tzinfo=timezone.utc)
HTML = b'''<div class="tgme_widget_message" data-post="nplusone/12">
<div class="tgme_widget_message_text js-message_text">A science story</div>
<time datetime="2026-01-02T11:00:00Z"></time></div>
<div class="tgme_widget_message" data-post="SenseiDurova/13">
<div class="tgme_widget_message_text js-message_text">Other channel</div>
<time datetime="2026-01-02T11:00:00Z"></time></div>'''
RSS = b'''<rss><channel><item><title>Technology story</title>
<link>https://example.com/news?utm_source=x</link>
<pubDate>Fri, 02 Jan 2026 11:00:00 GMT</pubDate></item></channel></rss>'''


def test_registry_keeps_sensei_separate_but_retains_crypto():
    assert all(channel.casefold() != 'senseidurova' for _, channel, _ in discovery.CHANNELS.values())
    assert any(topic == 'crypto' for _, _, topic in discovery.FEEDS.values())


def test_parser_requires_exact_channel_and_preserves_old_default():
    entries = owner_discovery.parse_channel(HTML, since=NOW-timedelta(days=1), now=NOW,
                                             channel='nplusone', source='N + 1')
    assert [i['url'] for i in entries] == ['https://t.me/nplusone/12']
    assert entries[0]['source'] == 'N + 1'
    old = owner_discovery.parse_channel(HTML, since=NOW-timedelta(days=1), now=NOW)
    assert [i['url'] for i in old] == ['https://t.me/SenseiDurova/13']
    with pytest.raises(ValueError):
        owner_discovery.ChannelParser('../SenseiDurova')


@pytest.mark.asyncio
async def test_collection_isolated_sources_and_failure():
    channels = {'nplusone': discovery.CHANNELS['nplusone'], 'space': discovery.CHANNELS['space']}
    feeds = {'openai': discovery.FEEDS['openai']}
    async def fetch(session, url):
        if 'nplusone' in url:
            return HTML
        if 'prokosmosru' in url:
            raise OSError('private provider details')
        return RSS
    with patch.object(discovery, 'CHANNELS', channels), patch.object(discovery, 'FEEDS', feeds), \
         patch.object(discovery, 'PARSE_FEEDS', {'openai': discovery.PARSE_FEEDS['openai']}):
        items, failures = await discovery.collect(now=NOW, fetch=fetch)
    assert failures == ['space']
    assert {i['source_id'] for i in items} == {'nplusone', 'openai'}
    assert {i['url'] for i in items} == {'https://t.me/nplusone/12', 'https://example.com/news'}
    assert all('SenseiDurova' not in i['url'] for i in items)


def item(url, source='openai', title='A story', at=NOW-timedelta(hours=1)):
    return {'source_id': source, 'source': 'untrusted', 'topic_hint': 'untrusted',
            'url': url, 'title': title, 'published_at': at.isoformat()}


@pytest.mark.asyncio
async def test_storage_dedup_claim_and_old_cleanup():
    db = make_test_db()
    sample = [item('https://example.com/news?utm_source=one'), item('https://example.com/news?utm_source=two'),
              item('https://t.me/SenseiDurova/20', 'cointelegraph'),
              item('https://t.me/s/SenseiDurova/21', 'cointelegraph'),
              item('https://example.com/future', at=NOW+timedelta(hours=1)),
              item('https://example.com/unknown', 'bad')]
    fetch = AsyncMock(return_value=(sample, ['space']))
    assert await queue.poll(db, now=NOW, fetch=fetch) == (1, ['space'])
    assert await queue.poll(db, now=NOW, fetch=fetch) == (0, ['space'])
    record = await db.news_general_candidates.find_one({})
    assert record['source'] == 'OpenAI' and record['topic_hint'] == 'technology'
    assert record['url'] == 'https://example.com/news'
    claims = await asyncio.gather(queue.reserve(db, record['_id'], 123), queue.reserve(db, record['_id'], 123))
    assert sum(c is not None for c in claims) == 1
    assert (await db.news_general_candidates.find_one({}))['stage'] == 'reserved'
    await queue.poll(db, now=NOW + timedelta(days=8), fetch=AsyncMock(return_value=([], [])))
    assert await db.news_general_candidates.count_documents({}) == 1


@pytest.mark.asyncio
async def test_hide_stale_hides_old_collected_and_keeps_manual_drafts_and_basket():
    db = make_test_db()
    await queue.poll(db, now=NOW, fetch=AsyncMock(return_value=([item('https://example.com/old')], [])))
    old_key = (await db.news_general_candidates.find_one({}))['_id']
    manual = await queue.add_news(db, 'https://example.com/manual', now=NOW)
    later = NOW + timedelta(days=queue.KEEP_DAYS + 1)
    await queue.poll(db, now=later, fetch=AsyncMock(return_value=([], [])))
    doc = await db.news_general_candidates.find_one({'_id': old_key})
    assert doc['hidden'] is True and doc['hidden_reason'] == 'retention'
    assert (await db.news_general_candidates.find_one({'_id': manual})).get('hidden') is False
    # Restored/returned news is not hidden again by the next retention pass.
    await queue.add_news(db, doc['url'], now=later)
    await queue.poll(db, now=later + timedelta(minutes=30), fetch=AsyncMock(return_value=([], [])))
    assert (await db.news_general_candidates.find_one({'_id': old_key})).get('hidden') is False
    assert await db.news_general_candidates.count_documents({}) == 2


@pytest.mark.asyncio
async def test_hide_stale_keeps_basket_and_draft_ready_items():
    db = make_test_db()
    await queue.poll(db, now=NOW, fetch=AsyncMock(return_value=(
        [item('https://example.com/a'), item('https://example.com/b')], [])))
    docs = await db.news_general_candidates.find({}).to_list(length=10)
    chosen = next(d for d in docs if d['url'].endswith('/a'))
    ready = next(d for d in docs if d['url'].endswith('/b'))
    await db.news_general_bulletin_baskets.insert_one({'_id': 123, 'ids': [chosen['_id']]})
    await db.news_general_candidates.update_one({'_id': ready['_id']},
        {'$set': {'stage': 'draft_ready', 'draft_id': 800000000000001, 'owner_id': 123}})
    later = NOW + timedelta(days=queue.KEEP_DAYS + 1)
    assert await queue.hide_stale(db, now=later) == 0
    assert await db.news_general_candidates.count_documents({'hidden': True}) == 0


@pytest.mark.asyncio
async def test_collected_news_is_retained_and_bad_inputs_rejected():
    db = make_test_db()
    await queue.poll(db, now=NOW, fetch=AsyncMock(return_value=([item('https://example.com/a')], [])))
    await queue.poll(db, now=NOW+timedelta(days=8), fetch=AsyncMock(return_value=([], [])))
    assert await db.news_general_candidates.count_documents({}) == 1
    with pytest.raises(ValueError):
        await queue.reserve(db, 'bad', 123)
    with pytest.raises(ValueError):
        await queue.poll(db, now=datetime(2026, 1, 1), fetch=AsyncMock())


def test_fairness_uses_topic_before_source_but_not_invented_story_dedup():
    items = [dict(source_id='a', topic_hint='science', published_at='2026-01-02T11:00:00+00:00'),
             dict(source_id='b', topic_hint='science', published_at='2026-01-02T10:00:00+00:00'),
             dict(source_id='c', topic_hint='sport', published_at='2026-01-02T09:00:00+00:00')]
    selected = queue.select_diverse(items, 2)
    assert [x['source_id'] for x in selected] == ['a', 'c']
    with pytest.raises(ValueError):
        queue.select_diverse(items, 0)


@pytest.mark.asyncio
async def test_prepare_creates_one_unverified_owner_draft_without_render():
    from news_prototype import owner_drafts
    db = make_test_db()
    await queue.poll(db, now=NOW, fetch=AsyncMock(return_value=([item('https://example.com/a')], [])))
    record = await db.news_general_candidates.find_one({})
    fetch = AsyncMock(return_value={'title': 'A story', 'summary': 'Достоверный материал. ' * 10})
    draft = AsyncMock(return_value={'decision': 'draft', 'verification': 'needs_review',
        'script': {'ticker': 'Новость', 'turns': [{'speaker': 'Бендер', 'text': 'Новость.'},
                                                  {'speaker': 'Киберсенсей', 'text': 'Принято.'}]},
        'evidence': []})
    outcome = await queue.prepare_reserved(db, record['_id'], 123, fetch, draft)
    assert outcome == 'draft_ready'
    saved = await owner_drafts.get(db, 123, queue.draft_id_for(record['_id']))
    assert saved['source'] == 'OpenAI'
    assert saved['verification'] == 'needs_review'
    assert saved['stage'] == 'draft_ready'
    assert await queue.prepare_reserved(db, record['_id'], 123, fetch, draft) == 'already_claimed'
    draft.assert_awaited_once()
    assert await db.news_owner_trial.count_documents({}) == 0


@pytest.mark.asyncio
async def test_prepare_does_not_reuse_existing_draft_or_replay_after_failure():
    from news_prototype import owner_drafts
    db = make_test_db()
    await queue.poll(db, now=NOW, fetch=AsyncMock(return_value=([item('https://example.com/a')], [])))
    record = await db.news_general_candidates.find_one({})
    ident = queue.draft_id_for(record['_id'])
    await owner_drafts.create(db, 123, ident, record['url'], '')
    draft = AsyncMock()
    assert await queue.prepare_reserved(db, record['_id'], 123, AsyncMock(), draft) == 'id_conflict'
    draft.assert_not_awaited()
    assert await queue.prepare_reserved(db, record['_id'], 123, AsyncMock(), draft) == 'already_claimed'


@pytest.mark.asyncio
async def test_ambiguous_draft_creation_is_not_retried():
    from news_prototype import owner_drafts
    db = make_test_db()
    await queue.poll(db, now=NOW, fetch=AsyncMock(return_value=([item('https://example.com/a')], [])))
    record = await db.news_general_candidates.find_one({})
    with patch.object(owner_drafts, 'create', new=AsyncMock(side_effect=OSError('lost response'))) as create:
        assert await queue.prepare_reserved(db, record['_id'], 123, AsyncMock(), AsyncMock()) == 'uncertain'
        assert await queue.prepare_reserved(db, record['_id'], 123, AsyncMock(), AsyncMock()) == 'already_claimed'
        create.assert_awaited_once()
    stored = await db.news_general_candidates.find_one({'_id': record['_id']})
    assert stored['stage'] == 'reserved' and stored['draft_id'] == queue.draft_id_for(record['_id'])


@pytest.mark.asyncio
async def test_source_add_remove_restore_and_no_draft_deletion():
    from news_prototype import general_sources
    db = make_test_db()
    channel = await general_sources.add_source(db, 'telegram', 'Канал', 'https://t.me/s/ExampleNews', 'culture')
    same = await general_sources.add_source(db, 'telegram', 'Канал', '@examplenews', 'culture')
    assert same == channel
    feed = await general_sources.add_source(db, 'rss', 'Сайт', 'https://example.com/feed.xml')
    assert channel != feed
    before = {s['id']: s for s in await general_sources.list_sources(db)}
    assert before[channel]['location'] == 'examplenews'
    assert before[feed]['location'] == 'https://example.com/feed.xml'
    await db.news_owner_drafts.insert_one({'_id': 'existing', 'stage': 'draft_ready'})
    assert await general_sources.remove_source(db, channel)
    assert await general_sources.remove_source(db, 'nplusone')
    after = {s['id'] for s in await general_sources.list_sources(db)}
    assert channel not in after and 'nplusone' not in after and feed in after
    assert await db.news_owner_drafts.count_documents({}) == 1
    assert await general_sources.add_source(db, 'telegram', 'Канал', '@ExampleNews') == channel
    assert await general_sources.add_source(db, 'telegram', 'N + 1', '@nplusone') == 'nplusone'
    after = {s['id'] for s in await general_sources.list_sources(db)}
    assert channel in after and 'nplusone' in after


@pytest.mark.parametrize('kind,location', [
    ('telegram', 'https://t.me/SenseiDurova'), ('telegram', '@SENSEIDUROVA'),
    ('telegram', 'https://t.me/nplusone/23'), ('telegram', 'https://evil.example/nplusone'),
    ('rss', 'https://t.me/s/SenseiDurova'), ('rss', 'https://127.0.0.1/feed'),
    ('rss', 'https://evil.example@127.0.0.1/feed'), ('rss', 'http://example.com/feed'),
])
def test_invalid_sources_are_rejected(kind, location):
    from news_prototype import general_sources
    with pytest.raises(ValueError):
        general_sources.validate_source(kind, 'Источник', location)


@pytest.mark.asyncio
async def test_custom_sources_collected_and_removed_during_fetch():
    from news_prototype import general_sources
    db = make_test_db()
    for builtin in general_sources.builtin_sources():
        await general_sources.remove_source(db, builtin['id'])
    custom = await general_sources.add_source(db, 'rss', 'Свой сайт', 'https://example.com/feed')
    feeds = await general_sources.list_sources(db)
    assert [s['id'] for s in feeds] == [custom]
    async def get(session, url):
        assert url == 'https://example.com/feed'
        return RSS
    items, failures = await discovery.collect(now=NOW, fetch=get, sources=feeds)
    assert not failures and items[0]['source_id'] == custom
    fetch = AsyncMock(return_value=(items, []))
    assert (await queue.poll(db, now=NOW, fetch=fetch))[0] == 1
    saved = await db.news_general_candidates.find_one({})
    assert saved['source'] == 'Свой сайт'
    # Existing candidates remain, but a source removed during a poll contributes no new candidates.
    await db.news_general_candidates.delete_many({})
    async def removed_during_poll(**kwargs):
        await general_sources.remove_source(db, custom)
        return items, []
    assert (await queue.poll(db, now=NOW, fetch=removed_during_poll))[0] == 0


@pytest.mark.asyncio
async def test_add_and_remove_single_news_without_refetch_or_duplicate():
    db = make_test_db()
    key = await queue.add_news(db, 'https://example.com/article?utm_source=test', now=NOW)
    item1 = await db.news_general_candidates.find_one({'_id': key})
    assert item1['source'] == 'example.com' and item1['published_at'] == ''
    assert await queue.remove_news(db, key)
    assert await queue.reserve(db, key, 123) is None
    assert not queue.select_diverse([await db.news_general_candidates.find_one({'_id': key})], 1)
    assert await queue.add_news(db, 'https://example.com/article', now=NOW) == key
    assert await db.news_general_candidates.count_documents({}) == 1
    assert await queue.reserve(db, key, 123) is not None
    assert await queue.remove_news(db, key)
    assert (await db.news_general_candidates.find_one({'_id': key}))['stage'] == 'reserved'
    with pytest.raises(ValueError):
        await queue.add_news(db, 'https://t.me/nplusone', now=NOW)
    with pytest.raises(ValueError):
        await queue.add_news(db, 'https://t.me/s/SenseiDurova/2', now=NOW)


@pytest.mark.asyncio
async def test_prepare_can_run_independent_check_after_draft():
    import json
    from news_prototype import owner_drafts, story_review
    db = make_test_db()
    key = await queue.add_news(db, 'https://example.com/a', now=NOW)
    fetch = AsyncMock(return_value={'title': 'Новость', 'summary': 'Достоверный материал. ' * 10})
    draft = AsyncMock(return_value={'decision': 'draft', 'verification': 'needs_review',
        'script': {'ticker': 'Новость', 'turns': [{'speaker': 'Бендер', 'text': 'Новость.'},
                                                  {'speaker': 'Киберсенсей', 'text': 'Принято.'}]},
        'evidence': []})
    request = AsyncMock(return_value=json.dumps({'status': 'consistent_with_source', 'issues': []}))
    async def review(db, owner_id, draft_id):
        return await story_review.check(db, owner_id, draft_id, request=request)
    assert await queue.prepare_reserved(db, key, 123, fetch, draft, review=review) == 'draft_ready'
    result = await owner_drafts.get(db, 123, queue.draft_id_for(key))
    assert result['independent_review']['status'] == 'consistent_with_source'
    assert result['verification'] == 'needs_review'
    request.assert_awaited_once()


@pytest.mark.asyncio
async def test_owner_removed_news_survives_retention_and_repoll():
    db = make_test_db()
    one = item('https://example.com/removed')
    await queue.poll(db, now=NOW, fetch=AsyncMock(return_value=([one], [])))
    saved = await db.news_general_candidates.find_one({})
    await queue.remove_news(db, saved['_id'])
    later = NOW + timedelta(days=8)
    await queue.poll(db, now=later, fetch=AsyncMock(return_value=([], [])))
    record = await db.news_general_candidates.find_one({'_id': saved['_id']})
    assert record and record['hidden'] is True
    updated = one | {'published_at': later.isoformat()}
    assert (await queue.poll(db, now=later, fetch=AsyncMock(return_value=([updated], []))))[0] == 0
    assert (await db.news_general_candidates.find_one({'_id': saved['_id']}))['hidden'] is True


@pytest.mark.asyncio
async def test_publication_revisions_preserve_content_and_merge_sources(tmp_path):
    from news_prototype import editorial_store as store
    path = tmp_path / 'editorial.db'
    url = 'https://example.com/news'
    feed = RSS.replace(b'</item>', b'<description>First report</description></item>')
    sources = [{'kind': 'rss', 'name': 'News', 'id': 'wire', 'location': 'https://example.com/rss',
                'enabled': True, 'topic_hint': 'science'}]
    rows, failed = await discovery.collect(now=NOW, sources=sources, fetch=AsyncMock(return_value=feed))
    assert not failed
    story = rows[0]
    with store.open_store(path) as db:
        first = store.record_publication(db, story, observed_at=NOW)
        again = dict(story, source_id='second', original_url=url)
        assert store.record_publication(db, again, observed_at=NOW + timedelta(hours=1)) == first
        assert store.record_publication(db, story, observed_at=NOW) == first
        revised = store.record_publication(db, dict(story, summary='Correction'), observed_at=NOW + timedelta(hours=2))
        assert revised != first
    with store.open_store(path) as db:
        assert db.execute('SELECT count(*) FROM publications WHERE url=?', (url,)).fetchone()[0] == 2
        saved = db.execute('SELECT * FROM publications WHERE revision=?', (first,)).fetchone()
        assert saved['original_url'] == url + '?utm_source=x'
        assert saved['summary'] == 'First report'
        ids = db.execute('SELECT source_id FROM publication_sources WHERE revision=? ORDER BY source_id', (first,))
        assert [row[0] for row in ids] == ['second', 'wire']
        assert datetime.fromisoformat(saved['first_seen_at']) == NOW
        assert datetime.fromisoformat(saved['last_seen_at']) == NOW + timedelta(hours=1)
        assert db.execute('PRAGMA integrity_check').fetchone()[0] == 'ok'


def test_publication_never_substitutes_collection_time_for_unknown_date():
    from news_prototype import editorial_store as store
    with store.open_store(':memory:') as db:
        for date in (None, 'bad', '2026-01-02T11:00', (NOW + timedelta(days=1)).isoformat()):
            with pytest.raises(ValueError):
                store.record_publication(db, dict(item('https://example.com/news'), published_at=date), observed_at=NOW)
        assert not db.execute('SELECT 1 FROM publications').fetchone()


def test_publication_rolls_back_if_source_write_fails():
    import sqlite3
    from news_prototype import editorial_store as store
    with store.open_store(':memory:') as db:
        db.execute("""CREATE TRIGGER reject_source BEFORE INSERT ON publication_sources
                      BEGIN SELECT RAISE(ABORT, 'source failed'); END""")
        with pytest.raises(sqlite3.IntegrityError, match='source failed'):
            store.record_publication(db, item('https://example.com/news'), observed_at=NOW)
        assert not db.execute('SELECT 1 FROM publications').fetchone()


def test_event_snapshots_survive_corrections_and_retries(tmp_path):
    from news_prototype import editorial_store as store
    path = tmp_path / 'editorial.db'
    with store.open_store(path) as db:
        story = item('https://example.com/a')
        first = store.record_publication(db, story, observed_at=NOW)
        other = store.record_publication(db, item('https://example.org/b'), observed_at=NOW)
        event = dict(event_id='mars', headline='Вода на Марсе', topic='science', recorded_at=NOW)
        assert store.record_event(db, **event, expected_version=0, revisions=[first, other]) == 1
        assert store.record_event(db, **event, expected_version=0, revisions=[other, first, first]) == 1
        original = store.read_event(db, 'mars')
        corrected = store.record_publication(db, dict(story, title='Correction'), observed_at=NOW)
        assert store.read_event(db, 'mars') == original
        assert store.record_event(db, **event, expected_version=1, revisions=[corrected, other]) == 2
        with pytest.raises(ValueError, match='устарела'):
            store.record_event(db, **event, expected_version=1, revisions=[first])
    with store.open_store(path) as db:
        assert store.read_event(db, 'mars', 1) == original
        assert store.read_event(db, 'mars')['revisions'] == sorted([corrected, other])
        assert store.read_event(db, 'mars', 3) is None
        assert not db.execute('PRAGMA foreign_key_check').fetchall()


def test_event_rejects_empty_unknown_or_invalid_references():
    import sqlite3
    from news_prototype import editorial_store as store
    with store.open_store(':memory:') as db:
        ref = store.record_publication(db, item('https://example.com/a'), observed_at=NOW)
        event = dict(event_id='release', headline='Релиз', recorded_at=NOW, expected_version=0)
        with pytest.raises(ValueError):
            store.record_event(db, **event, topic='games', revisions=[])
        with pytest.raises(sqlite3.IntegrityError):
            store.record_event(db, **event, topic='games', revisions=[ref, 'unknown'])
        with pytest.raises(sqlite3.IntegrityError):
            store.record_event(db, **event, topic='sport', revisions=[ref])
        assert store.read_event(db, 'release') is None
        assert not db.execute('SELECT 1 FROM event_publications').fetchone()


def test_event_claims_are_pinned_to_their_own_snapshot(tmp_path):
    import sqlite3
    from news_prototype import editorial_store as store
    path = tmp_path / 'claims.db'
    with store.open_store(path) as db:
        a, b, c = [store.record_publication(db, item(f'https://example.com/{i}'), observed_at=NOW)
                   for i in range(3)]
        event = dict(event_id='launch', headline='Запуск', topic='technology', recorded_at=NOW, revisions=[a, b])
        old = {'Старт состоялся': {a: 'supports', b: 'supports'}, 'Аппарат на орбите': {}}
        assert store.record_event(db, **event, claims=old, expected_version=0) == 1
        assert store.record_event(db, **event, claims=dict(reversed(old.items())), expected_version=0) == 1
        with pytest.raises(ValueError, match="явно"):
            store.record_event(db, **event, expected_version=1)
        new = {**old, 'Старт состоялся': {a: 'supports', b: 'contradicts'}}
        assert store.record_event(db, **event, claims=new, expected_version=1) == 2
        with pytest.raises(sqlite3.IntegrityError):
            store.record_event(db, **event, claims={'Чужая ссылка': {c: 'supports'}}, expected_version=2)
    with store.open_store(path) as db:
        assert store.read_event(db, 'launch', 1)['claims'] == old
        assert store.read_event(db, 'launch')['claims'] == new
        assert store.read_event(db, 'launch', 3) is None
        assert not db.execute('PRAGMA foreign_key_check').fetchall()
    assert store.evidence_status(old['Старт состоялся']) == 'multiple_reports'
    assert store.evidence_status(new['Старт состоялся']) == 'disputed'
    assert store.evidence_status(new['Аппарат на орбите']) == 'unsupported'
    assert store.evidence_status({a: 'contradicts'}) == 'opposed'
    assert store.evidence_status({a: 'supports'}) == 'single_report'


@pytest.fixture
def newspaper(tmp_path):
    from news_prototype import editorial_store as store
    path = tmp_path / 'archive.db'
    with store.open_store(path) as db:
        parts = []
        for name, title, topic in [('mars', 'Наука: Марс', 'science'), ('games', 'Игры: релиз', 'games')]:
            ref = store.record_publication(db, item('https://example.com/' + name), observed_at=NOW)
            store.record_event(db, name, expected_version=0, headline=title, topic=topic,
                               revisions=[ref], recorded_at=NOW)
            parts.append({'body': title, 'events': [(name, 1)]})
        edition = store.save_edition(db, 123, NOW.date(), 'morning', parts)
        yield store, db, path, parts, edition


def test_edition_archive_is_pinned_searchable_and_scoped(newspaper):
    import sqlite3
    store, db, _, parts, edition = newspaper
    assert store.save_edition(db, 123, NOW.date(), 'morning', parts) == edition
    with pytest.raises(ValueError):
        store.save_edition(db, 123, NOW.date(), 'morning', parts[::-1])
    with pytest.raises(sqlite3.IntegrityError):
        store.save_edition(db, 123, NOW.date(), 'evening', parts * 2)
    with pytest.raises(ValueError):
        store.save_edition(db, 123, NOW.date(), 'evening', [dict(parts[0], body='😀' * 2049)])
    assert len(store.archive(db, 123)) == 1
    assert store.read_edition(db, 124, edition) is None
    assert not store.archive(db, 124, 'марс')
    ref = store.record_publication(db, item('https://example.com/update'), observed_at=NOW)
    store.record_event(db, 'mars', expected_version=1, headline='Новое', topic='science', revisions=[ref], recorded_at=NOW)
    assert store.read_edition(db, 123, edition) == parts
    store.save_edition(db, 123, NOW.date(), 'evening', [{'body': 'Новое', 'events': [('mars', 2)]}])
    latest = store.archive(db, 123, limit=1)[0]
    assert latest['scheduled_at'] == '2026-01-02T11:00:00+00:00'
    morning = store.archive(db, 123, before=latest['scheduled_at'])
    assert morning[0]['scheduled_at'] == '2026-01-01T23:00:00+00:00'
    assert store.archive(db, 123, 'марс') == morning
    assert not store.archive(db, 123, 'марс" OR "новое')


def test_edition_partial_delivery_blocks_ambiguous_replay(newspaper):
    store, db, path, parts, edition = newspaper
    first = store.claim_part(db, 123, edition)['attempt']
    with store.open_store(path) as other:
        assert store.claim_part(other, 123, edition) is None
        with pytest.raises(ValueError):
            store.finish_part(other, 124, first, 'sent', 91)
        store.finish_part(other, 123, first, 'sent', 91)
    assert store.last_delivered(db, 123, 'mars')['version'] == 1
    assert store.last_delivered(db, 123, 'games') is None
    assert store.last_delivered(db, 124, 'mars') is None
    second = store.claim_part(db, 123, edition)
    assert second['body'] == parts[1]['body']
    store.finish_part(db, 123, second['attempt'], 'rejected')
    retry = store.claim_part(db, 123, edition)
    assert retry['body'] == second['body']
    with pytest.raises(ValueError):
        store.finish_part(db, 123, second['attempt'], 'sent', 92)
    store.finish_part(db, 123, retry['attempt'], 'uncertain')
    with store.open_store(path) as other:
        assert store.claim_part(other, 123, edition) is None
        store.finish_part(other, 123, retry['attempt'], 'sent', 93)
    assert store.claim_part(db, 123, edition) is None
    assert [r['message_id'] for r in store.delivery_history(db, 123, edition)] == [91, None, 93]
    assert not store.delivery_history(db, 124, edition)


def test_edition_backup_restore_and_safe_pruning(newspaper, tmp_path):
    import sqlite3
    store, db, path, parts, edition = newspaper
    store.record_publication(db, item('https://example.com/orphan'), observed_at=NOW)
    cutoff = NOW + timedelta(seconds=1)
    assert store.storage_bytes(db)['allocated'] > 0
    assert store.prune_unlinked(db, before=cutoff) == 1
    snapshot = tmp_path / 'copy.db'
    store.backup(db, snapshot)
    assert store.prune_unlinked(db, before=cutoff, dry_run=False) == 1
    assert store.prune_unlinked(db, before=cutoff) == 0
    assert db.execute('SELECT count(*) FROM publications').fetchone()[0] == 2
    with pytest.raises(FileExistsError):
        store.restore(snapshot, path)
    restored = tmp_path / 'restored.db'
    store.restore(snapshot, restored)
    with store.open_store(restored) as other:
        assert store.prune_unlinked(other, before=cutoff) == 1
        assert store.read_edition(other, 123, edition) == parts
        assert store.archive(other, 123, 'релиз')[0]['id'] == edition
    broken = tmp_path / 'broken.db'
    broken.write_bytes(b'corrupt file')
    with pytest.raises(sqlite3.DatabaseError):
        store.restore(broken, tmp_path / 'bad.db')
    assert not (tmp_path / 'bad.db').exists()


def test_edition_concurrent_claim_and_capacity_limit(newspaper):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier
    store, db, path, _, edition = newspaper
    with pytest.raises(ValueError, match='превышает'):
        with store.open_store(path, max_bytes=4096):
            pytest.fail('Limit ignored')
    start = Barrier(2, timeout=10)

    def claim():
        with store.open_store(path, max_bytes=1024 * 1024) as connection:
            start.wait()
            return store.claim_part(connection, 123, edition)

    with ThreadPoolExecutor(max_workers=2) as pool:
        attempts = [pool.submit(claim) for _ in range(2)]
        assert sum(task.result() is not None for task in attempts) == 1
    assert len(store.delivery_history(db, 123, edition)) == 1


@pytest.mark.asyncio
async def test_editorial_cycle_five_inputs_share_sqlite_without_mongo(tmp_path):
    from news_prototype import editorial_store, general_collection
    path = tmp_path / 'paper.db'
    calls = []
    async def fetch(session, url):
        calls.append(url)
        if url.startswith('https://github.com/'):
            assert url == 'https://github.com/example/project/releases.atom'
            return b'''<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>v2</title>
              <link href="https://github.com/example/project/releases/tag/v2"/>
              <updated>2026-01-02T10:00:00Z</updated></entry></feed>'''
        if url.startswith('https://t.me/'):
            return HTML
        if url.startswith('https://news.google.com/'):
            assert 'q=space+%26+science' in url
            return RSS.replace(b'https://example.com/news', b'https://news.google.com/rss/articles/key')
        if url == 'https://news.ycombinator.com/rss':
            return RSS.replace(b'?utm_source=x', b'?utm_medium=hn')
        if url == 'https://bad.example.com/rss':
            raise TimeoutError('private details')
        assert url == 'https://example.com/rss'
        return RSS

    sources = [dict(id='wire', kind='rss', name='My feed', location='https://example.com/rss'),
               dict(id='broken', kind='rss', name='Offline', location='https://bad.example.com/rss')]
    for i in (1, 2):
        report = await general_collection.collect_editorial(path, sources=sources, fetch=fetch, now=NOW,
            github_new=False, google_queries=['space & science'] * 2, github_repos=['Example/Project', 'example/project'])
        assert report['unique_revisions'] == 4
        assert len(calls) == i * 6
        assert [key for key, stats in report['sources'].items() if stats['error_type']] == ['broken']
    with editorial_store.open_store(path) as db:
        assert db.execute('SELECT count(*) FROM publications').fetchone()[0] == 4
        assert db.execute('SELECT count(*) FROM publication_sources').fetchone()[0] == 5
        assert db.execute('SELECT count(*) FROM source_status').fetchone()[0] == 6
        assert db.execute("SELECT error_type FROM source_status WHERE source_id='broken'").fetchone()[0] == 'TimeoutError'
        assert db.execute("SELECT title FROM publications WHERE url LIKE 'https://t.me/%'").fetchone()[0] == 'Other channel'


def test_editorial_registry_preserves_overrides_and_validates_subscriptions():
    from news_prototype import general_sources as registry
    sources = [dict(id='mine', kind='rss', name='Моя лента', location='https://news.ycombinator.com/rss'),
               dict(id='disabled', kind='telegram', name='Off', location='@SenseiDurova', enabled=False)]
    compiled = registry.editorial_sources(sources=sources, github_new=False)
    assert [(s['id'], s['name']) for s in compiled] == [('mine', 'Моя лента')]
    assert not registry.editorial_sources(sources=[], hacker_news=False, sensei=False, github_new=False)
    with pytest.raises(ValueError):
        registry.editorial_sources(github_repos=['owner/../bad'])
    with pytest.raises(ValueError):
        registry.editorial_sources(google_queries=['   '])
    with pytest.raises(ValueError):
        registry.editorial_sources(sources=[dict(sources[0], location='https://127.0.0.1/feed')])
    with pytest.raises(ValueError):
        registry.validate_source('telegram', 'Sensei', 'SenseiDurova')


@pytest.mark.asyncio
async def test_editorial_load_bound_and_out_of_order_diagnostics(tmp_path):
    from news_prototype import editorial_store, general_collection
    path = tmp_path / 'cycle.db'
    active = peak = 0
    async def fetch(session, url):
        nonlocal active, peak
        active += 1
        peak = max(peak, active)
        await asyncio.sleep(0)
        active -= 1
        return RSS
    options = dict(sources=[dict(id=f'f{i}', name='Test', location=f'https://f{i}.example.com/rss',
                                kind='rss') for i in range(8)], sensei=False, hacker_news=False, github_new=False)
    await general_collection.collect_editorial(path, now=NOW, fetch=fetch, **options)
    assert 1 <= peak <= 3
    result = await general_collection.collect_editorial(path, now=NOW-timedelta(minutes=5),
        fetch=AsyncMock(return_value=b'broken'), **options)
    assert all(s['error_type'] == 'FeedError' for s in result['sources'].values())
    with editorial_store.open_store(path) as db:
        assert db.execute('SELECT count(*) FROM source_status WHERE error_type IS NULL').fetchone()[0] == 8
        assert db.execute('SELECT count(*) FROM publications').fetchone()[0] == 1


@pytest.mark.asyncio
async def test_github_new_and_releases_are_a_separate_section(tmp_path):
    import json
    from news_prototype import editorial_store as store, general_collection, editorial_selection
    from news_prototype.editorial_preview import SECTIONS
    path = tmp_path / 'github.db'
    project = dict(full_name='Example/Map', created_at=NOW.isoformat(), description='AI mapping software',
                   fork=False, private=False, archived=False, disabled=False, stargazers_count=3)
    async def fetch(session, url):
        if url.startswith('https://api.github.com/search/repositories?'):
            assert 'sort=stars' in url and '2026-01-01' in url
            return json.dumps({'items': [project, dict(project, fork=True, full_name='a/fork'),
                dict(project, archived=True, full_name='a/archive'), dict(project, full_name='a/../bad'),
                dict(project, created_at='2020-01-01T00:00:00Z', full_name='a/old')]}).encode()
        assert url == 'https://github.com/example/map/releases.atom'
        return b'''<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>v1</title>
            <link href="https://github.com/example/map/releases/tag/v1"/>
            <updated>2026-01-02T10:00:00Z</updated></entry></feed>'''
    for stars in (3, 20):
        project['stargazers_count'] = stars
        report = await general_collection.collect_editorial(path, sources=[], github_repos=['Example/Map'],
            sensei=False, hacker_news=False, now=NOW, fetch=fetch)
        assert report['unique_revisions'] == 2
    def evaluate(row, topic, instructions):
        assert topic == 'github' and 'лицензию' in instructions
        return dict(score=8, confidence=1, tags=[], reason='Инструмент', summary='Карты',
                    identity=['project', 'new', 'v1'])
    with store.open_store(path) as db:
        assert db.execute('SELECT count(*) FROM publications').fetchone()[0] == 2
        groups, _ = editorial_selection.shortlist(db, now=NOW, model='offline', evaluate=evaluate, budget=2)
        assert len(groups) == 2
        for group in groups:
            assert SECTIONS[group['topic']] == 'Новинки GitHub'
            store.record_event(db, group['event_id'], expected_version=0, headline='Карты', topic='github',
                               revisions=[group['reports'][0]['revision']], recorded_at=NOW)


def test_github_topic_upgrade_preserves_pinned_editions(tmp_path, monkeypatch):
    from news_prototype import editorial_store as store
    path = tmp_path / 'before.db'
    with monkeypatch.context() as patcher:
        patcher.setattr(store, '_EVENT_SCHEMA', store._EVENT_SCHEMA.replace(", 'github'", ''))
        patcher.setattr(store, '_upgrade_event_topics', lambda db: None)
        with store.open_store(path) as db:
            ref = store.record_publication(db, item('https://example.com/news'), observed_at=NOW)
            store.record_event(db, 'old', expected_version=0, topic='science', headline='Наука',
                               revisions=[ref], recorded_at=NOW)
            parts = [{'body': 'Наука', 'events': [('old', 1)]}]
            issue = store.save_edition(db, 123, NOW.date(), 'morning', parts)
    with store.open_store(path) as db:
        assert store.read_edition(db, 123, issue) == parts
        assert store.read_event(db, 'old')['topic'] == 'science'
        store.record_event(db, 'new', expected_version=0, topic='github', headline='Проект',
                           revisions=[ref], recorded_at=NOW)
        assert db.execute('PRAGMA foreign_keys').fetchone()[0] == 1
        assert not db.execute('PRAGMA foreign_key_check').fetchall()
