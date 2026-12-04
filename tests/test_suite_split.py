import tempfile
import unittest
from pathlib import Path

from tests import _suite_split as split


class SuiteSplitTests(unittest.TestCase):
    def test_every_test_file_belongs_to_exactly_one_bucket(self):
        all_files = sorted((split.ROOT / 'tests').glob('test_*.py'))
        core = split.list_test_files('core')
        studio_fast = split.list_test_files('studio_fast')
        studio_video = split.list_test_files('studio_video')
        studio_all = split.list_test_files('studio_all')

        self.assertTrue(core)
        self.assertTrue(studio_fast)
        self.assertTrue(studio_video)
        self.assertEqual(set(core) & set(studio_fast), set())
        self.assertEqual(set(core) & set(studio_video), set())
        self.assertEqual(set(studio_fast) & set(studio_video), set())
        self.assertEqual(sorted([*core, *studio_fast, *studio_video]), all_files)
        self.assertEqual(sorted([*studio_fast, *studio_video]), studio_all)

        core_names = {p.name for p in core}
        fast_names = {p.name for p in studio_fast}
        video_names = {p.name for p in studio_video}
        self.assertIn('test_documentation.py', core_names)
        self.assertIn('test_suite_split.py', core_names)
        for expected_fast in (
            'test_article_fetch.py',
            'test_story_editor.py',
            'test_editor_client.py',
            'test_owner_drafts.py',
            'test_story_review.py',
            'test_bulletin_foundation.py',
            'test_owner_bulletin_panel.py',
        ):
            self.assertIn(expected_fast, fast_names)
        for expected_video in (
            'test_bulletin_multi_video.py',
            'test_bulletin_video_worker_integration.py',
            'test_single_story_studio.py',
            'test_video_worker.py',
        ):
            self.assertIn(expected_video, video_names)

    def test_pr_routing_distinguishes_none_fast_and_full(self):
        self.assertEqual(
            split.studio_mode_for_changes(['miniapp_preview/app.js', 'README.md'], is_pull_request=True),
            'none',
        )
        self.assertEqual(
            split.studio_mode_for_changes(['handlers/social_rp/__init__.py'], is_pull_request=True),
            'none',
        )
        # Правки редактора/парсера/панели новостей на PR запускают быстрый набор без FFmpeg:
        self.assertEqual(
            split.studio_mode_for_changes(
                [
                    'news_prototype/article_fetch.py',
                    'news_prototype/story_editor.py',
                    'news_prototype/owner_drafts.py',
                    'handlers/news_owner_drafts.py',
                    'tests/test_story_editor.py',
                ],
                is_pull_request=True,
            ),
            'fast',
        )
        # На push в main те же файлы проходят полный набор с видео-рендером:
        self.assertEqual(
            split.studio_mode_for_changes(['news_prototype/story_editor.py'], is_pull_request=False),
            'full',
        )
        # Правки рендера, видео-модулей, кодека, зависимостей или CI на PR включают full:
        for trigger in (
            ['news_prototype/story_video.py'],
            ['news_prototype/bulletin_video_pipeline.py'],
            ['news_prototype/bulletin_video_candidate.py'],
            ['news_prototype/bulletin_video_timing_plan.py'],
            ['news_prototype/owner_program.py'],
            ['news_prototype/news_image_codec.py'],
            ['video_prototype/worker.py'],
            ['design/studio.png'],
            ['requirements-test.txt'],
            ['pyproject.toml'],
            ['.github/workflows/checks.yml'],
            ['tests/test_bulletin_multi_video.py'],
        ):
            with self.subTest(trigger=trigger):
                self.assertEqual(split.studio_mode_for_changes(trigger, is_pull_request=True), 'full')

    def test_no_news_module_skips_its_own_direct_video_test_on_pr(self):
        for mod_path in sorted((split.ROOT / 'news_prototype').glob('*.py')):
            direct_test = split.ROOT / 'tests' / f'test_{mod_path.stem}.py'
            if not direct_test.exists():
                continue
            if split.classify_test_file(direct_test) == 'studio_video':
                rel = mod_path.relative_to(split.ROOT).as_posix()
                with self.subTest(module=rel):
                    self.assertEqual(split.studio_mode_for_changes([rel], is_pull_request=True), 'full')

    def test_env_example_scanner_ignores_local_virtualenv_tree(self):
        with tempfile.TemporaryDirectory(dir=split.ROOT, prefix='.venv-test-') as tmp_venv:
            fake_pkg = Path(tmp_venv) / 'site_pkg.py'
            fake_pkg.write_text("import os\nX = os.getenv('UNDOCUMENTED_VENV_SECRET_VAR')\n", encoding='utf-8')
            from tests.test_documentation import DocumentationTests
            DocumentationTests('test_env_example_lists_every_variable_the_code_reads').debug()


if __name__ == '__main__':
    unittest.main()
