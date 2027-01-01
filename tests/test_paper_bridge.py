import sqlite3
import unittest
from unittest.mock import Mock, AsyncMock, patch

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer
from news_prototype.paper_bridge import receiver, stage


class Bridge(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        self.slot = dict(item=dict(event='e', topic='science', selection_score=8, draft=False), due=120, delay=60)
        self.upload = Mock(return_value=dict(chat=dict(id=-321), message_id=10))
        self.notify = Mock()

    def send(self, **kwargs):
        return stage(self.db, self.slot, 1, -321, self.upload, self.notify, now=100, **kwargs)

    def test_filter_before_network(self):
        self.assertEqual(self.send(minimum=9), 'filtered')
        self.slot['item'].pop('selection_score')
        self.assertEqual(self.send(minimum=7), 'filtered')
        self.slot['state'] = 'sent'
        self.assertEqual(self.send(), 'ineligible')
        self.upload.assert_not_called()

    def test_expired_at_boundary_before_upload(self):
        self.assertEqual(stage(self.db, self.slot, 1, -321, self.upload, self.notify, now=180), 'expired')
        self.upload.assert_not_called()
        self.notify.assert_not_called()

    def test_wrong_upload_channel_is_not_a_receipt(self):
        self.upload.return_value['chat']['id'] = -777
        self.assertEqual(self.send(), 'unknown')
        self.assertEqual(self.send(), 'unknown')
        self.upload.assert_called_once()
        self.notify.assert_not_called()

    def test_changed_content_requires_new_version(self):
        self.assertEqual(self.send(), 'confirmed')
        self.slot['item']['topic'] = 'games'
        self.assertEqual(self.send(), 'conflict')
        self.upload.assert_called_once()
        self.notify.assert_called_once()

    def test_ambiguous_telegram(self):
        self.upload.side_effect = TimeoutError
        with self.assertRaises(TimeoutError):
            self.send()
        self.assertEqual(self.send(), 'unknown')
        self.upload.assert_called_once()

    async def test_lost_render_receipt(self):
        self.notify.side_effect = [TimeoutError, None]
        with self.assertRaises(TimeoutError):
            self.send(minimum=8)
        self.assertEqual(self.send(), 'confirmed')
        self.upload.assert_called_once()
        data = self.notify.call_args.args[0]
        app = web.Application()
        app.router.add_post("/", receiver(None, "x"*32, -321))
        key = 'x'*32
        headers = {'Authorization':'Bearer '+key}
        async with TestClient(TestServer(app)) as client:
            with patch('news_prototype.paper_shadow.revise', new_callable=AsyncMock) as revise:
                self.assertEqual((await client.post('/', json=data)).status, 401)
                for change in (dict(channel=-123), dict(destination='public')):
                    self.assertEqual((await client.post('/', json=data|change, headers=headers)).status, 400)
                revise.assert_not_called()
                self.assertEqual((await client.post('/', json=data, headers=headers)).status, 200)
                self.assertEqual(revise.call_args.kwargs['score'], 8)

    async def test_mongo_channel_roundtrip(self):
        from bson.int64 import Int64
        collection = AsyncMock()
        collection.find_one.return_value = {'storage': Int64(-1001234567890)}
        app = web.Application()
        key = 'x'*32
        app.router.add_post('/', receiver(collection, key, None))
        self.send()
        data = self.notify.call_args.args[0] | dict(channel=-1001234567890)
        async with TestClient(TestServer(app)) as client:
            with patch('news_prototype.paper_shadow.revise', new_callable=AsyncMock) as revise:
                response = await client.post('/', json=data, headers={'Authorization':'Bearer '+key})
                self.assertEqual(response.status, 200)
                self.assertIs(type(revise.call_args.kwargs['channel']), int)
