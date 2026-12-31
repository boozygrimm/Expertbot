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

    async def test_uncertain_copy_stops_batch(self):
        from news_prototype.paper_dispatch import dispatch
        await self.reserve_batch()
        copy = AsyncMock(side_effect=TimeoutError)
        self.assertEqual(await dispatch(self.c, 10, copy), 'unknown')
        self.assertFalse(await dispatch(self.c, 3010, copy))
        copy.assert_awaited_once()
