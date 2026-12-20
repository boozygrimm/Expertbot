"""«Снежки» — тесты снежной Mini App и её сборки (Этап E).

Проверяют: `snowball.html` в корне собран из текущих исходников
`snowball_miniapp/`, `snowball_miniapp/check_build.py` это подтверждает,
`snowball/web.py` читает метку сборки и строит публичный адрес запуска,
а `.gitattributes`/`.dockerignore` знают о странице так же, как о RAID.
JS-логика клиента тестируется отдельно: `node --test snowball_miniapp/test.mjs`.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
MINIAPP = ROOT / 'snowball_miniapp'
sys.path.insert(0, str(MINIAPP))

import build_snowball  # noqa: E402
from snowball import web  # noqa: E402


class SnowballMiniAppBuildTests(unittest.TestCase):
    def test_committed_page_matches_sources(self):
        target = build_snowball.TARGET
        self.assertTrue(target.exists(), 'snowball.html в корне отсутствует')
        want = build_snowball.expected_build_id()
        self.assertEqual(build_snowball.stamped_build_id(target), want)
        html = target.read_text(encoding='utf-8')
        for leftover in ('__SNOWBALL_BUILD__', '/*__STYLE__*/', '/*__SCRIPT__*/'):
            self.assertNotIn(leftover, html)
        # Страница самодостаточна: только внешний telegram-web-app.js.
        self.assertIn('https://telegram.org/js/telegram-web-app.js', html)
        self.assertIn('/api/snowball', html)
        self.assertIn('https://expertbot-mgiw.onrender.com', html)

    def test_uk_draft_covers_all_server_effect_ids(self):
        from snowball.models import DEFAULT_EFFECTS, POLYGON_EFFECTS
        pack = json.loads((MINIAPP / 'locales' / 'uk.json').read_text(encoding='utf-8'))
        ids = {effect.id for effect in DEFAULT_EFFECTS}
        ids.update(effect.id for _, effect in POLYGON_EFFECTS)
        self.assertEqual(set(pack['effects']), ids)
        self.assertTrue(all(isinstance(value, str) and value.strip()
                            for value in pack['effects'].values()))

    def test_extra_draft_effect_ids_match_server_registry(self):
        from snowball.models import DEFAULT_EFFECTS, POLYGON_EFFECTS
        ids = {effect.id for effect in DEFAULT_EFFECTS}
        ids.update(effect.id for _, effect in POLYGON_EFFECTS)
        for code in ('fa', 'it', 'es', 'pt', 'fr', 'de'):
            with self.subTest(code=code):
                pack = json.loads((MINIAPP / 'locales' / f'{code}.json').read_text(encoding='utf-8'))
                self.assertEqual(set(pack['effects']), ids)
                self.assertTrue(all(isinstance(value, str) and value.strip()
                                    for value in pack['effects'].values()))

    def test_draft_packs_cover_all_server_achievements(self):
        from snowball.achievements import ACHIEVEMENTS
        expected = {achievement.id for achievement in ACHIEVEMENTS}
        self.assertEqual(len(expected), 24)
        for code in ('uk', 'fa', 'it', 'es', 'pt', 'fr', 'de'):
            with self.subTest(code=code):
                pack = json.loads((MINIAPP / 'locales' / f'{code}.json').read_text(encoding='utf-8'))
                self.assertEqual(set(pack['achievements']), expected)
                self.assertTrue(all(
                    isinstance(value.get('title'), str) and value['title'].strip()
                    and isinstance(value.get('desc'), str) and value['desc'].strip()
                    for value in pack['achievements'].values()))

    def test_check_build_script_passes(self):
        result = subprocess.run(
            [sys.executable, str(MINIAPP / 'check_build.py')],
            cwd=ROOT, text=True, capture_output=True, timeout=60,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn('соответствует исходникам', result.stdout)

    def test_sources_cover_every_miniapp_file(self):
        # Каждый файл исходников, кроме тестов и служебного, входит в SOURCES:
        # иначе его правка не изменит метку сборки.
        expected = {'build_snowball.py', 'snowball.html', 'snowball.css', 'app.js'}
        self.assertEqual(set(build_snowball.SOURCES), expected)
        present = {p.name for p in MINIAPP.iterdir()
                   if p.is_file() and p.suffix in {'.py', '.html', '.css', '.js'}}
        self.assertEqual(present, expected | {'check_build.py'})

    def test_page_is_excluded_from_raid_ota_and_docker_context(self):
        attributes = (ROOT / '.gitattributes').read_text(encoding='utf-8')
        self.assertIn('snowball.html linguist-generated=true -diff', attributes)
        ignore = (ROOT / '.dockerignore').read_text(encoding='utf-8').splitlines()
        self.assertNotIn('snowball.html', ignore)
        self.assertIn('snowball_miniapp/*', ignore)
        # Страница не попадает в RAID-манифест Android Web-OTA.
        manifest = (ROOT / 'raid-manifest.json').read_text(encoding='utf-8')
        self.assertNotIn('snowball', manifest)


class SnowballWebUrlTests(unittest.TestCase):
    def test_current_build_id_reads_meta_from_page(self):
        build_id = web.snowball_current_build_id()
        self.assertRegex(build_id, r'^[0-9a-f]{8,16}$')
        self.assertEqual(build_id, build_snowball.expected_build_id())

    def test_launch_url_uses_public_page_and_build_stamp(self):
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop('SNOWBALL_PUBLIC_URL', None)
            os.environ.pop('SNOWBALL_API_URL', None)
            url = web.snowball_public_launch_url()
        self.assertTrue(url.startswith(
            'https://boozygrimm.github.io/Expertbot/snowball.html?v='))
        self.assertIn(web.snowball_current_build_id(), url)
        self.assertNotIn('api=', url)

    def test_launch_url_respects_env_overrides(self):
        with patch.dict(os.environ, {
            'SNOWBALL_PUBLIC_URL': 'https://example.test/sb.html?x=1',
            'SNOWBALL_API_URL': 'https://api.example.test/',
        }):
            url = web.snowball_public_launch_url()
        self.assertIn('https://example.test/sb.html?', url)
        self.assertIn('x=1', url)
        self.assertIn('api=https%3A%2F%2Fapi.example.test', url)
        self.assertIn('v=', url)

    def test_launch_url_has_no_locale_preview_flag(self):
        with patch.dict(os.environ, {'SNOWBALL_PUBLIC_URL': 'https://example.test/sb.html'}):
            self.assertNotIn('locale_preview=', web.snowball_public_launch_url())

    def test_launch_url_keeps_explicit_version(self):
        with patch.dict(os.environ, {
            'SNOWBALL_PUBLIC_URL': 'https://example.test/sb.html?v=manual',
        }):
            url = web.snowball_public_launch_url()
        self.assertIn('v=manual', url)
        self.assertEqual(url.count('v='), 1)

    def test_missing_page_yields_empty_build_id(self):
        with patch.object(web, 'SNOWBALL_PAGE_PATH', ROOT / 'no-such-snowball.html'):
            self.assertEqual(web.snowball_current_build_id(), '')


if __name__ == '__main__':
    unittest.main()
