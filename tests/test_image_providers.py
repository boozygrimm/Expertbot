import asyncio
import base64
import io
import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

from aiohttp import web
from PIL import Image

os.environ.setdefault('MONGO_URI', 'mongodb://localhost:27017')
os.environ.setdefault('TELEGRAM_TOKEN', '123456:TESTTOKEN')

from handlers import image_gen, image_providers as providers


def image_bytes():
    output = io.BytesIO()
    Image.new('RGB', (16, 16), 'red').save(output, format='PNG')
    return output.getvalue()


class ProviderHttpTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.image = image_bytes()
        self.calls = []
        self.primary_status = 200
        self.primary_raw = None
        self.primary_result = {'success': True, 'result': {'image': base64.b64encode(self.image).decode()}}
        self.backup_status = 200
        self.backup_image = self.image
        self.app = web.Application()
        self.app.router.add_post('/cloud/{account}', self.cloud)
        self.app.router.add_post('/ovh', self.ovh)
        self.runner = web.AppRunner(self.app)
        await self.runner.setup()
        self.site = web.TCPSite(self.runner, '127.0.0.1', 0)
        await self.site.start()
        port = self.site._server.sockets[0].getsockname()[1]
        self.env = patch.dict(os.environ, {'CLOUDFLARE_ACCOUNT_ID': 'a' * 32, 'CLOUDFLARE_AI_TOKEN': 'secret'})
        self.env.start()
        self.url1 = patch.object(providers, 'CLOUDFLARE_URL', f'http://127.0.0.1:{port}/cloud/{{account}}')
        self.url2 = patch.object(providers, 'OVH_URL', f'http://127.0.0.1:{port}/ovh')
        self.lock = patch.object(providers, '_ovh_lock', asyncio.Lock())
        self.timestamp = patch.object(providers, '_last_ovh_request', None)
        for p in (self.url1, self.url2, self.lock, self.timestamp):
            p.start()
        self.addAsyncCleanup(self.runner.cleanup)
        self.addCleanup(self.env.stop)
        for p in (self.url1, self.url2, self.lock, self.timestamp):
            self.addCleanup(p.stop)

    async def test_editorial_reference_and_cache(self):
        from pathlib import Path
        import tempfile
        from news_prototype import editorial_art_test as art
        ref = Path(art.__file__).with_name('alkokula.jpg').read_bytes()
        with tempfile.TemporaryDirectory() as tmp:
            for _ in range(2):
                await art.generate(Path(tmp), ref)
            self.assertEqual(len(list(Path(tmp).glob('*.jpg'))), 3)
        self.assertEqual(len(self.calls), 3)
        self.assertEqual(len({form['prompt'] for _, _, form in self.calls}), 3)
        for route, _, form in self.calls:
            self.assertEqual(route, 'cloud')
            self.assertEqual(form['input_image_0'].content_type, 'image/jpeg')

    async def cloud(self, request):
        self.calls.append(('cloud', request.headers.get('Authorization'), await request.post()))
        if self.primary_raw is not None:
            return web.Response(body=self.primary_raw, status=self.primary_status)
        return web.json_response(self.primary_result, status=self.primary_status)

    async def ovh(self, request):
        self.calls.append(('ovh', request.headers.get('Authorization'), await request.json()))
        return web.Response(body=self.backup_image, status=self.backup_status)

    async def test_cloudflare_multipart_success_does_not_call_backup(self):
        self.assertEqual(await providers.generate_image('a cat'), self.image)
        self.assertEqual(len(self.calls), 1)
        name, auth, fields = self.calls[0]
        self.assertEqual((name, auth), ('cloud', 'Bearer secret'))
        self.assertEqual(dict(fields), {'prompt': 'a cat', 'width': '1024', 'height': '1024'})

    async def test_primary_quota_and_server_failure_call_keyless_backup(self):
        for status in (429, 500):
            with self.subTest(status=status):
                self.calls.clear()
                providers._last_ovh_request = None
                self.primary_status = status
                self.assertEqual(await providers.generate_image('cat'), self.image)
                self.assertEqual([call[0] for call in self.calls], ['cloud', 'ovh'])
                self.assertIsNone(self.calls[-1][1])
                self.assertEqual(self.calls[-1][2], {'prompt': 'cat'})

    async def test_request_rejection_does_not_bypass_filter(self):
        for status in (400, 403):
            with self.subTest(status=status):
                self.calls.clear()
                self.primary_status = status
                self.assertIsNone(await providers.generate_image('test'))
                self.assertEqual([call[0] for call in self.calls], ['cloud'])

    async def test_200_explicit_error_is_not_bypassed(self):
        self.primary_result = {'success': False, 'errors': [{'code': 3030}]}
        self.assertIsNone(await providers.generate_image('test'))
        self.assertEqual([call[0] for call in self.calls], ['cloud'])

    async def test_known_availability_codes_use_backup_even_on_400_or_200(self):
        for status in (400, 200, 410):
            for code in (5007, 5028, 3036, 3040):
                with self.subTest(status=status, code=code):
                    self.calls.clear()
                    providers._last_ovh_request = None
                    self.primary_status = status
                    self.primary_result = {'success': False, 'errors': [{'code': code, 'message': 'technical failure'}]}
                    with self.assertLogs(providers.logger, level='WARNING') as logs:
                        self.assertEqual(await providers.generate_image('test'), self.image)
                    self.assertEqual([call[0] for call in self.calls], ['cloud', 'ovh'])
                    self.assertIn(f'HTTP {status} category=availability codes={code} body=parsed', logs.output[0])

    async def test_unknown_invalid_and_mixed_codes_fail_closed(self):
        cases = [
            [{'code': 3030, 'message': 'inference failed'}],
            [{'code': 5004}], [{'code': 3003}], [{'code': 99999}],
            [{'code': 3036}, {'code': 3030}], [{'code': 3036}, {}],
            [{'code': '3036'}], [{'code': True}], [{'code': 3036}] * 9,
        ]
        for errors in cases:
            with self.subTest(errors=errors):
                self.calls.clear()
                self.primary_status = 400
                self.primary_result = {'success': False, 'errors': errors}
                self.assertIsNone(await providers.generate_image('test'))
                self.assertEqual([call[0] for call in self.calls], ['cloud'])

    async def test_flagged_never_falls_back_including_http_200_and_429(self):
        for status in (200, 400, 429, 500):
            with self.subTest(status=status):
                self.calls.clear()
                self.primary_status = status
                self.primary_result = {'success': False, 'errors': [
                    {'code': 3036, 'message': 'Your output has been flagged for review'},
                ]}
                with self.assertLogs(providers.logger, level='WARNING') as logs:
                    self.assertIsNone(await providers.generate_image('test'))
                self.assertIn('category=flagged', logs.output[0])
                self.assertEqual([call[0] for call in self.calls], ['cloud'])

    async def test_forbidden_and_redirect_never_fall_back_on_availability_code(self):
        for status in (302, 403):
            self.calls.clear()
            self.primary_status = status
            self.primary_result = {'errors': [{'code': 3036}]}
            self.assertIsNone(await providers.generate_image('test'))
            self.assertEqual([call[0] for call in self.calls], ['cloud'])

    async def test_untrusted_error_content_never_reaches_log(self):
        secret = 'private-prompt-and-token-DO-NOT-LOG'
        self.primary_status = 400
        self.primary_result = {'success': False, 'errors': [
            {'code': 3030, 'message': secret, 'other': secret},
            {'code': secret, 'message': secret},
        ], 'prompt': secret}
        with self.assertLogs(providers.logger, level='WARNING') as logs:
            self.assertIsNone(await providers.generate_image(secret))
        self.assertNotIn(secret, str(logs.output))
        self.assertIn('HTTP 400 category=unknown_rejection codes=3030 body=parsed', logs.output[0])

    async def test_malformed_and_oversized_error_body_fail_closed(self):
        self.primary_status = 400
        for body, state in ((b'not json secret', 'malformed'), (b'x' * 100, 'too_large')):
            self.calls.clear()
            self.primary_raw = body
            with patch.object(providers, 'MAX_ERROR_BYTES', 20), self.assertLogs(providers.logger, level='WARNING') as logs:
                self.assertIsNone(await providers.generate_image('test'))
            self.assertEqual([call[0] for call in self.calls], ['cloud'])
            self.assertIn(f'body={state}', logs.output[0])
            self.assertNotIn('secret', str(logs.output))

    async def test_oversized_200_response_fails_closed(self):
        self.primary_raw = b'x' * 100
        with patch.object(providers, 'MAX_RESPONSE_BYTES', 20), self.assertLogs(providers.logger, level='WARNING') as logs:
            self.assertIsNone(await providers.generate_image('test'))
        self.assertEqual([call[0] for call in self.calls], ['cloud'])
        self.assertIn('body=too_large', logs.output[0])

    async def test_deeply_nested_error_is_malformed(self):
        self.primary_status = 400
        self.primary_raw = b'[' * 1200 + b'0' + b']' * 1200
        with self.assertLogs(providers.logger, level='WARNING') as logs:
            self.assertIsNone(await providers.generate_image('test'))
        self.assertIn('body=malformed', logs.output[0])
        self.assertEqual([call[0] for call in self.calls], ['cloud'])

    async def test_error_body_read_failure_keeps_status_policy(self):
        for status, fallback in ((400, False), (403, False), (429, True)):
            response = SimpleNamespace(status=status)
            for error in (asyncio.TimeoutError(), OSError('secret'), providers.aiohttp.ClientPayloadError('secret')):
                with patch.object(providers, '_read_bounded', new=AsyncMock(side_effect=error)):
                    result = await providers._cloudflare_http_error(response)
                self.assertEqual(result.fallback, fallback)
                self.assertIn('body=unreadable', str(result))
                self.assertNotIn('secret', str(result))

    async def test_network_failure_uses_backup(self):
        with patch.object(providers, 'fetch_cloudflare', new=AsyncMock(
            side_effect=providers.ImageProviderError('network error')
        )):
            self.assertEqual(await providers.generate_image('test'), self.image)
        self.assertEqual([call[0] for call in self.calls], ['ovh'])

    async def test_malformed_primary_response_uses_backup(self):
        self.primary_result = {'result': None}
        self.assertEqual(await providers.generate_image('test'), self.image)
        self.assertEqual([call[0] for call in self.calls], ['cloud', 'ovh'])

    async def test_invalid_primary_image_uses_backup(self):
        self.primary_result = {'result': {'image': base64.b64encode(b'html').decode()}}
        self.assertEqual(await providers.generate_image('test'), self.image)
        self.assertEqual([call[0] for call in self.calls], ['cloud', 'ovh'])

    async def test_missing_primary_config_goes_to_backup(self):
        with patch.dict(os.environ, {'CLOUDFLARE_AI_TOKEN': ''}):
            self.assertEqual(await providers.generate_image('cat'), self.image)
        self.assertEqual([call[0] for call in self.calls], ['ovh'])

    async def test_both_fail_returns_none(self):
        self.primary_status = 429
        self.backup_image = b'<html>not an image</html>'
        self.assertIsNone(await providers.generate_image('test'))

    async def test_ovh_requests_wait_at_least_35_seconds_even_after_failure(self):
        providers._last_ovh_request = 100
        with patch.object(providers, 'time', SimpleNamespace(monotonic=lambda: 105)), \
             patch.object(providers.asyncio, 'sleep', new=AsyncMock()) as sleep:
            self.assertEqual(await providers.fetch_ovh('cat'), self.image)
        sleep.assert_awaited_once_with(30)
        self.assertEqual(providers._last_ovh_request, 105)

    async def test_primary_redirect_is_not_followed(self):
        self.primary_status = 302
        self.assertIsNone(await providers.generate_image('test'))
        self.assertEqual([call[0] for call in self.calls], ['cloud'])

    async def test_oversized_body_is_rejected(self):
        self.primary_status = 429
        self.backup_image = b'x' * 100
        with patch.object(providers, 'MAX_IMAGE_BYTES', 10):
            self.assertIsNone(await providers.generate_image('test'))


class RolloutTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        from owner_preferences import legacy_defaults
        p = patch.object(image_gen, "get_owner_preferences", AsyncMock(side_effect=legacy_defaults))
        p.start(); self.addCleanup(p.stop)

    async def test_default_or_unknown_mode_keeps_pollinations(self):
        for mode in ('', 'legacy', 'typo'):
            with self.subTest(mode=mode), patch.dict(os.environ, {'IMAGE_PROVIDER_MODE': mode}), \
                 patch.object(image_gen, 'fetch_image_pollinations', new=AsyncMock(return_value=b'old')) as old, \
                 patch.object(providers, 'generate_image', new_callable=AsyncMock) as new:
                self.assertEqual(await image_gen.generate_image('cat'), b'old')
                old.assert_awaited_once_with('cat')
                new.assert_not_awaited()

    async def test_explicit_mode_uses_new_chain_not_pollinations(self):
        with patch.dict(os.environ, {'IMAGE_PROVIDER_MODE': 'cloudflare'}), \
             patch.object(image_gen, 'fetch_image_pollinations', new_callable=AsyncMock) as old, \
             patch.object(providers, 'generate_image', new=AsyncMock(return_value=b'new')) as new:
            self.assertEqual(await image_gen.generate_image('cat'), b'new')
            new.assert_awaited_once_with('cat')
            old.assert_not_awaited()


class ProbeTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        from owner_preferences import legacy_defaults
        p = patch.object(image_gen, "get_owner_preferences", AsyncMock(side_effect=legacy_defaults))
        p.start(); self.addCleanup(p.stop)
        self.id_patch = patch.object(image_gen, 'ADMIN_ID', 123)
        self.lock_patch = patch.object(image_gen, '_probe_lock', asyncio.Lock())
        self.id_patch.start()
        self.lock_patch.start()
        self.addCleanup(self.id_patch.stop)
        self.addCleanup(self.lock_patch.stop)
        self.message = SimpleNamespace(chat=SimpleNamespace(id=123, type='private'),
                                       from_user=SimpleNamespace(id=123),
                                       answer=AsyncMock(), answer_photo=AsyncMock())

    async def test_private_admin_checks_both_independently_without_accounting(self):
        image = image_bytes()
        with patch.object(providers, 'fetch_cloudflare', new=AsyncMock(return_value=image)) as cloud, \
             patch.object(providers, 'fetch_ovh', new=AsyncMock(return_value=image)) as ovh, \
             patch.object(image_gen, 'db') as db, \
             patch.object(image_gen, 'fetch_image_pollinations', new_callable=AsyncMock) as old:
            await image_gen.cmd_image_probe(self.message)
        cloud.assert_awaited_once()
        ovh.assert_awaited_once_with(cloud.await_args.args[0])
        self.assertEqual(self.message.answer_photo.await_count, 2)
        captions = [c.kwargs['caption'] for c in self.message.answer_photo.await_args_list]
        self.assertIn('Cloudflare', captions[0])
        self.assertIn('OVHcloud', captions[1])
        db.game_data.find_one.assert_not_called()
        db.economy.insert_one.assert_not_called()
        old.assert_not_awaited()

    async def test_non_admin_group_and_missing_user_cannot_trigger_calls(self):
        cases = [SimpleNamespace(id=456, type='private'), SimpleNamespace(id=123, type='group')]
        for chat in cases:
            self.message.chat = chat
            with patch.object(providers, 'fetch_cloudflare', new_callable=AsyncMock) as cloud, \
                 patch.object(providers, 'fetch_ovh', new_callable=AsyncMock) as ovh:
                await image_gen.cmd_image_probe(self.message)
            cloud.assert_not_awaited()
            ovh.assert_not_awaited()
        self.message.chat = SimpleNamespace(id=123, type='private')
        for user in (None, SimpleNamespace(id=456)):
            self.message.from_user = user
            with patch.object(providers, 'fetch_cloudflare', new_callable=AsyncMock) as cloud:
                await image_gen.cmd_image_probe(self.message)
            cloud.assert_not_awaited()

    async def test_error_does_not_mask_backup_and_does_not_expose_secret(self):
        with patch.object(providers, 'fetch_cloudflare', new=AsyncMock(
            side_effect=providers.ImageProviderError('secret token and details')
        )), patch.object(providers, 'fetch_ovh', new=AsyncMock(return_value=image_bytes())) as ovh:
            await image_gen.cmd_image_probe(self.message)
        ovh.assert_awaited_once()
        self.message.answer_photo.assert_awaited_once()
        texts = ' '.join(str(c.args[0]) for c in self.message.answer.await_args_list)
        self.assertNotIn('secret', texts)
        self.assertIn('Cloudflare', texts)

    async def test_duplicate_probe_is_rejected(self):
        entered = asyncio.Event()
        release = asyncio.Event()
        async def delayed(_):
            entered.set()
            await release.wait()
            return image_bytes()
        with patch.object(providers, 'fetch_cloudflare', new=AsyncMock(side_effect=delayed)), \
             patch.object(providers, 'fetch_ovh', new=AsyncMock(return_value=image_bytes())) as ovh:
            first = asyncio.create_task(image_gen.cmd_image_probe(self.message))
            await entered.wait()
            await image_gen.cmd_image_probe(self.message)
            release.set()
            await first
        self.assertIn('уже выполняется', ' '.join(str(c.args[0]) for c in self.message.answer.await_args_list))
        ovh.assert_awaited_once()


class ImageHandlerTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.message = SimpleNamespace(
            chat=SimpleNamespace(id=123), from_user=SimpleNamespace(id=456, first_name='Test'),
            reply=AsyncMock(), answer_photo=AsyncMock())
        self.status = SimpleNamespace(edit_text=AsyncMock(), delete=AsyncMock())
        self.message.reply.return_value = self.status
        self.db = SimpleNamespace(game_data=SimpleNamespace(find_one=AsyncMock(return_value=None), update_one=AsyncMock()),
                                  economy=SimpleNamespace(
                                  aggregate=AsyncMock(return_value=SimpleNamespace(to_list=AsyncMock(return_value=[]))),
                                  insert_one=AsyncMock()))
        self.sleep = patch.object(image_gen.asyncio, 'sleep', new=AsyncMock())
        self.db_patch = patch.object(image_gen, 'db', self.db)
        self.prompt = patch.object(image_gen, 'get_smart_prompt', new=AsyncMock(return_value='translated'))
        self.enterContext(patch.dict(image_gen._delivered, clear=True))
        self.enterContext(patch.dict(image_gen._pending, clear=True))
        self.lock = patch.object(image_gen, 'generation_lock', asyncio.Lock())
        for p in (self.sleep, self.db_patch, self.prompt, self.lock):
            p.start()
            self.addCleanup(p.stop)

    async def test_same_message_concurrent_and_replayed_charged_once(self):
        self.message.message_id = 111
        self.db.game_data.find_one.return_value = {'count': 2}
        self.db.economy.aggregate.return_value.to_list = AsyncMock(return_value=[{'total_score': 250}])
        with patch.object(image_gen, 'generate_image', AsyncMock(return_value=image_bytes())) as render:
            await asyncio.gather(*(image_gen.process_image_request(self.message, 'кот') for _ in range(10)))
            await image_gen.process_image_request(self.message, 'кот')
        render.assert_awaited_once()
        self.message.answer_photo.assert_awaited_once()
        self.db.economy.insert_one.assert_awaited_once()
        self.assertFalse(image_gen._pending)

    async def test_long_prompt_and_empty_input(self):
        query = 'кот _*[' * 240
        with patch.object(image_gen, 'generate_image', AsyncMock(return_value=image_bytes())), \
                patch.object(image_gen, 'get_smart_prompt', AsyncMock(return_value='cat')) as prompt:
            await image_gen.process_image_request(self.message, '   ')
            await image_gen.process_image_request(self.message, query)
        prompt.assert_awaited_once_with(query)
        sent = self.message.answer_photo.await_args.kwargs
        self.assertEqual(len(sent['caption']), 1024)
        self.assertTrue(sent['caption'].endswith('…'))
        self.assertIsNone(sent['parse_mode'])

    async def test_burst_is_bounded_and_cancellation_releases_slots(self):
        async with image_gen.generation_lock:
            tasks = []
            try:
                for n in range(10):
                    msg = SimpleNamespace(chat=self.message.chat, message_id=n+1, reply=AsyncMock(),
                                          from_user=SimpleNamespace(id=n//2, first_name='test'))
                    tasks.append(asyncio.create_task(image_gen.process_image_request(msg, 'кот')))
                await asyncio.wait(tasks, timeout=0)
                self.assertEqual(len(image_gen._pending), 10)
                await image_gen.process_image_request(self.message, 'кот')
                self.assertIn('заполнена', self.message.reply.await_args.args[0])
                self.message.from_user.id = 1
                await image_gen.process_image_request(self.message, 'кот')
                self.assertIn('два запроса', self.message.reply.await_args.args[0])
                self.db.game_data.find_one.assert_not_awaited()
            finally:
                for task in tasks:
                    task.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)
        self.assertFalse(image_gen._pending)

    async def test_free_image_records_only_after_delivery(self):
        async def delivery(**kwargs):
            self.db.game_data.update_one.assert_not_awaited()
        self.message.answer_photo.side_effect = delivery
        with patch.object(image_gen, 'generate_image', new=AsyncMock(return_value=image_bytes())):
            await image_gen.process_image_request(self.message, 'кот')
        self.message.answer_photo.assert_awaited_once()
        self.db.game_data.update_one.assert_awaited_once()
        self.assertEqual(self.db.game_data.update_one.await_args.args[1], {'$inc': {'count': 1}})
        self.db.economy.insert_one.assert_not_awaited()
        self.status.delete.assert_awaited_once()

    async def test_paid_image_records_250_after_delivery(self):
        self.db.game_data.find_one.return_value = {'count': 2}
        self.db.economy.aggregate.return_value.to_list = AsyncMock(return_value=[{'total_score': 500}])
        with patch.object(image_gen, 'generate_image', new=AsyncMock(return_value=image_bytes())):
            await image_gen.process_image_request(self.message, 'кот')
        self.db.economy.insert_one.assert_awaited_once()
        self.assertEqual(self.db.economy.insert_one.await_args.args[0]['score'], -250)
        self.db.game_data.update_one.assert_not_awaited()

    async def test_failed_generation_does_not_charge(self):
        with patch.object(image_gen, 'generate_image', new=AsyncMock(return_value=None)):
            await image_gen.process_image_request(self.message, 'кот')
        self.message.answer_photo.assert_not_awaited()
        self.db.game_data.update_one.assert_not_awaited()
        self.db.economy.insert_one.assert_not_awaited()
        self.assertIn('очки/лимиты сохранены', self.status.edit_text.await_args.args[0].lower())

    async def test_failed_paid_generation_does_not_charge(self):
        self.db.game_data.find_one.return_value = {'count': 2}
        self.db.economy.aggregate.return_value.to_list = AsyncMock(return_value=[{'total_score': 500}])
        with patch.object(image_gen, 'generate_image', new=AsyncMock(return_value=None)):
            await image_gen.process_image_request(self.message, 'кот')
        self.db.economy.insert_one.assert_not_awaited()
        self.message.answer_photo.assert_not_awaited()

    async def test_unconfirmed_telegram_does_not_write_accounting(self):
        self.message.answer_photo.side_effect = OSError('telegram unavailable')
        with patch.object(image_gen, 'generate_image', new=AsyncMock(return_value=image_bytes())):
            await image_gen.process_image_request(self.message, 'кот')
        self.db.game_data.update_one.assert_not_awaited()
        self.assertIn('Проверь чат', self.status.edit_text.await_args.args[0])

    async def test_db_failure_after_delivery_is_not_reported_as_delivery_failure(self):
        self.db.game_data.update_one.side_effect = OSError('db unavailable')
        with patch.object(image_gen, 'generate_image', new=AsyncMock(return_value=image_bytes())):
            await image_gen.process_image_request(self.message, 'кот')
        self.message.answer_photo.assert_awaited_once()
        self.assertIn('Картинка отправлена', self.status.edit_text.await_args.args[0])
        self.status.delete.assert_not_awaited()

    async def test_queued_requests_recheck_last_free_attempt(self):
        state = {'count': 1, 'balance': 250}
        entered = asyncio.Event()
        release = asyncio.Event()
        second_queued = asyncio.Event()

        async def find_usage(_):
            return {'count': state['count']}

        async def update_usage(*args, **kwargs):
            state['count'] += 1

        async def balance(*args, **kwargs):
            return [{'total_score': state['balance']}]

        async def charge(entry):
            state['balance'] += entry['score']

        async def generate(_):
            if not entered.is_set():
                entered.set()
                await release.wait()
            return image_bytes()

        second_status = SimpleNamespace(edit_text=AsyncMock(), delete=AsyncMock())
        async def reply_second(*args, **kwargs):
            second_queued.set()
            return second_status
        second = SimpleNamespace(chat=self.message.chat, from_user=self.message.from_user,
                                 reply=AsyncMock(side_effect=reply_second), answer_photo=AsyncMock())
        self.db.game_data.find_one.side_effect = find_usage
        self.db.game_data.update_one.side_effect = update_usage
        self.db.economy.aggregate.return_value.to_list = AsyncMock(side_effect=balance)
        self.db.economy.insert_one.side_effect = charge
        with patch.object(image_gen, 'generate_image', new=AsyncMock(side_effect=generate)) as render:
            first_task = asyncio.create_task(image_gen.process_image_request(self.message, 'one'))
            await entered.wait()
            second_task = asyncio.create_task(image_gen.process_image_request(second, 'two'))
            await second_queued.wait()
            self.assertEqual(self.db.game_data.find_one.await_count, 1)
            release.set()
            await asyncio.gather(first_task, second_task)
        self.assertEqual(render.await_count, 2)
        self.assertEqual(state, {'count': 2, 'balance': 0})
        self.db.game_data.update_one.assert_awaited_once()
        self.db.economy.insert_one.assert_awaited_once()
        self.assertIn('Бесплатная', self.message.answer_photo.await_args.kwargs['caption'])
        self.assertIn('250', second.answer_photo.await_args.kwargs['caption'])

    async def test_queued_paid_request_rechecks_balance(self):
        state = {'balance': 250}
        entered = asyncio.Event()
        release = asyncio.Event()
        second_queued = asyncio.Event()
        self.db.game_data.find_one.return_value = {'count': 2}

        async def balance(*args, **kwargs):
            return [{'total_score': state['balance']}]

        async def charge(entry):
            state['balance'] += entry['score']

        async def generate(_):
            entered.set()
            await release.wait()
            return image_bytes()

        second_status = SimpleNamespace(edit_text=AsyncMock(), delete=AsyncMock())
        async def reply_second(*args, **kwargs):
            second_queued.set()
            return second_status
        second = SimpleNamespace(chat=self.message.chat, from_user=self.message.from_user,
                                 reply=AsyncMock(side_effect=reply_second), answer_photo=AsyncMock())
        self.db.economy.aggregate.return_value.to_list = AsyncMock(side_effect=balance)
        self.db.economy.insert_one.side_effect = charge
        with patch.object(image_gen, 'generate_image', new=AsyncMock(side_effect=generate)) as render:
            first_task = asyncio.create_task(image_gen.process_image_request(self.message, 'one'))
            await entered.wait()
            second_task = asyncio.create_task(image_gen.process_image_request(second, 'two'))
            await second_queued.wait()
            release.set()
            await asyncio.gather(first_task, second_task)
        render.assert_awaited_once()
        self.db.economy.insert_one.assert_awaited_once()
        self.assertEqual(state['balance'], 0)
        second.answer_photo.assert_not_awaited()
        self.assertIn('Твой баланс: `0`', second_status.edit_text.await_args.args[0])

    async def test_cannot_check_usage_does_not_generate(self):
        self.db.game_data.find_one.side_effect = OSError('db unavailable')
        with patch.object(image_gen, 'generate_image', new_callable=AsyncMock) as render:
            await image_gen.process_image_request(self.message, 'кот')
        render.assert_not_awaited()
        self.assertIn('Не удалось проверить лимит', self.status.edit_text.await_args.args[0])

    async def test_cannot_check_balance_does_not_generate(self):
        self.db.game_data.find_one.return_value = {'count': 2}
        self.db.economy.aggregate.return_value.to_list = AsyncMock(side_effect=OSError('db unavailable'))
        with patch.object(image_gen, 'generate_image', new_callable=AsyncMock) as render:
            await image_gen.process_image_request(self.message, 'кот')
        render.assert_not_awaited()
        self.assertIn('Не удалось проверить баланс', self.status.edit_text.await_args.args[0])

    async def test_insufficient_balance_does_not_generate(self):
        self.db.game_data.find_one.return_value = {'count': 2}
        self.db.economy.aggregate.return_value.to_list = AsyncMock(return_value=[{'total_score': 100}])
        with patch.object(image_gen, 'generate_image', new_callable=AsyncMock) as generate:
            await image_gen.process_image_request(self.message, 'кот')
        generate.assert_not_awaited()
        self.message.answer_photo.assert_not_awaited()


if __name__ == '__main__':
    unittest.main()


class ErrorDepthTests(unittest.TestCase):
    """Глубина проверяется явно: у CPython 3.12 другой порог сканера JSON.

    Регресс из CI: тест «слишком глубокая ошибка = malformed» проходил на 3.11
    за счёт RecursionError и падал на 3.12, где та же нагрузка разбирается.
    """

    def test_shallow_structures_are_accepted(self):
        self.assertFalse(providers._too_deep({'errors': [{'code': 1, 'message': 'x'}]}))
        self.assertFalse(providers._too_deep(None))
        self.assertFalse(providers._too_deep('строка'))

    def test_structure_at_the_limit_is_still_accepted(self):
        node = 1
        for _ in range(providers._MAX_ERROR_DEPTH - 1):
            node = {'k': node}
        self.assertFalse(providers._too_deep(node))

    def test_one_level_past_the_limit_is_rejected(self):
        node = 1
        for _ in range(providers._MAX_ERROR_DEPTH):
            node = {'k': node}
        self.assertTrue(providers._too_deep(node))

    def test_deep_lists_are_rejected_too(self):
        node = 1
        for _ in range(500):
            node = [node]
        self.assertTrue(providers._too_deep(node))

    def test_limit_covers_what_json_can_return_for_the_error_body(self):
        """1200 вложенных скобок разбираются на 3.12 — значит нужен свой предел."""
        raw = b'[' * 1200 + b'0' + b']' * 1200
        try:
            payload = json.loads(raw)  # 3.11: RecursionError, 3.12: успех
        except RecursionError:
            self.skipTest('на этой версии Python нагрузка не разбирается вовсе')
        self.assertTrue(providers._too_deep(payload))
