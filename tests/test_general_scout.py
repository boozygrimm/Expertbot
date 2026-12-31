"""Offline trial discovery, including real registry, SQLite and review boundary."""
import base64
from datetime import datetime, timedelta, timezone
import json
import sys

import pytest

from news_prototype import (editorial_channel, editorial_comments, editorial_scout as scout,
                            editorial_store, editorial_worker as worker, general_collection)

NOW = datetime(2026, 12, 30, 8, tzinfo=timezone.utc)
URL = 'https://github.com/loganknox/librefilenow'


def channel(ad=''):
    return f'''<div class="tgme_widget_message" data-post="exploitex/42">
    <div class="tgme_widget_message_text js-message_text">Посмотрите {ad}
    <a href="{URL}?utm_source=telegram">утилиту</a></div>
    <time datetime="{NOW.isoformat()}"></time></div>'''.encode()


@pytest.mark.asyncio
async def test_pipeline(tmp_path, monkeypatch, capsys):
    targets = scout.registry(editorial_channel.validated({}))
    targets['sources'] = [s for s in targets['sources'] if s['id'] in {'exploitex','trend_daily','reddit_science'}]
    cycle = scout.Scout()
    path = tmp_path / 'editorial.db'

    async def get(session, url):
        if 't.me/' in url:
            return channel()
        if '/trending' in url:
            return b'<article><h2><a href="/loganknox/librefilenow">project</a></h2><p>Media tools</p></article>'
        if 'reddit' in url:
            raise ValueError('blocked')
        assert 'ycombinator' in url
        return f'''<rss><channel><item><title>Utility</title><link>{URL}</link>
        <comments>https://news.ycombinator.com/item?id=55</comments><pubDate>{NOW.isoformat()}</pubDate>
        </item></channel></rss>'''.encode()

    result = await general_collection.collect_editorial(path, now=NOW, scout=cycle, fetch=get,
        github_new=False, sensei=False, **targets)
    assert result['sources']['reddit_science']['error_type']
    assert set(cycle.threads[URL]) == {'exploitex', 'hacker_news'}
    assert result['sources']['trend_daily']['received'] == 1
    assert not list(scout.telegram(channel('Реклама'), 'exploitex', NOW, NOW))
    body = b'Original project documentation. ' * 12

    async def github(session, name):
        if name.endswith('/git/trees/HEAD'):
            return dict(tree=[dict(type='tree',path='src')])
        if name.endswith('/readme'):
            return dict(type='file', encoding='base64', content=base64.b64encode(body).decode(), size=len(body), sha='abc')
        return dict(full_name='loganknox/librefilenow', html_url=URL, owner=dict(login='loganknox'),
                    created_at='2026-12-25T20:16:17Z', description='Media tools', fork=False,
                    private=False, archived=False, disabled=False)
    monkeypatch.setattr(worker, '_github_json', github)
    with editorial_store.open_store(path) as db:
        ref = db.execute("SELECT revision FROM publication_sources WHERE source_id='exploitex'").fetchone()[0]
        pages = await worker.prepare_sources(db, [ref])
        docs = worker.reviewed_documents(pages, worker.automatic_decisions(db, pages, {}))
        assert docs[ref]['discovered'] and 'Посмотрите' not in docs[ref]['text']
    monkeypatch.setattr(sys, 'argv', ['news', 'find', '--root', str(tmp_path), '--snapshot', 'librefilenow'])
    worker.main()
    assert 'exploitex' in capsys.readouterr().out


@pytest.mark.asyncio
async def test_comments_are_optional_and_deduplicated():
    doc = {'url': URL}
    thread = 'https://www.reddit.com/comments/test'
    threads = {URL: {'reddit_science': thread, 'hacker_news': 'https://news.ycombinator.com/item?id=10'}}
    async def get(session, url):
        if 'algolia' in url:
            raise TimeoutError
        row = dict(kind='t1', data=dict(id='a1', author='reader', body='Tested on Linux. ' * 8))
        return json.dumps([{}, {'data': {'children': [row, row]}}])
    stats = await editorial_comments.enrich({'r': doc}, threads, 5, lambda: False, get)
    assert 'TimeoutError' in stats.values() and len(doc['discussion']) == 1
    assert not await editorial_comments.enrich({'r': doc}, threads, 0, lambda: False, get)


