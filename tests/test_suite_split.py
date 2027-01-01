import ast
import functools
from importlib import metadata
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from tests import _suite_split as split

_ORIGINAL_LIST_TEST_FILES = split.list_test_files
_ORIGINAL_CLASSIFY_TEST_FILE = split.classify_test_file
_LIST_TEST_FILES_CACHE = functools.lru_cache(maxsize=None)(_ORIGINAL_LIST_TEST_FILES)
_CLASSIFY_TEST_FILE_CACHE = functools.lru_cache(maxsize=None)(_ORIGINAL_CLASSIFY_TEST_FILE)


def setUpModule():
    # Аудит тестов (этап 2): классификация в _suite_split парсит каждый
    # тест-файл заново на каждый вызов (4 листинга в одном тесте = ~800
    # парсингов). Кэш живёт только на время этого модуля; во временных
    # репозиториях GitRoutingTests пути уникальны, чужих результатов нет.
    def _cached_list(bucket, root=split.ROOT):
        return list(_LIST_TEST_FILES_CACHE(bucket, root))

    split.list_test_files = _cached_list
    split.classify_test_file = _CLASSIFY_TEST_FILE_CACHE


def tearDownModule():
    split.list_test_files = _ORIGINAL_LIST_TEST_FILES
    split.classify_test_file = _ORIGINAL_CLASSIFY_TEST_FILE


# Fixed examples: later changes to app_setup.py must fall back to normal routing,
# not break these routing tests or silently expand the reviewed exemption.
SCHEDULER_BEFORE = '''\nimport logging\ndef create_scheduler():\n    scheduler = AsyncIOScheduler()\n    scheduler.add_job(deliver_owner_news_trial, 'interval', minutes=1, max_instances=1, coalesce=True)\n    return scheduler\n'''
DAILY_JOB = '''\nasync def update_raid_daily_leaderboard():\n    """Keep the Daily Contract current without running gameplay on HTTP requests."""\n    try:\n        from database import db\n        from raid_daily_rivals import ensure_daily_schedule\n        await ensure_daily_schedule(db)\n    except Exception:\n        logging.exception('Не удалось обновить дневной рейтинг RAID')\n'''
DAILY_REGISTRATION = "    scheduler.add_job(update_raid_daily_leaderboard, 'interval', minutes=15, max_instances=1, coalesce=True, next_run_time=get_msk_now())\n"
SCHEDULER_AFTER = SCHEDULER_BEFORE.replace('def create_scheduler():', DAILY_JOB + '\ndef create_scheduler():').replace(
    '    return scheduler', DAILY_REGISTRATION + '    return scheduler',
)
SETUP_WITH_SNOWBALL_JOB = '''async def deliver_owner_news_trial():
    return 'news'
async def cleanup_snowball_messages():
    return 'old'
def create_scheduler():
    scheduler.add_job(deliver_owner_news_trial, 'interval', minutes=1)
    scheduler.add_job(cleanup_snowball_messages, 'interval', minutes=1)
    return scheduler
'''
OWNER_TOOLS_BEFORE = '''async def receive_input(action):
    if action == 'news_edit':
        return 'news'
    elif action == 'snowball_clean_interval':
        from snowball.cleanup import parse_interval_hours
        return parse_interval_hours('1')
    elif action == 'snowball_grant':
        return 'grant'
    elif action in ('snowball_chat_on', 'snowball_chat_off'):
        return 'chat'
    return None
'''


