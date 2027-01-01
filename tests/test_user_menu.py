"""Tests for the interactive user hub (/menu, /start in DM) and clean command menus."""
from __future__ import annotations

import os
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

os.environ.setdefault('TELEGRAM_TOKEN', '123456:TESTTOKEN')
os.environ.setdefault('BOT_TOKEN', '123456:TESTTOKEN')
os.environ.setdefault('ADMIN_ID', '12345')
os.environ.setdefault('MONGO_URI', 'mongodb://localhost:27017/test')

from tests._testmongo import AVAILABLE, make_test_client, make_test_db

import bot_commands
from handlers import user_menu


def _all_buttons(markup):
    return [btn for row in markup.inline_keyboard for btn in row]


def _callbacks(markup):
    return {btn.callback_data for btn in _all_buttons(markup) if btn.callback_data}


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


class CommandMenuCleanupTests(unittest.TestCase):
    def test_snowball_visibility_matches_module(self):
        for enabled in (False, True):
            with patch.dict(os.environ, SNOWBALL_ENABLED=str(int(enabled))):
                for specs in (bot_commands.USER_PRIVATE_COMMAND_SPECS,
                              bot_commands.ADMIN_PRIVATE_COMMAND_SPECS, bot_commands.GROUP_COMMAND_SPECS):
                    commands = [c.command for c in bot_commands.build_bot_commands(specs)]
                    self.assertEqual('snowball' in commands, enabled)
                    self.assertIn('raid', commands)
                for lang in ('ru', 'en'):
                    self.assertEqual('/snowball' in user_menu._help_screen_content(lang)[0], enabled)
                self.assertEqual('/snowball' in user_menu._group_menu_content(None)[0], enabled)

    def test_private_menus_are_compact_and_raid_test_is_removed(self):
        user_cmds = [cmd for cmd, _ in bot_commands.USER_PRIVATE_COMMAND_SPECS]
        admin_cmds = [cmd for cmd, _ in bot_commands.ADMIN_PRIVATE_COMMAND_SPECS]
        group_cmds = [cmd for cmd, _ in bot_commands.GROUP_COMMAND_SPECS]

        self.assertEqual(user_cmds, ['menu', 'raid', 'snowball'])
        self.assertEqual(admin_cmds, ['panel', 'menu', 'raid', 'snowball'])
        # Команда достижений не нужна в списке быстрых (решение владельца
        # 2026-12-21) — ни в ЛС, ни в группе.
        for cmds in (user_cmds, admin_cmds, group_cmds):
            self.assertNotIn('achievements', cmds)
        self.assertIn('menu', group_cmds)
        self.assertIn('raid', group_cmds)
        self.assertIn('snowball', group_cmds)
        for cmds in (user_cmds, admin_cmds, group_cmds):
            self.assertNotIn('raid_test', cmds)


class UserMenuTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.fake_db = SimpleNamespace(settings=make_test_db().settings)
        self.state = _FakeState()
        patcher = patch.object(user_menu, 'db', self.fake_db)
        patcher.start()
        self.addCleanup(patcher.stop)

    def _private_message(self, text='/menu', user_id=777):
        return SimpleNamespace(
            text=text,
            from_user=SimpleNamespace(id=user_id, first_name='Player'),
            chat=SimpleNamespace(type='private', id=user_id),
            bot=SimpleNamespace(get_me=AsyncMock(return_value=SimpleNamespace(username='expert_bot'))),
            answer=AsyncMock(),
            edit_text=AsyncMock(),
            delete=AsyncMock(),
        )

    def _callback(self, data, user_id=777, chat_type='private'):
        msg = SimpleNamespace(
            chat=SimpleNamespace(type=chat_type, id=user_id),
            edit_text=AsyncMock(),
            answer=AsyncMock(),
            delete=AsyncMock(),
        )
        return SimpleNamespace(
            from_user=SimpleNamespace(id=user_id, first_name='Player'),
            message=msg,
            data=data,
            answer=AsyncMock(),
        )

    async def test_private_menu_and_start_render_full_user_hub(self):
        with patch('handlers.feedback.maybe_send_feedback_nudge', AsyncMock(return_value=False)):
            msg = self._private_message('/menu')
            await user_menu.cmd_menu(msg, self.state)

            text = msg.answer.await_args.args[0]
            markup = msg.answer.await_args.kwargs['reply_markup']
            self.assertIn('Главное меню', text)
            buttons = _all_buttons(markup)
            self.assertEqual([b for b in buttons if b.web_app is not None], [])
            raid_buttons = [b for b in buttons if b.callback_data == 'umenu:raid']
            self.assertEqual(len(raid_buttons), 1)
            self.assertEqual(raid_buttons[0].text, '⚔️ RAID')
            self.assertEqual(
                _callbacks(markup),
                {
                    'umenu:raid',
                    'umenu:ask:img',
                    'umenu:ask:song',
                    'umenu:voice',
                    'umenu:help',
                    'fb:open',
                    'umenu:language',
                    'umenu:home',
                    'umenu:close',
                },
            )

            # Bare /start in private chat opens the same hub.
            start_msg = self._private_message('/start')
            await user_menu.cmd_start_private_hub(start_msg, self.state)
            self.assertIn('Главное меню', start_msg.answer.await_args.args[0])

    async def test_private_menu_respects_saved_raid_language(self):
        await self.fake_db.settings.insert_one({'setting': 'raid_lang', 'user_id': 777, 'value': 'en'})
        with patch('handlers.raid_public.db', self.fake_db), \
                patch.object(user_menu, 'db', self.fake_db), \
                patch('handlers.feedback.maybe_send_feedback_nudge', AsyncMock(return_value=False)):
            msg = self._private_message('/menu', user_id=777)
            msg.bot.delete_message = AsyncMock()
            msg.answer.return_value = SimpleNamespace(message_id=501)
            await user_menu.cmd_menu(msg, self.state)
            markup = msg.answer.await_args.kwargs['reply_markup']
            self.assertIn('umenu:raid', _callbacks(markup))
            self.assertFalse([b for b in _all_buttons(markup) if b.web_app is not None])

            raid_cb = self._callback('umenu:raid', user_id=777)
            await user_menu.user_menu_callback(raid_cb, self.state)
            raid_markup = raid_cb.message.edit_text.await_args.kwargs['reply_markup']
            web_apps = [b for b in _all_buttons(raid_markup) if b.web_app is not None]
            self.assertEqual(len(web_apps), 1)
            self.assertEqual(web_apps[0].text, '⚔️ Играть в RAID: Магия стали')
            self.assertIn('lang=en', web_apps[0].web_app.url)
            msg.bot.delete_message.assert_not_awaited()

            # Second /menu deletes the previous menu card cleanly
            msg2 = self._private_message('/menu', user_id=777)
            msg2.bot.delete_message = AsyncMock()
            msg2.answer.return_value = SimpleNamespace(message_id=502)
            await user_menu.cmd_menu(msg2, self.state)
            msg2.bot.delete_message.assert_awaited_once_with(chat_id=777, message_id=501)

    async def test_language_toggle_persists_and_localizes_menu_screens(self):
        picker = self._callback('umenu:language')
        await user_menu.user_menu_callback(picker, self.state)
        self.assertIn('Язык меню', picker.message.edit_text.await_args.args[0])
        markup = picker.message.edit_text.await_args.kwargs['reply_markup']
        self.assertIn('umenu:language:en', _callbacks(markup))
        self.assertIn('umenu:language:ru', _callbacks(markup))
        self.assertEqual(await user_menu.get_menu_lang(picker.from_user), 'ru')
        cb = self._callback('umenu:language:en')
        await user_menu.user_menu_callback(cb, self.state)
        self.assertIn('Main menu', cb.message.edit_text.await_args.args[0])
        markup = cb.message.edit_text.await_args.kwargs['reply_markup']
        self.assertIn('💬 Feedback', [b.text for b in _all_buttons(markup)])
        self.assertIn('umenu:language', _callbacks(markup))
        self.assertNotIn('umenu:support', _callbacks(markup))
        self.assertEqual(await user_menu.get_menu_lang(cb.from_user), 'en')
        with patch('handlers.feedback.maybe_send_feedback_nudge', AsyncMock(return_value=False)):
            msg = self._private_message()
            await user_menu.cmd_menu(msg, self.state)
            self.assertIn('Main menu', msg.answer.await_args.args[0])
        for op, expected in [('help', 'Quick help'), ('voice', 'Voice transcription'),
                             ('ask:img', 'Create an image'), ('ask:song', 'Find music')]:
            sub = self._callback('umenu:' + op)
            await user_menu.user_menu_callback(sub, self.state)
            self.assertIn(expected, sub.message.edit_text.await_args.args[0])
        back = self._callback('umenu:language:ru')
        await user_menu.user_menu_callback(back, self.state)
        self.assertIn('Главное меню', back.message.edit_text.await_args.args[0])
        self.assertEqual(await user_menu.get_menu_lang(back.from_user), 'ru')

    async def test_language_save_failure_does_not_claim_success(self):
        cb = self._callback('umenu:language:en')
        with patch.object(user_menu, 'set_menu_lang', AsyncMock(side_effect=RuntimeError)):
            await user_menu.user_menu_callback(cb, self.state)
        self.assertTrue(cb.answer.await_args.kwargs['show_alert'])
        cb.message.edit_text.assert_not_awaited()

    async def test_language_is_one_row_with_available_codes(self):
        for lang in ('ru', 'en'):
            _, markup = user_menu.private_hub_content(lang=lang)
            rows = [row for row in markup.inline_keyboard
                    if any(b.callback_data == 'umenu:language' for b in row)]
            self.assertEqual(len(rows), 1)
            self.assertEqual(len(rows[0]), 1)
            self.assertIn('RU · EN', rows[0][0].text)
            # Слово «Язык» убрано из кнопки — только глобус и коды (просьба владельца).
            self.assertNotIn('Язык' if lang == 'ru' else 'Language', rows[0][0].text)
            self.assertTrue(rows[0][0].text.startswith('🌐 '))
        text, picker = user_menu.language_menu_content('en')
        self.assertIn('Game languages are configured separately', text)
        self.assertIn('✅ English', [button.text for button in _all_buttons(picker)])
        self.assertIn('umenu:language:uk', _callbacks(picker))
        self.assertIn('umenu:language:fa', _callbacks(picker))

    async def test_language_picker_rejects_unavailable_and_back_is_safe(self):
        await self.state.set_state('waiting')
        picker = self._callback('umenu:language')
        await user_menu.user_menu_callback(picker, self.state)
        self.assertIsNone(self.state.state)
        invalid = self._callback('umenu:language:xx')
        await user_menu.user_menu_callback(invalid, self.state)
        self.assertTrue(invalid.answer.await_args.kwargs['show_alert'])
        self.assertEqual(await user_menu.get_menu_lang(invalid.from_user), 'ru')
        self.assertIsNone(await self.fake_db.settings.find_one({'setting': 'user_menu_lang'}))
        back = self._callback('umenu:home')
        await user_menu.user_menu_callback(back, self.state)
        self.assertIn('Главное меню', back.message.edit_text.await_args.args[0])

    async def test_private_menu_shows_snowball_button_only_when_module_enabled(self):
        # RAID открывается отдельной вкладкой, поэтому Web App в главном меню нет.
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop('SNOWBALL_ENABLED', None)
            text, markup = user_menu.private_hub_content()
        self.assertNotIn('Снежки', text)
        self.assertIn('umenu:raid', _callbacks(markup))
        self.assertEqual([b for b in _all_buttons(markup) if b.web_app is not None], [])

        with patch.dict(os.environ, {'SNOWBALL_ENABLED': '1'}):
            text, markup = user_menu.private_hub_content(raid_lang='en')
            self.assertIn('Снежки', text)
            self.assertIn('umenu:snowball', _callbacks(markup))
            self.assertEqual(len([b for b in _all_buttons(markup) if b.web_app]), 0)

    async def test_snowball_menu_rules_back_and_disabled_guard(self):
        with patch.dict(os.environ, {'SNOWBALL_ENABLED': '1'}), \
                patch('handlers.user_menu.get_menu_lang', AsyncMock(return_value='en')):
            cb = self._callback('umenu:snowball')
            await user_menu.user_menu_callback(cb, self.state)
            markup = cb.message.edit_text.await_args.kwargs['reply_markup']
            self.assertIn('Snowballs', cb.message.edit_text.await_args.args[0])
            self.assertIn('umenu:snowball_rules', _callbacks(markup))
            self.assertIn('umenu:home', _callbacks(markup))
            self.assertTrue(any(b.web_app and 'snowball.html' in b.web_app.url
                                for b in _all_buttons(markup)))
            rules = self._callback('umenu:snowball_rules')
            await user_menu.user_menu_callback(rules, self.state)
            self.assertIn('/snowball random', rules.message.edit_text.await_args.args[0])
            self.assertIn('umenu:snowball', _callbacks(
                rules.message.edit_text.await_args.kwargs['reply_markup']))
        with patch.dict(os.environ, {'SNOWBALL_ENABLED': '0'}):
            cb = self._callback('umenu:snowball')
            await user_menu.user_menu_callback(cb, self.state)
            cb.message.edit_text.assert_not_awaited()
            self.assertTrue(cb.answer.await_args.kwargs['show_alert'])

    async def test_snowball_help_pages_ru_en_navigation(self):
        with patch.dict(os.environ, {'SNOWBALL_ENABLED': '1'}):
            for lang in ('ru', 'en'):
                with self.subTest(lang=lang), patch.object(user_menu, 'get_menu_lang', AsyncMock(return_value=lang)):
                    throws = self._callback('umenu:snowball_rules')
                    await user_menu.user_menu_callback(throws, self.state)
                    text = throws.message.edit_text.await_args.args[0]
                    self.assertIn('(1/2)', text)
                    self.assertIn('12', text)
                    self.assertIn('umenu:snowball_rules:fortress', _callbacks(
                        throws.message.edit_text.await_args.kwargs['reply_markup']))
                    fortress = self._callback('umenu:snowball_rules:fortress')
                    await user_menu.user_menu_callback(fortress, self.state)
                    text = fortress.message.edit_text.await_args.args[0]
                    self.assertIn('(2/2)', text)
                    self.assertIn('+форт', text)
                    self.assertIn('umenu:snowball_rules:throws', _callbacks(
                        fortress.message.edit_text.await_args.kwargs['reply_markup']))
                    self.assertLess(len(text), 1200)

    async def test_snowball_menu_rejects_group_callbacks(self):
        cb = self._callback('umenu:snowball', chat_type='supergroup')
        with patch.dict(os.environ, {'SNOWBALL_ENABLED': '1'}):
            await user_menu.user_menu_callback(cb, self.state)
        cb.message.edit_text.assert_not_awaited()
        self.assertTrue(cb.answer.await_args.kwargs['show_alert'])

    async def test_group_menu_renders_raid_deeplink_and_top(self):
        msg = SimpleNamespace(
            text='/menu',
            from_user=SimpleNamespace(id=777),
            chat=SimpleNamespace(type='supergroup', id=-100999),
            bot=SimpleNamespace(get_me=AsyncMock(return_value=SimpleNamespace(username='expert_bot'))),
            answer=AsyncMock(),
        )
        await user_menu.cmd_menu(msg, self.state)
        markup = msg.answer.await_args.kwargs['reply_markup']
        buttons = _all_buttons(markup)
        self.assertTrue(any(b.url == 'https://t.me/expert_bot?start=raid' for b in buttons))
        self.assertIn('raid_top:1', _callbacks(markup))

    async def test_raid_menu_groups_game_top_apk_and_returns_home(self):
        _, main_markup = user_menu.private_hub_content()
        main_callbacks = _callbacks(main_markup)
        self.assertIn('umenu:raid', main_callbacks)
        self.assertNotIn('umenu:raid_top:1', main_callbacks)
        self.assertNotIn('raid_apk_dl', main_callbacks)

        cb = self._callback('umenu:raid')
        with patch.object(user_menu, 'get_user_raid_lang', AsyncMock(return_value=None)):
            await user_menu.user_menu_callback(cb, self.state)
        text = cb.message.edit_text.await_args.args[0]
        markup = cb.message.edit_text.await_args.kwargs['reply_markup']
        self.assertIn('RAID', text)
        self.assertEqual(_callbacks(markup), {
            'umenu:raid_top:1', 'raid_apk_dl', 'umenu:home', 'umenu:close',
        })
        web_apps = [b for b in _all_buttons(markup) if b.web_app is not None]
        self.assertEqual(len(web_apps), 1)
        self.assertIn('lunapark-raid-magitech.html', web_apps[0].web_app.url)

        back = self._callback('umenu:home')
        with patch.object(user_menu, 'get_user_raid_lang', AsyncMock(return_value=None)):
            await user_menu.user_menu_callback(back, self.state)
        self.assertIn('Главное меню', back.message.edit_text.await_args.args[0])
        self.assertIn('umenu:raid', _callbacks(
            back.message.edit_text.await_args.kwargs['reply_markup']))

    async def test_raid_top_screen_loads_leaderboard_with_back_navigation(self):
        fake_board = {
            'category': 2,
            'entries': [{'rank': 1, 'tg_id': 42, 'display_name': 'Игрок',
                         'class_id': 'mage', 'score': 1234, 'turn': 30}],
            'me': None,
            'total_players': 1,
        }
        cb = self._callback('umenu:raid_top:2')
        with patch.object(user_menu, 'fetch_leaderboard_data', AsyncMock(return_value=fake_board)):
            await user_menu.user_menu_callback(cb, self.state)

        text = cb.message.edit_text.await_args.args[0]
        markup = cb.message.edit_text.await_args.kwargs['reply_markup']
        self.assertIn('Сложный', text)
        self.assertIn('мех «Маг», ход 30', text)
        self.assertNotIn('Арканист', text)
        self.assertIn('umenu:home', _callbacks(markup))
        self.assertIn('umenu:close', _callbacks(markup))

    async def test_voice_screen_toggles_auto_voice_in_settings(self):
        with patch.object(user_menu, 'db', self.fake_db):
            cb_open = self._callback('umenu:voice')
            await user_menu.user_menu_callback(cb_open, self.state)
            self.assertIn('ВЫКЛЮЧЕНА', cb_open.message.edit_text.await_args.args[0])

            self.assertIn('сохранение текста в истории', cb_open.message.edit_text.await_args.args[0])
            cb_on = self._callback('umenu:voice_toggle:on')
            await user_menu.user_menu_callback(cb_on, self.state)
            self.assertIn('ВКЛЮЧЕНА', cb_on.message.edit_text.await_args.args[0])
            doc = await self.fake_db.settings.find_one({'setting': 'auto_voice', 'chat_id': 777})
            self.assertTrue(doc['value'])

            cb_off = self._callback('umenu:voice_toggle:off')
            await user_menu.user_menu_callback(cb_off, self.state)
            doc = await self.fake_db.settings.find_one({'setting': 'auto_voice', 'chat_id': 777})
            self.assertFalse(doc['value'])

    async def test_ask_image_and_music_dispatch_to_real_handlers(self):
        cb_img = self._callback('umenu:ask:img')
        await user_menu.user_menu_callback(cb_img, self.state)
        self.assertEqual(self.state.state, user_menu.UserMenuInput.waiting)
        self.assertEqual(self.state.data.get('action'), 'img')

        with patch('handlers.image_gen.process_image_request', AsyncMock()) as gen_mock:
            msg = self._private_message('киберпанк кот на крыше')
            await user_menu.receive_user_menu_input(msg, self.state)
            gen_mock.assert_awaited_once_with(msg, 'киберпанк кот на крыше')
        self.assertIsNone(self.state.state)

        cb_song = self._callback('umenu:ask:song')
        await user_menu.user_menu_callback(cb_song, self.state)
        self.assertEqual(self.state.data.get('action'), 'song')

        with patch('handlers.music.handle_music_request', AsyncMock()) as music_mock:
            msg = self._private_message('Daft Punk Harder Better')
            await user_menu.receive_user_menu_input(msg, self.state)
            music_mock.assert_awaited_once_with(msg, 'Daft Punk Harder Better')
        self.assertIsNone(self.state.state)

    async def test_cancel_help_support_and_close_callbacks(self):
        cb_ask = self._callback('umenu:ask:img')
        await user_menu.user_menu_callback(cb_ask, self.state)
        self.assertIsNotNone(self.state.state)

        cb_cancel = self._callback('umenu:cancel_input')
        await user_menu.user_menu_callback(cb_cancel, self.state)
        self.assertIsNone(self.state.state)
        self.assertIn('Главное меню', cb_cancel.message.edit_text.await_args.args[0])

        cb_help = self._callback('umenu:help')
        await user_menu.user_menu_callback(cb_help, self.state)
        self.assertIn('Краткая справка', cb_help.message.edit_text.await_args.args[0])

        cb_support = self._callback('umenu:support')
        await user_menu.user_menu_callback(cb_support, self.state)
        markup = cb_support.message.edit_text.await_args.kwargs['reply_markup']
        self.assertTrue(any(b.url == 'https://t.me/boozygrimm' for b in _all_buttons(markup)))

        cb_close = self._callback('umenu:close')
        await user_menu.user_menu_callback(cb_close, self.state)
        cb_close.message.delete.assert_awaited_once()

    async def test_dispatcher_wires_user_menu_and_removes_raid_test(self):
        import app_setup
        from handlers import owner_control_panel
        self.assertFalse(hasattr(owner_control_panel, 'open_raid_test'))
        self.assertFalse(hasattr(owner_control_panel, 'RaidAnnouncementInput'))
        if user_menu.router.parent_router is not None:
            self.assertIn(user_menu.router, user_menu.router.parent_router.sub_routers)
        else:
            dp = app_setup.configure_dispatcher()
            try:
                self.assertIn(user_menu.router, dp.sub_routers)
            finally:
                for sub in list(dp.sub_routers):
                    sub._parent_router = None


if __name__ == '__main__':
    unittest.main()

class PersonalLanguageIndexTests(unittest.IsolatedAsyncioTestCase):
    async def test_multiple_users_and_legacy_value(self):
        collection = make_test_db().settings
        await collection.create_index([('setting', 1), ('chat_id', 1)], unique=True)
        await collection.insert_one({'setting': 'user_menu_lang', 'user_id': 1, 'value': 'en'})
        with patch.object(user_menu.db, 'settings', collection):
            user = lambda uid: SimpleNamespace(id=uid, language_code='ru')
            self.assertEqual(await user_menu.get_menu_lang(user(1)), 'en')
            await user_menu.set_menu_lang(2, 'en')
            await user_menu.set_menu_lang(3, 'ru')
            await user_menu.set_menu_lang(1, 'ru')
            self.assertEqual(await user_menu.get_menu_lang(user(1)), 'ru')
            self.assertEqual(await user_menu.get_menu_lang(user(2)), 'en')
            self.assertEqual(await user_menu.get_menu_lang(user(3)), 'ru')
            self.assertEqual((await collection.find_one({'user_id': 1}))['value'], 'en')
