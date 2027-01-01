import os
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, MagicMock, patch

os.environ.setdefault('MONGO_URI', 'mongodb://localhost:27017')
os.environ.setdefault('TELEGRAM_TOKEN', '123456:TESTTOKEN')

import ai_logic
from ai_summaries import SummaryUnavailable, split_text_into_chunks
from handlers import admin_cron


class VestReliability(unittest.IsolatedAsyncioTestCase):
    def test_chunks(self):
        text = 'абвгд\n' + 'д' * 31 + '\nживой чат'
        chunks = split_text_into_chunks(text, 5)
        self.assertTrue(all(c.strip() and len(c) <= 5 for c in chunks))
        self.assertEqual(''.join(chunks), text)
        self.assertEqual(split_text_into_chunks('x'*22000), ['x'*22000])

    async def test_window_and_incomplete_summary(self):
        now = datetime(2026, 12, 25, 12, tzinfo=timezone(timedelta(hours=3)))
        utc = now.astimezone(timezone.utc).replace(tzinfo=None)
        rows = [{'createdAt':utc, 'text':'сейчас'} for _ in range(13)] + [
            {'createdAt':utc-timedelta(hours=24), 'text':'старое'},
            {'createdAt':now+timedelta(seconds=1), 'text':'будущее'},
            {'createdAt':utc-timedelta(hours=23, minutes=59), 'text':'вчера'},
            {'createdAt':(now-timedelta(hours=1)).isoformat(), 'text':'час назад'}]
        db = MagicMock()
        db.messages.find.return_value.sort.return_value.limit.return_value.to_list = AsyncMock(return_value=rows)
        with patch('database.db', db), patch.object(ai_logic, 'get_msk_now', return_value=now), \
                patch.object(ai_logic, 'is_gemini_alive', return_value=False), \
                patch.object(ai_logic, 'collect_chunk_summaries', AsyncMock(return_value=['сводка'])) as collect, \
                patch.object(ai_logic, 'try_openrouter', AsyncMock(return_value=('готово', 200))) as final:
            self.assertEqual(await ai_logic.get_daily_summary(-123), 'готово')
            db.messages.find.assert_called_once_with({'chat_id': -123})
            text = collect.await_args.args[0][0]
            self.assertLess(text.index('вчера'), text.index('час назад'))
            self.assertLess(text.index('час назад'), text.index('сейчас'))
            self.assertNotIn('старое', text)
            self.assertNotIn('будущее', text)
            rows[0]['text'] = 'я'*23000
            with self.assertRaises(SummaryUnavailable):
                await ai_logic.get_daily_summary(-123)
            final.assert_awaited_once()

    async def test_error_body_is_not_a_summary(self):
        with patch.object(ai_logic, 'GEMINI_KEYS', ['test']), patch.object(ai_logic, 'fire_gemini_key'), \
                patch.object(ai_logic, 'is_gemini_alive', return_value=True), patch('asyncio.sleep', AsyncMock()), \
                patch.object(ai_logic, 'make_rest_request', AsyncMock(return_value=('error', 503))), \
                patch.object(ai_logic, 'try_openrouter', AsyncMock(return_value=('резерв', 200))):
            self.assertEqual(await ai_logic.summarize_chunk_via_fallback('лог'), 'резерв')

    async def test_no_pin_on_failure(self):
        bot = AsyncMock()
        with patch.object(admin_cron, 'get_daily_summary', AsyncMock(side_effect=SummaryUnavailable)):
            await admin_cron.run_specific_daily_job(bot, -123)
        bot.pin_chat_message.assert_not_awaited()
        self.assertIn('Не удалось', bot.send_message.await_args.args[1])
