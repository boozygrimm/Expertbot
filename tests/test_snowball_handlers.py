"""«Снежки» — тесты Telegram-команд (Этап D, `handlers/snowball.py`).

Проверяют разбор команды, русский/английский алиасы, ответ на сообщение,
`@username` (через историю сообщений), `text_mention`, «рандом» с фильтром,
«в чат N» (отдельное сообщение на цель), ошибки (цель, запас, кулдаун,
заморозка, межсезонье), повторную доставку update (no-op), `+креп`/`-креп`
и подключение роутера в реальный диспетчер `configure_dispatcher()`.
"""
from __future__ import annotations

import asyncio
import json
import os
import subprocess
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

os.environ.setdefault('MONGO_URI', 'mongodb://localhost:27017')
os.environ.setdefault('TELEGRAM_TOKEN', '123456:TESTTOKEN')
os.environ.setdefault('ADMIN_ID', '12345')

from aiogram import Bot
from aiogram.filters import Command
from aiogram.methods import SendMessage
from aiogram.types import Message, Update

from tests._testmongo import AVAILABLE, make_test_client, make_test_db

import snowball
from snowball import core
from snowball.service import SnowballService
from snowball.store import SnowballStore
from handlers import snowball as snowball_handlers

ROOT = Path(__file__).resolve().parents[1]
# Ключи идемпотентности живут по TTL 24 ч, а mongomock эмулирует TTL по
# системным часам: время сезона — «сейчас», если сезон активен (как в
# tests/test_snowball_service.py), иначе — фиксированная середина сезона 2026.
def _season_now() -> float:
    moment = datetime.now(timezone.utc).timestamp()
    if snowball.season_id_for(moment) is not None:
        return float(int(moment))
    return datetime(2026, 12, 1, 12, 0, 0, tzinfo=timezone.utc).timestamp()


SEASON_NOW = _season_now()


class FixedRandom:
    """Детерминированный RNG: «Замёрз» и первый эффект реестра."""

    def random(self):
        return 0.0

    def choice(self, seq):
        return seq[0]

    def sample(self, seq, k):
        return list(seq)[:k]


class ScriptRandom(FixedRandom):
    def __init__(self, values):
        self.values = list(values)

    def random(self):
        return self.values.pop(0) if self.values else 0.0


def _command(text: str):
    filter_ = Command('снежок', 'снежки', 'snowball', ignore_case=True)
    return filter_.extract_command(text)


