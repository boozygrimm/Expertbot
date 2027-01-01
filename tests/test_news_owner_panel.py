import os
import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

os.environ.setdefault('MONGO_URI', 'mongodb://localhost:27017')
os.environ.setdefault('TELEGRAM_TOKEN', '123456:TESTTOKEN')
from tests._testmongo import AVAILABLE, make_test_client, make_test_db
from handlers import admin_panel, news_owner_panel as panel, news_owner_drafts, owner_control_panel
from news_prototype import owner_daily, owner_discovery, owner_trial


class PanelTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.db = make_test_db()
        self.db_patch = patch.object(panel, 'db', SimpleNamespace(db=self.db))
        self.db_patch.start()
        self.addCleanup(self.db_patch.stop)
        control_db = patch.object(owner_control_panel, 'db', SimpleNamespace(db=self.db, settings=self.db.settings))
        control_db.start()
        self.addCleanup(control_db.stop)
        self.env = patch.dict(os.environ, {'NEWS_OWNER_DAILY_ENABLED':'0', 'NEWS_OWNER_TRIAL_ENABLED':'0',
                                           'NEWS_OWNER_DRAFT_ENABLED':'0'}, clear=False)
        self.env.start()
        self.addCleanup(self.env.stop)
        self.owner = SimpleNamespace(id=panel.ADMIN_ID)
        self.message = SimpleNamespace(chat=SimpleNamespace(type='private', id=panel.ADMIN_ID), message_id=123,
                                       edit_text=AsyncMock(), answer=AsyncMock(), delete=AsyncMock())
        self.callback = SimpleNamespace(from_user=self.owner, message=self.message, data='', answer=AsyncMock())

    async def action(self, data):
        self.callback.data = data
        await panel.news_panel_action(self.callback)

    async def test_panel_entry_for_owner_and_old_group_behavior(self):
        state = SimpleNamespace(clear=AsyncMock())
        private = SimpleNamespace(chat=SimpleNamespace(type='private'), from_user=self.owner, answer=AsyncMock())
        await admin_panel.open_feature_panel(private, None, state)
        self.assertIn('Пульт владельца', private.answer.await_args.args[0])
        buttons = private.answer.await_args.kwargs['reply_markup'].inline_keyboard
        self.assertEqual(buttons[0][0].text, '📰 Новости')
        private.from_user = SimpleNamespace(id=panel.ADMIN_ID+1)
        private.reply = AsyncMock()
        await admin_panel.open_feature_panel(private, None, state)
        private.reply.assert_awaited_once()
        group = SimpleNamespace(chat=SimpleNamespace(type='group', id=-42), from_user=self.owner,
                                delete=AsyncMock(), reply=AsyncMock())
        with patch.object(admin_panel, 'is_chat_admin', AsyncMock(return_value=True)), \
             patch.object(admin_panel, 'render_feature_panel', AsyncMock()) as render:
            await admin_panel.open_feature_panel(group, None, state)
            render.assert_awaited_once_with(group)

    async def test_toggle_persists_without_env_and_rejects_unauthorized(self):
        import app_setup
        with patch.object(app_setup, 'collect_owner_daily_news', AsyncMock()) as poll:
            await self.action('news_panel:on')
            self.assertTrue(await owner_daily.enabled(self.db))
            poll.assert_awaited_once()
            await self.action('news_panel:off')
            self.assertFalse(await owner_daily.enabled(self.db))
            with patch.dict(os.environ, {'NEWS_OWNER_DAILY_ENABLED':'1'}):
                self.assertFalse(await owner_daily.enabled(self.db))
            self.callback.from_user = SimpleNamespace(id=panel.ADMIN_ID+1)
            await self.action('news_panel:on')
            self.assertFalse(await owner_daily.enabled(self.db))
            self.callback.from_user = self.owner
            self.message.chat.type = 'group'
            await self.action('news_panel:on')
            self.assertFalse(await owner_daily.enabled(self.db))
            poll.assert_awaited_once()

    async def test_open_panel_preserves_all_existing_modes_when_legacy_flags_are_removed(self):
        flags = {'NEWS_OWNER_DAILY_ENABLED': '1', 'NEWS_OWNER_TRIAL_ENABLED': '1',
                 'NEWS_OWNER_DRAFT_ENABLED': '1', **{name:'0' for name in owner_trial.OTHER_FLAGS}}
        with patch.dict(os.environ, flags):
            await panel.panel_content()
        with patch.dict(os.environ, {'NEWS_OWNER_DAILY_ENABLED':'0', 'NEWS_OWNER_TRIAL_ENABLED':'0',
                                     'NEWS_OWNER_DRAFT_ENABLED':'0', **{name:'0' for name in owner_trial.OTHER_FLAGS}}):
            self.assertTrue(await owner_daily.enabled(self.db))
            self.assertTrue(await owner_trial.runtime_enabled(self.db))
            self.assertTrue(await owner_trial.drafts_enabled(self.db))
            await self.action('news_panel:modeoff')
            self.assertFalse(await owner_trial.drafts_enabled(self.db))
            self.assertFalse(await owner_trial.runtime_enabled(self.db))
            self.assertTrue(await owner_daily.enabled(self.db))
            await self.action('news_panel:modeon')
            self.assertTrue(await owner_trial.drafts_enabled(self.db))
            with patch.dict(os.environ, {'NEWS_COLLECTION_ENABLED':'1'}):
                self.assertFalse(await owner_trial.drafts_enabled(self.db))
                await self.action('news_panel:modeon')
                self.assertIn('Другой новостной режим', self.callback.answer.await_args.args[0])
            self.assertTrue(await owner_trial.drafts_enabled(self.db))

    async def test_pagination_selection_and_explicit_confirmation_are_idempotent(self):
        now = datetime.now(timezone.utc)
        items = [{'source': 'OpenAI', 'title': f'News {i}', 'url': f'https://openai.com/news/{i}',
                  'published_at': (now - timedelta(minutes=i+1)).isoformat()} for i in range(52)]
        await owner_daily.poll(self.db, now=now, fetch=AsyncMock(return_value=(items, [])))
        with patch.object(owner_discovery, 'translate_titles', AsyncMock(return_value=None)) as translate, \
             patch.object(owner_trial, 'drafts_enabled', AsyncMock(return_value=True)), \
             patch.object(news_owner_drafts, 'prepare_urls', AsyncMock()) as prepare:
            await self.action('news_panel:list')
            session = await self.db.news_owner_panel_sessions.find_one({})
            token = session['_id']
            self.assertEqual(len(session['items']), 52)
            self.assertIn('страница 1/13', self.message.edit_text.await_args.args[0])
            await self.action(f'news_panel:sel:{token}:1')
            self.assertEqual(translate.await_count, 1)  # cached page translation
            await self.action(f'news_panel:page:{token}:12')
            self.assertIn('страница 13/13', self.message.edit_text.await_args.args[0])
            await self.action(f'news_panel:sel:{token}:52')
            session = await self.db.news_owner_panel_sessions.find_one({'_id': token})
            self.assertEqual(session['selected'], [1, 52])
            prepare.assert_not_awaited()
            self.message.answer.return_value = SimpleNamespace(message_id=124)
            await self.action(f'news_panel:prepare:{token}')
            prepare.assert_not_awaited()
            self.assertIn('Подготовить 2 сценария?', self.message.answer.await_args.args[0])
            confirm = SimpleNamespace(chat=self.message.chat, message_id=124, edit_text=AsyncMock(), answer=AsyncMock())
            self.callback.message = confirm
            await self.action(f'news_panel:confirm:{token}')
            prepare.assert_awaited_once()
            args = prepare.await_args.args
            self.assertEqual(args[0].message_id, 124)
            self.assertEqual(args[0].from_user.id, panel.ADMIN_ID)
            self.assertEqual(args[1], [items[0]['url'], items[-1]['url']])
            await self.action(f'news_panel:confirm:{token}')
            prepare.assert_awaited_once()

    async def test_max_four_selection_and_no_prepare_when_video_mode_off(self):
        now = datetime.now(timezone.utc)
        items = [{'source':'OpenAI', 'title':str(i), 'url':f'https://openai.com/{i}',
                  'published_at':(now-timedelta(minutes=i+1)).isoformat()} for i in range(5)]
        await owner_daily.poll(self.db, now=now, fetch=AsyncMock(return_value=(items, [])))
        with patch.object(owner_discovery, 'translate_titles', AsyncMock(return_value=None)), \
             patch.object(news_owner_drafts, 'prepare_urls', AsyncMock()) as prepare:
            await self.action('news_panel:list')
            token = (await self.db.news_owner_panel_sessions.find_one({}))['_id']
            for i in range(1, 6):
                await self.action(f'news_panel:sel:{token}:{i}')
            self.assertEqual((await self.db.news_owner_panel_sessions.find_one({'_id':token}))['selected'], [1,2,3,4])
            await self.action(f'news_panel:prepare:{token}')
            self.assertIn('выключена', self.callback.answer.await_args.args[0])
            prepare.assert_not_awaited()

    async def test_owner_queue_respects_persistent_mode_and_ordinary_queue(self):
        import main
        from news_prototype import news_queue, news_worker_client
        queue = object()
        flags = {name: '0' for name in owner_trial.OTHER_FLAGS}
        with patch.dict(os.environ, {**flags, 'NEWS_OWNER_TRIAL_ENABLED':'0'}), \
             patch.object(main, 'db', SimpleNamespace(db=self.db)), \
             patch.object(news_worker_client, 'NewsWorkerClient', return_value=object()), \
             patch.object(owner_trial, 'dispatch_once', AsyncMock()) as dispatch, \
             patch.object(news_queue, 'run_idle_once', AsyncMock()) as ordinary:
            await main.run_news_idle(queue)
            dispatch.assert_not_awaited()
            ordinary.assert_not_awaited()
            await owner_trial.set_owner_mode(self.db, True)
            await main.run_news_idle(queue)
            dispatch.assert_awaited_once()
            with patch.dict(os.environ, {'NEWS_RENDER_QUEUE_ENABLED': '1'}):
                await main.run_news_idle(queue)
                dispatch.assert_awaited_once()
                ordinary.assert_awaited_once()
            await owner_trial.set_owner_mode(self.db, False)
            await main.run_news_idle(queue)
            dispatch.assert_awaited_once()

    async def test_four_long_items_fit_telegram_limit(self):
        session = {'_id':'0123456789abcdef', 'items':[
            {'title':'📰'*180, 'source':'OpenAI', 'url':'https://example.com/'+'a'*470+str(i),
             'published_at':datetime.now(timezone.utc).isoformat()} for i in range(4)],
            'selected':[], 'translations': {'0': ['📰'*180]*4}}
        text, markup = await panel.page_content(session, 0)
        self.assertLessEqual(len(text.encode('utf-16-le'))//2, 4096)
        for row in markup.inline_keyboard:
            for button in row:
                if button.callback_data is not None:
                    self.assertLessEqual(len(button.callback_data.encode()), 64)

if __name__ == '__main__': unittest.main()


class NewsSectionsTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.db = make_test_db()
        p = patch.object(panel, 'db', SimpleNamespace(db=self.db))
        p.start(); self.addCleanup(p.stop)
        self.message = SimpleNamespace(chat=SimpleNamespace(type='private', id=panel.ADMIN_ID), message_id=44,
                                       edit_text=AsyncMock(), answer=AsyncMock(), delete=AsyncMock())
        self.callback = SimpleNamespace(from_user=SimpleNamespace(id=panel.ADMIN_ID), message=self.message,
                                        data='', answer=AsyncMock())
        self.state = SimpleNamespace(clear=AsyncMock())

    async def test_sections_reach_every_original_action_without_starting_work(self):
        from news_prototype import general_queue
        def buttons(markup):
            return {b.callback_data for row in markup.inline_keyboard for b in row if b.callback_data}
        with patch.object(owner_trial, 'drafts_enabled', AsyncMock(return_value=False)), \
             patch.object(owner_daily, 'enabled', AsyncMock(return_value=False)), \
             patch.object(owner_discovery, 'collect', AsyncMock()) as collect, \
             patch.object(general_queue, 'poll', AsyncMock()) as poll:
            expected = {
                'collection': {'news_panel:list', 'news_panel:discover', 'news_panel:on'},
                'scripts': {'news_panel:drafts', 'owner_tools:prepare', 'owner_tools:trial'},
                'editions': {'nb:daily', 'nb:choose', 'nb:list', 'newsact:choose', 'news_panel:programs'},
                'settings': {'news_panel:modeon', 'owner_tools:trial_status', 'legacynews:home'},
            }
            for section, actions in expected.items():
                self.callback.data = 'news_panel:' + section
                await panel.news_panel_action(self.callback, self.state)
                markup = self.message.edit_text.await_args.kwargs['reply_markup']
                self.assertEqual(buttons(markup), actions | {'news_panel:production', 'owner_panel:close',
                                                             'news_panel:' + section})
            collect.assert_not_awaited(); poll.assert_not_awaited()
            self.assertEqual(await self.db.news_owner_drafts.count_documents({}), 0)
            self.assertGreaterEqual(self.state.clear.await_count, 4)
        self.callback.from_user.id += 1
        self.message.edit_text.reset_mock()
        self.callback.data = 'news_panel:settings'
        await panel.news_panel_action(self.callback, self.state)
        self.message.edit_text.assert_not_awaited()
        self.assertIn('только владельцу', self.callback.answer.await_args.args[0])

    async def test_diagnostics_only_owner_and_explicit_file(self):
        self.message.answer_document = AsyncMock()
        report = dict(started='2026-01-01T06:00:00+07:00', result='no_verified_stories',
                      usage={'groq/batch': dict(tokens=0, known=0, calls=1)})
        with patch('news_prototype.editorial_worker.panel_diagnostics', AsyncMock(return_value=report)) as read:
            self.callback.data = 'news_panel:diagnostics'
            await panel.news_panel_action(self.callback, self.state)
            self.assertIn('нет данных', self.message.edit_text.await_args.args[0])
            self.message.answer_document.assert_not_awaited()
            self.callback.data += ':file'
            await panel.news_panel_action(self.callback, self.state)
            self.message.answer_document.assert_awaited_once()
            self.callback.from_user.id += 1
            await panel.news_panel_action(self.callback, self.state)
            self.assertEqual(read.await_count, 2)

    async def test_scout_page_and_toggle(self):
        from news_prototype.editorial_channel import DEFAULTS
        with patch('news_prototype.editorial_worker.panel_paper', AsyncMock(return_value=DEFAULTS)) as remote:
            self.callback.data = 'news_panel:paper:scout'
            await panel.news_panel_action(self.callback, self.state)
            self.assertIn('Разведка', self.message.edit_text.await_args.args[0])
            self.callback.data = 'news_panel:paper:LocalLLaMA:0'
            await panel.news_panel_action(self.callback, self.state)
            remote.assert_awaited_with('LocalLLaMA', '0')
            self.callback.data = 'news_panel:paper:comments:55'
            await panel.news_panel_action(self.callback, self.state)
            self.assertEqual(remote.await_count, 2)

    async def test_paper_owner_only(self):
        from news_prototype.editorial_channel import DEFAULTS
        with patch('news_prototype.editorial_worker.panel_paper', AsyncMock(return_value=DEFAULTS)) as remote:
            self.callback.data = 'news_panel:paper:jitter:10'
            await panel.news_panel_action(self.callback, self.state)
            remote.assert_awaited_once_with('jitter', '10')
            self.assertIn('50–70', self.message.edit_text.await_args.args[0])
            self.callback.from_user.id += 1
            await panel.news_panel_action(self.callback, self.state)
            self.assertEqual(remote.await_count, 1)

    async def test_tone_requires_owner_and_confirmation(self):
        with patch('news_prototype.editorial_worker.panel_tone', AsyncMock(return_value='3')) as remote:
            self.callback.data = 'news_panel:tone:3'
            await panel.news_panel_action(self.callback, self.state)
            remote.assert_awaited_once_with('3')
            self.assertIn('Выбрано: Сатира', self.message.edit_text.await_args.args[0])
            remote.side_effect = TimeoutError()
            await panel.news_panel_action(self.callback, self.state)
            self.assertIn('Нет связи', self.message.edit_text.await_args.args[0])
            self.callback.from_user.id += 1
            await panel.news_panel_action(self.callback, self.state)
            self.assertEqual(remote.await_count, 2)

    async def test_news_home_distinguishes_the_two_collections(self):
        text, markup = await panel.panel_content()
        buttons = {b.callback_data for row in markup.inline_keyboard for b in row if b.callback_data}
        self.assertNotIn('gnews:home', buttons)
        self.assertIn('news_panel:production', buttons)
        _, submenu = await panel.production_content()
        sub = {b.callback_data for row in submenu.inline_keyboard for b in row}
        self.assertTrue({'gnews:home', 'news_panel:collection', 'news_panel:scripts', 'news_panel:home'} <= sub)
        self.assertIn('news_panel:delivery', buttons)
        self.assertIn('Алкула пера', text)
        self.assertLessEqual(len(markup.inline_keyboard), 5)


class NewsStatusDisplayTests(unittest.IsolatedAsyncioTestCase):
    async def test_collection_diagnostics_are_kept_in_their_section(self):
        db = make_test_db()
        now = datetime.now(timezone.utc)
        await db.news_owner_daily_state.insert_one({'_id': 'last_poll', 'at': now, 'failed': ['telegram']})
        await db.news_owner_daily_items.insert_one({'_id': 'item', 'published_at': now.isoformat()})
        await db.news_owner_daily_deliveries.insert_one({'owner_id': panel.ADMIN_ID, 'day': '2026-01-02', 'stage': 'uncertain'})
        with patch.object(panel, 'db', SimpleNamespace(db=db)), \
             patch.object(owner_daily, 'enabled', AsyncMock(return_value=True)):
            text, markup = await panel.section_content('collection')
        self.assertIn('Собрано за сутки · 1', text)
        self.assertIn('Недоступны при проверке · telegram', text)
        self.assertIn('Последняя проверка', text)
        self.assertIn('отправка не подтверждена', text)
        self.assertIn('03:00 МСК', text)
        self.assertIn('news_panel:off', {b.callback_data for row in markup.inline_keyboard for b in row})


class StudioSettingsTests(unittest.IsolatedAsyncioTestCase):
    async def test_pending_is_not_displayed_as_applied(self):
        from news_prototype import paper_settings, editorial_channel
        database = make_test_db()
        message = SimpleNamespace(edit_text=AsyncMock())
        values = editorial_channel.DEFAULTS | {'tone':'1'}
        await paper_settings.observe(database.paper_shadow,dict(values=values),10)
        with patch.object(panel,'db',SimpleNamespace(db=database)):
            await panel.render_paper(message,['spacing','45'])
            self.assertIn('⏳',message.edit_text.await_args.args[0])
            self.assertIn('50–70',message.edit_text.await_args.args[0])
            await paper_settings.observe(database.paper_shadow,dict(values=values|{'spacing':45}),11)
            await panel.render_paper(message,[])
            self.assertNotIn('⏳',message.edit_text.await_args.args[0])
            self.assertIn('35–55',message.edit_text.await_args.args[0])

    async def test_stock_confirmation_owner_only(self):
        from news_prototype.paper_shadow import KEY
        c = self.db.paper_shadow
        item = dict(channel=-1001234567890, message=42, state='ready', due=100, expires=300)
        await c.insert_one(dict(_id=KEY, rev=1, batch=True, storage=item['channel'], items=[item]))
        self.callback.data = 'news_panel:delivery:stock:ask:1001234567890:42'
        await panel.news_panel_action(self.callback, self.state)
        buttons = self.message.edit_text.await_args.kwargs['reply_markup'].inline_keyboard[0]
        self.assertEqual(buttons[0].url,'https://t.me/c/1234567890/42')
        self.callback.data = buttons[1].callback_data
        self.callback.from_user.id += 1
        await panel.news_panel_action(self.callback, self.state)
        self.assertEqual((await c.find_one())['items'][0]['state'],'ready')
        self.callback.from_user.id = panel.ADMIN_ID
        await panel.news_panel_action(self.callback, self.state)
        self.assertEqual((await c.find_one())['items'][0]['state'],'withdrawn')

    async def test_delivery_renders_blocking_states_and_actual_guard(self):
        item = dict(state='ready', due=100, expires=300)
        doc = dict(batch=True, items=[item], next_slot=200)
        self.assertIn('07:03', panel.stock_lines(doc, 101))
        self.assertIn('Ожидает отправки', panel.stock_lines(doc, 201))
        self.assertIn('не успеет', panel.stock_lines(doc | {'next_slot':300}, 101))
        for blocked in (doc | {'paused':True}, doc | {'items':[item,dict(state='unknown')]}):
            for detail in (True, False):
                self.assertNotIn('Следующий пост', panel.stock_lines(blocked, 101, detail))
        self.assertIn('Нет данных', panel.stock_lines({}, 101))

    async def test_courier_brief_is_not_a_direct_report(self):
        from news_prototype import paper_settings, editorial_channel
        database = make_test_db()
        message = SimpleNamespace(edit_text=AsyncMock(), answer_document=AsyncMock())
        report = dict(started='2026-01-01T06:00:00+07:00',result='no_candidates')
        await paper_settings.observe(database.paper_shadow, dict(
            values=editorial_channel.DEFAULTS | {'tone':'1'}, report=report), 100)
        with patch.object(panel,'db',SimpleNamespace(db=database)), patch(
                'news_prototype.editorial_worker.panel_diagnostics', AsyncMock()) as direct:
            await panel.render_diagnostics(message, False)
            self.assertIn('Краткая сводка', message.edit_text.await_args.args[0])
            message.answer_document.assert_not_awaited()
            await panel.render_diagnostics(message, True)
            self.assertEqual(message.answer_document.await_args.args[0].filename, 'news-brief.json')
            direct.assert_not_awaited()

    async def test_conflict_explains_block_and_preserves_saved_mode(self):
        database = make_test_db()
        flags = {key:'0' for key in owner_trial.OTHER_FLAGS}
        with patch.object(panel,'db',SimpleNamespace(db=database)), patch.dict(os.environ, flags):
            await owner_trial.set_owner_mode(database, True)
            for name, label in owner_trial.LEGACY_MODES.items():
                with patch.dict(os.environ, {name:'1'}):
                    text, markup = await panel.section_content('settings')
                    self.assertIn('заблокирован', text)
                    self.assertIn(label, text)
                    self.assertFalse(any(b.callback_data.startswith('news_panel:mode')
                                         for row in markup.inline_keyboard for b in row))
                    self.assertFalse(await owner_trial.runtime_enabled(database))
            self.assertTrue(await owner_trial.drafts_enabled(database))

    async def test_missing_worker_address_does_not_probe(self):
        with patch.dict(os.environ, {'BENDER_WORKER_URL':'', 'BENDER_WORKER_KEY':'test'}), patch(
                'news_prototype.news_worker_client.NewsWorkerClient.media_capabilities', AsyncMock()) as probe:
            text, _ = await owner_control_panel.worker_content()
            self.assertIn('не настроен', text)
            probe.assert_not_awaited()
