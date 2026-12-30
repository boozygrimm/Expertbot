from datetime import datetime, timedelta, timezone
from unittest.mock import Mock

import pytest
import requests

from key_rotation import Rotation
from news_prototype import editorial_channel as channel, editorial_hourly as hourly
from news_prototype import editorial_preview as preview, editorial_reserve as reserve
from news_prototype import editorial_scout, editorial_selection, editorial_store, owner_discovery

NOW = datetime(2026, 12, 30, 9, tzinfo=timezone.utc)


def test_sparse_and_busy(tmp_path):
    items = [dict(event=str(i), draft=False, headline='Заметка', id=i) for i in range(3)]
    plan = dict(day=NOW.date().isoformat(), dry_run=True, items=items)
    data = hourly.build(tmp_path, plan, NOW, lambda i: ('Заметка', None, None))
    slots = data['slots']
    assert len(slots) == 3 and slots[-1]['due'] - slots[0]['due'] > 8 * 3600
    cfg = channel.settings(tmp_path)
    times = [i['minute'] for i in channel.schedule(items, NOW, cfg) if 'event' in i]
    assert times == [(s['due'] // 60) % 1440 for s in slots]
    assert channel.paced(cfg, 420, 15) == cfg
    assert not list(channel.schedule([], NOW, cfg))


@pytest.mark.parametrize('error,attempts', [({}, 2), ({'message': 'global capacity'}, 1),
    ({'details': [{'violations': [{'quotaId': 'RequestsPerProject'}]}]}, 2)])
def test_quota_scope(monkeypatch, error, attempts):
    limited = Mock(status_code=429, headers={})
    limited.json.return_value = {'error': error}
    ok = Mock(status_code=200)
    ok.json.return_value = {'candidates': [{'finishReason': 'STOP', 'content': {'parts': [{'text': '{}'}]}}]}
    post = Mock(side_effect=[limited, ok])
    monkeypatch.setattr(requests.Session, 'post', post)
    monkeypatch.setattr(preview.time, 'sleep', lambda _: None)
    with editorial_store.open_store(':memory:') as db:
        client = preview.FreeModel(db, provider='gemini', model=preview.FLASH, key=Rotation(['first', 'second']),
            confirmed=True, limits=editorial_store.PROVIDER_LIMITS)
        backup = Mock(stopped=False, model='backup', return_value={})
        preview.ProviderRoutes({'flash': client, 'groq': backup})('review', '', {})
        assert post.call_count == attempts
        assert backup.called == (attempts == 1)
        scope = db.execute('SELECT scope FROM provider_pauses').fetchone()[0]
        assert (scope == 'gemini') == (attempts == 1)


def test_hold_and_reserve():
    with editorial_store.open_store(':memory:') as db:
        ref = editorial_store.record_publication(db, dict(source_id='github_new', url='https://github.com/user/project',
            title='Новый процессор', published_at=NOW.isoformat()), observed_at=NOW)
        reserve.remember(db, {ref:'suspicious_distribution'}, NOW)
        decisions = {}
        for hours, expected in [(1, 'suspicious_distribution'), (30, 'deferred')]:
            editorial_selection.shortlist(db, now=NOW + timedelta(hours=hours), model='test', evaluate=None,
                                          decisions=decisions, shelf=3)
            assert decisions[ref] == expected
    assert reserve.optional({'a': {}, 'b': {'mirrors':['a']}, 'c': {}}, {'claim': {'b': 1}}) == {'a'}
    assert reserve.optional({'a': {}, 'b': {}}, {'claim': {'b': 1}}) == set()


@pytest.mark.asyncio
async def test_shared_reddit_pause():
    scout = editorial_scout.Scout()
    calls = []
    async def get(url):
        calls.append(url)
        raise owner_discovery.DiscoveryFetchError('HTTP 429')
    with pytest.raises(owner_discovery.DiscoveryFetchError):
        await scout.community('a', 'a', get, NOW, NOW)
    with pytest.raises(editorial_scout.RedditPaused):
        await scout.community('b', 'b', get, NOW, NOW)
    assert calls == ['a']


def test_reader_interest_and_section_veto():
    assert editorial_selection._profile(dict(title='Франция допустила перехват российских ракет над Украиной. Штаб космических сил.',
        summary='', url='https://example.org/story', hints='general')) is None
    with editorial_store.open_store(':memory:') as db:
        for n in range(3):
            editorial_store.record_publication(db, dict(source_id='wire', url=f'https://example.org/{n}',
                title=f'Новый процессор {n}', published_at=NOW.isoformat()), observed_at=NOW)
        def evaluate(row, *_):
            index = int(row['url'][-1])
            return dict(score=[9, 7, 5][index], section=['skip','games','technology'][index],
                        hook=['none','play','none'][index], summary='Интересная новость', reason='Описание',
                        tags=[], confidence=0.9)
        groups, stats = editorial_selection.shortlist(db, now=NOW, model='test', evaluate=evaluate, budget=3)
        assert stats['off_topic'] == stats['below_threshold'] == 1
        assert len(groups) == 1 and groups[0]['topic'] == 'games'
        assert not editorial_selection.shortlist(db, now=NOW, model='test', evaluate=None, threshold=8)[0]


def test_blind_exam(tmp_path, monkeypatch, capsys):
    from news_prototype import editorial_exam as exam
    monkeypatch.setattr(exam.editorial_env, 'read', lambda _: {'GEMINI_KEYS': 'test'})
    sizes = []
    def fake(self, stage, prompt, data):
        sizes.append(len(data['entries']))
        return {k: dict(section='technology', hook='useful', score=5, confidence=.9,
                        summary='Новость', reason='Полезно', tags=[]) for k in data['entries']}
    monkeypatch.setattr(exam.Examiner, '__call__', fake)
    with editorial_store.open_store(':memory:') as db:
        for n in range(30):
            editorial_store.record_publication(db, dict(source_id='wire', url=f'https://example.org/{n}',
                title=f'Новый процессор {n}', published_at=NOW.isoformat()), observed_at=NOW)
        exam.run(tmp_path, db, tmp_path/'exam.json')
        assert not db.execute('SELECT 1 FROM assessments').fetchone()
    assert sizes == [5]*12 + [10]*3 + [15]*2
    assert preview.FLASH not in capsys.readouterr().out
    exam.main(tmp_path, ['reveal'])
    assert preview.FLASH in capsys.readouterr().out


@pytest.mark.parametrize('stage,first', [('batch','gemini'), ('review','flash')])
def test_gemini_mutual_reserve_same_account(monkeypatch, stage, first):
    limited = Mock(status_code=429, headers={})
    limited.json.return_value = {'error': {'message': 'per project'}}
    ok = Mock(status_code=200)
    ok.json.return_value = {'candidates':[{'finishReason':'STOP','content':{'parts':[{'text':'{"ok":true}'}]}}]}
    post = Mock(side_effect=[limited, ok])
    monkeypatch.setattr(requests.Session, 'post', post)
    with editorial_store.open_store(':memory:') as db:
        pool = Rotation(['fixture'])
        clients = {k: preview.FreeModel(db, key=pool, model=m, provider='gemini', confirmed=True,
                   limits=editorial_store.PROVIDER_LIMITS, gemini={'interval_ms':0})
                   for k,m in [('gemini', preview.DIRECT['gemini']), ('flash',preview.FLASH)]}
        clients['groq'] = Mock(model='backup', stopped=False)
        router = preview.ProviderRoutes(clients)
        assert router(stage, '', {}) == {'ok':True}
        assert clients[first].model in post.call_args_list[0].args[0]
        assert router.writer != clients[first].model
        clients['groq'].assert_not_called()


def test_product_discovery_not_release():
    url = 'https://www.iterx.ai/en/download'
    page = dict(url=url, resolved=url, declared=url, metadata={}, text='IterX product features ' * 20)
    rows = [dict(source_id='exploitex', title='Нашли IterxAI')]
    assert editorial_scout.resource(page, rows) == 'www.iterx.ai'
    assert not editorial_scout.resource(page | {'resolved':'https://other.org'}, rows)
    assert editorial_scout.link_rank('https://www.nexusmods.com/game/mods/123') < editorial_scout.link_rank('https://www.nexusmods.com/game/images/123')
