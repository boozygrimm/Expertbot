"""Read-only experiment: compare a Python test plan with the existing CI jobs.

Run from the repository root: python -m tests._impact handlers/music.py
No imports of application modules, writes to GITHUB_OUTPUT or pytest execution.
"""
from __future__ import annotations

import ast
from collections import defaultdict, deque
import html
import os
from pathlib import Path
import subprocess
import sys
import time

from tests import _suite_split as split

# Non-import contracts: intents, message transport, shared stores and protocols.
CONTRACTS = {
    'handlers/music.py': 'music response_choice outgoing_voice user_menu voice_bot_reply help_and_gossip_independence',
    'ai_music_query.py': 'music response_choice outgoing_voice user_menu voice_bot_reply help_and_gossip_independence',
    'handlers/image_gen.py': 'image_providers',
    'handlers/bender_clip.py': 'bender_clip bender_fallback_integration bender_media_history outgoing_voice voice_studio_integration',
    'handlers/voice_rec.py': 'outgoing_voice voice_bot_reply',
    'key_rotation.py': ('general_editorial general_reserve general_bulletin_selection news_owner_panel '
                        'owner_daily owner_discovery owner_news_actions owner_panel_status_navigation'),
    'news_prototype/editorial_meeting.py': 'general_editorial',
    'news_prototype/editorial_worker.py': 'general_editorial general_cycle',
    'news_prototype/paper_dispatch.py': 'paper_shadow news_owner_panel paper_bridge',
    'news_prototype/paper_handoff.py': 'paper_shadow paper_bridge',
    'handlers/news_owner_panel.py': 'news_owner_panel paper_shadow',
}
COMMON = {'tests/test_documentation.py', 'tests/test_health_monitor.py'}
SHARED = {'config.py', 'database.py', 'app_setup.py', 'main.py', 'bot_instance.py'}


