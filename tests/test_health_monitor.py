import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock

from health_monitor import HealthMonitor


class HealthTests(unittest.IsolatedAsyncioTestCase):
    async def test_confirmation_recovery_and_retry(self):
        monitor = HealthMonitor(confirmations=2)
        monitor.polling_active = True
        ping = AsyncMock()
        bot = SimpleNamespace(get_me=AsyncMock(), send_message=AsyncMock())
        db = SimpleNamespace(client=SimpleNamespace(admin=SimpleNamespace(command=ping)))
        self.assertFalse(monitor.ready)
        await monitor.check_once(db, bot, 1)
        self.assertTrue(monitor.ready)
        monitor.polling_active = False
        self.assertFalse(monitor.ready)
        monitor.polling_active = True
        monitor.last_check -= monitor.max_age + 1
        self.assertFalse(monitor.ready)
        await monitor.check_once(db, bot, 1)
        ping.side_effect = RuntimeError('private details')
        await monitor.check_once(db, bot, 1)
        self.assertFalse(monitor.ready)
        bot.send_message.assert_not_awaited()
        bot.send_message.side_effect = [RuntimeError(), None, None]
        await monitor.check_once(db, bot, 1)
        self.assertFalse(monitor.alerted['mongo'])
        await monitor.check_once(db, bot, 1)
        self.assertTrue(monitor.alerted['mongo'])
        ping.side_effect = None
        await monitor.check_once(db, bot, 1)
        self.assertTrue(monitor.alerted['mongo'])
        await monitor.check_once(db, bot, 1)
        self.assertFalse(monitor.alerted['mongo'])
        self.assertNotIn('private details', str(bot.send_message.call_args_list))

    async def test_alternating_initial_results_do_not_confirm(self):
        monitor = HealthMonitor(confirmations=2)
        monitor.polling_active = True
        ping = AsyncMock(side_effect=[None, RuntimeError(), None])
        db = SimpleNamespace(client=SimpleNamespace(admin=SimpleNamespace(command=ping)))
        bot = SimpleNamespace(get_me=AsyncMock(), send_message=AsyncMock())
        for _ in range(3):
            await monitor.check_once(db, bot, 1)
        self.assertIsNone(monitor.stable['mongo'])
        bot.send_message.assert_not_awaited()

    async def test_public_readiness_does_not_reveal_details(self):
        from unittest.mock import patch
        from app_setup import handle_readiness
        with patch('health_monitor.monitor', SimpleNamespace(ready=False)):
            response = await handle_readiness(None)
            self.assertEqual((response.status, response.text), (503, 'not ready'))
        with patch('health_monitor.monitor', SimpleNamespace(ready=True)):
            response = await handle_readiness(None)
            self.assertEqual((response.status, response.text), (200, 'ready'))
