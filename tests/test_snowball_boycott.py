"""«Снежки» — бойкот: админское исключение игрока из игры (`/бойкот`).

Проверяют стор (добавить/снять/идемпотентность), сервис (бойкотированный не
бросает сам и не попадает ни в прицельные, ни в «рандом», ни в «в чат»
выборки) и Telegram-команду (права админа беседы/владельца, цель ответом /
@username / сам, снятие, защита ботов и владельца, отсутствие тега в ответах —
в том числе в громком режиме).
"""
from __future__ import annotations

import os
import unittest
from datetime import datetime, timezone
from unittest.mock import AsyncMock, patch

os.environ.setdefault('MONGO_URI', 'mongodb://localhost:27017')
os.environ.setdefault('TELEGRAM_TOKEN', '123456:TESTTOKEN')
os.environ.setdefault('ADMIN_ID', '12345')

from aiogram import Bot
from aiogram.filters import Command
from aiogram.methods import SendMessage
from aiogram.types import Message

try:
    from mongomock_motor import AsyncMongoMockClient
except ImportError:  # pragma: no cover
    AsyncMongoMockClient = None

import snowball
from snowball import core, models
from snowball.service import SnowballService
from snowball.settings import set_loud_mode
from snowball.store import SnowballStore
from handlers import snowball as snowball_handlers


def _season_now() -> float:
    moment = datetime.now(timezone.utc).timestamp()
    if snowball.season_id_for(moment) is not None:
        return float(int(moment))
    return datetime(2026, 12, 1, 12, 0, 0, tzinfo=timezone.utc).timestamp()


NOW = _season_now()
CHAT = -1001
OWNER_ID = 12345  # ADMIN_ID из окружения тестов (conftest/этот модуль)


class FixedRandom:
    """Детерминированный RNG: «Замёрз» и первый эффект реестра."""

    def random(self):
        return 0.0

    def choice(self, seq):
        return seq[0]

    def sample(self, seq, k):
        return list(seq)[:k]


@unittest.skipIf(AsyncMongoMockClient is None, 'нужен mongomock-motor')
class BoycottStoreServiceTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.db = AsyncMongoMockClient().snowball_boycott
        self.store = SnowballStore(self.db)
        await self.store.ensure_indexes()
        self.service = SnowballService(
            self.store, clock=lambda: NOW, rng_factory=FixedRandom)
        self.season_id = snowball.season_id_for(NOW)

    async def seed_profile(self, tg_id, *, stock=5):
        profile = core.new_profile(tg_id, self.season_id, NOW)
        profile.stock = stock
        await self.store.insert_profile(profile)
        return profile

    # ---- стор ------------------------------------------------------------

    async def test_add_is_idempotent_and_removable(self):
        self.assertFalse(await self.store.is_boycotted(2))
        self.assertTrue(await self.store.add_boycott(
            2, added_by=1, chat_id=CHAT, username='boris',
            display_name='Борис', now=NOW))
        self.assertTrue(await self.store.is_boycotted(2))
        self.assertEqual(await self.store.boycott_ids(), {2})
        # Повторное добавление не плодит вторую запись и честно говорит об этом.
        self.assertFalse(await self.store.add_boycott(2, added_by=1, now=NOW))
        self.assertEqual(await self.db.snowball_boycotts.count_documents({}), 1)
        self.assertTrue(await self.store.remove_boycott(2))
        self.assertFalse(await self.store.is_boycotted(2))
        self.assertFalse(await self.store.remove_boycott(2))

    # ---- сервис: боец в бойкоте ------------------------------------------

    async def test_boycotted_caster_cannot_throw_any_way(self):
        await self.seed_profile(1)
        await self.seed_profile(2)
        await self.store.add_boycott(1, now=NOW)
        attempts = (
            lambda: self.service.throw(1, 2, now=NOW, chat_id=CHAT),
            lambda: self.service.throw_random(1, now=NOW, chat_id=CHAT),
            lambda: self.service.throw_mass_chat(
                1, 1, chat_id=CHAT, participant_ids=[1, 2], now=NOW),
        )
        for attempt in attempts:
            with self.assertRaises(models.BoycottedPlayer) as caught:
                await attempt()
            self.assertFalse(caught.exception.is_target)
            self.assertEqual(caught.exception.code, 'boycotted_caster')
        self.assertEqual((await self.store.get_profile(1, self.season_id)).stock, 5)

    async def test_direct_throw_at_boycotted_target_is_blocked(self):
        await self.seed_profile(1)
        await self.seed_profile(2)
        await self.store.add_boycott(2, now=NOW)
        with self.assertRaises(models.BoycottedPlayer) as caught:
            await self.service.throw(1, 2, now=NOW, chat_id=CHAT,
                                     chat_participant_ids=[1, 2])
        self.assertTrue(caught.exception.is_target)
        self.assertEqual(caught.exception.tg_id, 2)
        self.assertEqual((await self.store.get_profile(1, self.season_id)).stock, 5)
        # Снятие бойкота возвращает игрока в игру тем же броском.
        await self.store.remove_boycott(2)
        report = await self.service.throw(1, 2, now=NOW, chat_id=CHAT,
                                          chat_participant_ids=[1, 2])
        self.assertEqual(report.target_tg_id, 2)

    async def test_random_never_picks_boycotted(self):
        await self.seed_profile(1)
        await self.seed_profile(2)
        await self.seed_profile(3)
        await self.store.add_boycott(2, now=NOW)
        report = await self.service.throw_random(
            1, now=NOW, chat_id=CHAT, chat_participant_ids=[1, 2, 3])
        self.assertEqual(report.target_tg_id, 3)
        # Кроме бойкотированного целей нет — честный NoTargetsAvailable.
        await self.store.add_boycott(3, now=NOW)
        with self.assertRaises(models.NoTargetsAvailable):
            await self.service.throw_random(
                1, now=NOW, chat_id=CHAT, chat_participant_ids=[1, 2, 3])

    async def test_mass_chat_excludes_boycotted_from_pool_and_victims(self):
        await self.seed_profile(1)
        for tg_id in (2, 3, 4):
            await self.seed_profile(tg_id)
        await self.store.add_boycott(2, now=NOW)
        report = await self.service.throw_mass_chat(
            1, 5, chat_id=CHAT, participant_ids=[1, 2, 3, 4], now=NOW)
        targets = {item['target_tg_id'] for item in report.per_target}
        self.assertNotIn(2, targets)
        self.assertEqual(targets, {3, 4})


