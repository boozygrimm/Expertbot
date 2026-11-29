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
        send_video=AsyncMock(side_effect=lambda **kw: _next_msg(**kw)),
        send_video_note=AsyncMock(side_effect=lambda **kw: _next_msg(**kw)),
        send_animation=AsyncMock(side_effect=lambda **kw: _next_msg(**kw)),
        send_sticker=AsyncMock(side_effect=lambda **kw: _next_msg(**kw)),
        send_voice=AsyncMock(side_effect=lambda **kw: _next_msg(**kw)),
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

    def _make_message(self, *, text=None, entities=None, photo=None, caption=None, caption_entities=None, document=None, animation=None, sticker=None, voice=None, video=None, video_note=None):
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
            animation=animation,
            sticker=sticker,
            voice=voice,
            video=video,
            video_note=video_note,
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

            # Unsupported document dropped into post flow is politely rejected without leaving input
            bad_doc_msg = self._make_message(
                document=SimpleNamespace(file_id='doc_pdf_1', mime_type='application/pdf', file_size=2048),
            )
            await tools.receive_bulletin_video(bad_doc_msg, self.state)
            self.assertIn('не поддерживается', bad_doc_msg.answer.await_args.args[0])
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

    async def test_home_panel_exposes_unified_message_button_and_gif_sticker_voice(self):
        from handlers import owner_video_sender as v_sender

        with patch.object(panel, 'db', self.fake_db):
            text, markup = await panel.home_content()
        self.assertIn('Сообщение в чат', text)
        buttons = [b for row in markup.inline_keyboard for b in row]
        self.assertTrue(any(b.callback_data == 'ovideo:open' and 'Сообщение в чат' in b.text for b in buttons))
        self.assertFalse(any(b.callback_data == 'opost:open' for b in buttons))

        # Selecting a chat in unified flow shows Text/Photo/GIF, Video, and Circle
        with patch.object(v_sender, 'db', self.fake_db), patch.object(sender, 'db', self.fake_db), patch.object(tools, 'db', self.fake_db):
            cb_chat = self._make_callback('ovideo:chat:-100555')
            await v_sender.action(cb_chat, self.state, self.bot)
            fmt_cbs = [b.callback_data for row in cb_chat.message.answer.await_args.kwargs['reply_markup'].inline_keyboard for b in row]
            self.assertIn('opost:compose:-100555', fmt_cbs)
            self.assertIn('opost:reply:-100555', fmt_cbs)
            self.assertIn('ovideo:format:-100555:video', fmt_cbs)
            self.assertIn('ovideo:format:-100555:note', fmt_cbs)

            # GIF (animation + document, as Telegram sends GIFs)
            await sender.action(self._make_callback('opost:compose:-100555'), self.state, self.bot)
            gif_msg = self._make_message(
                animation=SimpleNamespace(file_id='gif_42'),
                document=SimpleNamespace(file_id='gif_42', mime_type='video/mp4'),
                caption='Лови гифку',
            )
            await tools.receive_post_extra_media(gif_msg, self.state)
            send_cb = gif_msg.answer.await_args.kwargs['reply_markup'].inline_keyboard[0][0].callback_data
            await sender.action(self._make_callback(send_cb), self.state, self.bot)
            self.assertEqual(self.bot.send_animation.await_args.kwargs['chat_id'], -100555)
            self.assertEqual(self.bot.send_animation.await_args.kwargs['animation'], 'gif_42')

            # Sticker
            await sender.action(self._make_callback('opost:compose:-100555'), self.state, self.bot)
            st_msg = self._make_message(sticker=SimpleNamespace(file_id='stk_99'))
            await tools.receive_post_extra_media(st_msg, self.state)
            send_st = st_msg.answer.await_args.kwargs['reply_markup'].inline_keyboard[0][0].callback_data
            await sender.action(self._make_callback(send_st), self.state, self.bot)
            self.assertEqual(self.bot.send_sticker.await_args.kwargs['chat_id'], -100555)
            self.assertEqual(self.bot.send_sticker.await_args.kwargs['sticker'], 'stk_99')

            # Voice
            await sender.action(self._make_callback('opost:compose:-100555'), self.state, self.bot)
            vc_msg = self._make_message(voice=SimpleNamespace(file_id='vc_77'), caption='Важно')
            await tools.receive_post_extra_media(vc_msg, self.state)
            send_vc = vc_msg.answer.await_args.kwargs['reply_markup'].inline_keyboard[0][0].callback_data
            await sender.action(self._make_callback(send_vc), self.state, self.bot)
            self.assertEqual(self.bot.send_voice.await_args.kwargs['chat_id'], -100555)
            self.assertEqual(self.bot.send_voice.await_args.kwargs['voice'], 'vc_77')

    async def test_prune_stale_groups_and_cleanup_button(self):
        from aiogram.exceptions import TelegramBadRequest, TelegramForbiddenError
        from aiogram.methods import GetChat
        from handlers import auth

        await self.fake_db.auth_chats.insert_many([
            {'chat_id': -1001, 'title': 'Старое имя', 'status': 'approved'},     # alive, renamed
            {'chat_id': -1002, 'title': 'Кикнули', 'status': 'approved'},        # left/kicked
            {'chat_id': -1003, 'title': 'Удалён', 'status': 'approved'},         # TelegramBadRequest
            {'chat_id': -1004, 'title': 'Забанен', 'status': 'pending'},         # TelegramForbiddenError
            {'chat_id': -1005, 'title': 'Сбой сети', 'status': 'approved'},      # TimeoutError -> keep!
            {'chat_id': 12345, 'title': 'Личка по ошибке', 'status': 'approved'}, # invalid positive id -> delete
        ])

        async def _get_chat(cid):
            if cid == -1001:
                return SimpleNamespace(id=-1001, type='supergroup', title='Новое имя')
            if cid == -1002:
                return SimpleNamespace(id=-1002, type='supergroup', title='Кикнули')
            if cid == -1003:
                raise TelegramBadRequest(method=GetChat(chat_id=cid), message='Bad Request: chat not found')
            if cid == -1004:
                raise TelegramForbiddenError(method=GetChat(chat_id=cid), message='Forbidden: bot was kicked')
            if cid == -1005:
                raise TimeoutError('temporary network glitch')
            if cid == -100555:
                return SimpleNamespace(id=-100555, type='supergroup', title='Тестовый чат')
            raise AssertionError(f'Unexpected chat_id {cid}')

        async def _get_member(cid, uid):
            if cid == -1002:
                return SimpleNamespace(status='kicked', is_member=False)
            return SimpleNamespace(status='administrator', is_member=True)

        self.bot.get_chat = AsyncMock(side_effect=_get_chat)
        self.bot.get_chat_member = AsyncMock(side_effect=_get_member)

        with patch.object(auth, 'db', self.fake_db), patch.object(sender, 'db', self.fake_db):
            cb_clean = self._make_callback('opost:cleanup')
            await sender.action(cb_clean, self.state, self.bot)

        # Single callback answer with alert summary
        cb_clean.answer.assert_awaited_once()
        self.assertIn('Удалено старых: 4', cb_clean.answer.await_args.args[0])

        remaining = await self.fake_db.auth_chats.find().to_list(length=50)
        remaining_map = {r['chat_id']: r['title'] for r in remaining}
        self.assertEqual(remaining_map, {
            -100555: 'Тестовый чат',
            -1001: 'Новое имя',
            -1005: 'Сбой сети',
        })

    async def test_auth_delete_and_bot_removed_and_no_message_resurrection(self):
        from handlers import auth

        # Even if old messages exist in db.messages, admin_chats_menu does NOT resurrect them
        fake_db_with_msgs = SimpleNamespace(
            db=self.fake_db.db,
            auth_chats=self.fake_db.auth_chats,
            messages=self.fake_db.db['messages'],
        )
        await fake_db_with_msgs.messages.insert_one({'chat_id': -999999, 'text': 'ancient'})

        with patch.object(auth, 'db', fake_db_with_msgs):
            msg = self._make_message(text='/chats')
            await auth.admin_chats_menu(msg)
            self.assertIsNone(await self.fake_db.auth_chats.find_one({'chat_id': -999999}))

            # Manual delete via auth_delete:<chat_id>
            cb_del = self._make_callback('auth_delete:-100555')
            cb_del.message.delete = AsyncMock()
            await auth.delete_chat_from_list(cb_del)
            self.assertIsNone(await self.fake_db.auth_chats.find_one({'chat_id': -100555}))

            # Bot removed event cleans up auth_chats automatically
            await self.fake_db.auth_chats.insert_one({'chat_id': -777, 'title': 'Ушли', 'status': 'approved'})
            event = SimpleNamespace(chat=SimpleNamespace(id=-777))
            await auth.bot_removed_from_chat(event)
            self.assertIsNone(await self.fake_db.auth_chats.find_one({'chat_id': -777}))

    async def test_reply_to_message_link_parsing_and_delivery(self):
        # Unit checks for parse_reply_target
        self.assertEqual(sender.parse_reply_target('https://t.me/c/555/789', -100555), (789, None))
        self.assertEqual(sender.parse_reply_target('https://t.me/c/555/12/789?single', -100555), (789, None))
        self.assertEqual(sender.parse_reply_target('456', -100555), (456, None))
        self.assertEqual(sender.parse_reply_target('https://t.me/my_chat/42', -100555, 'my_chat'), (42, None))
        mid, err = sender.parse_reply_target('https://t.me/c/999/789', -100555)
        self.assertIsNone(mid)
        self.assertIn('другую группу', err)
        mid2, err2 = sender.parse_reply_target('https://t.me/other_chat/42', -100555, 'my_chat')
        self.assertIsNone(mid2)
        self.assertIn('другой чат', err2)
        mid3, err3 = sender.parse_reply_target('https://example.com/123', -100555)
        self.assertIsNone(mid3)
        self.assertIn('Не похоже на ссылку Telegram', err3)

        # End-to-end flow: opost:reply:-100555 -> paste wrong link -> paste valid link -> send reply text -> confirm
        with patch.object(sender, 'db', self.fake_db), patch.object(tools, 'db', self.fake_db):
            await sender.action(self._make_callback('opost:reply:-100555'), self.state, self.bot)
            self.assertEqual((await self.state.get_data()).get('action'), 'owner_send_post_reply_link')

            bad_link_msg = self._make_message(text='https://t.me/c/999/321')
            await tools.receive_input(bad_link_msg, self.state)
            self.assertIn('другую группу', bad_link_msg.answer.await_args.args[0])
            self.assertEqual((await self.state.get_data()).get('action'), 'owner_send_post_reply_link')

            good_link_msg = self._make_message(text='https://t.me/c/555/321')
            await tools.receive_input(good_link_msg, self.state)
            st_data = await self.state.get_data()
            self.assertEqual(st_data.get('action'), 'owner_send_post')
            self.assertEqual(st_data.get('reply_to_message_id'), 321)

            reply_msg = self._make_message(text='Отвечаю прямо сюда!')
            await tools.receive_input(reply_msg, self.state)
            conf_text = reply_msg.answer.await_args.args[0]
            self.assertIn('#321', conf_text)
            send_cb = reply_msg.answer.await_args.kwargs['reply_markup'].inline_keyboard[0][0].callback_data

            await sender.action(self._make_callback(send_cb), self.state, self.bot)
            self.bot.send_message.assert_awaited_once()
            self.assertEqual(self.bot.send_message.await_args.kwargs['chat_id'], -100555)
            self.assertEqual(self.bot.send_message.await_args.kwargs['reply_to_message_id'], 321)
            self.assertEqual(self.bot.send_message.await_args.kwargs['text'], 'Отвечаю прямо сюда!')

    async def test_reply_to_message_with_video_circle_and_mp4(self):
        from handlers import owner_video_sender as v_sender

        with patch.object(sender, 'db', self.fake_db), patch.object(v_sender, 'db', self.fake_db), patch.object(tools, 'db', self.fake_db):
            # 1. Reply with a regular video + formatted caption
            await sender.action(self._make_callback('opost:reply:-100555'), self.state, self.bot)
            link_msg = self._make_message(text='https://t.me/c/555/777')
            await tools.receive_input(link_msg, self.state)

            # Reply prompt also offers circle-conversion shortcut
            reply_cbs = [b.callback_data for row in link_msg.answer.await_args.kwargs['reply_markup'].inline_keyboard for b in row]
            self.assertIn('ovideo:reply_note:-100555:777', reply_cbs)

            bold = types.MessageEntity(type='bold', offset=0, length=5)
            vid_msg = self._make_message(
                video=SimpleNamespace(file_id='vid_reply_1'),
                caption='Видео ответ!',
                caption_entities=[bold],
            )
            await tools.receive_bulletin_video(vid_msg, self.state)
            self.assertIn('#777', vid_msg.answer.await_args.args[0])
            self.assertIn('Отправить видео', vid_msg.answer.await_args.args[0])
            send_cb = vid_msg.answer.await_args.kwargs['reply_markup'].inline_keyboard[0][0].callback_data

            await sender.action(self._make_callback(send_cb), self.state, self.bot)
            sent_kw = self.bot.send_video.await_args.kwargs
            self.assertEqual(sent_kw['chat_id'], -100555)
            self.assertEqual(sent_kw['video'], 'vid_reply_1')
            self.assertEqual(sent_kw['caption'], 'Видео ответ!')
            self.assertEqual(sent_kw['caption_entities'][0].type, 'bold')
            self.assertEqual(sent_kw['reply_to_message_id'], 777)

            # 2. Reply with a video_note (circle)
            await sender.action(self._make_callback('opost:reply:-100555'), self.state, self.bot)
            await tools.receive_input(self._make_message(text='https://t.me/c/555/778'), self.state)
            note_msg = self._make_message(video_note=SimpleNamespace(file_id='note_reply_2'))
            await tools.receive_bulletin_video(note_msg, self.state)
            self.assertIn('#778', note_msg.answer.await_args.args[0])
            send_note_cb = note_msg.answer.await_args.kwargs['reply_markup'].inline_keyboard[0][0].callback_data

            await sender.action(self._make_callback(send_note_cb), self.state, self.bot)
            note_kw = self.bot.send_video_note.await_args.kwargs
            self.assertEqual(note_kw['chat_id'], -100555)
            self.assertEqual(note_kw['video_note'], 'note_reply_2')
            self.assertEqual(note_kw['reply_to_message_id'], 778)

            # 3. Reply with an MP4 document
            self.bot.download = AsyncMock(
                side_effect=lambda file_id, destination: destination.write(b'\x00\x00\x00\x18ftypmp42FAKEVIDEO')
            )
            await sender.action(self._make_callback('opost:reply:-100555'), self.state, self.bot)
            await tools.receive_input(self._make_message(text='779'), self.state)
            mp4_msg = self._make_message(
                document=SimpleNamespace(file_id='mp4_doc_3', mime_type='video/mp4', file_size=4096, file_name='clip.mp4'),
                caption='MP4 файлом',
            )
            await tools.receive_bulletin_video(mp4_msg, self.state)
            send_mp4_cb = mp4_msg.answer.await_args.kwargs['reply_markup'].inline_keyboard[0][0].callback_data

            await sender.action(self._make_callback(send_mp4_cb), self.state, self.bot)
            mp4_kw = self.bot.send_video.await_args.kwargs
            self.assertEqual(mp4_kw['chat_id'], -100555)
            self.assertIsInstance(mp4_kw['video'], types.BufferedInputFile)
            self.assertEqual(mp4_kw['caption'], 'MP4 файлом')
            self.assertEqual(mp4_kw['reply_to_message_id'], 779)

            # 4. Convert-to-circle reply shortcut via owner_video_sender (ovideo:reply_note:<chat>:<msg>)
            await v_sender.action(self._make_callback('ovideo:reply_note:-100555:780'), self.state, self.bot)
            st_data = await self.state.get_data()
            self.assertEqual(st_data.get('action'), 'owner_send_video')
            self.assertEqual(st_data.get('mode'), 'note')
            self.assertEqual(st_data.get('reply_to_message_id'), 780)

            direct_note = self._make_message(video_note=SimpleNamespace(file_id='v_note_780', duration=12))
            await tools.receive_bulletin_video(direct_note, self.state)
            self.assertIn('#780', direct_note.answer.await_args.args[0])
            send_v_cb = direct_note.answer.await_args.kwargs['reply_markup'].inline_keyboard[0][0].callback_data
            await v_sender.action(self._make_callback(send_v_cb), self.state, self.bot)
            v_note_kw = self.bot.send_video_note.await_args.kwargs
            self.assertEqual(v_note_kw['chat_id'], -100555)
            self.assertEqual(v_note_kw['video_note'], 'v_note_780')
            self.assertEqual(v_note_kw['reply_to_message_id'], 780)


if __name__ == '__main__':
    unittest.main()
