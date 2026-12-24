"""«Снежки» — админ-панель в пульте владельца: экраны, навигация, подтверждения.

Раздел `snowball_owner:*` открывается кнопкой из пульта, читает только
`snowball.*` и env, а изменяющие действия (очистка сезонов, общий тумблер
чатов) идут через подтверждения `owner_tools_panel`. Численные значения игры
в тестах не меняются — только проверяются на экранах.
"""
import os
import time
import unittest
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

os.environ.setdefault('MONGO_URI', 'mongodb://localhost:27017')
os.environ.setdefault('TELEGRAM_TOKEN', '123456:TESTTOKEN')
from tests._testmongo import AVAILABLE, make_test_client, make_test_db

from handlers import owner_control_panel as panel
from handlers import owner_tools_panel as tools
from handlers import snowball_owner_panel as sop
from handlers.owner_nav import CLOSE_CALLBACK
from snowball import season_id_for


def callbacks(markup):
    return {button.callback_data for row in markup.inline_keyboard
            for button in row if getattr(button, 'callback_data', None)}


class SnowballOwnerPanelTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.db = make_test_db()
        fake = SimpleNamespace(db=self.db, settings=self.db.settings)
        for module in (sop, tools):
            p = patch.object(module, 'db', fake)
            p.start()
            self.addCleanup(p.stop)
        self.message = SimpleNamespace(
            chat=SimpleNamespace(type='private', id=sop.ADMIN_ID), message_id=91,
            answer=AsyncMock(), edit_text=AsyncMock(), delete=AsyncMock())
        self.callback = SimpleNamespace(
            from_user=SimpleNamespace(id=sop.ADMIN_ID), message=self.message,
            data='', answer=AsyncMock())
        self.state = SimpleNamespace(
            clear=AsyncMock(), get_state=AsyncMock(), get_data=AsyncMock(return_value={}),
            set_state=AsyncMock(), update_data=AsyncMock())

    async def click(self, data):
        self.callback.data = data
        await sop.control_action(self.callback, self.state)
        return self.message.edit_text.await_args

    async def test_home_lists_every_screen_and_returns_to_the_panel(self):
        args = await self.click('snowball_owner:home')
        text = args.args[0]
        markup = args.kwargs['reply_markup']
        self.assertIn('Пульт › Снежки', text)
        self.assertIn('SNOWBALL_ENABLED', text)
        self.assertIn('Профили 0', text)
        # Разделы по одному в строке + тумблер режима + обновить + назад/закрыть.
        self.assertEqual([len(row) for row in markup.inline_keyboard],
                         [1, 1, 1, 1, 1, 1, 1, 1, 1, 2])
        self.assertEqual(callbacks(markup), {'snowball_owner:status', 'snowball_owner:tops',
                                            'snowball_owner:seasons', 'snowball_owner:journal',
                                            'snowball_owner:chats', 'snowball_owner:loud',
                                            'snowball_owner:grant', 'snowball_owner:web',
                                            'snowball_owner:home', 'owner_panel:home', CLOSE_CALLBACK})
        self.state.clear.assert_awaited()

    async def test_every_section_keeps_navigation_and_path(self):
        for section in sop.SECTIONS:
            args = await self.click('snowball_owner:' + section)
            with self.subTest(section=section):
                self.assertIsNotNone(args, 'экран не отрисовался')
                text, markup = args.args[0], args.kwargs['reply_markup']
                cbs = callbacks(markup)
                self.assertIn(CLOSE_CALLBACK, cbs)
                self.assertIn('snowball_owner:' + section, cbs, 'нет «Обновить»')
                self.assertIn('snowball_owner:home', cbs, 'нет «Назад»')
                self.assertIn('Пульт › Снежки', text)

    async def test_status_names_env_build_season_counts_and_rules(self):
        with patch.dict(os.environ, {'SNOWBALL_ENABLED': '1'}):
            args = await self.click('snowball_owner:status')
        text = args.args[0]
        self.assertIn('Игра: включена', text)
        self.assertIn('SNOWBALL_ENABLED=1', text)
        self.assertIn('snowball.html', text)
        self.assertIn('Кулдаун 12 ч', text)
        self.assertIn('Салво до 10', text)
        self.assertIn('65/25/5/5', text)
        self.assertIn('Профили 0', text)
        self.assertIn('/снежок', text)
        self.assertIn('cron 1 мая 00:05 UTC', text)
        with patch.dict(os.environ, {'SNOWBALL_ENABLED': '0'}):
            await self.click('snowball_owner:status')
        self.assertIn('Игра: выключена', self.message.edit_text.await_args.args[0])

    async def test_tops_rank_chats_and_players_for_the_season(self):
        with patch.object(sop, 'season_id_for', lambda ts: 2026):
            await self.db.snowball_journal.insert_many([
                {'season_id': 2026, 'chat_id': -1001, 'caster_tg_id': 1, 'target_tg_id': 2,
                 'kind': 'single', 'created_at': 1760000000.0},
                {'season_id': 2026, 'chat_id': -1001, 'caster_tg_id': 2, 'target_tg_id': 1,
                 'kind': 'single', 'created_at': 1760000100.0},
                {'season_id': 2026, 'chat_id': -1002, 'caster_tg_id': 1, 'target_tg_id': 3,
                 'kind': 'mass', 'created_at': 1760000200.0},
            ])
            await self.db.snowball_chat_participants.insert_many([
                {'season_id': 2026, 'chat_id': -1001, 'tg_id': 1},
                {'season_id': 2026, 'chat_id': -1001, 'tg_id': 2},
                {'season_id': 2026, 'chat_id': -1002, 'tg_id': 1},
            ])
            await self.db.snowball_profiles.insert_many([
                {'season_id': 2026, 'tg_id': 1, 'display_name': 'Илья',
                 'username': 'ilya', 'seasonal_xp': 40},
                {'season_id': 2026, 'tg_id': 2, 'display_name': 'Олег',
                 'username': 'oleg', 'seasonal_xp': 15},
            ])
            args = await self.click('snowball_owner:tops')
        text = args.args[0]
        self.assertIn('сезон 2026', text)
        self.assertIn('Чат -1001 · событий 2 · игроков 2', text)
        self.assertIn('Чат -1002 · событий 1 · игроков 1', text)
        self.assertIn('1. Илья · 40 XP', text)
        self.assertIn('2. Олег · 15 XP', text)

    async def test_journal_shows_recent_events_with_player_names(self):
        with patch.object(sop, 'season_id_for', lambda ts: 2026):
            await self.db.snowball_journal.insert_one(
                {'season_id': 2026, 'chat_id': -1001, 'caster_tg_id': 1, 'target_tg_id': 2,
                 'kind': 'single', 'strongest_outcome': 'freeze',
                 'created_at': 1760000000.0})
            await self.db.snowball_profiles.insert_many([
                {'season_id': 2026, 'tg_id': 1, 'display_name': 'Илья', 'seasonal_xp': 10},
                {'season_id': 2026, 'tg_id': 2, 'username': 'oleg', 'seasonal_xp': 5},
            ])
            args = await self.click('snowball_owner:journal')
        text = args.args[0]
        self.assertIn('Илья → @oleg', text)
        self.assertIn('чат -1001', text)
        self.assertIn('бросок', text)
        self.assertIn('❄️', text)

    async def test_seasons_screen_offers_purge_as_confirmation(self):
        with patch.object(sop, 'season_id_for', lambda ts: 2026):
            args = await self.click('snowball_owner:seasons')
            text, markup = args.args[0], args.kwargs['reply_markup']
            self.assertIn('сезон 2026', text)
            self.assertIn('cron 1 мая 00:05 UTC', text)
            self.assertIn('snowball_owner:purge', callbacks(markup))
            self.message.answer.reset_mock()
            self.callback.data = 'snowball_owner:purge'
            await sop.control_action(self.callback, self.state)
        conf = await self.db.owner_panel_confirmations.find_one({'action': 'snowball_purge'})
        self.assertIsNotNone(conf)
        self.assertEqual(conf['stage'], 'ready')
        self.assertIn('Удалить данные', self.message.answer.await_args.args[0])
        buttons = [button.callback_data for row in
                   self.message.answer.await_args.kwargs['reply_markup'].inline_keyboard
                   for button in row]
        self.assertEqual(buttons, [f"owner_tools:run:{conf['_id']}",
                                   f"owner_tools:cancel:{conf['_id']}"])

    async def test_purge_confirmation_runs_once_and_keeps_current_season(self):
        now = time.time()
        season_id = season_id_for(now)
        if season_id is None:
            # Логика сервиса: в межсезонье текущий сезон — ближайший будущий.
            moment = datetime.fromtimestamp(now, tz=timezone.utc)
            season_id = moment.year if moment.month >= 5 else moment.year - 1
        old_season = season_id - 5
        await self.db.snowball_profiles.insert_many([
            {'season_id': old_season, 'tg_id': 1, 'seasonal_xp': 5},
            {'season_id': season_id, 'tg_id': 2, 'seasonal_xp': 9},
        ])
        await self.db.snowball_journal.insert_one(
            {'season_id': old_season, 'chat_id': -1001, 'caster_tg_id': 1,
             'target_tg_id': 2, 'kind': 'single', 'created_at': 1760000000.0})
        await tools.new_confirmation(self.message, sop.ADMIN_ID, 'snowball_purge', 'проверка')
        conf = await self.db.owner_panel_confirmations.find_one({})
        self.callback.data = 'owner_tools:run:' + conf['_id']
        await tools.action(self.callback, self.state, None)
        await tools.action(self.callback, self.state, None)  # повтор не выполняется
        self.assertEqual(await self.db.snowball_profiles.count_documents(
            {'season_id': old_season}), 0)
        self.assertEqual(await self.db.snowball_journal.count_documents(
            {'season_id': old_season}), 0)
        self.assertEqual(await self.db.snowball_profiles.count_documents(
            {'season_id': season_id}), 1)
        self.assertEqual(await self.db.owner_panel_confirmations.count_documents(
            {'stage': 'done'}), 1)
        self.assertIn('удалены', self.message.answer.await_args.args[0])

    async def test_chats_screen_lists_flags_and_toggle_flips_every_chat(self):
        await self.db.messages.insert_many([{'chat_id': -1001}, {'chat_id': -1003}])
        await self.db.settings.insert_one(
            {'setting': 'feature_panel', 'chat_id': -1002,
             'features': {'snowball': True, 'daily_reports': True}})
        args = await self.click('snowball_owner:chats')
        text, markup = args.args[0], args.kwargs['reply_markup']
        self.assertIn('Включено: 1 из 3', text)
        self.assertNotIn('https://t.me/c/', text)  # ссылки убраны — не понапихано
        # Каждая беседа — своя кнопка-тумблер: ✅/❌ = состояние, тап = переключить.
        row_buttons = [b for row in markup.inline_keyboard for b in row]
        by_cb = {b.callback_data: b.text for b in row_buttons}
        self.assertEqual(by_cb.get('snowball_owner:chat:-1001'), '❌ Чат -1001')
        self.assertEqual(by_cb.get('snowball_owner:chat:-1002'), '✅ Чат -1002')
        self.assertEqual(by_cb.get('snowball_owner:chat:-1003'), '❌ Чат -1003')
        cbs = callbacks(markup)
        self.assertIn('snowball_owner:chat_on', cbs)
        self.assertIn('snowball_owner:chat_off', cbs)
        # Порядок экрана: тумблеры бесед → глобальные → автоочистка → навигация.
        order = [b.callback_data for b in row_buttons]
        self.assertLess(order.index('snowball_owner:chat:-1001'),
                        order.index('snowball_owner:chat_on'))
        self.assertLess(order.index('snowball_owner:chat_off'),
                        order.index('snowball_owner:clean'))
        self.assertLess(order.index('snowball_owner:clean'),
                        order.index('snowball_owner:home'))

        fake = SimpleNamespace(db=self.db, settings=self.db.settings)
        changed_on = await sop.run_chat_toggle(fake, True)
        self.assertEqual(changed_on, 2)  # -1002 уже включён — не переписывается
        for chat_id in (-1001, -1002, -1003):
            doc = await self.db.settings.find_one({'setting': 'feature_panel',
                                                   'chat_id': chat_id})
            self.assertTrue(doc['features']['snowball'], chat_id)
        kept = await self.db.settings.find_one({'chat_id': -1002})
        self.assertTrue(kept['features']['daily_reports'])  # чужие фичи не трогаем

        changed_off = await sop.run_chat_toggle(fake, False)
        self.assertEqual(changed_off, 3)
        for chat_id in (-1001, -1002, -1003):
            doc = await self.db.settings.find_one({'setting': 'feature_panel',
                                                   'chat_id': chat_id})
            self.assertFalse(doc['features']['snowball'], chat_id)

    async def test_chat_toggle_goes_through_owner_tools_confirmation(self):
        await self.db.messages.insert_one({'chat_id': -1001})
        self.callback.data = 'snowball_owner:chat_on'
        await sop.control_action(self.callback, self.state)
        conf = await self.db.owner_panel_confirmations.find_one(
            {'action': 'snowball_chat_on'})
        self.assertIsNotNone(conf)
        self.assertIn('Включить', self.message.answer.await_args.args[0])
        self.message.answer.reset_mock()
        self.callback.data = 'owner_tools:run:' + conf['_id']
        await tools.action(self.callback, self.state, None)
        doc = await self.db.settings.find_one({'setting': 'feature_panel',
                                               'chat_id': -1001})
        self.assertTrue(doc['features']['snowball'])
        self.assertIn('переключено', self.message.answer.await_args.args[0])

    async def test_per_chat_toggle_flips_only_that_chat(self):
        await self.db.messages.insert_many([{'chat_id': -1001}, {'chat_id': -1003}])
        await self.db.settings.insert_one(
            {'setting': 'feature_panel', 'chat_id': -1002,
             'features': {'snowball': True, 'daily_reports': True}})
        # Тап по выключенной беседе → подтверждение snowball_chat_one.
        self.callback.data = 'snowball_owner:chat:-1001'
        await sop.control_action(self.callback, self.state)
        conf = await self.db.owner_panel_confirmations.find_one(
            {'action': 'snowball_chat_one'})
        self.assertIsNotNone(conf)
        self.assertEqual(conf['data']['chat_id'], -1001)
        self.assertTrue(conf['data']['enabled'])
        self.assertIn('Включить', self.message.answer.await_args.args[0])

        # Запуск: переключается только -1001, чужие фичи и беседы целы.
        self.message.answer.reset_mock()
        self.callback.data = 'owner_tools:run:' + conf['_id']
        await tools.action(self.callback, self.state, None)
        doc = await self.db.settings.find_one({'setting': 'feature_panel',
                                               'chat_id': -1001})
        self.assertTrue(doc['features']['snowball'])
        other = await self.db.settings.find_one({'setting': 'feature_panel',
                                                 'chat_id': -1002})
        self.assertTrue(other['features']['daily_reports'])
        untouched = await self.db.settings.find_one(
            {'setting': 'feature_panel', 'chat_id': -1003})
        self.assertFalse((untouched or {}).get('features', {}).get('snowball',
                                                                   False))
        self.assertIn('переключено', self.message.answer.await_args.args[0])

        # Тап по включённой беседе → выключение; неизвестный id — отказ.
        self.callback.data = 'snowball_owner:chat:-1002'
        await sop.control_action(self.callback, self.state)
        conf2 = await self.db.owner_panel_confirmations.find_one(
            {'action': 'snowball_chat_one', 'stage': 'ready'})
        self.assertFalse(conf2['data']['enabled'])
        self.assertIn('Выключить', self.message.answer.await_args.args[0])

        self.callback.answer.reset_mock()
        self.callback.data = 'snowball_owner:chat:999999'
        await sop.control_action(self.callback, self.state)
        self.assertIn('Неизвестная беседа',
                      self.callback.answer.await_args.args[0])
        self.assertTrue(self.callback.answer.await_args.kwargs['show_alert'])

    async def test_chats_toggle_without_known_chats_alerts(self):
        self.callback.data = 'snowball_owner:chat_on'
        await sop.control_action(self.callback, self.state)
        self.message.answer.assert_not_awaited()
        self.assertIn('Нет известных бесед',
                      self.callback.answer.await_args.args[0])
        self.assertTrue(self.callback.answer.await_args.kwargs['show_alert'])

    # ---- громкий режим ответов (тумблер в главном экране «Снежков») ------

    async def test_loud_mode_toggle_flips_setting_without_confirmation(self):
        args = await self.click('snowball_owner:home')
        labels = [b.text for row in args.kwargs['reply_markup'].inline_keyboard for b in row]
        self.assertIn('🔇 Режим ответов: тихий (имена)', labels)

        await self.click('snowball_owner:loud')
        doc = await self.db.settings.find_one({'setting': 'snowball_loud_mode'})
        self.assertTrue(doc['enabled'])
        self.assertIn('громкий (@username)', self.callback.answer.await_args.args[0])
        markup = self.message.edit_text.await_args.kwargs['reply_markup']
        labels = [b.text for row in markup.inline_keyboard for b in row]
        self.assertIn('📢 Режим ответов: громкий (@username)', labels)

        status = await self.click('snowball_owner:status')
        self.assertIn('Режим ответов в чатах: громкий (@username)', status.args[0])

        await self.click('snowball_owner:loud')
        doc = await self.db.settings.find_one({'setting': 'snowball_loud_mode'})
        self.assertFalse(doc['enabled'])
        self.assertIn('тихий (имена)', self.callback.answer.await_args.args[0])

    # ---- автоочистка ответов (настройка интервала из пульта) -------------

    async def test_chats_screen_shows_auto_clean_button(self):
        args = await self.click('snowball_owner:chats')
        markup = args.kwargs['reply_markup']
        # Бесед нет → первый экран: сразу кнопка автоочистки.
        first = markup.inline_keyboard[0][0]
        self.assertEqual(first.callback_data, 'snowball_owner:clean')
        self.assertEqual(first.text, '⏱ Автоочистка: раз в 1 ч')

    async def test_status_shows_auto_clean_interval(self):
        args = await self.click('snowball_owner:status')
        self.assertIn('Автоочистка (ответы и команды) в чатах: раз в 1 ч', args.args[0])
        self.assertIn('Режим ответов в чатах: тихий (имена)', args.args[0])

    async def test_clean_interval_button_asks_for_interval(self):
        self.callback.data = 'snowball_owner:clean'
        await sop.control_action(self.callback, self.state)
        self.assertEqual(self.state.update_data.await_args.kwargs['action'],
                         'snowball_clean_interval')
        prompt = self.message.answer.await_args.args[0]
        self.assertIn('30м', prompt)
        self.assertIn('1ч30м', prompt)
        self.assertIn('подтверждение не нужно', prompt)

    async def test_interval_input_saves_directly_without_confirmation(self):
        self.callback.data = 'snowball_owner:clean'
        await sop.control_action(self.callback, self.state)
        # «2» часа → 120 минут; настройка обратима — сразу без подтверждения.
        self.message.from_user = SimpleNamespace(id=sop.ADMIN_ID)
        self.message.text = '2'
        self.state.get_data.return_value = {'action': 'snowball_clean_interval'}
        await tools.receive_input(self.message, self.state)
        doc = await self.db.settings.find_one({'setting': 'snowball_auto_clean'})
        self.assertEqual(doc['minutes'], 120)
        self.assertIn('раз в 2 ч', self.message.answer.await_args.args[0])
        self.state.clear.assert_awaited()

        # «30м» — минуты, тоже без подтверждения.
        self.message.text = '30м'
        await tools.receive_input(self.message, self.state)
        doc = await self.db.settings.find_one({'setting': 'snowball_auto_clean'})
        self.assertEqual(doc['minutes'], 30)
        self.assertIn('раз в 30 мин', self.message.answer.await_args.args[0])

        # «0» — выключить.
        self.message.text = '0'
        self.state.get_data.return_value = {'action': 'snowball_clean_interval'}
        await tools.receive_input(self.message, self.state)
        doc = await self.db.settings.find_one({'setting': 'snowball_auto_clean'})
        self.assertEqual(doc['minutes'], 0)
        self.assertIn('выключена', self.message.answer.await_args.args[0])

    async def test_interval_input_rejects_garbage_and_keeps_state(self):
        self.state.get_data.return_value = {'action': 'snowball_clean_interval'}
        self.message.from_user = SimpleNamespace(id=sop.ADMIN_ID)
        self.message.text = 'час'
        await tools.receive_input(self.message, self.state)
        answer = self.message.answer.await_args.args[0]
        self.assertIn('целое число часов', answer)
        self.state.clear.assert_not_awaited()  # владелец может исправить ввод
        self.assertEqual(
            await self.db.settings.count_documents(
                {'setting': 'snowball_auto_clean'}), 0)

    async def test_web_screen_offers_the_built_page(self):
        args = await self.click('snowball_owner:web')
        text, markup = args.args[0], args.kwargs['reply_markup']
        self.assertIn('snowball.html', text)
        self.assertIn('Сборка', text)
        app_button = markup.inline_keyboard[0][0]
        self.assertIsNotNone(app_button.web_app)
        self.assertTrue(app_button.web_app.url.startswith('https://'))

    async def test_grant_prompts_input_and_runs_through_confirmation(self):
        with patch.object(sop, 'season_id_for', lambda ts: 2026):
            await self.db.snowball_profiles.insert_one(
                {'tg_id': 42, 'season_id': 2026, 'username': 'vasya',
                 'display_name': 'Вася', 'energy': 3, 'seasonal_xp': 10, 'revision': 0})
            # Кнопка панели открывает ввод owner_tools (FSM).
            self.callback.data = 'snowball_owner:grant'
            await sop.control_action(self.callback, self.state)
            self.assertEqual(self.state.update_data.await_args.kwargs['action'],
                             'snowball_grant')
            self.assertIn('энергия', self.message.answer.await_args.args[0])

            # Ввод @username → подтверждение с точными данными.
            self.message.from_user = SimpleNamespace(id=sop.ADMIN_ID)
            self.message.text = '@vasya энергия 25'
            self.state.get_data.return_value = {'action': 'snowball_grant'}
            self.message.answer.reset_mock()
            await tools.receive_input(self.message, self.state)
            conf = await self.db.owner_panel_confirmations.find_one(
                {'action': 'snowball_grant'})
            self.assertEqual(conf['data'], {'target_tg_id': 42, 'target_name': 'Вася',
                                            'kind': 'energy', 'amount': 25})
            self.assertIn('Выдать 25', self.message.answer.await_args.args[0])

            # Запуск: $inc энергии и подъём revision (CAS игрока не затрёт).
            self.callback.data = 'owner_tools:run:' + conf['_id']
            await tools.action(self.callback, self.state, None)
            await tools.action(self.callback, self.state, None)  # повтор не выполняется
            profile = await self.db.snowball_profiles.find_one(
                {'tg_id': 42, 'season_id': 2026})
            self.assertEqual(profile['energy'], 28)
            self.assertEqual(profile['revision'], 1)
            self.assertIn('сейчас 28', self.message.answer.await_args.args[0])

            # Опыт по числовому ID.
            self.message.answer.reset_mock()
            self.message.text = '42 опыт 100'
            await tools.receive_input(self.message, self.state)
            conf = await self.db.owner_panel_confirmations.find_one(
                {'action': 'snowball_grant', 'stage': 'ready'})
            self.callback.data = 'owner_tools:run:' + conf['_id']
            await tools.action(self.callback, self.state, None)
            profile = await self.db.snowball_profiles.find_one(
                {'tg_id': 42, 'season_id': 2026})
            self.assertEqual(profile['seasonal_xp'], 110)
            self.assertIn('сейчас 110 XP', self.message.answer.await_args.args[0])

    async def test_grant_rejects_bad_input_and_missing_profile(self):
        self.message.from_user = SimpleNamespace(id=sop.ADMIN_ID)
        self.state.get_data.return_value = {'action': 'snowball_grant'}
        with patch.object(sop, 'season_id_for', lambda ts: 2026):
            cases = (
                ('vasya энергия', 'Формат'),
                ('x энергия 5', 'Цель'),
                ('@vasya сила 5', 'Второе слово'),
                ('@vasya энергия 0', 'Сумма'),
                ('@vasya энергия -5', 'Сумма'),
                ('@nobody энергия 5', 'не найден'),
                ('424242 энергия 5', 'нет профиля'),
            )
            for text, expected in cases:
                with self.subTest(text=text):
                    self.message.answer.reset_mock()
                    self.state.clear.reset_mock()
                    self.message.text = text
                    await tools.receive_input(self.message, self.state)
                    self.assertIn(expected, self.message.answer.await_args.args[0])
                    # Ошибка не закрывает ввод — можно исправить сообщение.
                    self.state.clear.assert_not_awaited()
            # В межсезонье начисление недоступно.
            with patch.object(sop, 'season_id_for', lambda ts: None):
                self.message.answer.reset_mock()
                self.message.text = '@anyone энергия 5'
                await tools.receive_input(self.message, self.state)
            self.assertIn('межсезонье', self.message.answer.await_args.args[0])
        self.assertEqual(
            await self.db.owner_panel_confirmations.count_documents({}), 0)

    async def test_grant_run_reports_when_profile_disappeared(self):
        # Подтверждение создано, но профиль удалён к моменту запуска.
        await tools.new_confirmation(
            self.message, sop.ADMIN_ID, 'snowball_grant', 'проверка',
            target_tg_id=777, target_name='Призрак', kind='energy', amount=5)
        conf = await self.db.owner_panel_confirmations.find_one({})
        self.callback.data = 'owner_tools:run:' + conf['_id']
        with patch.object(sop, 'season_id_for', lambda ts: 2026):
            await tools.action(self.callback, self.state, None)
        self.assertIn('не найден', self.message.answer.await_args.args[0])
        self.assertEqual(
            await self.db.owner_panel_confirmations.count_documents({'stage': 'done'}), 1)

    async def test_foreign_users_and_unknown_buttons_are_rejected(self):
        self.callback.from_user = SimpleNamespace(id=sop.ADMIN_ID + 1)
        self.callback.data = 'snowball_owner:status'
        await sop.control_action(self.callback, self.state)
        self.message.edit_text.assert_not_awaited()
        self.assertIn('владельцу', self.callback.answer.await_args.args[0])

        self.callback.from_user = SimpleNamespace(id=sop.ADMIN_ID)
        self.message.chat.type = 'group'
        await sop.control_action(self.callback, self.state)
        self.message.edit_text.assert_not_awaited()
        self.message.chat.type = 'private'

        self.callback.answer.reset_mock()
        self.callback.data = 'snowball_owner:zzz'
        await sop.control_action(self.callback, self.state)
        self.message.edit_text.assert_not_awaited()
        self.assertEqual(self.callback.answer.await_args.args[0], 'Неизвестная кнопка.')

    async def test_snowball_command_is_listed_in_the_panel_help(self):
        listed = {command for _, entries in panel.COMMAND_GROUPS
                  for command, _ in entries}
        self.assertIn('/snowball', listed)


if __name__ == '__main__':
    unittest.main()
