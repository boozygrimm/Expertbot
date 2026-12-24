"""«Снежки» — автоочистка ответов бота в чатах (`snowball/cleanup.py`).

Без реальной MongoDB и Telegram: очередь `snowball_pending_deletes` на
mongomock-motor. Проверяют настройку интервала из пульта (default 60 мин,
0 — выключить), планирование только для групп, job `run_due` (удаление
просроченных, повтор до MAX_ATTEMPTS, потом документ отбрасывается) и
обвязку `_reply_game`/`_answer_game` в хендлере — в очередь уходят и ответ,
и команда игрока (правка владельца 2026-12-20).
"""
from __future__ import annotations

import time
import types
import unittest
from unittest import mock

from tests._testmongo import AVAILABLE, make_test_client, make_test_db

from snowball import cleanup
from snowball.cleanup import (
    DEFAULT_INTERVAL_MINUTES,
    MAX_ATTEMPTS,
    get_interval,
    interval_label,
    parse_interval,
    parse_interval_hours,
    run_due,
    schedule_auto_delete,
    set_interval,
)
from snowball.store import SnowballStore

GROUP = -1001234567890
PM = 123456789


@unittest.skipIf(not AVAILABLE, 'нужна тестовая MongoDB (TEST_MONGO_URI)')
class CleanupIntervalTests(unittest.IsolatedAsyncioTestCase):
    """Настройка интервала: чтение/запись в `db.settings` и метки."""

    async def asyncSetUp(self):
        self.db = make_test_db()

    async def test_default_interval_is_one_hour(self):
        self.assertEqual(DEFAULT_INTERVAL_MINUTES, 60)
        self.assertEqual(await get_interval(self.db), 60)

    async def test_set_get_roundtrip(self):
        await set_interval(self.db, 120)
        self.assertEqual(await get_interval(self.db), 120)
        await set_interval(self.db, 0)  # выключить
        self.assertEqual(await get_interval(self.db), 0)
        doc = await self.db.settings.find_one({'setting': cleanup.SETTING})
        self.assertEqual(doc['minutes'], 0)

    async def test_set_interval_bounds(self):
        with self.assertRaises(ValueError):
            await set_interval(self.db, -1)
        with self.assertRaises(ValueError):
            await set_interval(self.db, 48 * 60)  # лимит Telegram
        await set_interval(self.db, 47 * 60)
        self.assertEqual(await get_interval(self.db), 47 * 60)

    async def test_old_setting_is_clamped_for_new_messages(self):
        from config import ADMIN_ID
        await self.db.settings.insert_one({'setting': cleanup.SETTING,
                                           'chat_id': ADMIN_ID,
                                           'minutes': 168 * 60})
        self.assertEqual(await get_interval(self.db), 47 * 60)

    async def test_corrupt_settings_fall_back_to_default(self):
        from config import ADMIN_ID
        await self.db.settings.insert_one({'setting': cleanup.SETTING,
                                           'chat_id': ADMIN_ID,
                                           'minutes': 'час'})
        self.assertEqual(await get_interval(self.db), 60)

    def test_interval_labels(self):
        self.assertEqual(interval_label(60), 'раз в 1 ч')
        self.assertEqual(interval_label(120), 'раз в 2 ч')
        self.assertEqual(interval_label(90), 'раз в 90 мин')
        self.assertEqual(interval_label(0), 'выключена')

    def test_parse_interval_hours_from_panel(self):
        self.assertEqual(parse_interval_hours('1'), 60)
        self.assertEqual(parse_interval_hours('0'), 0)
        self.assertEqual(parse_interval_hours('47'), 47 * 60)
        for bad in ('', 'abc', '1 2', '-1', '1.5', '48', '169', 'час'):
            with self.assertRaises(ValueError, msg=repr(bad)):
                parse_interval_hours(bad)

    def test_parse_interval_accepts_minutes_from_panel(self):
        self.assertEqual(parse_interval('30м'), 30)
        self.assertEqual(parse_interval('30мин'), 30)
        self.assertEqual(parse_interval('90m'), 90)
        self.assertEqual(parse_interval('2ч'), 120)
        self.assertEqual(parse_interval('1ч30м'), 90)
        self.assertEqual(parse_interval('1 ч 30 мин'), 90)
        self.assertEqual(parse_interval('1h30m'), 90)
        self.assertEqual(parse_interval('0м'), 0)
        for bad in ('1ч30', 'м30', '30x', '1м2ч', '48ч', '47ч1м'):
            with self.assertRaises(ValueError, msg=repr(bad)):
                parse_interval(bad)