def test_reddit_links_and_toggles():
    row = dict(created_utc=NOW.timestamp(), url=URL, id='test', title='Project')
    raw = json.dumps({'data': {'children': [{'data': row}, {'data': row | {'promoted': True}}]}})
    assert len(list(scout.reddit(raw, NOW - timedelta(days=1), NOW))) == 1
    cfg = editorial_channel.validated(dict(trending=0, science=0, hn=0))
    registry = scout.registry(cfg)
    assert not registry['hacker_news']
    assert not {'trend_daily', 'reddit_science'}.intersection(s['id'] for s in registry['sources'])
    with pytest.raises(ValueError):
        editorial_channel.validated(dict(comments=6))


@pytest.mark.asyncio
async def test_reddit_atom_fallback():
    cycle = scout.Scout()
    src = next(s for s in scout.registry(scout.DEFAULTS)['sources'] if s['id'] == 'reddit_science')
    async def get(url):
        if 'json' in url:
            raise ValueError('unavailable')
        return f'''<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Study</title>
            <link href="https://www.reddit.com/r/science/comments/abc/new/"/>
            <updated>{NOW.isoformat()}</updated><content type="html">
            &lt;a href="{URL}"&gt;[link]&lt;/a&gt;</content></entry></feed>'''.encode()
    result = await cycle.read(src, get, NOW, NOW)
    assert result[0]['url'] == URL and cycle.fallback == ['reddit_science']


def test_watch_and_chart():
    registry = scout.registry(scout.DEFAULTS, dict(users=['developer'], releases=['team/app']))
    assert registry['github_repos'] == ['team/app']
    assert any(s['id'] == 'watch_developer' for s in registry['sources'])
    with pytest.raises(ValueError):
        scout.registry(scout.DEFAULTS, dict(users=['../not-a-login']))
    rows = list(scout.activity(json.dumps([dict(type='WatchEvent', created_at=NOW.isoformat(),
                    repo={'name': 'Team/App'})]), NOW, NOW))
    assert rows[0]['url'] == 'https://github.com/team/app'
    assert editorial_comments.suggestions({'a': {'url': URL, 'discussion': [dict(text=rows[0]['url'], url='via')]}}) == [dict(url=rows[0]['url'], via='via')]


def test_article_date_and_provenance():
    stamp = (NOW - timedelta(days=2)).isoformat()
    url = 'https://example.org/news'
    page = dict(url=url, resolved=url, declared=url, published_at=NOW.isoformat(), text='Details. ' * 60,
        flags=['check_date'], metadata=dict(article_markup=True, canonical=url, author='Editor', published_at=stamp,
            matched_article=dict(url=url, author='Editor', title='Original', date=stamp)))
    rows = [dict(source_id='ulta_games')]
    assert scout.article_author(page, rows, {}) == 'Editor'
    assert not scout.article_author(page, rows, {'ulta_games': {}})
    assert not scout.article_author(page | {'declared': URL}, rows, {})


def test_latest_funnel(tmp_path):
    from news_prototype.editorial_diagnostics import scout_summary
    worker.write_json(tmp_path / 'collection.json', {'sources': {'exploitex': dict(received=1, error_type=None)}})
    worker.write_json(tmp_path / 'leads.json', {URL: {'exploitex': None}})
    worker.write_json(tmp_path / 'selection.json', [{'reports': [{'url': URL}]}])
    assert 'exploitex: 1 / 1 / 0' in scout_summary(tmp_path)


@pytest.mark.parametrize('title,hint,expected', [
    ('TinyASR распознаёт речь в браузере', 'technology', 'ai'),
    ('IterxAI проектирует гаджеты', 'technology', 'ai'),
    ('Учёные обнаружили молекулу с помощью ИИ', 'science', 'science'),
    ('Игровой патч меняет ИИ противников', 'games', 'games'),
])
def test_single_section(title, hint, expected):
    from news_prototype.editorial_selection import _profile
    assert _profile(dict(title=title, summary='', hints=hint, url='https://example.org/story')) == expected


@pytest.mark.asyncio
async def test_unavailable_site_retains_real_post_only():
    cycle = scout.Scout()
    async def get(url):
        return channel('В одной партии теперь могут участвовать два игрока. ' * 5)
    item, = await cycle.read(dict(id='exploitex', location='exploitex', name='Эксплойт'), get, NOW, NOW)
    with editorial_store.open_store(':memory:') as db:
        ref = editorial_store.record_publication(db, item | dict(source_id='exploitex'), observed_at=NOW)
        docs = {}
        scout.restore_posts(db, cycle, docs, {ref:'restricted_or_conflicting'})
        assert not docs
        scout.restore_posts(db, cycle, docs, {ref:'unavailable'})
        assert docs[ref]['origin'] == 'https://t.me/exploitex/42'
        assert len(docs[ref]['text']) > 200 and not docs[ref]['primary']