def _quickjs_imports(tree):
    names = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            names.update(alias.name.split('.')[0] for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module:
            names.add(node.module.split('.')[0])
        elif (isinstance(node, ast.Call) and node.args
              and isinstance(node.args[0], ast.Constant) and isinstance(node.args[0].value, str)
              and (isinstance(node.func, ast.Name) and node.func.id in ('__import__', 'import_module')
                   or isinstance(node.func, ast.Attribute) and node.func.attr == 'import_module')):
            names.add(node.args[0].value.split('.')[0])
    return names & {'quickjs', '_quickjs'}


def _raid_job_references(tree):
    found = set()
    for node in ast.walk(tree):
        reference = (node.id if isinstance(node, ast.Name) else
                     node.attr if isinstance(node, ast.Attribute) else
                     node.name if isinstance(node, (ast.alias, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) else
                     node.value if isinstance(node, ast.Constant) and isinstance(node.value, str) else '')
        found.update(name for name in split.RAID_SCHEDULER_JOBS if name in reference)
    return found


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
        # Только .md на любых путях (design/, шаблон ивента, docs/) — не студия:
        md_only = ['design/mockups/february/HANDOFF.md', 'miniapp_preview/event_template/README.md', 'docs/SPRING_EVENT_PLAN.md']
        self.assertEqual(split.studio_mode_for_changes(md_only, is_pull_request=True), 'none')
        self.assertEqual(split.studio_mode_for_changes(md_only, is_pull_request=False), 'none')
        # .md + картинки под design/ (арт-ассеты) — тоже не студия:
        docs_and_assets = ['design/mockups/picnic/README.md', 'design/mockups/picnic/items_trial/picnic_kvass_jug_v1.jpg', 'design/mockups/picnic/items_trial/picnic_cornichon_jar_v1.PNG']
        self.assertEqual(split.studio_mode_for_changes(docs_and_assets, is_pull_request=True), 'none')
        self.assertEqual(split.studio_mode_for_changes(docs_and_assets, is_pull_request=False), 'none')
        # Те же картинки вместе с кодом студии иммунитет не дают:
        self.assertEqual(
            split.studio_mode_for_changes(docs_and_assets + ['news_prototype/story_editor.py'], is_pull_request=True),
            'full',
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
            ['news_prototype/editorial_meeting.py'],
            ['news_prototype/editorial_worker.py', 'README.md'],
            ['news_prototype/story_video.py'],
            ['news_prototype/bulletin_video_pipeline.py'],
            ['news_prototype/bulletin_video_candidate.py'],
            ['news_prototype/bulletin_video_timing_plan.py'],
            ['news_prototype/owner_program.py'],
            ['news_prototype/news_image_codec.py'],
            ['video_prototype/worker.py'],
            ['requirements-test.txt'],
            ['pyproject.toml'],
            ['.gitattributes'],
            ['tests/_ci_filter.sh'],
            ['tests/_worker_test_utils.py'],
            ['.github/workflows/checks.yml'],
            ['tests/test_bulletin_multi_video.py'],
        ):
            with self.subTest(trigger=trigger):
                self.assertEqual(split.studio_mode_for_changes(trigger, is_pull_request=True), 'full')

    def test_raid_only_exemptions_remain_isolated(self):
        # If these assumptions stop holding, routing must be reviewed instead
        # of silently skipping tests for a now-shared package or scheduler job.
        active = {line.strip() for line in (split.ROOT / 'requirements.txt').read_text(encoding='utf-8').splitlines()}
        for requirement in split.RAID_ONLY_REQUIREMENTS & active:
            package, version = requirement.split('==', 1)
            dist = metadata.distribution(package)
            self.assertEqual(dist.version, version)
            self.assertFalse(dist.requires, f'{requirement} gained transitive dependencies')
            providers = metadata.packages_distributions()
            for module in ('quickjs', '_quickjs'):
                self.assertEqual(providers.get(module), [package],
                                 f'a second distribution would collide with {module}')

        quickjs_users = {'raid_daily_rivals.py', 'tests/test_raid_daily_rivals.py'}
        job_users = {'app_setup.py', 'tests/_suite_split.py', 'tests/test_suite_split.py',
                     'tests/test_raid_daily_rivals.py', 'tests/test_raid_leaderboard_rivals.py'}
        raw = split._git_output(split.ROOT, 'ls-files', '-z', '--cached', '--', '*.py')
        self.assertIsNotNone(raw)
        job_markers = tuple(name.encode() for name in split.RAID_SCHEDULER_JOBS)
        for raw_path in raw.split(b'\0'):
            if not raw_path:
                continue
            rel = os.fsdecode(raw_path)
            path = split.ROOT / rel
            if not path.is_file():
                continue
            raw_bytes = path.read_bytes()
            # Аудит тестов (этап 2): AST нужен лишь файлам с маркерами;
            # остальные заведомо не импортируют quickjs и не зовут джобы.
            needs_quickjs = rel not in quickjs_users and (b'quickjs' in raw_bytes or b'_quickjs' in raw_bytes)
            needs_job = rel not in job_users and any(marker in raw_bytes for marker in job_markers)
            if not needs_quickjs and not needs_job:
                continue
            with self.subTest(path=rel):
                tree = ast.parse(raw_bytes, filename=rel)
                if rel not in quickjs_users:
                    self.assertFalse(_quickjs_imports(tree), f'{rel} now imports a RAID-only module')
                if rel not in job_users:
                    self.assertFalse(_raid_job_references(tree), f'{rel} now references a scheduler job; review the exemption')

    def test_exemption_guards_recognize_imports_and_job_references(self):
        for source in ('import quickjs', 'from _quickjs import Context',
                       '__import__("quickjs.extra")', 'importlib.import_module("_quickjs")'):
            with self.subTest(source=source):
                self.assertTrue(_quickjs_imports(ast.parse(source)))
        self.assertFalse(_quickjs_imports(ast.parse('import json\nname = "quickjs"')))
        for source in ('from app_setup import update_raid_daily_leaderboard',
                       'app_setup.update_raid_daily_leaderboard()',
                       'globals()["update_raid_daily_leaderboard"]'):
            with self.subTest(source=source):
                self.assertEqual(_raid_job_references(ast.parse(source)), {'update_raid_daily_leaderboard'})

    def test_requirements_filter_only_ignores_the_reviewed_raid_package(self):
        before = 'motor>=3.6,<4\naiohttp>=3.10,<4\n'
        safe = before + '# RAID simulator only\nquickjs-ng==0.18.0.2\n'
        self.assertTrue(split._requirements_are_raid_only(before, safe))
        self.assertTrue(split._requirements_are_raid_only(safe, before))
        self.assertTrue(split._requirements_are_raid_only(before, '# a comment\n' + before))
        self.assertFalse(split._requirements_are_raid_only(safe, 'quickjs-ng==0.18.0.2\n' + before))
        for unsafe in (
            before + 'quickjs-ng==0.19.0\n',
            safe + 'quickjs-ng==0.18.0.2\n',
            safe + 'Pillow>=10,<14\n',
            safe + '--index-url https://example.invalid/simple\n',
            before.replace('aiohttp>=3.10,<4', 'aiohttp>=3.12,<4'),
            'aiohttp>=3.10,<4\nmotor>=3.6,<4\n',
            before + 'quickjs-ng==0.18.0.2 # an unreviewed format\n',
            before + 'another-package \\\n  --hash=sha256:abc\n',
            '# coding: latin1\n' + safe,
            '\ufeff' + safe,
        ):
            with self.subTest(unsafe=unsafe):
                self.assertFalse(split._requirements_are_raid_only(before, unsafe))

    def test_raid_scheduler_exemptions_are_exact_and_fail_closed(self):
        normalized = split._setup_without_raid_jobs(SCHEDULER_BEFORE)
        self.assertIsNotNone(normalized)
        self.assertEqual(normalized, split._setup_without_raid_jobs(SCHEDULER_AFTER))
        self.assertNotEqual(normalized, split._setup_without_raid_jobs(SCHEDULER_AFTER.replace('minutes=1,', 'minutes=2,')))
        for unsafe in (
            SCHEDULER_AFTER.replace('await ensure_daily_schedule(db)', 'await ensure_daily_schedule(db)\n        await deliver_owner_news_trial()'),
            SCHEDULER_AFTER.replace('minutes=15', 'minutes=16'),
            SCHEDULER_AFTER.replace('    return scheduler', DAILY_REGISTRATION + '    return scheduler'),
            SCHEDULER_AFTER.replace(DAILY_REGISTRATION, ''),
            SCHEDULER_AFTER + '\nasync def update_raid_daily_leaderboard(): pass\n',
            SCHEDULER_AFTER + '\ndef update_raid_daily_leaderboard(): pass\n',
            SCHEDULER_AFTER + '\nother_job = update_raid_daily_leaderboard\n',
            SCHEDULER_AFTER + '\nLOOKUP = "update_raid_daily_leaderboard"\n',
            '# coding: invalid-encoding\n' + SCHEDULER_AFTER,
            '# coding: latin1\n' + SCHEDULER_AFTER,
            SCHEDULER_AFTER + '\ninvalid python (\n',
        ):
            with self.subTest(unsafe=unsafe):
                self.assertIsNone(split._setup_without_raid_jobs(unsafe))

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


def _git(root, *args):
    return subprocess.run(
        ['git', '-C', str(root), '-c', 'user.name=CI test', '-c', 'user.email=ci@example.invalid', *args],
        text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True,
    ).stdout.strip()


def _put(root, path, content):
    target = root / path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(content, encoding='utf-8')


def _commit(root, parent=None):
    # commit-tree creates isolated Git objects but no branches or refs.
    _git(root, 'add', '--all')
    tree = _git(root, 'write-tree')
    return _git(root, 'commit-tree', tree, *(['-p', parent] if parent else []), '-m', 'test')


class GitRoutingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Аудит тестов (этап 2): шаблонный репозиторий строится один раз на
        # класс; каждый тест получает копию вместо полной пересборки (init +
        # серия git-команд в каждом setUp).
        # Use the actual classifier in a tiny repository, so the CLI and Git
        # snapshots are tested together without a network or branch changes.
        cls._template_dir = tempfile.TemporaryDirectory()
        root = Path(cls._template_dir.name) / 'repo'
        root.mkdir(parents=True)
        _git(root, 'init', '-q')
        _put(root, '.gitignore', '__pycache__/\n')
        _put(root, 'tests/__init__.py', '')
        _put(root, 'tests/_suite_split.py', (split.ROOT / 'tests/_suite_split.py').read_text(encoding='utf-8'))
        _put(root, 'tests/_ci_filter.sh', (split.ROOT / 'tests/_ci_filter.sh').read_text(encoding='utf-8'))
        _put(root, 'app_setup.py', SCHEDULER_BEFORE)
        _put(root, 'requirements.txt', 'motor>=3.6,<4\naiohttp>=3.10,<4\n')
        _put(root, 'handlers/owner_tools_panel.py', OWNER_TOOLS_BEFORE)
        base = _commit(root)
        _put(root, 'app_setup.py', SCHEDULER_AFTER)
        _put(root, 'requirements.txt', 'motor>=3.6,<4\naiohttp>=3.10,<4\nquickjs-ng==0.18.0.2\n')
        _put(root, 'raid_daily_rivals.py', 'pass\n')
        cls._template_root = root
        cls._template_base = base
        cls._template_raid_head = _commit(root, base)

    @classmethod
    def tearDownClass(cls):
        cls._template_dir.cleanup()

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / 'repo'
        shutil.copytree(self._template_root, self.root)
        self.base = self._template_base
        self.raid_head = self._template_raid_head

    def git(self, *args):
        return _git(self.root, *args)

    def put(self, path, content):
        _put(self.root, path, content)

    def commit(self, parent=None):
        return _commit(self.root, parent)

    def files(self, head, base=None):
        return split.changed_files_for_revisions(base or self.base, head, root=self.root)

    def mode(self, files, head, *, pr, base=None):
        return split.studio_mode_for_changes(files, is_pull_request=pr, root=self.root,
                                             base=base or self.base, head=head)

    def run_filter(self, head, *, event, base=None, before=None, root=None):
        # Detached HEAD and explicit event commits; no branches are created.
        root = root or self.root
        (root / '.git/HEAD').write_text(head + '\n', encoding='utf-8')
        output = root / '.git/ci-output'
        output.write_text('', encoding='utf-8')
        env = {**os.environ, 'CI_EVENT_NAME': event, 'CI_PR_BASE_SHA': base or self.base,
               'CI_BEFORE': before or '', 'GITHUB_OUTPUT': str(output)}
        proc = subprocess.run(['bash', 'tests/_ci_filter.sh'], cwd=root, env=env,
                              text=True, capture_output=True, check=True)
        return dict(line.split('=', 1) for line in output.read_text().splitlines()), proc.stdout

    def shallow_copy(self, head):
        # Advertise objects via non-branch refs and mimic checkout's shallow clone.
        self.git('update-ref', 'refs/ci-test/head', head)
        self.git('update-ref', 'refs/ci-test/base', self.base)
        self.git('update-ref', 'refs/ci-test/before', self.raid_head)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        def git(*args):
            return subprocess.run(['git', '-C', str(root), *args], text=True, capture_output=True, check=True).stdout.strip()
        git('init', '-q')
        git('remote', 'add', 'origin', self.root.as_uri())
        git('fetch', '--no-tags', '--depth=1', 'origin', head)
        git('read-tree', '--reset', '-u', head)
        self.assertEqual(git('rev-parse', '--is-shallow-repository'), 'true')
        return root

    def test_raid_only_snapshots_skip_studio_for_pr_and_push(self):
        files = self.files(self.raid_head)
        self.assertEqual(set(files), {'app_setup.py', 'requirements.txt', 'raid_daily_rivals.py'})
        self.assertEqual(self.mode(files, self.raid_head, pr=True), 'none')
        self.assertEqual(self.mode(files, self.raid_head, pr=False), 'none')
        reverse = self.files(self.base, base=self.raid_head)
        self.assertEqual(self.mode(reverse, self.base, pr=True, base=self.raid_head), 'none')
        self.assertEqual(self.mode(reverse, self.base, pr=False, base=self.raid_head), 'none')
        # Without a reliable diff, shared files retain the old conservative mode.
        self.assertEqual(split.studio_mode_for_changes(files, is_pull_request=True, root=self.root), 'full')
        self.assertEqual(split.studio_mode_for_changes(['app_setup.py'], is_pull_request=True, root=self.root), 'fast')
        env = {**os.environ, 'PYTHONPATH': str(self.root)}
        cli = subprocess.run([sys.executable, '-m', 'tests._suite_split', 'studio-mode', '--pr',
                              '--base', self.base, '--head', self.raid_head], cwd=self.root, env=env,
                             input='\n'.join(files), text=True, capture_output=True, check=True)
        self.assertEqual(cli.stdout.strip(), 'none')

    def test_actual_ci_filter_skips_studio_for_isolated_raid_changes(self):
        for event, before in (('pull_request', None), ('push', self.base)):
            with self.subTest(event=event):
                outputs, _ = self.run_filter(self.raid_head, event=event, before=before)
                self.assertEqual(outputs['python_core'], 'true')
                self.assertEqual(outputs['python_studio'], 'false')
                self.assertEqual(outputs['python_studio_mode'], 'none')
                self.assertEqual(outputs['python_scheduler_smoke'], 'true')
                self.assertEqual(outputs['miniapp'], 'false')

    def test_actual_ci_filter_expertlab_independent_and_mixed(self):
        for path in ('expertlab/attic.py', 'expertlab/CONNECT.md', 'SESSION_NOTES.md',
                     '.gitignore', '.github/workflows/expertlab.yml',
                     '.github/workflows/expertlab-status.yml', '.github/workflows/expertlab-verify.yml',
                     '.github/workflows/expertlab-attic.yml'):
            self.put(path, '# lab\n')
        head = self.commit(self.raid_head)
        for event, key in (('pull_request', 'base'), ('push', 'before')):
            outputs, _ = self.run_filter(head, event=event, **{key: self.raid_head})
            for job in ('python_core', 'python_studio', 'miniapp', 'snowball_miniapp'):
                self.assertEqual(outputs[job], 'false', (event, job))
        self.put('handlers/social_rp/__init__.py', '# bot\n')
        mixed = self.commit(head)
        outputs, _ = self.run_filter(mixed, event='pull_request', base=self.raid_head)
        self.assertEqual(outputs['python_core'], 'true')

    def test_actual_ci_filter_unknown_workflow_keeps_core(self):
        self.put('.github/workflows/expertlaboratory.yml', '# unrelated\n')
        head = self.commit(self.raid_head)
        outputs, _ = self.run_filter(head, event='pull_request', base=self.raid_head)
        self.assertEqual(outputs['python_core'], 'true')

    def test_actual_ci_filter_doc_only_runs_only_documentation(self):
        self.put('design/mockups/february/HANDOFF.md', '# handoff\n')
        self.put('miniapp_preview/event_template/README.md', '# template\n')
        self.put('docs/SPRING_EVENT_PLAN.md', '# plan\n')
        self.put('video_prototype/README.md', '# studio docs\n')
        self.put('docs/RELEASE_NOTES.MD', '# uppercase extension\n')
        head = self.commit(self.raid_head)
        for event, kwargs in (('pull_request', {'base': self.raid_head}), ('push', {'before': self.raid_head})):
            with self.subTest(event=event):
                outputs, log = self.run_filter(head, event=event, **kwargs)
                self.assertIn('design/mockups/february/HANDOFF.md', log)
                self.assertIn('docs/RELEASE_NOTES.MD', log)
                self.assertEqual(outputs['documentation'], 'true')
                self.assertEqual(outputs['python_core'], 'false')
                self.assertEqual(outputs['python_studio'], 'false')
                self.assertEqual(outputs['python_studio_mode'], 'none')
                self.assertEqual(outputs['python_scheduler_smoke'], 'false')
                self.assertEqual(outputs['miniapp'], 'false')
                self.assertEqual(outputs['miniapp_mode'], 'fast')
                self.assertEqual(outputs['snowball_miniapp'], 'false')
        # Смешанная правка (.md + код) doc-only не является.
        self.put('handlers/social_rp/__init__.py', '# code\n')
        mixed = self.commit(head)
        outputs, _ = self.run_filter(mixed, event='pull_request', base=head)
        self.assertEqual(outputs['documentation'], 'false')
        self.assertEqual(outputs['python_core'], 'true')

    def test_actual_ci_filter_design_assets_run_only_documentation(self):
        # Арт-PR: README + картинки под design/ — только документация,
        # без core/studio (раньше .jpg ломало doc-only и гоняло оба набора).
        self.put('design/mockups/picnic/README.md', '# picnic\n')
        self.put('design/mockups/picnic/items_trial/picnic_kvass_jug_v1.jpg', 'fake-jpeg\n')
        self.put('design/mockups/picnic/items_trial/picnic_cornichon_jar_v1.PNG', 'fake-png\n')
        head = self.commit(self.raid_head)
        for event, kwargs in (('pull_request', {'base': self.raid_head}), ('push', {'before': self.raid_head})):
            with self.subTest(event=event):
                outputs, log = self.run_filter(head, event=event, **kwargs)
                self.assertIn('picnic_kvass_jug_v1.jpg', log)
                self.assertIn('picnic_cornichon_jar_v1.PNG', log)
                self.assertEqual(outputs['documentation'], 'true')
                self.assertEqual(outputs['python_core'], 'false')
                self.assertEqual(outputs['python_studio'], 'false')
                self.assertEqual(outputs['python_studio_mode'], 'none')
                self.assertEqual(outputs['miniapp'], 'false')
                self.assertEqual(outputs['snowball_miniapp'], 'false')
        # Картинка вместе с кодом doc-only не является.
        self.put('handlers/social_rp/__init__.py', '# code\n')
        mixed = self.commit(head)
        outputs, _ = self.run_filter(mixed, event='pull_request', base=head)
        self.assertEqual(outputs['documentation'], 'false')
        self.assertEqual(outputs['python_core'], 'true')

    def test_actual_ci_filter_skips_studio_for_snowball_only_owner_tools_change(self):
        before = OWNER_TOOLS_BEFORE
        # Правка только внутри снежковой ветки диспетчера: студия не при чём,
        # хотя сам файл целиком числится в STUDIO_TRIGGER_RE.
        snowball_only = before.replace(
            "from snowball.cleanup import parse_interval_hours",
            "from snowball.cleanup import parse_interval").replace(
            "return parse_interval_hours('1')", "return parse_interval('30м')")
        self.assertNotEqual(snowball_only, before)
        self.put('handlers/owner_tools_panel.py', snowball_only)
        head = self.commit(self.raid_head)
        files = self.files(head, base=self.raid_head)
        self.assertEqual(files, ['handlers/owner_tools_panel.py'])
        self.assertEqual(self.mode(files, head, pr=True, base=self.raid_head), 'none')
        self.assertEqual(self.mode(files, head, pr=False, base=self.raid_head), 'none')
        # Без снапшотов — консервативно по-старому.
        self.assertEqual(
            split.studio_mode_for_changes(files, is_pull_request=True, root=self.root), 'fast')
        for event, kwargs in (('pull_request', {}), ('push', {'before': self.raid_head})):
            with self.subTest(event=event):
                outputs, _ = self.run_filter(head, event=event, base=self.raid_head, **kwargs)
                self.assertEqual(outputs['python_studio'], 'false')
                self.assertEqual(outputs['python_studio_mode'], 'none')
                self.assertEqual(outputs['python_core'], 'true')
        # Правка новостной ветки того же файла студию включает.
        news_only = snowball_only.replace("return 'news'", "return 'news v2'")
        self.put('handlers/owner_tools_panel.py', news_only)
        news_head = self.commit(head)
        self.assertEqual(self.mode(self.files(news_head, base=head), news_head, pr=True, base=head), 'fast')
        # Переименование снежковой ветки в новостную — тоже студия.
        renamed = news_only.replace("action == 'snowball_grant'", "action == 'news_grant'")
        self.put('handlers/owner_tools_panel.py', renamed)
        renamed_head = self.commit(news_head)
        self.assertEqual(
            self.mode(self.files(renamed_head, base=news_head), renamed_head, pr=True, base=news_head),
            'fast')

    def test_actual_ci_filter_skips_studio_for_non_studio_setup_jobs(self):
        self.put('app_setup.py', SETUP_WITH_SNOWBALL_JOB)
        parent = self.commit(self.raid_head)
        # Правка только снежковой задачи и её регистрации: студия не при чём.
        changed = SETUP_WITH_SNOWBALL_JOB.replace("return 'old'", "return 'new'").replace(
            "cleanup_snowball_messages, 'interval', minutes=1",
            "cleanup_snowball_messages, 'interval', minutes=2")
        self.assertNotEqual(changed, SETUP_WITH_SNOWBALL_JOB)
        self.put('app_setup.py', changed)
        head = self.commit(parent)
        files = self.files(head, base=parent)
        self.assertEqual(files, ['app_setup.py'])
        self.assertEqual(self.mode(files, head, pr=True, base=parent), 'none')
        self.assertEqual(self.mode(files, head, pr=False, base=parent), 'none')
        self.assertEqual(
            split.studio_mode_for_changes(files, is_pull_request=True, root=self.root), 'fast')
        for event, kwargs in (('pull_request', {}), ('push', {'before': parent})):
            with self.subTest(event=event):
                outputs, _ = self.run_filter(head, event=event, base=parent, **kwargs)
                self.assertEqual(outputs['python_studio'], 'false')
                self.assertEqual(outputs['python_studio_mode'], 'none')
                self.assertEqual(outputs['python_core'], 'true')
        # Правка студийной задачи того же файла студию включает.
        news_changed = changed.replace("return 'news'", "return 'news v2'")
        self.put('app_setup.py', news_changed)
        news_head = self.commit(head)
        self.assertEqual(
            self.mode(self.files(news_head, base=head), news_head, pr=True, base=head), 'fast')

    def test_actual_ci_filter_covers_push_range_and_unknown_history(self):
        self.put('news_prototype/story_editor.py', 'import os\n')
        news_head = self.commit(self.raid_head)
        self.put('raid_api.py', 'pass\n')
        head = self.commit(news_head)
        outputs, log = self.run_filter(head, event='push', before=self.raid_head)
        self.assertIn('news_prototype/story_editor.py', log)
        self.assertEqual((outputs['python_studio'], outputs['python_studio_mode']), ('true', 'full'))
        self.assertEqual(outputs['python_scheduler_smoke'], 'false')
        outputs, _ = self.run_filter(head, event='pull_request', base=self.raid_head)
        self.assertEqual((outputs['python_studio'], outputs['python_studio_mode']), ('true', 'fast'))
        self.assertEqual(outputs['python_scheduler_smoke'], 'false')
        for event, kwargs in (('push', {'before': '0' * 40}), ('pull_request', {'base': '0' * 40})):
            with self.subTest(event=event):
                outputs, _ = self.run_filter(head, event=event, **kwargs)
                self.assertEqual(outputs, {'python_core': 'true', 'python_studio': 'true', 'python_studio_mode': 'full',
                                           'python_scheduler_smoke': 'false', 'miniapp': 'true', 'miniapp_mode': 'full',
                                           'snowball_miniapp': 'true', 'documentation': 'false'})

    def test_actual_ci_filter_runs_full_when_routing_commands_fail(self):
        original = (split.ROOT / 'tests/_suite_split.py').read_text(encoding='utf-8')
        for command in ('diff-base', 'changed-files', 'studio-mode'):
            with self.subTest(command=command):
                marker = f'    if args.cmd == "{command}":\n'
                self.assertIn(marker, original)
                self.put('tests/_suite_split.py', original.replace(marker, marker + '        raise RuntimeError("simulated failure")\n'))
                head = self.commit(self.raid_head)
                outputs, _ = self.run_filter(head, event='pull_request', base=self.raid_head)
                self.assertEqual(outputs, {'python_core': 'true', 'python_studio': 'true', 'python_studio_mode': 'full',
                                           'python_scheduler_smoke': 'false', 'miniapp': 'true', 'miniapp_mode': 'full',
                                           'snowball_miniapp': 'true', 'documentation': 'false'})

    def test_actual_ci_filter_uses_pr_merge_base_and_ignores_base_branch_changes(self):
        self.git('read-tree', '--reset', '-u', self.base)
        self.put('news_prototype/story_editor.py', 'base branch edit\n')
        base_tip = self.commit(self.base)
        self.git('read-tree', '--reset', '-u', self.raid_head)
        self.put('raid_api.py', 'pass\n')
        branch_head = self.commit(self.raid_head)
        self.assertEqual(split.resolve_diff_base('pull_request', branch_head, base_ref=base_tip, root=self.root), self.base)
        outputs, log = self.run_filter(branch_head, event='pull_request', base=base_tip)
        self.assertNotIn('news_prototype/story_editor.py', log)
        self.assertEqual(outputs['python_studio_mode'], 'none')
        self.assertEqual(outputs['python_scheduler_smoke'], 'true')

        # actions/checkout normally checks out GitHub's synthetic merge commit.
        self.put('news_prototype/story_editor.py', 'base branch edit\n')
        self.git('add', '--all')
        tree = self.git('write-tree')
        merge = self.git('commit-tree', tree, '-p', base_tip, '-p', branch_head, '-m', 'merge')
        self.assertEqual(split.resolve_diff_base('pull_request', merge, base_ref=base_tip, root=self.root), base_tip)
        outputs, log = self.run_filter(merge, event='pull_request', base=base_tip)
        self.assertNotIn('news_prototype/story_editor.py', log)
        self.assertEqual(outputs['python_studio_mode'], 'none')
        self.assertEqual(outputs['python_scheduler_smoke'], 'true')

    def test_actual_ci_filter_fetches_shallow_pr_and_push_history(self):
        self.put('news_prototype/story_editor.py', 'import os\n')
        news_head = self.commit(self.raid_head)
        self.put('raid_api.py', 'pass\n')
        head = self.commit(news_head)
        for event in ('pull_request', 'push'):
            with self.subTest(event=event):
                shallow = self.shallow_copy(head)
                outputs, log = self.run_filter(head, event=event, base=self.base,
                                               before=self.raid_head, root=shallow)
                self.assertIn('news_prototype/story_editor.py', log)
                self.assertIn('raid_api.py', log)
                self.assertEqual((outputs['python_studio'], outputs['python_studio_mode']),
                                 ('true', 'fast' if event == 'pull_request' else 'full'))
                self.assertEqual(outputs['python_core'], 'true')
                self.assertEqual(outputs['miniapp'], 'false')
        shallow = self.shallow_copy(head)
        outputs, _ = self.run_filter(head, event='pull_request', base='f' * 40, root=shallow)
        self.assertEqual(outputs, {'python_core': 'true', 'python_studio': 'true', 'python_studio_mode': 'full',
                                   'python_scheduler_smoke': 'false', 'miniapp': 'true', 'miniapp_mode': 'full',
                                   'snowball_miniapp': 'true', 'documentation': 'false'})

    def test_actual_ci_filter_routes_snowball_miniapp_separately(self):
        self.put('snowball_miniapp/app.js', 'export const x = 1;\n')
        self.put('snowball.html', '<!doctype html>\n')
        head = self.commit(self.raid_head)
        outputs, log = self.run_filter(head, event='pull_request', base=self.raid_head)
        self.assertIn('snowball_miniapp/app.js', log)
        self.assertEqual(outputs['snowball_miniapp'], 'true')
        # Страница и её исходники — не RAID: его сборка/тесты не запускаются.
        self.assertEqual(outputs['miniapp'], 'false')
        self.assertEqual(outputs['python_studio'], 'false')
        # Ядро Python всё же идёт: бот читает метку сборки снежной страницы
        # (snowball/web.py) и зашивает её в v=<id> кнопки Web App.
        self.assertEqual(outputs['python_core'], 'true')
        # Правка только страницы (без исходников) тоже включает снежную сборку.
        self.put('snowball.html', '<!doctype html><title>new</title>\n')
        page_head = self.commit(head)
        outputs, _ = self.run_filter(page_head, event='pull_request', base=head)
        self.assertEqual(outputs['snowball_miniapp'], 'true')
        self.assertEqual(outputs['miniapp'], 'false')
        # Правки RAID снежную сборку не запускают.
        self.put('miniapp_preview/app.js', '// raid\n')
        raid_head = self.commit(page_head)
        outputs, _ = self.run_filter(raid_head, event='pull_request', base=page_head)
        self.assertEqual(outputs['miniapp'], 'true')
        self.assertEqual(outputs['snowball_miniapp'], 'false')
        # Арт-кит сцены (snowball_art/) — часть снежной страницы: его правка
        # пересобирает снежную сборку, но не RAID.
        self.put('snowball_art/manifest.json', '{"version": 1}\n')
        art_head = self.commit(raid_head)
        outputs, log = self.run_filter(art_head, event='pull_request', base=raid_head)
        self.assertIn('snowball_art/manifest.json', log)
        self.assertEqual(outputs['snowball_miniapp'], 'true')
        self.assertEqual(outputs['miniapp'], 'false')

    def test_actual_ci_filter_keeps_release_note_fast_and_runs_itself_full(self):
        self.put('miniapp_preview/raid_magitech.html', '<li data-release="118">Old</li>\n')
        self.put('miniapp_preview/src/locale_en.js', '    118: "Old",\n')
        base = self.commit(self.raid_head)
        self.put('miniapp_preview/raid_magitech.html', '<li data-release="118">New</li>\n')
        self.put('miniapp_preview/src/locale_en.js', '    118: "New",\n')
        head = self.commit(base)
        outputs, _ = self.run_filter(head, event='pull_request', base=base)
        self.assertEqual((outputs['miniapp'], outputs['miniapp_mode']), ('true', 'fast'))
        self.assertEqual(outputs['python_studio'], 'false')
        self.assertEqual(outputs['python_core'], 'false')
        self.assertEqual(outputs['python_scheduler_smoke'], 'false')
        for extra in ('\n', '+structural\n', '-structural\n', '<div data-release="120">not a list item</div>\n'):
            with self.subTest(extra=extra):
                self.put('miniapp_preview/raid_magitech.html', '<li data-release="118">New</li>\n' + extra)
                unsafe = self.commit(base)
                outputs, _ = self.run_filter(unsafe, event='pull_request', base=base)
                self.assertEqual((outputs['miniapp'], outputs['miniapp_mode']), ('true', 'full'))
        self.put('miniapp_preview/raid_magitech.html', '<li data-release="118">New</li>\n')
        self.put('miniapp_preview/src/locale_en.js', '\0binary change')
        binary = self.commit(base)
        outputs, _ = self.run_filter(binary, event='pull_request', base=base)
        self.assertEqual((outputs['miniapp'], outputs['miniapp_mode']), ('true', 'full'))
        self.put('miniapp_preview/src/locale_en.js', '    118: "New",\n')
        self.put('miniapp_preview/raid_magitech.html', '<div>structural change</div>\n')
        structural = self.commit(head)
        outputs, _ = self.run_filter(structural, event='pull_request', base=head)
        self.assertEqual((outputs['miniapp'], outputs['miniapp_mode']), ('true', 'full'))
        self.put('tests/_ci_filter.sh', (split.ROOT / 'tests/_ci_filter.sh').read_text(encoding='utf-8') + '\n# changed\n')
        filter_head = self.commit(structural)
        outputs, _ = self.run_filter(filter_head, event='pull_request', base=structural)
        self.assertEqual((outputs['miniapp'], outputs['miniapp_mode']), ('true', 'full'))
        self.assertEqual((outputs['python_studio'], outputs['python_studio_mode']), ('true', 'full'))
        self.assertEqual(outputs['python_core'], 'true')
        self.put('tests/_suite_split.py', (split.ROOT / 'tests/_suite_split.py').read_text(encoding='utf-8') + '\n# changed\n')
        splitter_head = self.commit(filter_head)
        outputs, _ = self.run_filter(splitter_head, event='pull_request', base=filter_head)
        self.assertEqual((outputs['miniapp'], outputs['miniapp_mode']), ('true', 'full'))
        self.assertEqual((outputs['python_studio'], outputs['python_studio_mode']), ('true', 'full'))
        self.assertEqual(outputs['python_core'], 'true')
        self.put('.gitattributes', 'requirements.txt binary\n')
        attributes_head = self.commit(splitter_head)
        outputs, _ = self.run_filter(attributes_head, event='pull_request', base=splitter_head)
        self.assertEqual((outputs['miniapp'], outputs['miniapp_mode']), ('true', 'full'))
        self.assertEqual((outputs['python_studio'], outputs['python_studio_mode']), ('true', 'full'))
        self.assertEqual(outputs['python_core'], 'true')

    def test_unreviewed_dependency_and_ci_changes_keep_full_studio(self):
        for extra in ('Pillow>=10,<14\n', 'quickjs-ng==0.19.0\n', '-r other.txt\n'):
            with self.subTest(extra=extra):
                self.put('requirements.txt', 'motor>=3.6,<4\naiohttp>=3.10,<4\n' + extra)
                head = self.commit(self.raid_head)
                self.assertEqual(self.mode(self.files(head), head, pr=True), 'full')
        self.put('requirements.txt', 'motor>=3.6,<4\naiohttp>=3.10,<4\nquickjs-ng==0.18.0.2\n')
        self.put('requirements-test.txt', 'pytest>=7\n')
        head = self.commit(self.raid_head)
        self.assertEqual(self.mode(self.files(head), head, pr=True), 'full')
        self.put('.github/workflows/checks.yml', 'changed\n')
        head = self.commit(head)
        self.assertEqual(self.mode(self.files(head), head, pr=True), 'full')
        self.put('tests/_worker_test_utils.py', 'pass\n')
        utility_head = self.commit(head)
        outputs, _ = self.run_filter(utility_head, event='pull_request', base=head)
        self.assertEqual((outputs['python_studio'], outputs['python_studio_mode']), ('true', 'full'))
        self.assertEqual(outputs['python_core'], 'true')

    def test_shared_files_with_changed_modes_or_symlinks_are_not_exempt(self):
        requirements = self.root / 'requirements.txt'
        requirements.chmod(0o755)
        executable = self.commit(self.raid_head)
        self.assertEqual(self.mode(self.files(executable, base=self.raid_head), executable,
                                   pr=True, base=self.raid_head), 'full')
        requirements.unlink()
        requirements.symlink_to('other-requirements.txt')
        self.put('other-requirements.txt', 'motor>=3.6,<4\n')
        symlink = self.commit(self.raid_head)
        self.assertEqual(self.mode(self.files(symlink, base=self.raid_head), symlink,
                                   pr=True, base=self.raid_head), 'full')
        setup = self.root / 'app_setup.py'
        setup.unlink()
        setup.symlink_to('other_setup.py')
        self.put('other_setup.py', SCHEDULER_AFTER)
        linked_setup = self.commit(symlink)
        files = self.files(linked_setup, base=symlink)
        self.assertEqual(self.mode(files, linked_setup, pr=True, base=symlink), 'fast')
        self.assertEqual(self.mode(files, linked_setup, pr=False, base=symlink), 'full')

    def test_shared_scheduler_or_existing_job_changes_keep_studio_coverage(self):
        changed_job = SCHEDULER_AFTER.replace(
            'await ensure_daily_schedule(db)', 'await ensure_daily_schedule(db)\n        await deliver_owner_news_trial()',
        )
        news_line = next(line for line in SCHEDULER_AFTER.splitlines(keepends=True)
                         if 'scheduler.add_job(deliver_owner_news_trial,' in line)
        moved_job = SCHEDULER_AFTER.replace(DAILY_REGISTRATION, '').replace(news_line, DAILY_REGISTRATION + news_line)
        changed_studio = SCHEDULER_AFTER.replace(
            "scheduler.add_job(deliver_owner_news_trial, 'interval', minutes=1",
            "scheduler.add_job(deliver_owner_news_trial, 'interval', minutes=2",
        )
        for source in (changed_job, moved_job, changed_studio):
            with self.subTest(source=source):
                self.assertNotEqual(source, SCHEDULER_AFTER)
                self.put('app_setup.py', source)
                head = self.commit(self.raid_head)
                files = self.files(head, base=self.raid_head)
                self.assertEqual(self.mode(files, head, pr=True, base=self.raid_head), 'fast')
                self.assertEqual(self.mode(files, head, pr=False, base=self.raid_head), 'full')

    def test_studio_and_video_changes_are_not_hidden_by_safe_raid_changes(self):
        self.put('news_prototype/story_editor.py', 'import os\n')
        news_head = self.commit(self.raid_head)
        self.assertEqual(self.mode(self.files(news_head), news_head, pr=True), 'fast')
        self.assertEqual(self.mode(self.files(news_head), news_head, pr=False), 'full')
        self.put('video_prototype/render.py', 'pass\n')
        video_head = self.commit(news_head)
        self.assertEqual(self.mode(self.files(video_head), video_head, pr=True), 'full')

    def test_complete_push_range_renames_and_missing_history_fail_safely(self):
        self.put('news_prototype/story_editor.py', 'pass\n')
        news_head = self.commit(self.raid_head)
        self.put('raid_api.py', 'pass\n')
        final = self.commit(news_head)
        self.assertEqual(split.resolve_diff_base('push', final, before=self.raid_head, root=self.root), self.raid_head)
        self.assertEqual(split.resolve_diff_base('pull_request', final, base_ref=self.raid_head, root=self.root), self.raid_head)
        files = self.files(final, base=self.raid_head)
        self.assertIn('news_prototype/story_editor.py', files, 'an earlier commit in the push must be included')
        self.assertIn('raid_api.py', files)
        self.assertEqual(self.mode(files, final, pr=True, base=self.raid_head), 'fast')
        self.assertEqual(split.resolve_diff_base('push', final, before='0' * 40, root=self.root), None)
        self.assertIsNone(split.resolve_diff_base('pull_request', final, base_ref='missing-ref', root=self.root))
        self.assertEqual(split.changed_files_for_revisions('a' * 40, final, root=self.root), ['ALL'])
        self.assertEqual(split.changed_files_for_revisions('HEAD~1', final, root=self.root), ['ALL'])
        (self.root / 'news_prototype/story_editor.py').rename(self.root / 'other.py')
        renamed = self.commit(final)
        paths = self.files(renamed, base=final)
        self.assertEqual(set(paths), {'news_prototype/story_editor.py', 'other.py'})
        self.assertEqual(self.mode(paths, renamed, pr=True, base=final), 'full')
        self.put('strange\nname.py', 'pass\n')
        unusual = self.commit(renamed)
        self.assertEqual(self.files(unusual, base=renamed), ['ALL'])


def test_only_controller_sweeps_shared_test_databases(monkeypatch):
    from types import SimpleNamespace
    from tests import conftest
    calls = []
    monkeypatch.setattr(conftest, '_sweep_test_dbs', lambda: calls.append('sweep'))
    controller = SimpleNamespace(config=SimpleNamespace())
    worker = SimpleNamespace(config=SimpleNamespace(workerinput={}))
    conftest.pytest_sessionstart(controller)
    conftest.pytest_sessionstart(worker)
    conftest.pytest_sessionfinish(worker, 0)
    assert calls == ['sweep']
    conftest.pytest_sessionfinish(controller, 0)
    assert calls == ['sweep', 'sweep']


class ImpactObserverTests(unittest.TestCase):
    def test_relative_local_previous_and_long_imports(self):
        from tests._impact import select
        sources = {'pkg/feature.py': '', 'pkg/adapter.py': 'def run():\n    from . import feature',
                   'pkg/old.py': '', 'api.py': 'import pkg.adapter as service',
                   'tests/test_now.py': 'from pkg.adapter import run',
                   'tests/test_old.py': 'import pkg.old', 'tests/test_far.py': 'import api',
                   'tests/test_else.py': ''}
        tests = {p for p in sources if p.startswith('tests/')}
        plan, distant, reason = select(['pkg/feature.py'], sources, tests, {'pkg/old.py': 'from .feature import f'})
        self.assertFalse(reason)
        self.assertEqual(set(plan), {'tests/test_now.py', 'tests/test_old.py'})
        self.assertEqual(set(distant), {'tests/test_far.py'})
        self.assertIn('pkg/adapter.py', plan['tests/test_now.py'])

    def test_unknown_mixed_and_incomplete_inputs_are_wide(self):
        from tests._impact import select
        tests = {'tests/test_only.py', 'tests/test_other.py'}
        sources = dict.fromkeys(tests | {'isolated.py', 'config.py', 'handlers/music.py'}, '')
        for paths in ([], ['isolated.py'], ['config.py'], ['handlers/music.py'],
                      ['removed.py', 'tests/test_only.py'], ['requirements.txt'], ['tests/conftest.py']):
            with self.subTest(paths=paths):
                chosen, _, reason = select(paths, sources, tests)
                self.assertEqual(set(chosen), tests)
                self.assertTrue(reason)
        self.assertTrue(select(['tests/test_only.py'], sources | {'bad.py': 'def ('}, tests)[2])
        self.assertEqual(set(select(['tests/test_only.py', 'docs/x.md'], sources, tests)[0]), {'tests/test_only.py'})

    def test_audited_contracts_against_real_tree(self):
        from tests._impact import CONTRACTS, COMMON, select
        tests = {p.relative_to(split.ROOT).as_posix() for p in (split.ROOT/'tests').glob('test_*.py')}
        self.assertLessEqual(COMMON, tests)
        for path, names in CONTRACTS.items():
            self.assertTrue((split.ROOT/path).is_file(), path)
            self.assertLessEqual({'tests/test_'+n+'.py' for n in names.split()}, tests)
        sources = dict.fromkeys(tests | {'key_rotation.py', 'handlers/music.py', 'news_prototype/editorial_meeting.py'}, '')
        for path, required in [('handlers/music.py', {'music', 'response_choice', 'outgoing_voice', 'user_menu', 'voice_bot_reply'}),
                               ('key_rotation.py', {'owner_daily', 'owner_discovery', 'owner_news_actions',
                                                    'owner_panel_status_navigation', 'general_bulletin_selection', 'news_owner_panel'}),
                               ('news_prototype/editorial_meeting.py', {'general_editorial'})]:
            chosen, _, reason = select([path], sources, tests)
            self.assertFalse(reason)
            self.assertLessEqual({'tests/test_'+n+'.py' for n in required}, chosen.keys())
            self.assertNotIn('tests/test_raid_api.py', chosen)

    def test_observer_pr_push_and_rename_without_routing_outputs(self):
        from unittest.mock import patch
        from tests import _impact as observer
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            _git(root, 'init', '-q')
            _put(root, 'feature.py', 'value = 1')
            _put(root, 'tests/test_one.py', 'import feature')
            _put(root, 'tests/test_two.py', '')
            base = _commit(root)
            _put(root, 'feature.py', 'value = 2')
            head = _commit(root, base)
            original = observer.git
            def snapshot(*args):
                # commit-tree creates no refs. Substitute the fixture HEAD only.
                if args == ('rev-parse', 'HEAD'):
                    return head.encode()
                return original(*args)
            tests = {'tests/test_one.py', 'tests/test_two.py'}
            from contextlib import chdir
            with chdir(root), patch.object(observer, 'git', snapshot), patch.dict(os.environ, CI_BEFORE=base, CI_PR_BASE_SHA=base):
                for event in ('pull_request', 'push'):
                    os.environ['CI_EVENT_NAME'] = event
                    self.assertEqual(set(observer.analyze([], tests)[0]), {'tests/test_one.py'})
                (root/'feature.py').rename(root/'other.py')
                head = _commit(root, head)
                self.assertEqual(set(observer.analyze([], tests)[0]), tests)


class MusicPilotTests(unittest.TestCase):
    def test_media_profiles_cover_contracts_and_reject_mixed_changes(self):
        from tests._pr_pilot import MEDIA, audited
        from tests import _impact as impact
        for source, profile in MEDIA.items():
            with self.subTest(source=source):
                self.assertEqual(audited({source}), profile)
                self.assertIsNone(audited({source, 'handlers/music.py'}))
                self.assertIsNone(audited({source, 'README.md'}))
                self.assertTrue(all((split.ROOT / name).is_file() for name in profile))
                for name in impact.CONTRACTS[source].split():
                    self.assertIn('tests/test_' + name + '.py', profile)
        self.assertIsNone(audited(set(MEDIA)))


    def test_real_git_gate(self):
        from tests._pr_pilot import AUDITED, MEDIA, EDITORIAL
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            _git(root, 'init', '-q')
            for path in AUDITED | {'handlers/music.py', 'ai_music_query.py', 'tests/__init__.py'}:
                _put(root, path, '')
            for source, profile in (MEDIA | EDITORIAL).items():
                _put(root, source, '')
                for test in profile:
                    path = root / test
                    previous = path.read_text() if path.exists() else ''
                    _put(root, test, previous + 'import ' + source[:-3].replace('/', '.') + '\n')
            for name in ('_pr_pilot.py', '_impact.py', '_suite_split.py'):
                _put(root, 'tests/' + name, (split.ROOT / 'tests' / name).read_text())
            base = _commit(root)

            def run(**overrides):
                head = _commit(root, base)
                (root / '.git/HEAD').write_text(head + '\n')
                env = dict(os.environ, CI_EVENT_NAME='pull_request', CI_PR_BASE_SHA=base,
                           CI_SCHEDULER_SMOKE='false', CI_STUDIO_MODE='none')
                return set(subprocess.check_output(['python3', '-B', '-m', 'tests._pr_pilot'], cwd=root,
                                                   env={**env, **overrides}, text=True).split())

            self.assertFalse(run())
            for source, profile in EDITORIAL.items():
                _put(root, source, 'pass\n')
                self.assertFalse(run())
                self.assertEqual(run(CI_STUDIO_MODE='full'), profile)
                self.assertFalse(run(CI_STUDIO_MODE='full', CI_EVENT_NAME='push'))
                _put(root, source, '')
            for source in EDITORIAL:
                _put(root, source, 'pass\n')
            self.assertEqual(run(CI_STUDIO_MODE='full'), set.union(*EDITORIAL.values()))
            for source in EDITORIAL:
                _put(root, source, '')
            for source, profile in MEDIA.items():
                _put(root, source, 'pass\n')
                self.assertEqual(run(), profile)
                self.assertFalse(run(CI_EVENT_NAME='push'))
                _put(root, source, '')
            _put(root, 'handlers/music.py', 'pass\n')
            self.assertEqual(run(), AUDITED)
            self.assertFalse(run(CI_EVENT_NAME='push'))
            self.assertFalse(run(CI_SCHEDULER_SMOKE='true'))
            self.assertFalse(run(CI_PR_BASE_SHA='0'*40))
            _put(root, 'ai_music_query.py', 'pass\n')
            self.assertEqual(run(), AUDITED)
            _put(root, 'README.md', 'mixed')
            self.assertFalse(run())
            (root / 'README.md').unlink()
            _put(root, 'handlers/music.py', 'invalid(')
            self.assertFalse(run())
            (root / 'handlers/music.py').unlink()
            self.assertFalse(run())


if __name__ == '__main__':
    unittest.main()
