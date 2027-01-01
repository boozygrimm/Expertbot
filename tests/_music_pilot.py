"""Narrow PR-only gate; empty stdout means use the ordinary core suite."""
import os
from pathlib import Path

from tests import _impact as impact


SOURCES = {'handlers/music.py', 'ai_music_query.py'}
AUDITED = {'tests/test_' + name + '.py' for name in (
    'music', 'response_choice', 'outgoing_voice', 'user_menu', 'voice_bot_reply',
    'help_and_gossip_independence', 'documentation', 'health_monitor')}


def pilot():
    if os.getenv('CI_EVENT_NAME') != 'pull_request' or os.getenv('CI_SCHEDULER_SMOKE') != 'false':
        return []
    head = impact.git('rev-parse', 'HEAD').decode().strip()
    base = impact.split.resolve_diff_base('pull_request', head, base_ref=os.getenv('CI_PR_BASE_SHA', ''))
    if not base:
        return []
    changes = set(impact.split.changed_files_for_revisions(base, head))
    if not changes or not changes <= SOURCES:
        return []
    modified = impact.git('diff', '--no-renames', '--diff-filter=M', '--name-only', '-z', base, head)
    if set(modified.decode().split('\0')[:-1]) != changes:
        return []
    tests = {str(p) for p in Path('tests').glob('test_*.py')}
    plan, _, reason = impact.analyze([], tests)
    return sorted(plan) if not reason and set(plan) == AUDITED else []


if __name__ == '__main__':
    print(' '.join(pilot()))