@unittest.skipIf(not AVAILABLE, 'нужна тестовая MongoDB (TEST_MONGO_URI)')
class SnowballHandlerTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.db = make_test_db()
        self.store = SnowballStore(self.db)
        await self.store.ensure_indexes()
        self.service = SnowballService(self.store, clock=lambda: SEASON_NOW,
                                       rng_factory=FixedRandom)
        self.season_id = snowball.season_id_for(SEASON_NOW)
        self.bot = Bot('123456:TESTTOKEN')
        self.sent: list = []

        async def fake_request(bot_arg, method, **kwargs):
            self.sent.append(method)
            return True

        self.bot.session.make_request = fake_request
        self._patches = [
            patch.object(snowball_handlers, '_service', self.service),
            # Лаунчер крепости ходит в модульный db (claim_welcome): без этого
            # на живой базе он видит пустой beleyakov_db и шлёт welcome-карточку
            # вместо лаунчера. Подменяем db-обёртку тестовой базой.
            patch.object(snowball_handlers, 'db',
                         SimpleNamespace(db=self.db, settings=self.db.settings)),
        ]
        for item in self._patches:
            item.start()
            self.addCleanup(item.stop)

    async def asyncTearDown(self):
        await self.bot.session.close()

    async def seed(self, tg_id, *, stock=3, xp=0, frozen_until=None,
                   display_name=None, username=None):
        profile = core.new_profile(tg_id, self.season_id, SEASON_NOW)
        profile.stock = stock
        profile.seasonal_xp = xp
        profile.frozen_until = frozen_until
        profile.display_name = display_name
        profile.username = username
        await self.store.insert_profile(profile)
        return profile

    def message(self, text, *, user_id=1, chat_id=-1001, chat_type='supergroup',
                first_name='Аня', username='anya', reply_from=None, entities=None):
        payload = {
            'message_id': 10, 'date': int(SEASON_NOW),
            'chat': {'id': chat_id, 'type': chat_type},
            'from': {'id': user_id, 'is_bot': False, 'first_name': first_name},
            'text': text,
        }
        if username:
            payload['from']['username'] = username
        if reply_from is not None:
            payload['reply_to_message'] = {
                'message_id': 5, 'date': int(SEASON_NOW),
                'chat': {'id': chat_id, 'type': chat_type},
                'from': reply_from, 'text': 'привет',
            }
        if entities:
            payload['entities'] = entities
        return Message.model_validate(payload, context={'bot': self.bot})

    def reply_texts(self):
        return [method.text for method in self.sent if isinstance(method, SendMessage)]

    # ---- разбор команды -------------------------------------------------

    def test_parse_reply_target_and_salvo_count(self):
        msg = self.message('/снежок 3', reply_from={'id': 2, 'is_bot': False,
                                                     'first_name': 'Борис'})
        parsed = snowball_handlers.parse_command(msg, _command(msg.text))
        self.assertIsNone(parsed.error)
        self.assertEqual(parsed.mode, 'target')
        self.assertEqual(parsed.target_tg_id, 2)
        self.assertEqual(parsed.count, 3)

    def test_parse_username_and_count(self):
        msg = self.message('/снежок @boris 2')
        parsed = snowball_handlers.parse_command(msg, _command(msg.text))
        self.assertEqual(parsed.username, 'boris')
        self.assertEqual(parsed.count, 2)
        self.assertIsNone(parsed.error)

    def test_parse_random_and_short_relation_forms(self):
        for text, relation in [('/снежок рандом', None),
                               ('/снежок рандом меньше', 'less'),
                               ('/снежок рандом больше', 'more'),
                               ('/снежок рандом =', 'equal'),
                               ('/снежок меньше', 'less'),
                               ('/snowball more', 'more'),
                               ('/snowball random less', 'less')]:
            with self.subTest(text=text):
                msg = self.message(text)
                parsed = snowball_handlers.parse_command(msg, _command(msg.text))
                self.assertEqual(parsed.mode, 'random')
                self.assertEqual(parsed.relation, relation)
                self.assertIsNone(parsed.error)

    def test_parse_mass_chat_forms(self):
        msg = self.message('/снежок в чат 3 больше')
        parsed = snowball_handlers.parse_command(msg, _command(msg.text))
        self.assertEqual((parsed.mode, parsed.count, parsed.relation),
                         ('mass', 3, 'more'))
        msg = self.message('/snowball in chat 2')
        parsed = snowball_handlers.parse_command(msg, _command(msg.text))
        self.assertEqual((parsed.mode, parsed.count, parsed.relation), ('mass', 2, None))
        msg = self.message('/snowball in chat')
        parsed = snowball_handlers.parse_command(msg, _command(msg.text))
        self.assertEqual(parsed.error, 'bad_syntax')

    def test_parse_errors_are_reported(self):
        cases = [
            ('/снежок', 'no_target'),
            ('/снежок рандом вперёд', 'bad_relation'),
            ('/снежок в чат три', 'bad_mass_count'),
            ('/снежок @boris много', 'bad_syntax'),
            ('/снежок @boris 2 3', 'bad_syntax'),
        ]
        for text, error in cases:
            with self.subTest(text=text):
                msg = self.message(text)
                parsed = snowball_handlers.parse_command(msg, _command(msg.text))
                self.assertEqual(parsed.error, error)
        # Число серии при ответе на бота — всё равно нужна цель.
        msg = self.message('/снежок 3', reply_from={'id': 9, 'is_bot': True,
                                                     'first_name': 'Бот'})
        self.assertEqual(snowball_handlers.parse_command(
            msg, _command(msg.text)).error, 'no_target')

    def test_parse_text_mention_entity(self):
        text = '/снежок Иван Петров 2'
        msg = self.message(text, entities=[{
            'type': 'text_mention', 'offset': 8, 'length': 12,
            'user': {'id': 55, 'is_bot': False, 'first_name': 'Иван',
                     'last_name': 'Петров'},
        }])
        parsed = snowball_handlers.parse_command(msg, _command(text))
        self.assertIsNone(parsed.error)
        self.assertEqual(parsed.target_tg_id, 55)
        self.assertEqual(parsed.count, 2)

    # ---- прицельный бросок ---------------------------------------------

    async def test_reply_throw_russian_freeze_report(self):
        await self.seed(1, display_name='Аня', username='anya')
        await self.seed(2, display_name='Борис', username='boris')
        msg = self.message('/снежок', reply_from={'id': 2, 'is_bot': False,
                                                   'first_name': 'Борис'})
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=101))
        texts = self.reply_texts()
        self.assertEqual(len(texts), 1)
        text = texts[0]
        self.assertIn('Борис', text)
        self.assertIn('🧊 Заморозка: 30 с', text)
        self.assertIn('✨ Чихает — 6 ч 0 мин', text)
        self.assertIn('Опыт: +10 тебе, +5 Борис', text)
        self.assertIn('Энергия: +2', text)
        self.assertIn('Осталось снежков: 2', text)
        self.assertIn('/снежок @anya', text)  # подсказка ответить на бросок
        # В отчёте нет inline-кнопки «кинуть в ответ» (концепт §2).
        self.assertIsNone(self.sent[-1].reply_markup)
        caster = await self.store.get_profile(1, self.season_id)
        target = await self.store.get_profile(2, self.season_id)
        self.assertEqual(caster.stock, 2)
        self.assertEqual(target.frozen_until, SEASON_NOW + 30)
        self.assertEqual(self.sent[-1].chat_id, -1001)
        self.assertEqual(self.sent[-1].reply_parameters.message_id, 10)

    async def test_loud_mode_mentions_usernames_instead_of_names(self):
        from snowball.settings import set_loud_mode
        await self.seed(1, display_name='Аня', username='anya')
        await self.seed(2, display_name='Борис', username='boris')
        await set_loud_mode(self.db, True)
        msg = self.message('/снежок', reply_from={'id': 2, 'is_bot': False,
                                                   'first_name': 'Борис'})
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=131))
        text = self.reply_texts()[0]
        self.assertIn('@boris', text)
        self.assertNotIn('Борис', text)
        self.assertIn('+5 @boris', text)
        self.assertIn('/снежок @anya', text)
        # Тихий режим возвращает имена.
        await set_loud_mode(self.db, False)
        msg = self.message('/снежок', reply_from={'id': 2, 'is_bot': False,
                                                   'first_name': 'Борис'})
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=132))
        quiet_text = self.reply_texts()[-1]
        self.assertIn('Борис', quiet_text)
        self.assertNotIn('@boris', quiet_text)

    async def test_loud_mode_falls_back_to_name_without_username(self):
        await self.seed(1, display_name='Аня', username='anya')
        await self.seed(2, display_name='Борис')
        item = {'target_tg_id': 2, 'outcome': 'freeze', 'applied': True}
        names = {1: {'display_name': 'Аня', 'username': 'anya'},
                 2: {'display_name': 'Борис'}}
        lines = snowball_handlers._render_item_lines(
            item, lang='ru', names=names, caster_id=1,
            config=self.service.config, loud=True)
        joined = '\n'.join(lines)
        self.assertIn('Борис', joined)
        self.assertNotIn('@None', joined)
        self.assertEqual(snowball_handlers._name(names, None, 'ru', loud=True), 'игрок #?')
        self.assertEqual(snowball_handlers._name({}, 7, 'ru', loud=True), 'игрок #7')

    async def test_loud_mode_uses_mentions_in_mass_report_and_cooldown(self):
        item = {'target_tg_id': 2, 'outcome': 'freeze', 'applied': True}
        report = SimpleNamespace(stock_left=1, per_target=[item])
        names = {1: {'display_name': 'Аня', 'username': 'anya'},
                 2: {'display_name': 'Борис', 'username': 'boris'}}
        texts = snowball_handlers.render_mass_report(
            report, lang='ru', names=names, caster_id=1,
            config=self.service.config, loud=True)
        self.assertIn('@boris', texts[0])
        self.assertNotIn('Борис', texts[0])
        exc = snowball.CooldownActive(120)
        message = snowball_handlers.error_text(
            exc, lang='ru', names=names, target_tg_id=2, loud=True)
        self.assertIn('@boris', message)

    async def test_loud_mode_read_error_keeps_quiet_mode(self):
        service = SimpleNamespace(store=SimpleNamespace(db=None))
        self.assertFalse(await snowball_handlers._loud_mode(service))
        broken = SimpleNamespace(store=SimpleNamespace(db=SimpleNamespace(
            settings=SimpleNamespace(find_one=AsyncMock(side_effect=RuntimeError('db'))))))
        self.assertFalse(await snowball_handlers._loud_mode(broken))

    async def test_english_alias_answers_in_english(self):
        await self.seed(1, username='anya')
        await self.seed(2, display_name='Boris', username='boris')
        msg = self.message('/snowball', reply_from={'id': 2, 'is_bot': False,
                                                     'first_name': 'Boris'})
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=102))
        text = self.reply_texts()[0]
        self.assertIn('Boris', text)
        self.assertIn('🧊 Frozen: 30 sec', text)
        self.assertIn('✨ Sneezing — 6 h 0 min', text)
        self.assertIn('XP: +10 for you, +5 Boris', text)

    async def test_snowball_without_slash_uses_same_throw(self):
        await self.seed(1)
        await self.seed(2, display_name='Борис')
        msg = self.message('Снежок', reply_from={'id': 2, 'is_bot': False, 'first_name': 'Борис'})
        await snowball_handlers.cmd_snowball_without_slash(msg, SimpleNamespace(update_id=601))
        self.assertIn('Борис', self.reply_texts()[0])
        self.assertEqual((await self.store.get_profile(1, self.season_id)).stock, 2)

    async def test_snowball_without_slash_supports_random(self):
        await self.seed(1)
        await self.seed(2, display_name='Борис')
        msg = self.message('снежок рандом')
        await snowball_handlers.cmd_snowball_without_slash(msg, SimpleNamespace(update_id=602))
        self.assertIn('Борис', self.reply_texts()[0])

    async def test_fort_privacy_aliases(self):
        await self.seed(1)
        for text, visible in (('-форт', False), ('+ФОРТ', True)):
            msg = self.message(text)
            self.assertTrue(snowball_handlers._is_fortress_toggle(msg))
            await snowball_handlers.cmd_fortress_toggle(msg)
            self.assertEqual((await self.store.get_profile(1, self.season_id)).fortress_visible, visible)

    async def test_username_target_resolved_from_message_history(self):
        await self.seed(1)
        await self.seed(2, display_name='Борис', username='boris')
        await self.db.messages.insert_one({
            'chat_id': -1001, 'user_id': 2, 'username': 'boris',
            'username_lower': 'boris', 'user_name': 'Борис', 'is_bot': False,
            'text': 'привет', 'createdAt': datetime.now(timezone.utc)})
        msg = self.message('/снежок @Boris')
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=103))
        self.assertIn('🧊 Заморозка: 30 с', self.reply_texts()[0])
        target = await self.store.get_profile(2, self.season_id)
        self.assertEqual(target.seasonal_xp, 5)

    async def test_unknown_username_answers_with_hint(self):
        await self.seed(1)
        msg = self.message('/снежок @nobody')
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=104))
        self.assertIn('Не знаю такого @username', self.reply_texts()[0])
        caster = await self.store.get_profile(1, self.season_id)
        self.assertEqual(caster.stock, 3)

    async def test_dm_unknown_target_is_rejected_with_explanation(self):
        await self.seed(1)
        msg = self.message('/снежок', chat_id=1, chat_type='private',
                           reply_from={'id': 777, 'is_bot': False,
                                       'first_name': 'Незнакомец'})
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=105))
        self.assertIn('ещё не встречался', self.reply_texts()[0])

    async def test_salvo_report_is_single_message(self):
        await self.seed(1, stock=5)
        await self.seed(2, display_name='Борис')
        self.service._rng_factory = lambda: ScriptRandom([0.7, 0.7, 0.0, 0.0])
        msg = self.message('/снежок 3', reply_from={'id': 2, 'is_bot': False,
                                                     'first_name': 'Борис'})
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=106))
        texts = self.reply_texts()
        self.assertEqual(len(texts), 1)
        self.assertIn('Серия из 3: сработал снежок №3', texts[0])
        self.assertIn('Осталось снежков: 2', texts[0])

    async def test_salvo_all_miss_reports_miss(self):
        await self.seed(1, stock=3)
        await self.seed(2, display_name='Борис')
        self.service._rng_factory = lambda: ScriptRandom([0.7, 0.7, 0.7])
        msg = self.message('/снежок 3', reply_from={'id': 2, 'is_bot': False,
                                                     'first_name': 'Борис'})
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=107))
        text = self.reply_texts()[0]
        self.assertIn('3', text)
        self.assertIn('Борис', text)
        self.assertIn('Осталось снежков: 0', text)
        self.assertNotIn('Опыт', text)

    async def test_weak_hit_on_frozen_target_says_no_xp(self):
        await self.seed(1)
        await self.seed(2, display_name='Борис', frozen_until=SEASON_NOW + 120)
        msg = self.message('/снежок', reply_from={'id': 2, 'is_bot': False,
                                                   'first_name': 'Борис'})
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=108))
        text = self.reply_texts()[0]
        self.assertIn('уже подо льдом', text)
        self.assertNotIn('Опыт', text)

    async def test_dodge_message_mentions_random_victim(self):
        await self.seed(1)
        await self.seed(2, display_name='Борис')
        await self.seed(3, display_name='Вера')
        await self.db.messages.insert_one({
            'chat_id': -1001, 'user_id': 3, 'user_name': 'Вера',
            'is_bot': False, 'createdAt': datetime.now(timezone.utc)})
        self.service._rng_factory = lambda: ScriptRandom([0.92, 0.0, 0.0])
        msg = self.message('/снежок', reply_from={'id': 2, 'is_bot': False,
                                                   'first_name': 'Борис'})
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=109))
        text = self.reply_texts()[0]
        self.assertIn('Борис', text)
        self.assertIn('Вера', text)
        self.assertIn('🧊 Заморозка: 30 с', text)
        self.assertIn('Опыт: +10 тебе, +5 Борис, +5 Вера', text)

    async def test_counter_message_mentions_attacker_frozen(self):
        await self.seed(1, display_name='Аня', username='anya')
        await self.seed(2, display_name='Борис', username='boris')
        self.service._rng_factory = lambda: ScriptRandom([0.99, 0.0, 0.0])
        msg = self.message('/снежок', reply_from={'id': 2, 'is_bot': False,
                                                   'first_name': 'Борис'})
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=110))
        text = self.reply_texts()[0]
        self.assertIn('Борис', text)
        self.assertIn('Аня', text)
        self.assertIn('🧊 Заморозка: 30 с', text)
        self.assertIn('/снежок @boris', text)

    # ---- ошибки правил --------------------------------------------------

    async def test_frozen_caster_message(self):
        await self.seed(1, frozen_until=SEASON_NOW + 30)
        await self.seed(2)
        msg = self.message('/снежок рандом')
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=111))
        text = self.reply_texts()[0]
        self.assertIn('30 с', text)

    async def test_no_stock_message_suggests_fortress(self):
        await self.seed(1, stock=0)
        await self.seed(2, display_name='Борис')
        msg = self.message('/снежок', reply_from={'id': 2, 'is_bot': False,
                                                   'first_name': 'Борис'})
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=112))
        text = self.reply_texts()[0]
        self.assertIn('в запасе 0', text)
        self.assertIn('@bugbibot', text)
        self.assertIn('«Снежки»', text)
        self.assertIsNone(self.sent[-1].reply_markup)

    async def test_last_snowball_invites_once_even_with_first_hit_hint(self):
        await self.seed(1, stock=1)
        await self.seed(2, display_name='Борис')
        msg = self.message('/снежок', reply_from={'id': 2, 'is_bot': False,
                                                   'first_name': 'Борис'})
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=120))
        text = self.reply_texts()[0]
        self.assertIn('Осталось снежков: 0', text)
        self.assertIn('/снежок @anya', text)
        self.assertEqual(text.count('@bugbibot'), 1)

    async def test_first_hit_invites_without_empty_stock(self):
        await self.seed(1, stock=3)
        await self.seed(2, display_name='Борис')
        msg = self.message('/снежок', reply_from={'id': 2, 'is_bot': False,
                                                   'first_name': 'Борис'})
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=121))
        text = self.reply_texts()[0]
        self.assertIn('Осталось снежков: 2', text)
        self.assertIn('@bugbibot', text)
        self.assertIn('/снежок @anya', text)

    async def test_mass_last_snowball_invitation_is_not_duplicated(self):
        report = SimpleNamespace(stock_left=0, per_target=[
            {'target_tg_id': 2, 'outcome': 'freeze', 'show_hint': True},
            {'target_tg_id': 3, 'outcome': 'freeze', 'show_hint': True},
        ])
        texts = snowball_handlers.render_mass_report(
            report, lang='ru', names={}, caster_id=1, config=core.DEFAULT_CONFIG)
        self.assertEqual(len(texts), 2)
        self.assertEqual(texts[0].count('@bugbibot'), 1)
        self.assertEqual(texts[1].count('@bugbibot'), 1)
        self.assertIn('Осталось снежков: 0', texts[1])

    def test_invite_variations_are_short_and_available_in_both_languages(self):
        from snowball.messages import PHRASES
        for lang in ('ru', 'en'):
            for key in ('empty_invite', 'hit_invite'):
                variants = PHRASES[lang][key]
                self.assertGreaterEqual(len(set(variants)), 5)
                for line in variants:
                    self.assertIn('@bugbibot', line)
                    self.assertLess(len(line), 130)
        for lang in ('ru', 'en'):
            text = snowball_handlers.error_text(
                snowball.InsufficientStock(0, 1), lang=lang, names={})
            self.assertEqual(text.count('@bugbibot'), 1)
            text = snowball_handlers.error_text(
                snowball.InsufficientStock(1, 2), lang=lang, names={})
            self.assertNotIn('@bugbibot', text)

    async def test_cooldown_message_names_target_and_remaining_time(self):
        await self.seed(1)
        caster = await self.store.get_profile(1, self.season_id)
        caster.cooldowns = {2: SEASON_NOW - 3600}
        await self.store.save_profile(caster)
        await self.seed(2, display_name='Борис')
        msg = self.message('/снежок', reply_from={'id': 2, 'is_bot': False,
                                                   'first_name': 'Борис'})
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=113))
        text = self.reply_texts()[0]
        self.assertIn('Борис недавно получил', text)
        self.assertIn('11 ч', text)

    async def test_self_throw_message(self):
        await self.seed(1, display_name='Аня')
        msg = self.message('/снежок', reply_from={'id': 1, 'is_bot': False,
                                                   'first_name': 'Аня'})
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=114))
        self.assertIn('В себя бросать нельзя', self.reply_texts()[0])

    async def test_off_season_message(self):
        await self.seed(1)
        await self.seed(2)
        self.service._clock = lambda: datetime(2027, 6, 1, tzinfo=timezone.utc).timestamp()
        msg = self.message('/снежок рандом')
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=115))
        self.assertIn('Снег растаял', self.reply_texts()[0])

    async def test_no_target_ask_shows_examples(self):
        await self.seed(1)
        msg = self.message('/снежок')
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=116))
        text = self.reply_texts()[0]
        self.assertIn('Нужна цель', text)
        self.assertIn('/снежок рандом', text)

    async def test_bad_relation_hint(self):
        await self.seed(1)
        msg = self.message('/снежок рандом вперёд')
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=117))
        self.assertIn('Фильтр — меньше, больше или =', self.reply_texts()[0])

    async def test_bad_salvo_count_message(self):
        await self.seed(1)
        await self.seed(2)
        msg = self.message('/снежок @boris 11')
        await self.db.messages.insert_one({
            'chat_id': -1001, 'user_id': 2, 'username': 'boris',
            'username_lower': 'boris', 'is_bot': False})
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=118))
        self.assertIn('Серия — от 1 до 10', self.reply_texts()[0])

    async def test_random_no_targets_message(self):
        await self.seed(1)
        msg = self.message('/снежок рандом')
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=119))
        self.assertIn('Подходящих целей нет', self.reply_texts()[0])

    # ---- «рандом» и «в чат N» -------------------------------------------

    async def test_random_filters_by_relation(self):
        await self.seed(1, xp=100)
        await self.seed(2, xp=50, display_name='Слабый')
        await self.seed(3, xp=150, display_name='Сильный')
        msg = self.message('/снежок рандом больше')
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=201))
        self.assertIn('Сильный', self.reply_texts()[0])
        self.assertIn('🧊 Заморозка: 30 с', self.reply_texts()[0])

    async def test_mass_chat_sends_one_message_per_target(self):
        await self.seed(1, stock=5, display_name='Аня')
        await self.seed(2, display_name='Борис')
        await self.seed(3, display_name='Вера')
        for uid, name in ((1, 'Аня'), (2, 'Борис'), (3, 'Вера')):
            await self.db.messages.insert_one({
                'chat_id': -1001, 'user_id': uid, 'user_name': name,
                'is_bot': False, 'username': name.lower(),
                'createdAt': datetime.now(timezone.utc)})
        msg = self.message('/снежок в чат 2')
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=202))
        texts = self.reply_texts()
        self.assertEqual(len(texts), 2)
        self.assertTrue(any('Борис' in text and '🧊 Заморозка: 30 с' in text for text in texts))
        self.assertTrue(any('Вера' in text and '🧊 Заморозка: 30 с' in text for text in texts))
        self.assertIn('Осталось снежков: 3', texts[-1])
        self.assertTrue(any('Энергия: +2 (Аня)' in text for text in texts))
        self.assertTrue(all('Энергия: +2 (Аня)' in text for text in texts))
        # Подсказка в публичном ответе — ответить и написать /снежок @anya.
        self.assertTrue(any('/снежок @anya' in text for text in texts))

    async def test_mass_report_names_energy_recipient_for_counter_and_dodge(self):
        names = {1: {'display_name': 'Аня'}, 2: {'display_name': 'Борис'},
                 3: {'display_name': 'Вера'}}
        report = SimpleNamespace(stock_left=None, per_target=[
            {'target_tg_id': 2, 'outcome': 'counter', 'counter_outcome': 'freeze',
             'energy_granted': 2},
            {'target_tg_id': 2, 'outcome': 'dodge', 'dodge_target_tg_id': 3,
             'dodge_outcome': 'counter', 'counter_outcome': 'freeze', 'energy_granted': 1},
        ])
        texts = snowball_handlers.render_mass_report(report, lang='ru', names=names,
                                                       caster_id=1, config=core.DEFAULT_CONFIG)
        self.assertIn('Энергия: +2 (Борис)', texts[0])
        self.assertIn('Энергия: +1 (Вера)', texts[1])

    async def test_mass_chat_partial_pool_and_insufficient_stock(self):
        await self.seed(1, stock=5)
        await self.seed(2, display_name='Борис')
        await self.seed(3, display_name='Вера')
        for uid in (1, 2, 3):
            await self.db.messages.insert_one({
                'chat_id': -1001, 'user_id': uid, 'is_bot': False,
                'createdAt': datetime.now(timezone.utc)})
        msg = self.message('/снежок в чат 5')
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=203))
        texts = self.reply_texts()
        self.assertEqual(len(texts), 2)  # целей только двое
        self.assertIn('Осталось снежков: 3', texts[-1])

        await self.seed(4, stock=1, display_name='Гоша')
        await self.db.messages.insert_one({
            'chat_id': -1001, 'user_id': 4, 'is_bot': False,
            'createdAt': datetime.now(timezone.utc)})
        msg2 = self.message('/снежок в чат 3', user_id=4, first_name='Гоша',
                            username=None)
        await snowball_handlers.cmd_snowball(msg2, _command(msg2.text),
                                             SimpleNamespace(update_id=204))
        texts = self.reply_texts()[2:]
        self.assertEqual(len(texts), 1)
        self.assertIn('Не хватает снежков', texts[0])
        self.assertIn('нужно 3, в запасе 1', texts[0])
        self.assertNotIn('@bugbibot', texts[0])

    async def test_mass_chat_in_private_is_rejected(self):
        await self.seed(1)
        msg = self.message('/снежок в чат 2', chat_id=1, chat_type='private')
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=205))
        self.assertIn('только в группе', self.reply_texts()[0])

    async def test_mass_chat_english_alias(self):
        await self.seed(1, stock=5)
        await self.seed(2, display_name='Boris')
        await self.db.messages.insert_one({
            'chat_id': -1001, 'user_id': 2, 'user_name': 'Boris',
            'is_bot': False, 'createdAt': datetime.now(timezone.utc)})
        msg = self.message('/snowball in chat 1', first_name='Anna')
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=206))
        text = self.reply_texts()[0]
        self.assertIn('Boris', text)
        self.assertIn('🧊 Frozen: 30 sec', text)
        self.assertIn('Snowballs left: 4', text)

    # ---- идемпотентность ------------------------------------------------

    async def test_duplicate_update_is_noop(self):
        await self.seed(1)
        await self.seed(2, display_name='Борис')
        msg = self.message('/снежок', reply_from={'id': 2, 'is_bot': False,
                                                   'first_name': 'Борис'})
        update = SimpleNamespace(update_id=301)
        await snowball_handlers.cmd_snowball(msg, _command(msg.text), update)
        first = len(self.reply_texts())
        self.assertEqual(first, 1)
        await snowball_handlers.cmd_snowball(msg, _command(msg.text), update)
        self.assertEqual(len(self.reply_texts()), first)  # второго сообщения нет
        caster = await self.store.get_profile(1, self.season_id)
        self.assertEqual(caster.stock, 2)  # списан один снежок

    # ---- приватность крепости -------------------------------------------

    async def test_fortress_card_self_and_reply_privacy(self):
        await self.seed(1, display_name='Аня', xp=12)
        target = await self.seed(2, display_name='Борис', xp=45)
        target.energy = 999
        await self.store.save_profile(target)
        own = self.message('креп')
        await snowball_handlers.cmd_fortress_card_without_slash(own)
        self.assertIn('Крепость: Аня', self.reply_texts()[-1])
        self.assertIn('Запас:', self.reply_texts()[-1])
        msg = self.message('форт', reply_from={'id': 2, 'is_bot': False, 'first_name': 'Борис'})
        await snowball_handlers.cmd_fortress_card_without_slash(msg)
        text = self.reply_texts()[-1]
        self.assertIn('Крепость: Борис', text)
        self.assertIn('45', text)
        self.assertIn('Постройки:', text)
        self.assertNotIn('Запас:', text)
        self.assertNotIn('Энергия:', text)
        self.assertNotIn('999', text)
        self.assertIsNone(self.sent[-1].parse_mode)
        target.fortress_visible = False
        await self.store.save_profile(target)
        await snowball_handlers.cmd_fortress_card_without_slash(msg)
        self.assertEqual(self.reply_texts()[-1], '🔒 Крепость скрыта владельцем.')
        own_hidden = self.message('форт', user_id=2, first_name='Борис')
        await snowball_handlers.cmd_fortress_card_without_slash(own_hidden)
        self.assertIn('Крепость: Борис', self.reply_texts()[-1])

    async def test_fortress_card_username_and_missing(self):
        await self.seed(1)
        await self.seed(2, display_name='Борис', username='boris')
        msg = self.message('/форт @Boris')
        cmd = Command('креп', 'форт').extract_command(msg.text)
        await snowball_handlers.cmd_fortress_card(msg, cmd)
        self.assertIn('Борис', self.reply_texts()[-1])
        unknown = self.message('креп', reply_from={'id': 999, 'is_bot': False, 'first_name': 'Незнакомец'})
        await snowball_handlers.cmd_fortress_card_without_slash(unknown)
        self.assertIn('пока нет крепости', self.reply_texts()[-1])
        self.assertIsNone(await self.store.get_profile(999, self.season_id))

    async def test_fortress_card_text_mention_and_feature_detection(self):
        from handlers import admin_panel
        await self.seed(1)
        await self.seed(2, display_name='Борис')
        msg = self.message('форт Борис', entities=[{
            'type': 'text_mention', 'offset': 5, 'length': 5,
            'user': {'id': 2, 'is_bot': False, 'first_name': 'Борис'},
        }])
        await snowball_handlers.cmd_fortress_card_without_slash(msg)
        self.assertIn('Крепость: Борис', self.reply_texts()[-1])
        for text in ('форт', '/форт', 'креп @boris', '/креп@expert_bot', '/fortress@expert_bot', '/крепость'):
            self.assertEqual(admin_panel.detect_message_feature(self.message(text)), 'snowball')
        self.assertNotEqual(admin_panel.detect_message_feature(self.message('фортепиано')), 'snowball')

    async def test_fortress_toggle_switches_visibility(self):
        await self.seed(1, display_name='Аня', username='anya')
        msg = self.message('-креп', username='anya')
        await snowball_handlers.cmd_fortress_toggle(msg, SimpleNamespace(update_id=401))
        self.assertIn('Крепость скрыта', self.reply_texts()[0])
        stored = await self.store.get_profile(1, self.season_id)
        self.assertFalse(stored.fortress_visible)

        msg2 = self.message('+креп', username='anya')
        await snowball_handlers.cmd_fortress_toggle(msg2, SimpleNamespace(update_id=402))
        self.assertIn('Крепость открыта', self.reply_texts()[-1])
        stored = await self.store.get_profile(1, self.season_id)
        self.assertTrue(stored.fortress_visible)

    async def test_fortress_toggle_replies_in_profile_language(self):
        profile = await self.seed(1)
        profile.language = 'en'
        await self.store.save_profile(profile)
        msg = self.message('-креп')
        await snowball_handlers.cmd_fortress_toggle(msg, SimpleNamespace(update_id=403))
        self.assertIn('Fortress hidden', self.reply_texts()[0])

    async def test_fortress_toggle_creates_profile_for_new_player(self):
        msg = self.message('+креп', user_id=8, first_name='Новичок', username=None)
        await snowball_handlers.cmd_fortress_toggle(msg, SimpleNamespace(update_id=404))
        self.assertIn('Крепость открыта', self.reply_texts()[0])
        self.assertIsNotNone(await self.store.get_profile(8, self.season_id))


    # ---- вход в крепость (Этап E): /крепость и /start snowball -----------

    async def test_fortress_command_in_private_sends_web_app_card(self):
        await self.seed(1)
        msg = self.message('/крепость', user_id=1, chat_id=1, chat_type='private',
                           first_name='Аня')
        sent_before = len(self.sent)
        await snowball_handlers.cmd_fortress(msg)
        texts = self.reply_texts()
        self.assertEqual(len(texts), 1)
        self.assertIn('Крепость', texts[0])
        self.assertIn('/снежок', texts[0])
        sent = [m for m in self.sent[sent_before:] if isinstance(m, SendMessage)]
        markup = sent[-1].reply_markup
        button = markup.inline_keyboard[0][0]
        self.assertIsNotNone(button.web_app)
        url = button.web_app.url
        self.assertTrue(url.startswith('https://boozygrimm.github.io/Expertbot/snowball.html'))
        self.assertIn('v=', url)
        self.assertIn('❄️', button.text)
        callbacks = {b.callback_data for row in markup.inline_keyboard for b in row}
        self.assertTrue({'umenu:snowball_rules', 'umenu:home', 'umenu:close'} <= callbacks)

    async def test_fortress_command_uses_profile_language(self):
        await self.seed(1)
        await self.service.set_language(1, 'en', now=SEASON_NOW)
        msg = self.message('/fortress', user_id=1, chat_id=1, chat_type='private')
        await snowball_handlers.cmd_fortress(msg)
        texts = self.reply_texts()
        self.assertEqual(len(texts), 1)
        self.assertIn('Snowballs · Fortress', texts[0])
        sent = [m for m in self.sent if isinstance(m, SendMessage)]
        self.assertEqual(sent[-1].reply_markup.inline_keyboard[0][0].text,
                         snowball_handlers.LAUNCHER_TEXTS['en']['button'])

    async def test_snowball_command_in_private_opens_fortress_tab(self):
        # Вкладка меню (правка владельца 2026-12-17): в ЛС `/snowball` —
        # карточка крепости с крупной кнопкой, как `/raid`, а не игровой ответ.
        await self.seed(1)
        msg = self.message('/snowball', user_id=1, chat_id=1, chat_type='private',
                           first_name='Аня')
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=107))
        texts = self.reply_texts()
        self.assertEqual(len(texts), 1)
        self.assertIn('Крепость', texts[0])
        sent = [m for m in self.sent if isinstance(m, SendMessage)]
        button = sent[-1].reply_markup.inline_keyboard[0][0]
        self.assertIsNotNone(button.web_app)
        self.assertTrue(button.web_app.url.startswith(
            'https://boozygrimm.github.io/Expertbot/snowball.html'))
        self.assertIn('Открыть крепость', button.text)

    async def test_private_snowball_with_username_throws(self):
        await self.seed(1)
        await self.seed(2, display_name='Boris', username='boris')
        msg = self.message('/snowball @boris', chat_id=1, chat_type='private')
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=501))
        self.assertIn('🧊 Frozen: 30 sec', self.reply_texts()[0])
        self.assertEqual((await self.store.get_profile(1, self.season_id)).stock, 2)

    async def test_private_snowball_reply_throws(self):
        await self.seed(1)
        await self.seed(2, display_name='Boris')
        msg = self.message('/snowball', chat_id=1, chat_type='private',
                           reply_from={'id': 2, 'is_bot': False, 'first_name': 'Boris'})
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=502))
        self.assertIn('🧊 Frozen: 30 sec', self.reply_texts()[0])
        self.assertEqual((await self.store.get_profile(1, self.season_id)).stock, 2)

    async def test_private_snowball_random_throws(self):
        await self.seed(1)
        await self.seed(2, display_name='Boris')
        msg = self.message('/snowball random', chat_id=1, chat_type='private')
        await snowball_handlers.cmd_snowball(msg, _command(msg.text),
                                             SimpleNamespace(update_id=503))
        self.assertIn('🧊 Frozen: 30 sec', self.reply_texts()[0])
        self.assertEqual((await self.store.get_profile(1, self.season_id)).stock, 2)

    async def test_hint_first_hit_then_rare_and_new_season(self):
        item = {'target_tg_id': 2, 'outcome': 'freeze', 'applied': True}
        names = {1: {'username': 'anya'}}
        with patch.object(snowball_handlers.random, 'randrange', return_value=1):
            self.assertTrue(await snowball_handlers._show_hit_hint(self.service, item, names, 1))
            self.assertFalse(await snowball_handlers._show_hit_hint(self.service, item, names, 1))
        with patch.object(snowball_handlers.random, 'randrange', return_value=0):
            self.assertTrue(await snowball_handlers._show_hit_hint(self.service, item, names, 1))
        self.assertFalse(await snowball_handlers._show_hit_hint(
            self.service, {'outcome': 'miss', 'target_tg_id': 3}, names, 1))
        self.assertFalse(await snowball_handlers._show_hit_hint(
            self.service, {'outcome': 'freeze', 'target_tg_id': 3, 'applied': False}, names, 1))
        await self.store.purge_seasons_before(self.season_id + 1)
        self.assertEqual(await self.store.hint_seen.count_documents({}), 0)

    async def test_first_hint_does_not_require_username(self):
        item = {'target_tg_id': 2, 'outcome': 'freeze', 'applied': True}
        self.assertTrue(await snowball_handlers._show_hit_hint(self.service, item, {}, 1))
        item['show_hint'] = True
        lines = snowball_handlers._render_item_lines(
            item, lang='ru', names={}, caster_id=1, config=self.service.config)
        self.assertTrue(any('/снежок' in line for line in lines))

    async def test_dodge_counter_hint_targets_counterattacker(self):
        item = {'target_tg_id': 2, 'outcome': 'dodge', 'dodge_target_tg_id': 3,
                'dodge_outcome': 'counter', 'counter_outcome': 'freeze'}
        names = {1: {'username': 'anya'}, 3: {'username': 'vera'}}
        self.assertEqual(snowball_handlers._hit_recipient(item, 1), 1)
        self.assertEqual(snowball_handlers._hint_username(item, names, 1), 'vera')

    def test_duration_precision_and_phrase_coverage(self):
        from snowball.messages import PHRASES
        self.assertEqual(snowball_handlers._format_duration(91, 'ru'), '1 мин 31 с')
        self.assertEqual(snowball_handlers._format_duration(30, 'en'), '30 sec')
        for key in ('freeze', 'miss_single', 'dodge', 'counter', 'frozen_error'):
            self.assertGreaterEqual(len(PHRASES['ru'][key]), 8)
            self.assertGreaterEqual(len(PHRASES['en'][key]), 4)
        for language, groups in PHRASES.items():
            for key, templates in groups.items():
                for template in templates:
                    template.format(target='A', dodge='B', left='30 с', n=3,
                                     list='X, Y, Z')

    async def test_fortress_command_in_group_points_to_bot_dm(self):
        await self.seed(1)
        msg = self.message('/крепость', user_id=1, chat_id=-1001,
                           chat_type='supergroup')
        with patch.object(self.bot, 'get_me', AsyncMock(
                return_value=SimpleNamespace(username='expert_test_bot'))):
            await snowball_handlers.cmd_fortress(msg)
        texts = self.reply_texts()
        self.assertEqual(len(texts), 1)
        self.assertIn('в личке бота', texts[0])
        sends = [m for m in self.sent if isinstance(m, SendMessage)]
        button = sends[-1].reply_markup.inline_keyboard[0][0]
        self.assertEqual(button.url, 'https://t.me/expert_test_bot?start=snowball')
        self.assertIsNone(button.web_app)

    async def test_fortress_command_ignores_bot_sender(self):
        payload = {
            'message_id': 10, 'date': int(SEASON_NOW),
            'chat': {'id': 1, 'type': 'private'},
            'from': {'id': 999, 'is_bot': True, 'first_name': 'Bot'},
            'text': '/крепость',
        }
        msg = Message.model_validate(payload, context={'bot': self.bot})
        await snowball_handlers.cmd_fortress(msg)
        self.assertEqual(self.reply_texts(), [])

    async def test_start_snowball_deeplink_opens_the_same_card(self):
        await self.seed(1)
        msg = self.message('/start snowball', user_id=1, chat_id=1, chat_type='private')
        await snowball_handlers.cmd_start_snowball_deeplink(msg)
        texts = self.reply_texts()
        self.assertEqual(len(texts), 1)
        self.assertIn('Крепость', texts[0])
        sent = [m for m in self.sent if isinstance(m, SendMessage)]
        self.assertIsNotNone(sent[-1].reply_markup.inline_keyboard[0][0].web_app)

    async def test_launcher_keyboard_url_uses_public_url_env(self):
        with patch.dict(os.environ, {'SNOWBALL_PUBLIC_URL': 'https://example.test/sb.html'}):
            markup = snowball_handlers.snowball_launcher_keyboard('en')
        button = markup.inline_keyboard[0][0]
        self.assertEqual(button.web_app.url.split('?')[0], 'https://example.test/sb.html')
        self.assertEqual(button.text, snowball_handlers.LAUNCHER_TEXTS['en']['button'])

    async def test_launcher_card_replaces_previous_private_card(self):
        await self.seed(1)
        msg = self.message('/крепость', user_id=1, chat_id=1, chat_type='private')

        async def fake_request(bot_arg, method, **kwargs):
            self.sent.append(method)
            return SimpleNamespace(message_id=77)

        self.bot.session.make_request = fake_request
        with patch.object(snowball_handlers, 'replace_private_card_message',
                          AsyncMock()) as replace:
            await snowball_handlers.cmd_fortress(msg)
        replace.assert_awaited_once()
        args = replace.await_args.args
        self.assertEqual(args[1], 1)
        self.assertEqual(args[2], snowball_handlers.SNOWBALL_LAUNCHER_MSG_KEY)
        self.assertEqual(args[3], 77)

    async def test_fortress_command_works_when_state_lookup_fails(self):
        # Игрок уже в игре: иначе claim_welcome на живой тестовой базе
        # legitimately покажет welcome-карточку вместо лаунчера.
        await self.seed(1)
        msg = self.message('/крепость', user_id=1, chat_id=1, chat_type='private')
        with patch.object(self.service, 'get_state', AsyncMock(side_effect=RuntimeError('db'))):
            await snowball_handlers.cmd_fortress(msg)
        self.assertIn('Крепость', self.reply_texts()[0])

    def test_launcher_texts_cover_supported_languages(self):
        codes = {'ru', 'en', 'uk', 'fa', 'it', 'es', 'pt', 'fr', 'de'}
        self.assertEqual(set(snowball_handlers.LAUNCHER_TEXTS), codes)
        for lang in codes:
            self.assertEqual(set(snowball_handlers.LAUNCHER_TEXTS[lang]),
                             {'private', 'button', 'group', 'group_button'})
        self.assertEqual(set(snowball_handlers.LAUNCHER_BUTTON_TEXTS), codes)
        for lang in codes:
            self.assertEqual(set(snowball_handlers.LAUNCHER_BUTTON_TEXTS[lang]),
                             {'rules', 'back', 'close'})
        # Ревизия 2026-12-24: в немецкой карточке остался английский
        # «Warehouse» — дополнительные языки не должны содержать голые en-слова.
        for lang in codes - {'ru', 'en'}:
            joined = ' '.join(snowball_handlers.LAUNCHER_TEXTS[lang].values())
            self.assertNotRegex(joined, r'(?i)\b(?:warehouse|icicles?)\b', lang)


