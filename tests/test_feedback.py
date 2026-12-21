"""Tests for user feedback collection, unobtrusive reminders, and owner digest/stats."""
from __future__ import annotations

import os
import re
import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

os.environ.setdefault('TELEGRAM_TOKEN', '123456:TESTTOKEN')
os.environ.setdefault('ADMIN_ID', '12345')
os.environ.setdefault('MONGO_URI', 'mongodb://localhost:27017/test')

from tests._testmongo import AVAILABLE, make_test_client, make_test_db

import feedback_store
from handlers import feedback


class _FakeState:
    def __init__(self):
        self.state = None
        self.data = {}

    async def set_state(self, state):
        self.state = state

    async def update_data(self, **kwargs):
        self.data.update(kwargs)

    async def get_data(self):
        return dict(self.data)

    async def clear(self):
        self.state = None
        self.data.clear()


def _callbacks(markup):
    return {b.callback_data for row in markup.inline_keyboard for b in row if b.callback_data}


class FeedbackStoreTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.client = make_test_client()
        self.db = self.client.feedback_store_test

    async def test_save_rate_rank_and_format_digest(self):
        d1 = await feedback_store.save_feedback(
            self.db, user_id=101, username='alice', display_name='Alice',
            category='bug', text='На 5 волне подвисает звук',
        )
        d2 = await feedback_store.save_feedback(
            self.db, user_id=202, username='bob', display_name='Bob',
            category='idea', text='Сделайте режим Эстафета',
        )
        d3 = await feedback_store.save_feedback(
            self.db, user_id=101, username='alice', display_name='Alice',
            category='review', text='Очень крутой интерфейс гаража!',
        )
        # Feedback ids are unique random codes, not sequential numbers.
        ids = [d1['feedback_id'], d2['feedback_id'], d3['feedback_id']]
        self.assertTrue(all(isinstance(i, str) for i in ids))
        self.assertEqual(len(set(ids)), 3, 'feedback codes must be unique')
        self.assertNotEqual(ids, ['1', '2', '3'], 'codes must not be sequential')

        await feedback_store.set_feedback_useful(self.db, d2['feedback_id'], True)
        await feedback_store.set_feedback_useful(self.db, d1['feedback_id'], True)

        counts = await feedback_store.get_overview_counts(self.db)
        self.assertEqual(counts, {'total': 3, 'unread': 3, 'useful': 2, 'testers': 2})

        testers = await feedback_store.get_tester_stats(self.db)
        self.assertEqual(len(testers), 2)
        # Both have 1 useful, Alice has 1 bug & 2 total so Alice ranks #1.
        self.assertEqual(testers[0]['user_id'], 101)
        self.assertEqual(testers[0]['total'], 2)
        self.assertEqual(testers[0]['bugs'], 1)
        self.assertEqual(testers[0]['reviews'], 1)
        self.assertEqual(testers[0]['useful'], 1)
        self.assertEqual(testers[1]['user_id'], 202)

        items = await feedback_store.list_feedback(self.db, only_unread=True)
        digest = feedback_store.format_digest_text(items, testers, title='Тестовая сводка')
        self.assertIn('🐛 Баг (1):', digest)
        self.assertIn('💡 Идея (1):', digest)
        self.assertIn('⭐ Впечатление (1):', digest)
        self.assertIn('Alice (@alice, ID 101)', digest)
        self.assertIn('🏆 Статистика тестеров:', digest)

        marked = await feedback_store.mark_all_reviewed(self.db)
        self.assertEqual(marked, 3)
        self.assertEqual((await feedback_store.get_overview_counts(self.db))['unread'], 0)

    async def test_unobtrusive_nudge_cooldown_and_dismiss(self):
        t0 = datetime(2026, 11, 29, 12, 0, tzinfo=timezone.utc)
        # Never nudges the owner.
        for _ in range(5):
            self.assertFalse(await feedback_store.should_show_nudge(self.db, 12345, admin_id=12345, now=t0))

        # Regular user: visits 1 and 2 are silent, visit 3 triggers once.
        self.assertFalse(await feedback_store.should_show_nudge(self.db, 500, admin_id=12345, now=t0))
        self.assertFalse(await feedback_store.should_show_nudge(self.db, 500, admin_id=12345, now=t0))
        self.assertTrue(await feedback_store.should_show_nudge(self.db, 500, admin_id=12345, now=t0))

        # Within 7 days -> silent.
        self.assertFalse(await feedback_store.should_show_nudge(
            self.db, 500, admin_id=12345, now=t0 + timedelta(days=3),
        ))
        # After 7 days -> eligible again.
        self.assertTrue(await feedback_store.should_show_nudge(
            self.db, 500, admin_id=12345, now=t0 + timedelta(days=8),
        ))

        # After permanent dismiss -> never again.
        await feedback_store.dismiss_nudge(self.db, 500)
        self.assertFalse(await feedback_store.should_show_nudge(
            self.db, 500, admin_id=12345, now=t0 + timedelta(days=30),
        ))


class FeedbackHandlerTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.client = make_test_client()
        self.fake_db = SimpleNamespace(db=self.client.feedback_handler_test)
        self.state = _FakeState()
        self.bot = SimpleNamespace(send_message=AsyncMock())

    def _msg(self, text='', user_id=777, chat_type='private', chat_id=None):
        return SimpleNamespace(
            text=text,
            from_user=SimpleNamespace(id=user_id, first_name='Tester', last_name='', username='tester777'),
            chat=SimpleNamespace(type=chat_type, id=user_id if chat_id is None else chat_id),
            bot=self.bot,
            answer=AsyncMock(),
            edit_text=AsyncMock(),
            delete=AsyncMock(),
        )

    def _cb(self, data, user_id=777, chat_type='private', chat_id=None):
        msg = SimpleNamespace(
            chat=SimpleNamespace(type=chat_type, id=user_id if chat_id is None else chat_id),
            edit_text=AsyncMock(),
            edit_reply_markup=AsyncMock(),
            answer=AsyncMock(),
            delete=AsyncMock(),
        )
        return SimpleNamespace(
            from_user=SimpleNamespace(id=user_id, first_name='Tester', username='tester777'),
            message=msg,
            data=data,
            answer=AsyncMock(),
        )

    async def _saved_feedback_code(self) -> str:
        """Return the unique code of the single saved feedback doc."""
        from feedback_store import FEEDBACK_COLLECTION
        docs = await self.fake_db.db[FEEDBACK_COLLECTION].find({}).to_list(length=10)
        self.assertEqual(len(docs), 1, 'expected exactly one saved feedback')
        return docs[0]['feedback_id']

    async def test_english_feedback_flow_from_menu(self):
        with patch.object(feedback, 'db', self.fake_db), \
                patch('handlers.user_menu.get_menu_lang', AsyncMock(return_value='en')):
            opened = self._cb('fb:open')
            await feedback.user_feedback_callback(opened, self.state)
            self.assertIn('Choose a category', opened.message.edit_text.await_args.args[0])
            category = self._cb('fb:cat:bug')
            await feedback.user_feedback_callback(category, self.state)
            self.assertIn('Feedback · Bug', category.message.edit_text.await_args.args[0])
            msg = self._msg('Found a bug')
            await feedback.receive_user_feedback(msg, self.state)
            self.assertIn('Thank you!', msg.answer.await_args.args[0])
            await self._saved_feedback_code()

    async def test_ukrainian_feedback_menu_and_private_command(self):
        with patch.object(feedback, 'db', self.fake_db), \
                patch('handlers.user_menu.get_menu_lang', AsyncMock(return_value='uk')):
            opened = self._cb('fb:open')
            await feedback.user_feedback_callback(opened, self.state)
            self.assertIn('Зворотний зв’язок', opened.message.edit_text.await_args.args[0])
            category = self._cb('fb:cat:bug')
            await feedback.user_feedback_callback(category, self.state)
            self.assertIn('Відгук · Помилка', category.message.edit_text.await_args.args[0])
            message = self._msg('Знайдено помилку')
            await feedback.receive_user_feedback(message, self.state)
            self.assertIn('Дякуємо!', message.answer.await_args.args[0])
            command = self._msg('/feedback Є ідея')
            await feedback.cmd_feedback(command, SimpleNamespace(args='Є ідея'), self.state)
            self.assertIn('Дякуємо!', command.answer.await_args.args[0])
            self.assertEqual(await self.fake_db.db[feedback_store.FEEDBACK_COLLECTION].count_documents({}), 2)

    async def test_interactive_flow_saves_and_notifies_owner(self):
        with patch.object(feedback, 'db', self.fake_db):
            cb_open = self._cb('fb:open')
            await feedback.user_feedback_callback(cb_open, self.state)
            self.assertIn('fb:cat:bug', _callbacks(cb_open.message.edit_text.await_args.kwargs['reply_markup']))

            cb_cat = self._cb('fb:cat:bug')
            await feedback.user_feedback_callback(cb_cat, self.state)
            self.assertEqual(self.state.state, feedback.FeedbackInput.waiting)
            self.assertEqual(self.state.data.get('category'), 'bug')

            msg = self._msg('Кнопка паузы иногда наезжает на край')
            await feedback.receive_user_feedback(msg, self.state)
            self.assertIsNone(self.state.state)
            # The confirmation references a unique non-sequential code.
            code = await self._saved_feedback_code()
            self.assertNotEqual(code, '1', 'feedback code must not be sequential')
            self.assertIn(f'Спасибо! Отзыв #{code}', msg.answer.await_args.args[0])
            # Quiet notification sent to owner with useful toggle.
            self.bot.send_message.assert_awaited_once()
            owner_call = self.bot.send_message.await_args
            self.assertEqual(owner_call.args[0], feedback.ADMIN_ID)
            self.assertTrue(owner_call.kwargs['disable_notification'])
            self.assertIn(f'fb_owner:useful:{code}:1', _callbacks(owner_call.kwargs['reply_markup']))

    async def test_inline_command_and_owner_summary_and_auth(self):
        with patch.object(feedback, 'db', self.fake_db):
            msg = self._msg('/feedback Добавить бы ежедневные квесты')
            await feedback.cmd_feedback(msg, SimpleNamespace(args='Добавить бы ежедневные квесты'), self.state)
            code = await self._saved_feedback_code()
            self.assertNotEqual(code, '1', 'feedback code must not be sequential')
            self.assertIn(f'Отзыв #{code}', msg.answer.await_args.args[0])

            # Non-owner is blocked from owner callbacks.
            bad_cb = self._cb('fb_owner:home', user_id=777)
            await feedback.owner_feedback_callback(bad_cb, self.state)
            bad_cb.message.edit_text.assert_not_awaited()
            self.assertIn('только владельцу', bad_cb.answer.await_args.args[0])

            # Owner marks useful, opens digest & tester stats, marks reviewed.
            owner_id = feedback.ADMIN_ID
            cb_useful = self._cb(f'fb_owner:useful:{code}:1', user_id=owner_id)
            await feedback.owner_feedback_callback(cb_useful, self.state)
            self.assertIn('полезным', cb_useful.answer.await_args.args[0])

            cb_digest = self._cb('fb_owner:digest:new', user_id=owner_id)
            await feedback.owner_feedback_callback(cb_digest, self.state)
            digest_text = cb_digest.message.edit_text.await_args.args[0]
            self.assertIn('Добавить бы ежедневные квесты', digest_text)
            self.assertIn('⭐', digest_text)
            self.assertIn('Статистика тестеров', digest_text)
            self.assertIn('fb_owner:mark_read', _callbacks(cb_digest.message.edit_text.await_args.kwargs['reply_markup']))

            cb_testers = self._cb('fb_owner:testers', user_id=owner_id)
            await feedback.owner_feedback_callback(cb_testers, self.state)
            self.assertIn('Полезных: 1', cb_testers.message.edit_text.await_args.args[0])

            cb_read = self._cb('fb_owner:mark_read', user_id=owner_id)
            await feedback.owner_feedback_callback(cb_read, self.state)
            self.assertIn('Новых (непросмотренных): 0', cb_read.message.edit_text.await_args.args[0])

    async def test_maybe_send_nudge_and_dismiss(self):
        with patch.object(feedback, 'db', self.fake_db):
            for expected in (False, False, True, False):
                msg = self._msg('/menu', user_id=888)
                sent = await feedback.maybe_send_feedback_nudge(msg)
                self.assertEqual(sent, expected)
                if expected:
                    self.assertTrue(msg.answer.await_args.kwargs['disable_notification'])
                    self.assertIn('fb:dismiss_nudge', _callbacks(msg.answer.await_args.kwargs['reply_markup']))

            cb_dismiss = self._cb('fb:dismiss_nudge', user_id=888)
            await feedback.user_feedback_callback(cb_dismiss, self.state)
            cb_dismiss.message.delete.assert_awaited_once()
            doc = await self.fake_db.db[feedback_store.PROMPTS_COLLECTION].find_one({'user_id': 888})
            self.assertTrue(doc['dismissed'])


if __name__ == '__main__':
    unittest.main()
