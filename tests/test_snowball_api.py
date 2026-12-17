"""«Снежки» — тесты HTTP API крепости (Этап C, `snowball_api.py`).

Проверяют: auth по Telegram initData, отсутствие чужого журнала/профиля,
идемпотентность действий Mini App по `request_id`, rate limits, границы
payload, маппинг ошибок и CORS. Игровая логика — в `test_snowball_service.py`.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import time
import unittest
from datetime import datetime, timezone
from unittest.mock import patch
from urllib.parse import urlencode

os.environ.setdefault('MONGO_URI', 'mongodb://localhost:27017')
os.environ.setdefault('TELEGRAM_TOKEN', '123456:TESTTOKEN_SNOWBALL')

from aiohttp import web
from aiohttp.test_utils import AioHTTPTestCase

try:
    from mongomock_motor import AsyncMongoMockClient
except ImportError:  # pragma: no cover
    AsyncMongoMockClient = None

import snowball
from snowball import core
from snowball.service import SnowballService
from snowball.store import SnowballStore
import snowball_api

TEST_BOT_TOKEN = '123456:TESTTOKEN_SNOWBALL'
CHAT = -1001


def _test_now() -> float:
    moment = datetime.now(timezone.utc).timestamp()
    if snowball.season_id_for(moment) is not None:
        return float(int(moment))
    return datetime(2026, 12, 1, 12, 0, 0, tzinfo=timezone.utc).timestamp()


NOW = _test_now()


class FixedRandom:
    def random(self):
        return 0.0

    def choice(self, seq):
        return seq[0]

    def sample(self, seq, k):
        return list(seq)[:k]


def build_init_data(
    user_id: int,
    *,
    first_name: str = 'Тест',
    last_name: str = 'Снеговик',
    username: str = 'snow_user',
    auth_date: int | None = None,
    bot_token: str = TEST_BOT_TOKEN,
    tamper_hash: bool = False,
) -> str:
    user_json = json.dumps(
        {'id': user_id, 'first_name': first_name, 'last_name': last_name,
         'username': username},
        separators=(',', ':'), ensure_ascii=False)
    fields = {
        'auth_date': str(int(time.time()) if auth_date is None else auth_date),
        'query_id': 'AAHdF6IQAAAAAN0XohDhrOrc',
        'user': user_json,
    }
    check_string = '\n'.join(f'{k}={fields[k]}' for k in sorted(fields))
    secret = hmac.new(b'WebAppData', bot_token.encode('utf-8'), hashlib.sha256).digest()
    digest = hmac.new(secret, check_string.encode('utf-8'), hashlib.sha256).hexdigest()
    if tamper_hash:
        digest = ('0' if digest[0] != '0' else '1') + digest[1:]
    fields['hash'] = digest
    return urlencode(fields)


def auth_headers(tg_id: int, **kwargs) -> dict[str, str]:
    init_data = build_init_data(tg_id, **kwargs)
    return {'Authorization': f'tma {init_data}'}


@unittest.skipIf(AsyncMongoMockClient is None, 'нужен mongomock-motor')
class SnowballApiTests(AioHTTPTestCase):
    async def get_application(self):
        self.db = AsyncMongoMockClient().test
        self.store = SnowballStore(self.db)
        await self.store.ensure_indexes()
        self.now = NOW
        self.season_id = snowball.season_id_for(NOW)
        self.service = SnowballService(
            self.store, clock=lambda: self.now, rng_factory=FixedRandom)
        app = web.Application()
        snowball_api.register_snowball_routes(
            app, self.db, bot_token=TEST_BOT_TOKEN, service=self.service)
        return app

    async def seed_profile(self, tg_id: int, *, stock: int = 3, xp: int = 0):
        profile = core.new_profile(tg_id, self.season_id, self.now)
        profile.stock = stock
        profile.seasonal_xp = xp
        await self.store.insert_profile(profile)
        return profile

    async def post_json(self, path: str, body: dict, tg_id: int | None = 1,
                        **kwargs):
        headers = auth_headers(tg_id, **kwargs) if tg_id is not None else {}
        return await self.client.post(path, json=body, headers=headers)

    # ---- health / CORS --------------------------------------------------

    async def test_health_without_auth_and_cors(self):
        resp = await self.client.get(
            '/api/snowball/health',
            headers={'Origin': 'https://boozygrimm.github.io'})
        self.assertEqual(resp.status, 200)
        self.assertEqual(resp.headers.get('Access-Control-Allow-Origin'),
                         'https://boozygrimm.github.io')
        data = await resp.json()
        self.assertTrue(data['ok'])
        self.assertEqual(data['service'], 'snowball')
        self.assertTrue(data['enabled'])

        preflight = await self.client.options(
            '/api/snowball/state',
            headers={'Origin': 'https://boozygrimm.github.io'})
        self.assertEqual(preflight.status, 204)
        self.assertIn('Access-Control-Allow-Origin', preflight.headers)

        evil = await self.client.get(
            '/api/snowball/health', headers={'Origin': 'https://evil.example'})
        self.assertIsNone(evil.headers.get('Access-Control-Allow-Origin'))

    # ---- auth -----------------------------------------------------------

    async def test_state_requires_valid_init_data(self):
        no_auth = await self.client.get('/api/snowball/state')
        self.assertEqual(no_auth.status, 401)
        self.assertEqual((await no_auth.json())['error'], 'unauthorized')

        tampered = await self.client.get(
            '/api/snowball/state', headers=auth_headers(1, tamper_hash=True))
        self.assertEqual(tampered.status, 401)

        stale = await self.client.get(
            '/api/snowball/state',
            headers=auth_headers(1, auth_date=int(time.time()) - 3 * 24 * 3600))
        self.assertEqual(stale.status, 401)

        good = await self.client.get('/api/snowball/state', headers=auth_headers(1))
        self.assertEqual(good.status, 200)
        data = await good.json()
        self.assertTrue(data['ok'])
        self.assertTrue(data['season_active'])
        self.assertEqual(data['tg_id'], 1)
        self.assertEqual(data['stock'], 3)

    async def test_x_telegram_init_data_header_also_accepted(self):
        init_data = build_init_data(7)
        resp = await self.client.get(
            '/api/snowball/state',
            headers={'X-Telegram-Init-Data': init_data})
        self.assertEqual(resp.status, 200)
        self.assertEqual((await resp.json())['tg_id'], 7)

    async def test_state_uses_init_data_name_and_language(self):
        resp = await self.post_json(
            '/api/snowball/state', {'language': 'en'}, tg_id=5,
            username='snowy', first_name='Снежа')
        self.assertEqual(resp.status, 200)
        data = await resp.json()
        self.assertEqual(data['language'], 'en')
        self.assertEqual(data['username'], 'snowy')
        self.assertEqual(data['display_name'], 'Снежа Снеговик')

    async def test_json_body_limits(self):
        bad = await self.client.post(
            '/api/snowball/state', data=b'not-json',
            headers={**auth_headers(1), 'Content-Type': 'application/json'})
        self.assertEqual(bad.status, 400)
        self.assertEqual((await bad.json())['error'], 'invalid_json')

        big = await self.client.post(
            '/api/snowball/state', data=b'{"pad": "' + b'x' * 5000 + b'"}',
            headers={**auth_headers(1), 'Content-Type': 'application/json'})
        self.assertEqual(big.status, 413)
        self.assertEqual((await big.json())['error'], 'payload_too_large')

        non_object = await self.client.post(
            '/api/snowball/state', data=b'[1, 2]',
            headers={**auth_headers(1), 'Content-Type': 'application/json'})
        self.assertEqual(non_object.status, 400)

    # ---- ручная лепка и идемпотентность --------------------------------

    async def test_craft_start_requires_request_id(self):
        await self.seed_profile(1)
        missing = await self.post_json('/api/snowball/craft/start', {}, tg_id=1)
        self.assertEqual(missing.status, 400)
        self.assertEqual((await missing.json())['error'], 'request_id_required')

        bad = await self.post_json('/api/snowball/craft/start',
                                   {'request_id': 'bad id with spaces'}, tg_id=1)
        self.assertEqual(bad.status, 400)
        self.assertEqual((await bad.json())['error'], 'bad_request_id')

        short = await self.post_json('/api/snowball/craft/start',
                                     {'request_id': 'abc'}, tg_id=1)
        self.assertEqual(short.status, 400)

    async def test_craft_start_collect_flow_and_idempotent_retry(self):
        await self.seed_profile(1, stock=3)
        started = await self.post_json(
            '/api/snowball/craft/start', {'request_id': 'craft-00000001'}, tg_id=1)
        self.assertEqual(started.status, 200)
        state = await started.json()
        self.assertIsNotNone(state['manual_craft'])
        self.assertEqual(state['manual_craft']['ends_at'], self.now + 15 * 60)
        self.assertNotIn('replayed', state)

        # Повтор того же нажатия (ретрай сети) — кэш, а не ошибка «лепка идёт».
        replay = await self.post_json(
            '/api/snowball/craft/start', {'request_id': 'craft-00000001'}, tg_id=1)
        self.assertEqual(replay.status, 200)
        replayed = await replay.json()
        self.assertTrue(replayed.get('replayed'))
        self.assertEqual(replayed['manual_craft'], state['manual_craft'])

        # Новое нажатие, пока лепка идёт, — отказ правил.
        active = await self.post_json(
            '/api/snowball/craft/start', {'request_id': 'craft-00000002'}, tg_id=1)
        self.assertEqual(active.status, 409)
        self.assertEqual((await active.json())['error'], 'manual_craft_active')

        # Догон: лепка завершилась — +1 снежок, лепка снята.
        self.now += 15 * 60
        collected = await self.post_json('/api/snowball/craft/collect', {}, tg_id=1)
        self.assertEqual(collected.status, 200)
        collected_state = await collected.json()
        self.assertEqual(collected_state['stock'], 4)
        self.assertIsNone(collected_state['manual_craft'])

        # То же нажатие после завершения — всё ещё кэш старого старта,
        # новая лепка не начата (заморозки нет, таймер не сброшен).
        again = await self.post_json(
            '/api/snowball/craft/start', {'request_id': 'craft-00000001'}, tg_id=1)
        self.assertEqual(again.status, 200)
        again_state = await again.json()
        self.assertTrue(again_state.get('replayed'))
        after = await self.store.get_profile(1, self.season_id)
        self.assertIsNone(after.manual_craft)

        # Новое нажатие после завершения — новая лепка проходит.
        fresh = await self.post_json(
            '/api/snowball/craft/start', {'request_id': 'craft-00000003'}, tg_id=1)
        self.assertEqual(fresh.status, 200)
        self.assertIsNotNone((await fresh.json())['manual_craft'])

    async def test_craft_start_conflict_mapping_when_full(self):
        await self.seed_profile(1, stock=5)
        resp = await self.post_json(
            '/api/snowball/craft/start', {'request_id': 'craft-full-0001'}, tg_id=1)
        self.assertEqual(resp.status, 409)
        self.assertEqual((await resp.json())['error'], 'warehouse_full')

    async def test_parallel_same_request_id_applies_once(self):
        await self.seed_profile(1, stock=3)
        headers = auth_headers(1)
        responses = await asyncio_gather_posts(
            self.client, '/api/snowball/craft/start',
            {'request_id': 'craft-parallel-1'}, headers, count=4)
        statuses = sorted(resp.status for resp in responses)
        self.assertIn(200, statuses)
        self.assertTrue(all(status in (200, 409) for status in statuses), statuses)
        profile = await self.store.get_profile(1, self.season_id)
        self.assertIsNotNone(profile.manual_craft)
        started_at = profile.manual_craft['started_at']
        self.assertEqual(started_at, self.now)

    async def test_craft_start_rate_limited(self):
        await self.seed_profile(1, stock=3)
        last_status = None
        for index in range(11):
            resp = await self.post_json(
                '/api/snowball/craft/start',
                {'request_id': f'craft-limit-{index:04d}'}, tg_id=1)
            last_status = resp.status
            if index < 10:
                self.assertIn(last_status, (200, 409), index)
        self.assertEqual(last_status, 429)
        self.assertEqual((await resp.json())['error'], 'rate_limited')

    async def test_craft_start_replay_of_other_user_is_isolated(self):
        await self.seed_profile(1)
        await self.seed_profile(2)
        first = await self.post_json(
            '/api/snowball/craft/start', {'request_id': 'shared-req-0001'}, tg_id=1)
        self.assertEqual(first.status, 200)
        # Тот же request_id другого игрока — другой ключ, своя лепка.
        other = await self.post_json(
            '/api/snowball/craft/start', {'request_id': 'shared-req-0001'}, tg_id=2)
        self.assertEqual(other.status, 200)
        other_state = await other.json()
        self.assertNotIn('replayed', other_state)
        self.assertEqual(other_state['tg_id'], 2)

    # ---- журнал и топ: только ожидаемый контекст ------------------------

    async def test_journal_is_only_own(self):
        await self.seed_profile(1)
        await self.seed_profile(2)
        await self.seed_profile(3)
        await self.service.throw(1, 2, now=self.now, chat_id=CHAT,
                                 chat_participant_ids=[1, 2])

        own = await self.client.get('/api/snowball/journal', headers=auth_headers(1))
        self.assertEqual(own.status, 200)
        own_data = await own.json()
        self.assertEqual(len(own_data['events']), 1)
        self.assertEqual(own_data['events'][0]['caster_tg_id'], 1)
        self.assertEqual(own_data['events'][0]['target_tg_id'], 2)

        # Третий игрок не видит чужой журнал...
        other = await self.client.get('/api/snowball/journal', headers=auth_headers(3))
        self.assertEqual(other.status, 200)
        self.assertEqual((await other.json())['events'], [])

        # ...и параметр chat_id не открывает журнал беседы через API.
        via_chat = await self.client.get(
            f'/api/snowball/journal?chat_id={CHAT}', headers=auth_headers(3))
        self.assertEqual(via_chat.status, 200)
        self.assertEqual((await via_chat.json())['events'], [])

    async def test_journal_limit_validation(self):
        for bad in ('0', '-1', '101', 'abc'):
            resp = await self.client.get(
                f'/api/snowball/journal?limit={bad}', headers=auth_headers(1))
            self.assertEqual(resp.status, 400, bad)
            self.assertEqual((await resp.json())['error'], 'bad_limit')
        good = await self.client.get(
            '/api/snowball/journal?limit=10', headers=auth_headers(1))
        self.assertEqual(good.status, 200)

    async def test_top_requires_chat_and_returns_public_fields(self):
        await self.seed_profile(1)
        await self.seed_profile(2)
        await self.seed_profile(3)
        await self.service.throw(1, 2, now=self.now, chat_id=CHAT,
                                 chat_participant_ids=[1, 2])

        missing = await self.client.get('/api/snowball/top', headers=auth_headers(1))
        self.assertEqual(missing.status, 400)

        bad_chat = await self.client.get(
            '/api/snowball/top?chat_id=0', headers=auth_headers(1))
        self.assertEqual(bad_chat.status, 400)

        bad_limit = await self.client.get(
            f'/api/snowball/top?chat_id={CHAT}&limit=51', headers=auth_headers(1))
        self.assertEqual(bad_limit.status, 400)

        resp = await self.client.get(
            f'/api/snowball/top?chat_id={CHAT}', headers=auth_headers(1))
        self.assertEqual(resp.status, 200)
        entries = (await resp.json())['entries']
        self.assertEqual([entry['tg_id'] for entry in entries], [1, 2])
        self.assertEqual(entries[0]['seasonal_xp'], 10)
        self.assertEqual(entries[1]['seasonal_xp'], 5)
        for entry in entries:
            self.assertEqual(set(entry), {
                'tg_id', 'display_name', 'username', 'seasonal_xp', 'rank'})
        self.assertNotIn(3, [entry['tg_id'] for entry in entries])

    # ---- язык, последняя беседа, видимость крепости (Этап E) -----------

    async def test_uk_language_requires_preview_and_persists_across_sessions(self):
        with patch.dict(os.environ, {'SNOWBALL_UK_PREVIEW': '0'}):
            rejected = await self.post_json('/api/snowball/language', {'language': 'uk'}, tg_id=91)
            self.assertEqual(rejected.status, 400)
        with patch.dict(os.environ, {'SNOWBALL_UK_PREVIEW': '1'}):
            chosen = await self.post_json('/api/snowball/language', {'language': 'uk'}, tg_id=91)
            self.assertEqual(chosen.status, 200)
            self.assertEqual((await chosen.json())['language'], 'uk')
            other_device = await self.client.get('/api/snowball/state?language=ru', headers=auth_headers(91))
            data = await other_device.json()
            self.assertEqual(data['language'], 'uk')
            polygon = next(item for item in data['branches'] if item['key'] == 'polygon')
            self.assertEqual(polygon['next_effect_id'], 'snot_icicle')
        self.assertEqual(await self.store.get_language(91), 'uk')

    async def test_new_draft_languages_require_preview_and_persist(self):
        for index, code in enumerate(('fa', 'it', 'es')):
            tg_id = 93 + index
            with patch.dict(os.environ, {'SNOWBALL_LOCALE_PREVIEW': '0'}):
                rejected = await self.post_json('/api/snowball/language', {'language': code}, tg_id=tg_id)
                self.assertEqual(rejected.status, 400)
            with patch.dict(os.environ, {'SNOWBALL_LOCALE_PREVIEW': '1'}):
                chosen = await self.post_json('/api/snowball/language', {'language': code}, tg_id=tg_id)
                self.assertEqual(chosen.status, 200)
                self.assertEqual((await chosen.json())['language'], code)
                self.assertEqual(await self.store.get_language(tg_id), code)

    async def test_uk_preview_preference_works_off_season_without_profile(self):
        self.now = snowball.season_bounds(self.season_id)[1] + 60
        with patch.dict(os.environ, {'SNOWBALL_UK_PREVIEW': '1'}):
            result = await self.post_json('/api/snowball/language', {'language': 'uk'}, tg_id=92)
            self.assertEqual(result.status, 200)
            self.assertEqual((await result.json())['language'], 'uk')
            self.assertEqual(await self.store.get_language(92), 'uk')
            state = await self.client.get('/api/snowball/state?language=ru', headers=auth_headers(92))
            self.assertEqual((await state.json())['language'], 'uk')

    async def test_state_accepts_language_query_and_reports_timers(self):
        resp = await self.client.get(
            '/api/snowball/state?language=en', headers=auth_headers(1))
        self.assertEqual(resp.status, 200)
        data = await resp.json()
        # Первый вход: профиля ещё нет, язык из query создаёт его сразу на en
        # (так страница сохраняет язык Telegram на профиль).
        self.assertEqual(data['language'], 'en')
        self.assertEqual(data['server_now'], self.now)
        self.assertAlmostEqual(data['next_snowball_at'], self.now + 3600, places=3)
        self.assertIn('season_start', data)
        self.assertIn('effect_title', data)

    async def test_language_endpoint_persists_and_validates(self):
        missing = await self.client.post(
            '/api/snowball/language', json={}, headers=auth_headers(1))
        self.assertEqual(missing.status, 400)
        self.assertEqual((await missing.json())['error'], 'bad_language')

        bad = await self.client.post(
            '/api/snowball/language', json={'language': 'de'}, headers=auth_headers(1))
        self.assertEqual(bad.status, 400)

        noauth = await self.client.post('/api/snowball/language', json={'language': 'en'})
        self.assertEqual(noauth.status, 401)

        saved = await self.client.post(
            '/api/snowball/language', json={'language': 'en'}, headers=auth_headers(1))
        self.assertEqual(saved.status, 200)
        state = await saved.json()
        self.assertEqual(state['language'], 'en')
        self.assertEqual(state['stock'], 3)

        again = await self.client.get('/api/snowball/state', headers=auth_headers(1))
        self.assertEqual((await again.json())['language'], 'en')

    async def test_top_latest_uses_last_chat_of_user(self):
        await self.seed_profile(1)
        await self.seed_profile(2)
        empty = await self.client.get('/api/snowball/top/latest', headers=auth_headers(1))
        self.assertEqual(empty.status, 200)
        self.assertEqual(await empty.json(), {'ok': True, 'chat_id': None, 'entries': []})

        await self.service.throw(1, 2, now=self.now, chat_id=CHAT,
                                 chat_participant_ids=[1, 2])
        resp = await self.client.get('/api/snowball/top/latest', headers=auth_headers(1))
        self.assertEqual(resp.status, 200)
        data = await resp.json()
        self.assertEqual(data['chat_id'], CHAT)
        self.assertEqual([entry['tg_id'] for entry in data['entries']], [1, 2])
        self.assertEqual(data['entries'][0]['seasonal_xp'], 10)

        bad_limit = await self.client.get(
            '/api/snowball/top/latest?limit=0', headers=auth_headers(1))
        self.assertEqual(bad_limit.status, 400)

    async def test_journal_enriches_names_only_for_participants(self):
        await self.seed_profile(1)
        await self.seed_profile(2)
        await self.seed_profile(3)
        profile = await self.store.get_profile(2, self.season_id)
        profile.display_name = 'Цель'
        profile.username = 'target_user'
        await self.store.save_profile(profile)
        await self.service.throw(1, 2, now=self.now, chat_id=CHAT,
                                 chat_participant_ids=[1, 2])
        resp = await self.client.get('/api/snowball/journal', headers=auth_headers(1))
        data = await resp.json()
        self.assertEqual(set(data['names']), {'1', '2'})
        self.assertEqual(data['names']['2']['display_name'], 'Цель')
        self.assertEqual(data['names']['2']['username'], 'target_user')
        self.assertNotIn('3', data['names'])

    async def test_fortress_toggle_is_idempotent_and_validated(self):
        await self.seed_profile(1)
        bad = await self.client.post(
            '/api/snowball/fortress', json={'visible': 'yes'}, headers=auth_headers(1))
        self.assertEqual(bad.status, 400)
        bad_id = await self.client.post(
            '/api/snowball/fortress', json={'visible': False, 'request_id': 'x'},
            headers=auth_headers(1))
        self.assertEqual(bad_id.status, 400)

        body = {'visible': False, 'request_id': 'fortress-0001'}
        first = await self.post_json('/api/snowball/fortress', body, tg_id=1)
        self.assertEqual(first.status, 200)
        state = await first.json()
        self.assertFalse(state['fortress_visible'])
        replay = await self.post_json('/api/snowball/fortress', body, tg_id=1)
        self.assertEqual(replay.status, 200)
        self.assertTrue((await replay.json()).get('replayed'))
        # Другой игрок не может переключить чужую крепость.
        other = await self.post_json(
            '/api/snowball/fortress', {'visible': True}, tg_id=2)
        self.assertEqual(other.status, 200)
        mine = await self.client.get('/api/snowball/state', headers=auth_headers(1))
        self.assertFalse((await mine.json())['fortress_visible'])

    async def test_upgrade_endpoint_buys_step_and_is_idempotent(self):
        profile = await self.seed_profile(1, stock=3)
        profile.energy = 20
        await self.store.save_profile(profile)
        body = {'branch': 'press', 'request_id': 'upgrade-0001', 'language': 'ru'}
        resp = await self.post_json('/api/snowball/upgrade', body, tg_id=1)
        self.assertEqual(resp.status, 200)
        state = await resp.json()
        self.assertEqual(state['energy'], 17)
        self.assertEqual(state['upgrades']['press'], {'level': 1, 'energy_spent': 3})
        press = next(item for item in state['branches'] if item['key'] == 'press')
        self.assertEqual(press['step'], 1)
        self.assertEqual(press['effect'], 30.0)
        self.assertEqual(len(state['branches']), 7)
        # Повтор того же нажатия — кэш, Энергия не списывается дважды.
        replay = await self.post_json('/api/snowball/upgrade', body, tg_id=1)
        self.assertEqual(replay.status, 200)
        replayed = await replay.json()
        self.assertTrue(replayed.get('replayed'))
        self.assertEqual(replayed['energy'], 17)
        stored = await self.store.get_profile(1, self.season_id)
        self.assertEqual(stored.energy, 17)
        self.assertEqual(stored.upgrades['press']['level'], 1)

    async def test_upgrade_endpoint_errors_and_validation(self):
        profile = await self.seed_profile(1)
        profile.energy = 1
        await self.store.save_profile(profile)
        no_branch = await self.post_json('/api/snowball/upgrade', {'request_id': 'u-000001'}, tg_id=1)
        self.assertEqual(no_branch.status, 400)
        self.assertEqual((await no_branch.json())['error'], 'bad_branch')
        bad_branch = await self.post_json(
            '/api/snowball/upgrade', {'branch': 'guardhouse', 'request_id': 'upgrade-0002'}, tg_id=1)
        self.assertEqual(bad_branch.status, 400)
        self.assertEqual((await bad_branch.json())['error'], 'bad_branch')
        no_id = await self.post_json('/api/snowball/upgrade', {'branch': 'press'}, tg_id=1)
        self.assertEqual(no_id.status, 400)
        self.assertEqual((await no_id.json())['error'], 'request_id_required')
        bad_id = await self.post_json(
            '/api/snowball/upgrade', {'branch': 'press', 'request_id': 'x'}, tg_id=1)
        self.assertEqual(bad_id.status, 400)
        poor = await self.post_json(
            '/api/snowball/upgrade', {'branch': 'press', 'request_id': 'upgrade-0003'}, tg_id=1)
        self.assertEqual(poor.status, 409)
        payload = await poor.json()
        self.assertEqual(payload['error'], 'not_enough_energy')
        self.assertEqual((payload['price'], payload['energy']), (3, 1))
        stored = await self.store.get_profile(1, self.season_id)
        self.assertEqual(stored.energy, 1)
        self.assertEqual(stored.upgrades, {})
        # Без initData — 401.
        anon = await self.client.post(
            '/api/snowball/upgrade', json={'branch': 'press', 'request_id': 'upgrade-0004'})
        self.assertEqual(anon.status, 401)

    async def test_other_user_state_does_not_expose_first_user(self):
        await self.seed_profile(1, stock=5, xp=70)
        await self.seed_profile(2, stock=1)
        resp = await self.client.get('/api/snowball/state', headers=auth_headers(2))
        self.assertEqual(resp.status, 200)
        data = await resp.json()
        self.assertEqual(data['tg_id'], 2)
        self.assertEqual(data['stock'], 1)
        self.assertEqual(data['seasonal_xp'], 0)
        self.assertNotIn('journal', data)


@unittest.skipIf(AsyncMongoMockClient is None, 'нужен mongomock-motor')
class SnowballApiDisabledTests(AioHTTPTestCase):
    async def get_application(self):
        self.db = AsyncMongoMockClient().test
        app = web.Application()
        with patch.dict(os.environ, {'SNOWBALL_ENABLED': '1'}):
            await SnowballStore(self.db).ensure_indexes()
        # Регистрация с выключенным флагом: сервис не создаётся.
        with patch.dict(os.environ, {'SNOWBALL_ENABLED': '0'}):
            snowball_api.register_snowball_routes(
                app, self.db, bot_token=TEST_BOT_TOKEN)
        return app

    async def test_health_reports_disabled(self):
        resp = await self.client.get('/api/snowball/health')
        self.assertEqual(resp.status, 200)
        data = await resp.json()
        self.assertFalse(data['enabled'])

    async def test_disabled_module_returns_503_without_touching_storage(self):
        resp = await self.client.get('/api/snowball/state', headers=auth_headers(1))
        self.assertEqual(resp.status, 503)
        self.assertEqual((await resp.json())['error'], 'module_disabled')
        craft = await self.client.post(
            '/api/snowball/craft/start',
            json={'request_id': 'craft-disabled-1'}, headers=auth_headers(1))
        self.assertEqual(craft.status, 503)
        journal = await self.client.get(
            '/api/snowball/journal', headers=auth_headers(1))
        self.assertEqual(journal.status, 503)
        self.assertIsNone(await self.db['snowball_profiles'].find_one({'tg_id': 1}))
        self.assertIsNone(await self.db['snowball_command_keys'].find_one({}))

    async def test_unauthorized_checked_before_module_state(self):
        resp = await self.client.get('/api/snowball/state')
        self.assertEqual(resp.status, 401)


async def asyncio_gather_posts(client, path, body, headers, *, count=4):
    import asyncio
    return await asyncio.gather(*(
        client.post(path, json=body, headers=headers) for _ in range(count)))


if __name__ == '__main__':
    unittest.main()
