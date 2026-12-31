from datetime import datetime, timedelta
from unittest.mock import Mock

import pytest
from aiohttp.test_utils import TestClient, TestServer

from news_prototype import editorial_bridge as bridge, editorial_cycle as cycle
from news_prototype import editorial_hourly as hourly, editorial_manual as manual
from news_prototype import editorial_publish as publisher

NOW = datetime(2026,12,30,9,tzinfo=hourly.ZONE)


def plan(events):
    return dict(dry_run=True, day=NOW.date().isoformat(), items=[dict(event=e, draft=False) for e in events])


def test_rolling_opt_in_and_no_burst(tmp_path, monkeypatch):
    root = tmp_path
    monkeypatch.setattr(cycle,'prepare',Mock())
    collect = Mock(return_value=dict(result='preview',preview=dict(channel=dict(posts=2))))
    bridge.write_json(root/'channel-plan.json',plan(['a','b']))
    cycle.refill(root,NOW,collect,lambda:NOW)
    collect.assert_not_called()
    bridge.write_json(root/'automatic.json',dict(channel=publisher.CHANNEL))
    cycle.refill(root,NOW,collect,lambda:NOW)
    cycle.refill(root,NOW,collect,lambda:NOW)
    collect.assert_called_once_with(root, 3)
    assert not hourly.due(root,NOW.timestamp())
    clock = lambda: NOW.timestamp()+120
    data, slot = hourly.due(root,clock())
    send=Mock(return_value=1)
    hourly.dispatch(root,data,slot,send,clock)
    assert len(send.call_args.args[0]['items']) == 1
    assert not hourly.due(root,clock())
    bridge.write_json(root/'channel-plan.json',plan(['b','c']))
    later=NOW+timedelta(hours=1)
    data=cycle.load(root/'hourly.json')
    data['slots'][1]['due']=int(later.timestamp()+300)
    bridge.write_json(root/'hourly.json',data)
    cycle.refill(root,later,collect,lambda:later)
    collect.assert_called_with(root, 2)
    assert [s['item']['event'] for s in cycle.load(root/'hourly.json')['slots']] == ['a','b','c']
    (root/'automatic.json').unlink()
    assert not hourly.due(root,later.timestamp()+500)
    cycle.main(root,'auto-off')
    assert not (root/'hourly.json').exists()


def test_manual_one_story_without_assessment():
    model = Mock(model='fixture', writer='fixture', stopped=False)
    model.return_value = dict(headline='Теперь вдвоём', body='Головоломки можно проходить вдвоём.',
        claims={'В одной партии могут участвовать два игрока.': {'1':['supports','два игрока']}})
    post, _ = manual.compose(model, NOW, 'games', 'https://example.org/post',
        dict(title='Игра Маяк',metadata={}), 'Доступен кооператив: два игрока на партию.', '1')
    assert post['urls']==['https://example.org/post']
    assert model.call_count==1 and model.call_args.args[0]=='review'
    assert 'discovered_at' in model.call_args.args[2]['documents']['1']


@pytest.mark.asyncio
async def test_story_separate_permission(tmp_path):
    app=bridge.preview_app(tmp_path/'preview.json',1,'a'*64)
    with pytest.raises(ValueError):
        bridge.enable_story(app,tmp_path,'a'*64,['a'*64])
    bridge.enable_story(app,tmp_path,'b'*64,['a'*64])
    async with TestClient(TestServer(app)) as client:
        for key,status in [('a',401),('b',400)]:
            reply=await client.post('/story',json=dict(topic='games',url='https://127.0.0.1/'),
                                    headers={'Authorization':'Bearer '+key*64})
            assert reply.status==status


def test_no_auto_publish_stale_day_or_interrupted():
    # Stale plan and an interrupted delivery must never silently restart.
    from tempfile import TemporaryDirectory
    from pathlib import Path
    with TemporaryDirectory() as folder:
        root = Path(folder)
        bridge.write_json(root/'automatic.json',dict(channel=publisher.CHANNEL))
        bridge.write_json(root/'channel-plan.json',plan(['a']) | {'day':'2020-01-01'})
        cycle.refill(root,NOW,lambda *_:dict(result='preview',preview=dict(channel=dict(posts=1))),lambda:NOW)
        assert not (root/'hourly.json').exists()
        bridge.write_json(root/'hourly.json',dict(automatic=True, slots=[dict(state='started')]))
        with pytest.raises(SystemExit):
            cycle.refill(root,NOW+timedelta(hours=2),Mock(),lambda:NOW)


@pytest.mark.asyncio
async def test_read_only_queue_has_no_attachments(tmp_path):
    bridge.write_json(tmp_path/'hourly.json', dict(slots=[dict(due=int(NOW.timestamp()),
        item=dict(attachments={'image':'private'},rich_message=dict(blocks=[dict(text='Заголовок')])))]))
    app=bridge.preview_app(tmp_path/'preview.json',1,'a'*64)
    async with TestClient(TestServer(app)) as client:
        assert (await client.get('/queue')).status==401
        result=await client.get('/queue',headers={'Authorization':'Bearer '+'a'*64})
        data=await result.json()
        assert '09:00 · Заголовок' in data['text'] and 'private' not in data['text']


def test_manual_sleep_article_without_service_fields():
    model = Mock(model='fixture', writer='fixture', stopped=False)
    model.return_value = dict(headline='Сон', body='Участники осознали, что спят.')
    text = ('Участники осознали сон. ' * 250)[:5767]
    post, _ = manual.compose(model, NOW, 'science', 'https://example.org/sleep',
                             dict(title='Сны', metadata={}), text, '1')
    assert post['headline'] == 'Сон'
    _, prompt, data = model.call_args.args
    assert 'claims' not in prompt and 'supports' not in prompt
    assert data['documents']['1']['text'] == text


