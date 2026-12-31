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
