import asyncio
import unittest
from unittest.mock import AsyncMock

from tests._testmongo import make_test_db
from news_prototype.paper_shadow import KEY, revise, tick, control


class Shadow(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.c = make_test_db().paper_shadow
        self.assertFalse(await self.put(1))
        await control(self.c, 'trial')

    async def test_studio_blocks_both_paths(self):
        await self.put(1)
        await control(self.c, 'studio')
        self.assertFalse(await tick(self.c, 10))
        self.assertFalse(await self.put(2))
        self.assertFalse(await control(self.c, 'wake'))
        with self.assertRaises(ValueError):
            await control(self.c, 'publish')

    async def put(self, n, version=1, event=None):
        return await revise(self.c, event or str(n), version, now=1, channel=-321,
                            message=n, due=10, expires=5000)

    async def test_limit_and_restart(self):
        accepted = await asyncio.gather(*(self.put(i) for i in range(1,11)))
        self.assertEqual(sum(accepted), 3)
        self.assertFalse(await tick(self.c, 9))
        decisions = await asyncio.gather(*(tick(self.c, 10) for _ in range(5)))
        self.assertEqual(sum(bool(x) for x in decisions), 1)
        self.assertFalse(await tick(self.c, 11))
        self.assertIn('event', await tick(self.c, 3010))

    async def test_revision(self):
        await self.put(1)
        self.assertTrue(await self.put(1))
        self.assertTrue(await self.put(2, 2, '1'))
        self.assertFalse(await self.put(3, 2, '1'))
        self.assertFalse(await self.put(2))
        self.assertTrue(await revise(self.c, '1', 3, now=5))
        self.assertFalse(await self.put(4, 4, '1'))
        self.assertNotIn('event', await tick(self.c, 10))

    async def test_wake_budget(self):
        await control(self.c, 'wake')
        wake = AsyncMock(side_effect=TimeoutError)
        self.assertFalse(await tick(self.c, 1, wake))
        await self.put(1)
        self.assertTrue(await self.put(1))
        for now in (5000,5001,13100,22000):
            await tick(self.c, now, wake)
        self.assertEqual(wake.await_count, 2)
        doc = await self.c.find_one({'_id':KEY})
        self.assertEqual(doc['probe'], 'unconfirmed')
        self.assertEqual(doc['items'][0]['state'], 'expired')

    async def test_pin_verified_storage_without_enabling_trial(self):
        from types import SimpleNamespace
        from news_prototype.paper_bridge import bind_storage
        await control(self.c, 'studio')
        chat = SimpleNamespace(id=-321, type='channel', title='Круги Бендера', username='public',
                               active_usernames=[], has_protected_content=False)
        get_chat = AsyncMock(return_value=chat)
        with self.assertRaises(ValueError):
            await bind_storage(self.c, -321, get_chat)
        chat.username = None
        self.assertEqual(await bind_storage(self.c, -321, get_chat), -321)
        chat.id = -322
        with self.assertRaises(ValueError):
            await bind_storage(self.c, -322, get_chat)
        self.assertFalse(await self.put(1))

    async def test_three_actual_slots_with_virtual_clock(self):
        slots = [(199,1798744013),(200,1798747373),(201,1798750373)]
        for message, due in slots:
            self.assertTrue(await revise(self.c, str(message), 1, now=1798741649,
                                         channel=-321, message=message, due=due, expires=due+3000))
        for message, due in slots:
            await tick(self.c, due-1)
            result = await tick(self.c, due+7)
            self.assertEqual(result['event'], str(message))
            self.assertFalse(await tick(self.c, due+8))
        doc = await self.c.find_one({'_id':KEY})
        self.assertEqual([i['state'] for i in doc['items']], ['would_send']*3)

    async def reserve_batch(self):
        from news_prototype.paper_dispatch import manifest, take_over
        await self.put(1)
        await self.put(2)
        rows = manifest((await self.c.find_one({'_id':KEY}))['items'])
        self.assertFalse(await take_over(self.c, rows, 2))
        await self.c.update_one({'_id':KEY}, {'$set':{'storage':-321}})
        self.assertFalse(await take_over(self.c, rows[:1], 2))
        self.assertTrue(await take_over(self.c, rows, 2))
        self.assertFalse(await control(self.c, 'trial'))

    async def test_copy_once_across_restart(self):
        from news_prototype.paper_dispatch import dispatch
        from types import SimpleNamespace
        await self.reserve_batch()
        copy = AsyncMock(return_value=SimpleNamespace(message_id=35))
        self.assertFalse(await dispatch(self.c, 9, copy))
        results = await asyncio.gather(*(dispatch(self.c, 10, copy) for _ in range(3)))
        self.assertEqual(results.count('sent'), 1)
        copy.assert_awaited_once_with(chat_id='@alcocoola', from_chat_id=-321,
                                      message_id=1, disable_notification=True)
        self.assertFalse(await dispatch(self.c, 11, copy))
        self.assertEqual(await dispatch(self.c, 3010, copy), 'sent')

    async def test_exact_expiry_never_copies(self):
        from news_prototype.paper_dispatch import dispatch
        await self.reserve_batch()
        copy = AsyncMock()
        self.assertEqual(await dispatch(self.c, 5000, copy), 'expired')
        copy.assert_not_awaited()
        doc = await self.c.find_one({'_id': KEY})
        self.assertEqual(sum(item['state'] == 'expired' for item in doc['items']), 1)

    async def test_invalid_receipt_stops_batch(self):
        from types import SimpleNamespace
        from news_prototype.paper_dispatch import dispatch
        await self.reserve_batch()
        copy = AsyncMock(return_value=SimpleNamespace(message_id=0))
        self.assertEqual(await dispatch(self.c, 10, copy), 'unknown')
        self.assertFalse(await dispatch(self.c, 3010, copy))
        copy.assert_awaited_once()

    async def test_uncertain_copy_stops_batch(self):
        from news_prototype.paper_dispatch import dispatch
        await self.reserve_batch()
        copy = AsyncMock(side_effect=TimeoutError)
        self.assertEqual(await dispatch(self.c, 10, copy), 'unknown')
        self.assertFalse(await dispatch(self.c, 3010, copy))
        copy.assert_awaited_once()

    async def test_two_ledgers_and_lost_handoff_ack(self):
        import json
        import sqlite3
        import tempfile
        from pathlib import Path
        from types import SimpleNamespace
        from news_prototype.paper_handoff import reserve, reconcile
        from news_prototype.paper_dispatch import take_over, dispatch
        from news_prototype.paper_bridge import stage
        from unittest.mock import Mock
        with tempfile.TemporaryDirectory() as folder, sqlite3.connect(':memory:') as db, sqlite3.connect(':memory:') as archive:
            root = Path(folder)
            db.executescript('CREATE TABLE posts(event PRIMARY KEY,status,message);'
                             'CREATE TABLE headlines(event PRIMARY KEY,day,topic,title);')
            slots = [dict(item=dict(event=str(n),draft=False,topic='science'),due=n*3100,delay=3100)
                     for n in (1,2)]
            (root/'hourly.json').write_text(json.dumps(dict(automatic=True,day='day',slots=slots,stop=9999)))
            (root/'automatic.json').write_text(json.dumps(dict(channel='@alcocoola')))
            await self.c.update_one({'_id':KEY},{'$set':{'storage':-321}})
            receipts = []
            for n, slot in enumerate(slots,1):
                upload = Mock(return_value=dict(chat=dict(id=-321),message_id=n))
                stage(archive, slot, 1, -321, upload, receipts.append, now=1)
                await revise(self.c, now=1, **receipts[-1])
            prepare = lambda item: ('title', None, None)
            with self.assertRaises(ValueError):
                reserve(root, db, archive, [receipts[0], receipts[1]|dict(due=99)], 2, prepare)
            self.assertFalse(db.execute('SELECT * FROM posts').fetchall())
            with self.assertRaises(ValueError):
                reserve(root, db, archive, [receipts[0]|dict(message=999), receipts[1]], 2, prepare)
            batch = reserve(root, db, archive, receipts, 2, prepare)
            self.assertTrue(await take_over(self.c, batch, 3))
            self.assertFalse(await take_over(self.c, batch, 4))
            self.assertEqual(reserve(root, db, archive, receipts, 4, prepare), batch)
            self.assertEqual(db.execute("SELECT count(*) FROM posts WHERE status!='rejected'").fetchone()[0],2)
            copy = AsyncMock(return_value=SimpleNamespace(message_id=35))
            self.assertEqual(await dispatch(self.c, 3100, copy), 'sent')
            item = (await self.c.find_one({'_id':KEY}))['items'][0]
            self.assertFalse(reconcile(db, item|dict(version=2)))
            self.assertTrue(reconcile(db, item))
            self.assertFalse(reconcile(db, item))
            self.assertEqual(db.execute("SELECT message FROM posts WHERE status='sent'").fetchone()[0],35)

            other = (await self.c.find_one({'_id':KEY}))['items'][1] | dict(state='withdrawn')
            self.assertFalse(reconcile(db, other | dict(message=999)))
            self.assertTrue(reconcile(db, other))
            self.assertFalse(reconcile(db, other))
            self.assertEqual(db.execute("SELECT status,message FROM posts WHERE event='2'").fetchone(), ('withdrawn',None))

    async def test_owner_veto_is_terminal_without_affecting_neighbours(self):
        from news_prototype.paper_dispatch import accept, dispatch, withdraw
        from types import SimpleNamespace
        await self.c.update_one({'_id':KEY},{'$set':{'storage':-321}})
        rows = [['a',1,-321,1,100,3400],['b',1,-321,2,3400,6600]]
        self.assertTrue(await accept(self.c,rows,5))
        await control(self.c,'stop')
        self.assertFalse(await withdraw(self.c,-999,1,7))
        results = await asyncio.gather(*(withdraw(self.c,-321,1,8) for _ in range(2)))
        self.assertEqual(results.count(True),1)
        copy = AsyncMock(return_value=SimpleNamespace(message_id=35))
        self.assertFalse(await dispatch(self.c,3401,copy))
        await control(self.c,'resume')
        self.assertFalse(await accept(self.c,rows,9))
        self.assertTrue(await accept(self.c,[rows[1], ['c',1,-321,3,6600,9900]],10))
        self.assertEqual(await dispatch(self.c,3402,copy),'sent')
        self.assertEqual(copy.await_args.kwargs['message_id'],2)
        self.assertFalse(await withdraw(self.c,-321,2,3403))

    async def test_live_protocol_replay_refill_and_pause(self):
        from news_prototype.paper_dispatch import accept, dispatch, replenish
        from types import SimpleNamespace
        await self.c.update_one({'_id':KEY},{'$set':{'storage':-321}})
        rows = [['a',1,-321,199,100,3400],['b',1,-321,200,3400,6600]]
        self.assertTrue(await accept(self.c,rows,5))
        self.assertTrue(await accept(self.c,rows,6))
        self.assertFalse(await accept(self.c,rows[:1],7))
        copy = AsyncMock(return_value=SimpleNamespace(message_id=35))
        await control(self.c,'stop')
        self.assertFalse(await dispatch(self.c,100,copy))
        await control(self.c,'resume')
        self.assertEqual(await dispatch(self.c,101,copy),'sent')
        wake = AsyncMock()
        await replenish(self.c,102,wake)
        await replenish(self.c,103,wake)
        wake.assert_awaited_once()
        self.assertTrue(await accept(self.c,[rows[1],['c',1,-321,201,6600,9800]],104))
        self.assertFalse(await dispatch(self.c,105,copy))
        copy.assert_awaited_once()

    async def test_short_intervals_and_no_catchup_burst(self):
        from news_prototype.paper_shadow import next_slot
        for minutes, guard in ((30,30),(45,45),(50,50),(70,50)):
            item = dict(due=120,expires=120+60*minutes)
            self.assertEqual(next_slot(item, 190), 190+60*guard)

    async def test_settings_ack_only_after_studio_readback(self):
        import json
        import tempfile
        from pathlib import Path
        from news_prototype import paper_settings as sync
        with tempfile.TemporaryDirectory() as folder:
            state = Path(folder)
            (state/'diagnostics.json').write_text(json.dumps(dict(result='preview',started='2026-12-31',
                calls=['private'],sources=dict(unique=17,secret='private'))))
            packet = sync.snapshot(state)
            self.assertNotIn('private',str(packet))
            self.assertIsNone(await sync.observe(self.c,packet,10))
            current = await self.c.find_one({'_id':sync.KEY})
            change = await sync.request_change(self.c,current,'spacing','45')
            with self.assertRaises(ValueError):
                await sync.request_change(self.c,current,'tone','2')
            self.assertEqual(await sync.observe(self.c,packet,11),change)
            sync.apply(state, change)
            self.assertIsNone(await sync.observe(self.c,sync.snapshot(state),12))
            current = await self.c.find_one({'_id':sync.KEY})
            self.assertNotIn('change',current)
            self.assertEqual(current['values']['spacing'],45)
            sync.apply(state,await sync.request_change(self.c,current,'tone','2'))
            self.assertEqual(sync.snapshot(state)['values']['tone'],'2')
            self.assertTrue((await self.c.find_one({'_id':KEY}))['trial'])

    async def test_offline_studio_exhausts_stock_then_reconnects(self):
        from news_prototype.paper_dispatch import accept, dispatch, replenish
        from types import SimpleNamespace
        await self.c.update_one({'_id':KEY},{'$set':{'storage':-321}})
        rows = [[str(i),1,-321,i+1,100+3600*i,3700+3600*i] for i in range(4)]
        self.assertTrue(await accept(self.c,rows[:3],5))
        copy = AsyncMock(return_value=SimpleNamespace(message_id=42))
        wake = AsyncMock(side_effect=[TimeoutError,TimeoutError,TimeoutError,set()])
        for now in (100,3700,7300):
            self.assertEqual(await dispatch(self.c,now,copy),'sent')
            await asyncio.gather(*(replenish(self.c,now,wake) for _ in range(3)))
            self.assertEqual((await self.c.find_one({'_id':KEY}))['probe'],'unconfirmed')
        self.assertFalse(await dispatch(self.c,10899,copy))
        await replenish(self.c,10900,wake)
        self.assertEqual(wake.await_count,4)
        self.assertFalse(await dispatch(self.c,10900,copy))
        self.assertTrue(await accept(self.c,rows[2:],10901))
        self.assertEqual(await dispatch(self.c,10902,copy),'sent')
        self.assertEqual([call.kwargs['message_id'] for call in copy.await_args_list],list(range(1,5)))