@pytest.mark.asyncio
@pytest.mark.parametrize('dated,full', [(True, False), (False, False), (True, True)])
async def test_automatic_science_reads_link_to_last_paragraph(tmp_path, monkeypatch, dated, full):
    from collections import Counter
    from news_prototype import editorial_worker as worker, editorial_intake as intake, editorial_store as store
    from news_prototype import editorial_preview as paper, editorial_channel as channel
    url = 'https://naked-science.ru/article/psy/kak-lyudi-osoznayut-chto-oni-vidyat-son'
    telegram = 'https://t.me/nsmag/16718'
    title = 'Эксперимент показал, как люди осознают, что они видят сон'
    text = title + '. ' + 'Об исследовании. '*330 + 'В конце участники описали свои ощущения.'
    image = dict(kind='article_image', url='https://naked-science.ru/photo.jpg')
    async def fetch(target, *, for_review, redirects=False):
        assert for_review
        if target == telegram:
            return dict(resolved_url=target, summary=title+' '+url, metadata=dict(kind='telegram',
                        author='nsmag', article_markup=True, published_at=NOW.isoformat()))
        assert target == url and not redirects
        return dict(resolved_url=url, title=title, summary=text, media=image,
                    metadata=dict(published_at=NOW.isoformat() if dated else None))
    monkeypatch.setattr(intake.article_fetch, 'fetch_article', fetch)
    with store.open_store(':memory:') as db:
        ref = store.record_publication(db, dict(source_id='nakedscience', url=telegram,
            title=title, published_at=NOW.isoformat()), observed_at=NOW)
        pages = await worker.prepare_sources(db, [ref])
        if full:
            pages.update({str(i): {'error':'unavailable'} for i in range(39)})
        approved = worker.automatic_decisions(db, pages, {})
        def register(hit, parent):
            worker.attach_article(db, pages, NOW, hit, parent, set(), approved, {})
        await intake.follow(pages, approved, NOW, lambda:False, Counter(), register)
        assert len(pages) <= 40
        docs = worker.reviewed_documents(pages, worker.automatic_decisions(db, pages, {}))
        groups = [dict(topic='science', event_id='sleep', reports=[dict(revision=ref)])]
        model = Mock(model='fixture', writer='fixture', stopped=False,
                     return_value=dict(headline='Как распознать сон', body='Участники описали ощущения.'))
        result = paper.preview(db, 1, now=NOW, day=NOW.date(), slot='morning', model=model, prepared=groups,
                               documents=docs, dossiers=worker.linked_dossiers(groups,pages,docs), reviews=1)
        assert text in model.call_args.args[2]['documents']['1']['text']
        post, = result['posts']
        assert url in post['urls'] and pages[post['refs'][0]]['media'] == image
        publisher.prepare(dict(topic='science',rich_message=dict(blocks=channel.rich_blocks(post,None))))


def test_failed_article_search_uses_only_public_caption():
    from news_prototype import editorial_store as store, editorial_worker as worker
    with store.open_store(':memory:') as db:
        ref = store.record_publication(db, dict(source_id='nakedscience', url='https://t.me/nsmag/42',
            title='Как люди осознают сон https://example.org/private?foo=secret', published_at=NOW.isoformat()), observed_at=NOW)
        groups = [dict(topic='science',reports=[dict(revision=ref)])]
        assert list(worker.search_plan(db, groups, {ref:dict(metadata=dict(kind='telegram'))}, 1)) == ['Как люди осознают сон']


def test_writer_resumes_across_runs_and_skips_paused_keys(tmp_path):
    from news_prototype.editorial_worker import WriterRotation
    root = tmp_path/'state'
    keys = ['one','two','three']
    assert WriterRotation(root, keys).take() == 'one'
    writer = WriterRotation(root, keys)
    assert writer.take_numbered(eligible=lambda k: k!='two') == (3,'three')
    assert writer.cursor.read_text() == '3'
    assert WriterRotation(root, keys).take() == 'one'


def test_no_refill_after_last_available_slot(tmp_path):
    bridge.write_json(tmp_path/'automatic.json',dict(channel=publisher.CHANNEL))
    now=NOW.replace(hour=20,minute=29)
    collect=Mock()
    cycle.refill(tmp_path,now,collect,lambda:now)
    collect.assert_not_called()


def test_all_day_preserves_last_delay_across_midnight(tmp_path, monkeypatch):
    monkeypatch.setattr(cycle,'prepare',Mock())
    bridge.write_json(tmp_path/'channel.json',dict(start=0,evening=1440))
    bridge.write_json(tmp_path/'automatic.json',dict(channel=publisher.CHANNEL))
    now = NOW.replace(hour=0,minute=1)
    earliest = int(now.timestamp())+2700
    bridge.write_json(tmp_path/'hourly.json',dict(day='2020-01-01',automatic=True,slots=[],next=earliest))
    bridge.write_json(tmp_path/'channel-plan.json',plan(['a','b','c','d']))
    cycle.refill(tmp_path,now,Mock(return_value=dict(result='preview',preview=dict(channel=dict(posts=4)))),lambda:now)
    slots = cycle.load(tmp_path/'hourly.json')['slots']
    assert len(slots)==3 and slots[0]['due']==earliest
