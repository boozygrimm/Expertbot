"""Tests for owner-only text & photo posting from /panel (handlers/owner_post_sender.py)."""
import os
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

os.environ.setdefault('MONGO_URI', 'mongodb://localhost:27017')
os.environ.setdefault('TELEGRAM_TOKEN', '123456:TESTTOKEN_POST')

from aiogram import types
from aiogram.fsm.context import FSMContext
from aiogram.fsm.storage.base import StorageKey
from aiogram.fsm.storage.memory import MemoryStorage
from mongomock_motor import AsyncMongoMockClient

from config import ADMIN_ID
from handlers import owner_control_panel as panel, owner_post_sender as sender, owner_tools_panel as tools


def make_fake_db():
    client = AsyncMongoMockClient()
    raw = client['owner_post_test']
    return SimpleNamespace(db=raw, auth_chats=raw['auth_chats'], settings=raw['settings'])


def make_bot(chat_title='Тестовый чат', chat_id=-100555, member_status='administrator'):
    sent_counter = {'id': 100}

    def _next_msg(**kwargs):
        sent_counter['id'] += 1
        return SimpleNamespace(message_id=sent_counter['id'], **kwargs)

    bot = SimpleNamespace(
        id=9999,
        get_chat=AsyncMock(return_value=SimpleNamespace(id=chat_id, type='supergroup', title=chat_title)),
        get_me=AsyncMock(return_value=SimpleNamespace(id=9999, username='expert_bot')),
        get_chat_member=AsyncMock(return_value=SimpleNamespace(status=member_status, is_member=True)),
        send_message=AsyncMock(side_effect=lambda **kw: _next_msg(**kw)),
        send_photo=AsyncMock(side_effect=lambda **kw: _next_msg(**kw)),
        delete_message=AsyncMock(return_value=True),
        download=AsyncMock(side_effect=lambda file_id, destination: destination.write(b'\x89PNG\r\n\x1a\nFAKEPNG')),
    )
    return bot


class OwnerPostSenderTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.fake_db = make_fake_db()
        await self.fake_db.auth_chats.insert_one({
            'chat_id': -100555,
            'title': 'Тестовый чат',
            'status': 'approved',
        })
        self.storage = MemoryStorage()
        self.state = FSMContext(
            storage=self.storage,
            key=StorageKey(bot_id=9999, chat_id=ADMIN_ID, user_id=ADMIN_ID),
        )
        self.bot = make_bot()
        self.owner_user = SimpleNamespace(id=ADMIN_ID)
        self.owner_chat = SimpleNamespace(id=ADMIN_ID, type='private')
        self.msg_seq = 500

    def _make_message(self, *, text=None, entities=None, photo=None, caption=None, caption_entities=None, document=None):
        self.msg_seq += 1
        counter = self.msg_seq

        async def _answer(*args, **kwargs):
            self.msg_seq += 1
            return SimpleNamespace(message_id=self.msg_seq)

        return SimpleNamespace(
            message_id=counter,
            from_user=self.owner_user,
            chat=self.owner_chat,
            bot=self.bot,
            text=text,
            entities=entities,
            photo=photo,
            caption=caption,
            caption_entities=caption_entities,
            document=document,
            answer=AsyncMock(side_effect=_answer),
            edit_text=AsyncMock(),
        )

    def _make_callback(self, data, *, user=None, chat=None):
        msg = self._make_message()
        return SimpleNamespace(
            data=data,
            from_user=user or self.owner_user,
            message=SimpleNamespace(
                message_id=msg.message_id,
                chat=chat or self.owner_chat,
                bot=self.bot,
                answer=msg.answer,
                edit_text=msg.edit_text,
            ),
            answer=AsyncMock(),
        )

    async def test_unauthorized_user_is_blocked(self):
        stranger = SimpleNamespace(id=ADMIN_ID + 1)
        cb = self._make_callback('opost:open', user=stranger)
        with patch.object(sender, 'db', self.fake_db), patch.object(tools, 'db', self.fake_db):
            await sender.action(cb, self.state, self.bot)
        self.assertTrue(cb.answer.await_args.kwargs.get('show_alert'))
        cb.message.answer.assert_not_awaited()

    async def test_text_post_full_flow_with_entities_and_no_double_send(self):
        with patch.object(sender, 'db', self.fake_db), patch.object(tools, 'db', self.fake_db):
            # 1. Open list
            cb_open = self._make_callback('opost:open')
            await sender.action(cb_open, self.state, self.bot)
            markup = cb_open.message.answer.await_args.kwargs['reply_markup']
            cbs = [btn.callback_data for row in markup.inline_keyboard for btn in row]
            self.assertIn('opost:chat:-100555', cbs)

            # 2. Pick chat
            cb_chat = self._make_callback('opost:chat:-100555')
            await sender.action(cb_chat, self.state, self.bot)
            self.assertEqual(await self.state.get_state(), tools.OwnerInput.waiting.state)

            # 3. Send formatted text
            bold = types.MessageEntity(type='bold', offset=0, length=6)
            msg = self._make_message(text='Привет, чат!', entities=[bold])
            await tools.receive_input(msg, self.state)
            self.assertIsNone(await self.state.get_state())

            conf_markup = msg.answer.await_args.kwargs['reply_markup']
            send_cb_data = conf_markup.inline_keyboard[0][0].callback_data
            self.assertTrue(send_cb_data.startswith('opost:send:'))

            # 4. Confirm send
            cb_send = self._make_callback(send_cb_data)
            await sender.action(cb_send, self.state, self.bot)
            self.bot.send_message.assert_awaited_once()
            kwargs = self.bot.send_message.await_args.kwargs
            self.assertEqual(kwargs['chat_id'], -100555)
            self.assertEqual(kwargs['text'], 'Привет, чат!')
            self.assertEqual(len(kwargs['entities']), 1)
            self.assertEqual(kwargs['entities'][0].type, 'bold')
            self.assertIn('Сообщение отправлено', cb_send.message.answer.await_args.args[0])

            # 5. Second click on same confirmation cannot double-send
            cb_dup = self._make_callback(send_cb_data)
            await sender.action(cb_dup, self.state, self.bot)
            self.bot.send_message.assert_awaited_once()
            self.assertTrue(cb_dup.answer.await_args.kwargs.get('show_alert'))

    async def test_photo_post_with_caption_and_entities(self):
        with patch.object(sender, 'db', self.fake_db), patch.object(tools, 'db', self.fake_db):
            cb_chat = self._make_callback('opost:chat:-100555')
            await sender.action(cb_chat, self.state, self.bot)

            italic = types.MessageEntity(type='italic', offset=0, length=5)
            photo_msg = self._make_message(
                photo=[SimpleNamespace(file_id='small_id'), SimpleNamespace(file_id='hd_photo_123')],
                caption='Анонс обновления!',
                caption_entities=[italic],
            )
            await tools.receive_draft_image(photo_msg, self.state)

            # Preview photo sent to owner DM
            self.assertEqual(self.bot.send_photo.await_count, 1)
            self.assertEqual(self.bot.send_photo.await_args.kwargs['chat_id'], ADMIN_ID)

            conf_markup = photo_msg.answer.await_args.kwargs['reply_markup']
            send_cb_data = conf_markup.inline_keyboard[0][0].callback_data

            cb_send = self._make_callback(send_cb_data)
            await sender.action(cb_send, self.state, self.bot)
            self.assertEqual(self.bot.send_photo.await_count, 2)
            sent_kwargs = self.bot.send_photo.await_args.kwargs
            self.assertEqual(sent_kwargs['chat_id'], -100555)
            self.assertEqual(sent_kwargs['photo'], 'hd_photo_123')
            self.assertEqual(sent_kwargs['caption'], 'Анонс обновления!')
            self.assertEqual(sent_kwargs['caption_entities'][0].type, 'italic')
            self.assertIn('Картинка отправлена', cb_send.message.answer.await_args.args[0])

    async def test_image_document_and_retry_and_cancel(self):
        with patch.object(sender, 'db', self.fake_db), patch.object(tools, 'db', self.fake_db):
            await sender.action(self._make_callback('opost:chat:-100555'), self.state, self.bot)

            # Video dropped into post flow is politely rejected without leaving input
            vid_msg = self._make_message(document=None)
            await tools.receive_bulletin_video(vid_msg, self.state)
            self.assertIn('Видео в чат', vid_msg.answer.await_args.args[0])
            self.assertEqual(await self.state.get_state(), tools.OwnerInput.waiting.state)

            # Image document accepted
            doc_msg = self._make_message(
                document=SimpleNamespace(file_id='doc_img_1', mime_type='image/png', file_size=2048),
                caption='Без сжатия',
            )
            await tools.receive_bulletin_video(doc_msg, self.state)
            conf_markup = doc_msg.answer.await_args.kwargs['reply_markup']
            retry_cb = conf_markup.inline_keyboard[1][0].callback_data
            self.assertTrue(retry_cb.startswith('opost:retry:'))

            # Retry re-opens input for the same chat
            await sender.action(self._make_callback(retry_cb), self.state, self.bot)
            self.assertEqual(await self.state.get_state(), tools.OwnerInput.waiting.state)

            # Submit document again and confirm send -> downloaded & uploaded via BufferedInputFile
            doc_msg2 = self._make_message(
                document=SimpleNamespace(file_id='doc_img_2', mime_type='image/png', file_size=2048),
                caption='Финал',
            )
            await tools.receive_bulletin_video(doc_msg2, self.state)
            send_cb = doc_msg2.answer.await_args.kwargs['reply_markup'].inline_keyboard[0][0].callback_data
            await sender.action(self._make_callback(send_cb), self.state, self.bot)
            self.bot.download.assert_awaited_once()
            self.bot.send_photo.assert_awaited_once()
            self.assertIsInstance(self.bot.send_photo.await_args.kwargs['photo'], types.BufferedInputFile)

    async def test_cancel_blocks_delivery_and_revoked_group_blocks_send(self):
        with patch.object(sender, 'db', self.fake_db), patch.object(tools, 'db', self.fake_db):
            await sender.action(self._make_callback('opost:chat:-100555'), self.state, self.bot)
            msg = self._make_message(text='Проверка отмены')
            await tools.receive_input(msg, self.state)
            cancel_cb = msg.answer.await_args.kwargs['reply_markup'].inline_keyboard[2][0].callback_data
            cb_cancel = self._make_callback(cancel_cb)
            await sender.action(cb_cancel, self.state, self.bot)
            self.bot.send_message.assert_not_awaited()
            self.assertIn('Отменено', cb_cancel.message.edit_text.await_args.args[0])

            # Revoke group before send -> blocked
            await sender.action(self._make_callback('opost:chat:-100555'), self.state, self.bot)
            msg2 = self._make_message(text='Не должно уйти')
            await tools.receive_input(msg2, self.state)
            send_cb = msg2.answer.await_args.kwargs['reply_markup'].inline_keyboard[0][0].callback_data
            await self.fake_db.auth_chats.update_one({'chat_id': -100555}, {'$set': {'status': 'revoked'}})
            cb_send = self._make_callback(send_cb)
            await sender.action(cb_send, self.state, self.bot)
            self.bot.send_message.assert_not_awaited()
            self.assertTrue(cb_send.answer.await_args.kwargs.get('show_alert'))

    async def test_home_panel_exposes_post_button(self):
        with patch.object(panel, 'db', self.fake_db):
            text, markup = await panel.home_content()
        self.assertIn('Пост в чат', text)
        self.assertTrue(any(b.callback_data == 'opost:open' for row in markup.inline_keyboard for b in row))


if __name__ == '__main__':
    unittest.main()