def _boycott_command(text: str):
    filter_ = Command('бойкот', 'boycott', ignore_case=True)
    return filter_.extract_command(text)


@unittest.skipIf(AsyncMongoMockClient is None, 'нужен mongomock-motor')
class BoycottHandlerTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.db = AsyncMongoMockClient().snowball_boycott_handlers
        self.store = SnowballStore(self.db)
        await self.store.ensure_indexes()
        self.service = SnowballService(
            self.store, clock=lambda: NOW, rng_factory=FixedRandom)
        self.season_id = snowball.season_id_for(NOW)
        self.bot = Bot('123456:TESTTOKEN')
        self.sent: list = []

        async def fake_request(bot_arg, method, **kwargs):
            self.sent.append(method)
            return True

        self.bot.session.make_request = fake_request
        self._patches = [
            patch.object(snowball_handlers, '_service', self.service),
            patch.object(snowball_handlers, 'schedule_auto_delete',
                         new=AsyncMock()),
        ]
        for item in self._patches:
            item.start()
            self.addCleanup(item.stop)

    async def asyncTearDown(self):
        await self.bot.session.close()

    def message(self, text, *, user_id=7, first_name='Админ',
                reply_from=None, chat_id=CHAT):
        payload = {
            'message_id': 10, 'date': int(NOW),
            'chat': {'id': chat_id, 'type': 'supergroup'},
            'from': {'id': user_id, 'is_bot': False, 'first_name': first_name,
                     'username': 'adminnick'},
            'text': text,
        }
        if reply_from is not None:
            payload['reply_to_message'] = {
                'message_id': 5, 'date': int(NOW),
                'chat': {'id': chat_id, 'type': 'supergroup'},
                'from': reply_from, 'text': 'привет',
            }
        return Message.model_validate(payload, context={'bot': self.bot})

    def reply_texts(self):
        return [method.text for method in self.sent
                if isinstance(method, SendMessage)]

    async def boycott(self, msg):
        await snowball_handlers.cmd_boycott(
            msg, _boycott_command(msg.text))

    async def test_admin_reply_boycotts_without_tagging(self):
        msg = self.message(
            '/бойкот',
            reply_from={'id': 2, 'is_bot': False, 'first_name': 'Борис',
                        'username': 'boris'})
        with patch.object(snowball_handlers, 'is_chat_admin',
                          new=AsyncMock(return_value=True)) as check:
            await self.boycott(msg)
        check.assert_awaited_once()
        self.assertTrue(await self.store.is_boycotted(2))
        text = self.reply_texts()[-1]
        self.assertIn('Борис', text)
        self.assertIn('бойкот', text)
        self.assertNotIn('@boris', text)  # ответ не тегает исключённого

    async def test_non_admin_is_refused(self):
        msg = self.message(
            '/бойкот',
            reply_from={'id': 2, 'is_bot': False, 'first_name': 'Борис'})
        with patch.object(snowball_handlers, 'is_chat_admin',
                          new=AsyncMock(return_value=False)):
            await self.boycott(msg)
        self.assertFalse(await self.store.is_boycotted(2))
        self.assertIn('только админы', self.reply_texts()[-1])

    async def test_owner_needs_no_chat_admin_check(self):
        msg = self.message(
            '/бойкот', user_id=OWNER_ID, first_name='Владелец',
            reply_from={'id': 2, 'is_bot': False, 'first_name': 'Борис'})
        with patch.object(snowball_handlers, 'is_chat_admin',
                          new=AsyncMock(return_value=False)) as check:
            await self.boycott(msg)
        check.assert_not_awaited()
        self.assertTrue(await self.store.is_boycotted(2))

    async def test_bare_boycott_excludes_sender_and_remove_lifts_it(self):
        with patch.object(snowball_handlers, 'is_chat_admin',
                          new=AsyncMock(return_value=True)):
            await self.boycott(self.message('/бойкот'))
        self.assertTrue(await self.store.is_boycotted(7))
        self.assertIn('Админ', self.reply_texts()[-1])

        with patch.object(snowball_handlers, 'is_chat_admin',
                          new=AsyncMock(return_value=True)):
            await self.boycott(self.message('/бойкот'))
        self.assertIn('уже в бойкоте', self.reply_texts()[-1])

        with patch.object(snowball_handlers, 'is_chat_admin',
                          new=AsyncMock(return_value=True)):
            await self.boycott(self.message('/бойкот снять'))
        self.assertFalse(await self.store.is_boycotted(7))
        self.assertIn('убран из бойкота', self.reply_texts()[-1])

        with patch.object(snowball_handlers, 'is_chat_admin',
                          new=AsyncMock(return_value=True)):
            await self.boycott(self.message('/бойкот снять'))
        self.assertIn('и так не в бойкоте', self.reply_texts()[-1])

    async def test_username_target_unknown_and_protected(self):
        await self.db.messages.insert_one({
            'username_lower': 'boris', 'user_id': 2, 'chat_id': CHAT,
            'is_bot': False})
        await self.db.messages.insert_one({
            'username_lower': 'boss', 'user_id': OWNER_ID, 'chat_id': CHAT,
            'is_bot': False})
        with patch.object(snowball_handlers, 'is_chat_admin',
                          new=AsyncMock(return_value=True)):
            await self.boycott(self.message('/бойкот @boris'))
        self.assertTrue(await self.store.is_boycotted(2))
        self.assertNotIn('@boris', self.reply_texts()[-1])

        with patch.object(snowball_handlers, 'is_chat_admin',
                          new=AsyncMock(return_value=True)):
            await self.boycott(self.message('/бойкот @nosuchnick'))
        self.assertIn('Не знаю такого игрока', self.reply_texts()[-1])

        with patch.object(snowball_handlers, 'is_chat_admin',
                          new=AsyncMock(return_value=True)):
            await self.boycott(self.message('/бойкот @boss'))
        self.assertFalse(await self.store.is_boycotted(OWNER_ID))
        self.assertIn('нельзя', self.reply_texts()[-1])

    async def test_bot_reply_target_is_protected(self):
        msg = self.message(
            '/бойкот',
            reply_from={'id': 99, 'is_bot': True, 'first_name': 'Эксперт'})
        with patch.object(snowball_handlers, 'is_chat_admin',
                          new=AsyncMock(return_value=True)):
            await self.boycott(msg)
        self.assertFalse(await self.store.is_boycotted(99))
        self.assertIn('Ботов', self.reply_texts()[-1])

    async def test_english_alias_answers_in_english(self):
        msg = self.message(
            '/boycott',
            reply_from={'id': 2, 'is_bot': False, 'first_name': 'Boris'})
        with patch.object(snowball_handlers, 'is_chat_admin',
                          new=AsyncMock(return_value=True)):
            await self.boycott(msg)
        self.assertTrue(await self.store.is_boycotted(2))
        self.assertIn('out of Snowballs', self.reply_texts()[-1])

    async def test_throw_at_boycotted_does_not_tag_even_in_loud_mode(self):
        for tg_id in (1, 2):
            profile = core.new_profile(
                tg_id, self.season_id, NOW)
            profile.stock = 5
            profile.display_name = {1: 'Аня', 2: 'Борис'}[tg_id]
            profile.username = {1: 'anya', 2: 'boris'}[tg_id]
            await self.store.insert_profile(profile)
        await set_loud_mode(self.db, True)
        await self.store.add_boycott(2, now=NOW)

        msg = self.message(
            '/снежок', user_id=1, first_name='Аня',
            reply_from={'id': 2, 'is_bot': False, 'first_name': 'Борис',
                        'username': 'boris'})
        filter_ = Command('снежок', 'снежки', 'snowball', ignore_case=True)
        await snowball_handlers.cmd_snowball(
            msg, filter_.extract_command(msg.text))
        text = self.reply_texts()[-1]
        self.assertIn('в бойкоте', text)
        self.assertNotIn('@boris', text)

        await self.store.add_boycott(1, now=NOW)
        await snowball_handlers.cmd_snowball(
            msg, filter_.extract_command(msg.text))
        self.assertIn('Ты в бойкоте', self.reply_texts()[-1])


if __name__ == '__main__':
    unittest.main()
