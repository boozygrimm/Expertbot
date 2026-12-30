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
    assert collect.call_count == 1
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
        cycle.refill(root,NOW,lambda _:dict(result='preview',preview=dict(channel=dict(posts=1))),lambda:NOW)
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


@pytest.mark.parametrize('citation', [['supports', 1], 1, '[1]', 999, 'неверная форма'])
def test_manual_single_document_citation(citation):
    model = Mock(model='fixture', writer='fixture', stopped=False)
    model.return_value = dict(headline='Сон', body='Участники осознали, что спят.',
                              claims={'Участники осознали сон': citation})
    args = (model, NOW, 'science', 'https://example.org/sleep', dict(title='Сны', metadata={}),
            'Участники осознали сон. ' * 240, '1')
    if citation == 999:
        with pytest.raises(manual.DraftError, match='review_reference'):
            manual.compose(*args)
    elif citation != 'неверная форма':
        assert manual.compose(*args)[0]['headline'] == 'Сон'
        assert 'Источник один' in model.call_args.args[1]
    else:
        with pytest.raises(manual.DraftError, match='citation_format'):
            manual.compose(*args)