@unittest.skipIf(not AVAILABLE, 'нужна тестовая MongoDB (TEST_MONGO_URI)')
class CleanupQueueTests(unittest.IsolatedAsyncioTestCase):
    """Очередь `snowball_pending_deletes` и job удаления."""

    async def asyncSetUp(self):
        self.db = make_test_db()
        self.store = SnowballStore(self.db)
        await self.store.ensure_indexes()

    # ---- планирование ----------------------------------------------------

    async def test_schedule_skips_private_disabled_and_non_ints(self):
        # личка не чистится
        self.assertFalse(await schedule_auto_delete(self.db, PM, 42))
        # выключенный интервал
        await set_interval(self.db, 0)
        self.assertFalse(await schedule_auto_delete(self.db, GROUP, 42))
        await set_interval(self.db, 60)
        # тестовые заглушки (AsyncMock в тестах хендлеров) не планируются
        self.assertFalse(await schedule_auto_delete(self.db, mock.Mock(), 42))
        self.assertFalse(await schedule_auto_delete(self.db, GROUP, mock.Mock()))
        self.assertEqual(
            await self.db.snowball_pending_deletes.count_documents({}), 0)

    async def test_schedule_writes_queue_document(self):
        self.assertTrue(await schedule_auto_delete(self.db, GROUP, 777))
        doc = await self.db.snowball_pending_deletes.find_one(
            {'_id': f'{GROUP}:777'})
        self.assertIsNotNone(doc)
        self.assertEqual(doc['chat_id'], GROUP)
        self.assertEqual(doc['message_id'], 777)
        self.assertAlmostEqual(doc['delete_at'], time.time() + 3600, delta=10)
        self.assertEqual(doc['attempts'], 0)
        self.assertIsNotNone(doc['expires_at'])  # страховочный TTL
        # повторный schedule того же id не плодит документы
        await schedule_auto_delete(self.db, GROUP, 777)
        self.assertEqual(
            await self.db.snowball_pending_deletes.count_documents({}), 1)

    async def test_schedule_honors_interval_setting(self):
        await set_interval(self.db, 5)
        await schedule_auto_delete(self.db, GROUP, 7)
        doc = await self.db.snowball_pending_deletes.find_one(
            {'_id': f'{GROUP}:7'})
        self.assertAlmostEqual(doc['delete_at'], time.time() + 300, delta=10)

    async def test_store_creates_queue_indexes(self):
        indexes = await self.store.pending_deletes.index_information()
        self.assertIn('pending_delete_due', indexes)
        self.assertEqual(indexes['pending_delete_due']['key'], [('delete_at', 1)])
        self.assertIn('pending_delete_ttl', indexes)

    # ---- job -------------------------------------------------------------

    async def test_run_due_deletes_due_and_keeps_future(self):
        now = time.time()
        coll = self.db.snowball_pending_deletes
        await coll.insert_many([
            {'_id': f'{GROUP}:1', 'chat_id': GROUP, 'message_id': 1,
             'delete_at': now - 1, 'attempts': 0},
            {'_id': f'{GROUP}:2', 'chat_id': GROUP, 'message_id': 2,
             'delete_at': now + 3600, 'attempts': 0},
        ])
        bot = mock.AsyncMock()
        stats = await run_due(self.db, bot=bot)
        self.assertEqual(stats['deleted'], 1)
        bot.delete_message.assert_awaited_once_with(chat_id=GROUP, message_id=1)
        self.assertIsNone(await coll.find_one({'_id': f'{GROUP}:1'}))
        self.assertIsNotNone(await coll.find_one({'_id': f'{GROUP}:2'}))

    async def test_old_long_interval_is_capped_for_existing_queue(self):
        now = time.time()
        coll = self.db.snowball_pending_deletes
        await coll.insert_many([
            {'_id': 'old', 'chat_id': GROUP, 'message_id': 3,
             'created_at': now - 47 * 3600 - 1, 'delete_at': now + 3600},
            {'_id': 'new', 'chat_id': GROUP, 'message_id': 4,
             'created_at': now - 46 * 3600, 'delete_at': now + 3600},
        ])
        bot = mock.AsyncMock()
        stats = await run_due(self.db, bot=bot)
        self.assertEqual(stats['deleted'], 1)
        bot.delete_message.assert_awaited_once_with(chat_id=GROUP, message_id=3)
        self.assertIsNotNone(await coll.find_one({'_id': 'new'}))

    async def test_run_due_counts_zero_when_nothing_due(self):
        bot = mock.AsyncMock()
        self.assertEqual(await run_due(self.db, bot=bot),
                         {'deleted': 0, 'retry': 0, 'dropped': 0})
        bot.delete_message.assert_not_awaited()

    async def test_run_due_retries_then_succeeds(self):
        now = time.time()
        coll = self.db.snowball_pending_deletes
        await coll.insert_one({'_id': f'{GROUP}:3', 'chat_id': GROUP,
                               'message_id': 3, 'delete_at': now - 1,
                               'attempts': 0})
        bot = mock.AsyncMock()
        bot.delete_message.side_effect = RuntimeError('нет прав')
        stats = await run_due(self.db, bot=bot)
        self.assertEqual(stats['retry'], 1)
        doc = await coll.find_one({'_id': f'{GROUP}:3'})
        self.assertEqual(doc['attempts'], 1)  # документ остался
        bot.delete_message.side_effect = None  # права дали
        stats = await run_due(self.db, bot=bot)
        self.assertEqual(stats['deleted'], 1)
        self.assertIsNone(await coll.find_one({'_id': f'{GROUP}:3'}))

    async def test_run_due_gives_up_after_max_attempts(self):
        now = time.time()
        coll = self.db.snowball_pending_deletes
        await coll.insert_one({'_id': f'{GROUP}:9', 'chat_id': GROUP,
                               'message_id': 9, 'delete_at': now - 1,
                               'attempts': 0})
        bot = mock.AsyncMock()
        bot.delete_message.side_effect = RuntimeError('бот кикнут')
        for _ in range(MAX_ATTEMPTS):
            stats = await run_due(self.db, bot=bot)
        self.assertEqual(stats['dropped'], 1)
        self.assertEqual(bot.delete_message.await_count, MAX_ATTEMPTS)
        self.assertIsNone(await coll.find_one({'_id': f'{GROUP}:9'}))


