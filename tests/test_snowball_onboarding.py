import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock
from snowball.onboarding import claim_welcome, release_welcome, welcome_content


class WelcomeTests(unittest.IsolatedAsyncioTestCase):
    async def test_new_old_and_database_failure(self):
        settings = SimpleNamespace(find_one=AsyncMock(return_value=None), insert_one=AsyncMock(), delete_one=AsyncMock())
        profiles = SimpleNamespace(find_one=AsyncMock(return_value=None))
        db = SimpleNamespace(settings=settings, db=SimpleNamespace(snowball_profiles=profiles))
        self.assertTrue(await claim_welcome(db, 42))
        settings.insert_one.assert_awaited_once_with({'setting': 'snowball_welcome', 'chat_id': 42, 'value': True})
        await release_welcome(db, 42)
        settings.delete_one.assert_awaited_once()
        profiles.find_one.return_value = {'_id': 1}
        self.assertFalse(await claim_welcome(db, 43))
        settings.find_one.side_effect = RuntimeError()
        self.assertFalse(await claim_welcome(db, 44))

    def test_keyboard_routes(self):
        for lang in ('ru', 'en'):
            text, markup = welcome_content(lang)
            self.assertIn('snowball' if lang == 'en' else 'снежок', text.lower())
            self.assertEqual(markup.inline_keyboard[-1][0].callback_data, 'umenu:snowball')