class SnowballSchedulerTests(unittest.TestCase):
    def test_scheduler_registers_season_purge_job_on_may_first(self):
        import app_setup
        from apscheduler.triggers.cron import CronTrigger
        scheduler = app_setup.create_scheduler()
        job = next(job for job in scheduler.get_jobs()
                   if job.func.__name__ == 'purge_snowball_old_seasons')
        self.assertIsInstance(job.trigger, CronTrigger)
        fields = {field.name: str(field) for field in job.trigger.fields}
        self.assertEqual(fields['month'], '5')
        self.assertEqual(fields['day'], '1')
        self.assertEqual(fields['hour'], '0')
        self.assertEqual(fields['minute'], '5')
        self.assertEqual(job.max_instances, 1)
        self.assertTrue(job.coalesce)
        self.assertEqual(str(job.trigger.timezone), 'UTC')

    def test_purge_job_is_inert_without_snowball_flag(self):
        import app_setup
        from snowball import settings as snowball_settings
        from snowball.service import SnowballService
        async def run(flag):
            with patch.dict(os.environ, {'SNOWBALL_ENABLED': flag}):
                with patch.object(SnowballService, 'purge_old_seasons', AsyncMock()) as purge:
                    await app_setup.purge_snowball_old_seasons()
                    return purge
        purge_off = asyncio.run(run('0'))
        purge_off.assert_not_awaited()
        purge_on = asyncio.run(run('1'))
        purge_on.assert_awaited_once()