def imports(path, source):
    package = path.split('/')[:-1]
    for node in ast.walk(ast.parse(source, filename=path)):
        if isinstance(node, ast.Import):
            yield from (alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            prefix = package[:len(package)-node.level+1] if node.level else []
            module = '.'.join(prefix + ([node.module] if node.module else []))
            yield module
            for alias in node.names:
                yield f'{module}.{alias.name}'


def graph(sources, previous=None):
    modules = {p[:-3].replace('/', '.'): p for p in sources}
    reverse = defaultdict(set)
    # Unchanged files have the same edges. Deletions and renames fall back before this.
    for snapshot in (sources, previous or {}):
        for path, source in snapshot.items():
            for name in imports(path, source):
                if name in modules:
                    reverse[modules[name]].add(path)
    return reverse


def paths_to_tests(start, reverse, tests):
    queue = deque([(start,)])
    seen = {start}
    while queue:
        chain = queue.popleft()
        path = chain[-1]
        if path in tests:
            yield path, chain
        for parent in sorted(reverse.get(path, ())):
            if parent not in seen:
                seen.add(parent)
                queue.append(chain + (parent,))


def select(changes, sources, tests, previous=None):
    """Return candidate reasons, longer import paths for comparison, fallback reason."""
    def full(reason):
        return dict.fromkeys(tests, reason), {}, reason

    if not changes:
        return full('нет надёжного списка изменений')
    relevant = [p for p in changes if not split._is_doc_or_design_asset(p)]
    if not relevant:
        return {p: 'документация' for p in tests if p == 'tests/test_documentation.py'}, {}, ''
    for path in sorted(relevant):
        if (path not in sources or path in SHARED or path.endswith('/__init__.py')
                or (path.startswith('tests/') and path not in tests)):
            return full('общий, удалённый или неизвестный путь: ' + path)
    try:
        reverse = graph(sources, previous)
    except (SyntaxError, ValueError, UnicodeError, RecursionError):
        return full('ошибка разбора Python')
    plan, distant = {}, {}
    for path in relevant:
        hits = dict(paths_to_tests(path, reverse, tests))
        contracts = {'tests/test_' + name + '.py' for name in CONTRACTS.get(path, '').split()}
        if contracts - tests:
            return full('нет обязательного теста: ' + min(contracts - tests))
        for test in contracts:
            plan[test] = 'контракт: ' + path
        for test, chain in hits.items():
            # The command router also imports unrelated games. For the audited music
            # entry points retain direct tests and explicit cross-feature contracts;
            # report paths via these broad dispatchers for review instead of hiding them.
            hub = (path in {'handlers/music.py', 'ai_music_query.py'} and len(chain) > 2
                   and chain[1] in {'app_setup.py', 'handlers/ex_logic.py', 'handlers/user_menu.py', 'ai_logic.py'})
            target = plan if len(chain) <= 3 and not hub else distant
            target.setdefault(test, ' → '.join(chain))
        if not contracts and not any(len(c) <= 3 for c in hits.values()):
            return full('нет близкого покрытия: ' + path)
    for test in COMMON & tests:
        plan.setdefault(test, 'общая гарантия')
    return plan, {t: why for t, why in distant.items() if t not in plan}, ''


def git(*args):
    return subprocess.check_output(['git', *args], stderr=subprocess.DEVNULL)


def analyze(changes, tests):
    try:
        before = {}
        if not changes:
            head = git('rev-parse', 'HEAD').decode().strip()
            base = split.resolve_diff_base(os.getenv('CI_EVENT_NAME'), head,
                before=os.getenv('CI_BEFORE', ''), base_ref=os.getenv('CI_PR_BASE_SHA', ''), root=Path.cwd())
            if not base:
                return select([], {}, tests)
            # A rename includes a deletion; never silently drop the original path.
            changes = git('diff', '--no-renames', '--name-only', '-z', base, head).decode().split('\0')[:-1]
            if git('diff', '--no-renames', '--name-only', '--diff-filter=DT', '-z', base, head):
                return dict.fromkeys(tests, 'удаление или смена типа'), {}, 'удаление или смена типа'
            modified = git('diff', '--name-only', '--diff-filter=M', '-z', base, head, '--', '*.py')
            for path in modified.decode().split('\0')[:-1]:
                before[path] = git('show', f'{base}:{path}')
        paths = git('ls-files', '-z', '*.py').decode().split('\0')[:-1]
        sources = {p: Path(p).read_bytes() for p in paths if not Path(p).is_symlink()}
        return select(changes, sources, tests, before)
    except (OSError, subprocess.CalledProcessError, UnicodeError):
        return select([], {}, tests)


def main(args):
    start = time.perf_counter()
    buckets = {p.relative_to(split.ROOT).as_posix(): split.classify_test_file(p)
               for p in (split.ROOT/'tests').glob('test_*.py')}
    tests = set(buckets)
    plan, distant, reason = analyze(args, tests)
    lines = [f'Кандидат: {len(plan)}/{len(tests)} файлов; прочие связи вне плана: {len(distant)}.',
             f'Анализ: {time.perf_counter()-start:.2f} с. Это не замер экономии.']
    if reason:
        lines.append('Полный набор: ' + reason)
    mode = os.getenv('CURRENT_STUDIO')
    if mode:
        current = {p for p, b in buckets.items() if (os.getenv('CURRENT_CORE') == 'true' if b == 'core'
                   else mode == 'full' or (mode == 'fast' and b == 'studio_fast'))}
        lines.append(f'Сейчас целиком: {len(current)}; только сейчас: {len(current-plan.keys())}; только кандидат: {len(plan.keys()-current)}.')
        if os.getenv('CURRENT_SMOKE') == 'true':
            lines.append('Два отдельных сценария расписания не считаются полными файлами.')
        if current - plan.keys():
            lines.append('Только сейчас: ' + ', '.join(sorted(current-plan.keys())))
        if plan.keys() - current:
            lines.append('Только кандидат: ' + ', '.join(sorted(plan.keys()-current)))
    for title, rows in [('План', plan), ('Прочие связи для проверки', distant)]:
        lines.append(title)
        lines.extend(f'{p}: {rows[p]}' for p in sorted(rows))
    text = '\n'.join(lines)
    if os.getenv('GITHUB_STEP_SUMMARY'):
        with open(os.environ['GITHUB_STEP_SUMMARY'], 'a', encoding='utf-8') as out:
            print('### Наблюдение · Python tests/ (не управляет запуском)\n<pre>' + html.escape(text) + '</pre>', file=out)
    else:
        print(text)


if __name__ == '__main__':
    main(sys.argv[1:])