class CleanupHandlerWiringTests(unittest.IsolatedAsyncioTestCase):
    """Обвязка хендлера: `_reply_game` планирует ответ и команду, не падает при сбое."""

    async def test_reply_game_schedules_reply_and_command_ids(self):
        from handlers import snowball as snowball_handlers
        sent = types.SimpleNamespace(message_id=555)
        message = types.SimpleNamespace(
            chat=types.SimpleNamespace(id=GROUP), message_id=42,
            reply=mock.AsyncMock(return_value=sent))
        with mock.patch.object(snowball_handlers, 'schedule_auto_delete',
                               new=mock.AsyncMock()) as scheduled:
            result = await snowball_handlers._reply_game(message, 'текст')
        # В очередь уходят и ответ бота, и команда игрока (2026-12-20).
        self.assertEqual(
            scheduled.await_args_list,
            [mock.call(snowball_handlers.db, GROUP, 555),
             mock.call(snowball_handlers.db, GROUP, 42)])
        message.reply.assert_awaited_once_with('текст')
        self.assertIs(result, sent)

    async def test_reply_game_survives_scheduling_failure(self):
        from handlers import snowball as snowball_handlers
        sent = types.SimpleNamespace(message_id=556)
        message = types.SimpleNamespace(
            chat=types.SimpleNamespace(id=GROUP), message_id=43,
            reply=mock.AsyncMock(return_value=sent))
        with mock.patch.object(
                snowball_handlers, 'schedule_auto_delete',
                new=mock.AsyncMock(side_effect=RuntimeError('нет базы'))):
            result = await snowball_handlers._reply_game(message, 'текст')
        self.assertIs(result, sent)

    async def test_reply_game_schedules_command_even_if_reply_fails(self):
        # Сбой планирования ответа не должен оставить команду в чате навсегда.
        from handlers import snowball as snowball_handlers
        sent = types.SimpleNamespace(message_id=557)
        message = types.SimpleNamespace(
            chat=types.SimpleNamespace(id=GROUP), message_id=44,
            reply=mock.AsyncMock(return_value=sent))
        with mock.patch.object(
                snowball_handlers, 'schedule_auto_delete',
                new=mock.AsyncMock(side_effect=[RuntimeError('сбой'), None])) as scheduled:
            result = await snowball_handlers._reply_game(message, 'текст')
        self.assertIs(result, sent)
        self.assertEqual(scheduled.await_count, 2)

    async def test_answer_game_schedules_group_hint_and_command(self):
        from handlers import snowball as snowball_handlers
        sent = types.SimpleNamespace(message_id=777)
        message = types.SimpleNamespace(
            chat=types.SimpleNamespace(id=GROUP), message_id=45,
            answer=mock.AsyncMock(return_value=sent))
        with mock.patch.object(snowball_handlers, 'schedule_auto_delete',
                               new=mock.AsyncMock()) as scheduled:
            await snowball_handlers._answer_game(message, 'подсказка')
        self.assertEqual(
            scheduled.await_args_list,
            [mock.call(snowball_handlers.db, GROUP, 777),
             mock.call(snowball_handlers.db, GROUP, 45)])

    @unittest.skipIf(not AVAILABLE, 'нужна тестовая MongoDB (TEST_MONGO_URI)')
    async def test_reply_game_queues_both_ids_idempotently(self):
        # Реальная очередь: ответ + команда; повтор (массовый бросок) не плодит доки.
        from handlers import snowball as snowball_handlers
        sent = types.SimpleNamespace(message_id=558)
        message = types.SimpleNamespace(
            chat=types.SimpleNamespace(id=GROUP), message_id=46,
            reply=mock.AsyncMock(return_value=sent))
        db = make_test_db()
        with mock.patch.object(snowball_handlers, 'db', db):
            await snowball_handlers._reply_game(message, 'ответ 1')
            await snowball_handlers._reply_game(message, 'ответ 2')
        ids = {doc['_id'] for doc in
               await db.snowball_pending_deletes.find().to_list(None)}
        self.assertEqual(ids, {f'{GROUP}:558', f'{GROUP}:46'})


if __name__ == '__main__':
    unittest.main()