class SnowballLoggerIdentityTests(unittest.IsolatedAsyncioTestCase):
    async def test_chat_logger_stores_user_identity_for_snowball_lookups(self):
        from handlers import logger as chat_logger

        database = make_test_db()
        fake = SimpleNamespace(messages=database.messages)
        msg = Message.model_validate({
            'message_id': 7, 'date': 1760000000,
            'chat': {'id': -1002, 'type': 'supergroup'},
            'from': {'id': 77, 'is_bot': False, 'first_name': 'Аня',
                     'username': 'Anya'},
            'text': 'привет'}, context={'bot': Bot('123456:TESTTOKEN')})
        handler = AsyncMock(return_value='ok')
        with patch.object(chat_logger, 'db', fake):
            self.assertEqual(await chat_logger.ChatLoggerMiddleware()(handler, msg, {}), 'ok')
        document = await database.messages.find_one({'message_id': 7})
        self.assertEqual(document['user_id'], 77)
        self.assertEqual(document['username'], 'Anya')
        self.assertEqual(document['username_lower'], 'anya')
        self.assertFalse(document['is_bot'])
        # Старое поле user_name не изменилось.
        self.assertEqual(document['user_name'], 'Аня')


class SnowballDispatcherIntegrationTests(unittest.TestCase):
    """Реальный `configure_dispatcher()` — один раз на подпроцесс."""

    def test_dispatcher_registers_snowball_router_only_with_flag(self):
        script = '''
import json, os
from app_setup import configure_dispatcher
root = configure_dispatcher()
from handlers import snowball as snowball_handlers
print(json.dumps([snowball_handlers.router in root.sub_routers]))
'''
        for flag, expected in (('0', [False]), ('1', [True])):
            with self.subTest(flag=flag):
                env = os.environ.copy()
                env['SNOWBALL_ENABLED'] = flag
                result = subprocess.run([sys.executable, '-c', script], cwd=ROOT,
                                        env=env, text=True, capture_output=True,
                                        timeout=60, check=True)
                self.assertEqual(json.loads(result.stdout.strip().splitlines()[-1]),
                                 expected)

    def test_real_dispatcher_handles_snowball_commands(self):
        code = r'''
import asyncio, json, os
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import patch
from aiogram import Bot
from aiogram.methods import SendMessage, GetMe
from aiogram.types import Update, User
from tests._testmongo import AVAILABLE, make_test_client, make_test_db
from app_setup import configure_dispatcher
from handlers import admin_panel, auth, logger
from handlers import snowball as snowball_handlers
from snowball import core
from snowball.service import SnowballService
from snowball.store import SnowballStore

from snowball import season_id_for
_moment = datetime.now(timezone.utc).timestamp()
NOW = (float(int(_moment)) if season_id_for(_moment) is not None
       else datetime(2026, 12, 1, 12, 0, 0, tzinfo=timezone.utc).timestamp())

class Fixed:
    def random(self): return 0.0
    def choice(self, seq): return seq[0]
    def sample(self, seq, k): return list(seq)[:k]

async def run():
    database = make_test_db()
    store = SnowballStore(database)
    await store.ensure_indexes()
    service = SnowballService(store, clock=lambda: NOW, rng_factory=Fixed)
    season_id = core.season_id_for(NOW)
    for uid, name in ((1, 'Аня'), (2, 'Борис'), (3, 'Вера')):
        profile = core.new_profile(uid, season_id, NOW)
        profile.display_name = name
        profile.username = name.lower()
        await store.insert_profile(profile)
    fake = SimpleNamespace(db=database, settings=database.settings,
                           auth_chats=database.auth_chats,
                           messages=database.messages,
                           snowball_pending_deletes=database.snowball_pending_deletes)
    await database.auth_chats.insert_one({'chat_id': -101, 'status': 'approved'})
    await database.settings.insert_one({'setting': 'feature_panel', 'chat_id': -101,
                                        'features': {'snowball': True}})
    for uid, name in ((1, 'Аня'), (2, 'Борис'), (3, 'Вера')):
        await database.messages.insert_one({'chat_id': -101, 'user_id': uid,
            'user_name': name, 'username': name.lower(), 'username_lower': name.lower(),
            'is_bot': False, 'createdAt': datetime.now(timezone.utc)})
    bot = Bot('123456:TESTTOKEN')
    sent = []
    async def request(bot_arg, method, **kwargs):
        if isinstance(method, GetMe):
            return User(id=123456, is_bot=True, first_name='ExpertBot',
                        username='ExpertBot')
        sent.append(method)
        return True
    bot.session.make_request = request
    dp = configure_dispatcher()
    user = {'id': 1, 'is_bot': False, 'first_name': 'Аня', 'username': 'anya'}
    chat = {'id': -101, 'type': 'supergroup'}
    reply = {'message_id': 5, 'date': 1760000000, 'chat': chat,
             'from': {'id': 2, 'is_bot': False, 'first_name': 'Борис'},
             'text': 'привет'}
    texts = []
    async def send(update_id, text, *, reply_to=None):
        payload = {'message_id': update_id, 'date': 1760000000, 'chat': chat,
                   'from': user, 'text': text}
        if reply_to is not None:
            payload['reply_to_message'] = reply_to
        before = len([m for m in sent if isinstance(m, SendMessage)])
        await asyncio.wait_for(dp.feed_update(bot, Update.model_validate(
            {'update_id': update_id, 'message': payload})), 5)
        return [m.text for m in sent[before:] if isinstance(m, SendMessage)]

    with patch.object(snowball_handlers, '_service', service), \
         patch.object(snowball_handlers, 'db', fake), \
         patch.object(auth, 'db', fake), patch.object(admin_panel, 'db', fake), \
         patch.object(logger, 'db', fake):
        out = await send(1, 'снежок', reply_to=reply)
        assert len(out) == 1 and 'Борис' in out[0] and '🧊 Заморозка: 30 с' in out[0], out
        # Карточка доступна по ответу и не раскрывает ресурсы цели.
        card = await send(100, 'форт', reply_to=reply)
        assert len(card) == 1 and 'Борис' in card[0] and 'Постройки:' in card[0], card
        assert 'Энергия:' not in card[0] and 'Запас:' not in card[0], card
        # Повторная доставка того же update — no-op.
        out = await send(1, 'снежок', reply_to=reply)
        assert out == [], out
        # Борис в 12-часовом кулдауне после прицельного попадания: массовая
        # выборка заменяет его другим участником (остаётся одна Вера).
        out = await send(2, '/snowball in chat 2')
        assert len(out) == 1 and 'Вера' in out[0] and '🧊 Frozen: 30 sec' in out[0], out
        assert 'Snowballs left: 1' in out[0], out
        out = await send(3, '-форт')
        assert len(out) == 1 and 'Крепость скрыта' in out[0], out
        out = await send(4, '/снежок рандом')
        assert len(out) == 1 and ('🧊 Заморозка:' in out[0] or 'Подходящих целей нет' in out[0]), out
        await database.settings.update_one({'setting': 'feature_panel', 'chat_id': -101},
                                           {'$set': {'features.snowball': False}})
        out = await send(5, 'снежок', reply_to=reply)
        assert not any('Заморозка:' in text for text in out), out
        assert (await store.get_profile(1, season_id)).fortress_visible is False
        out = await send(6, '+форт')
        assert (await store.get_profile(1, season_id)).fortress_visible is False
        out = await send(7, 'форт', reply_to=reply)
        assert out == [], out
    profile = await store.get_profile(1, season_id)
    assert profile.fortress_visible is False
    await bot.session.close()
    print(json.dumps({'ok': True}))

asyncio.run(run())
'''
        env = os.environ.copy()
        env['SNOWBALL_ENABLED'] = '1'
        current = os.environ.get('PYTHONPATH')
        env['PYTHONPATH'] = str(ROOT) + (os.pathsep + current if current else '')
        result = subprocess.run([sys.executable, '-c', code], cwd=ROOT, env=env,
                                text=True, capture_output=True, timeout=90)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn('"ok": true', result.stdout)


if __name__ == '__main__':
    unittest.main()
