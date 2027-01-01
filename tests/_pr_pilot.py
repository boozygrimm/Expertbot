"""Narrow PR-only gate; empty stdout means use the ordinary core suite."""
import os
from pathlib import Path

from tests import _impact as impact


SOURCES = {'handlers/music.py', 'ai_music_query.py'}
AUDITED = {'tests/test_' + name + '.py' for name in (
    'music', 'response_choice', 'outgoing_voice', 'user_menu', 'voice_bot_reply',
    'help_and_gossip_independence', 'documentation', 'health_monitor')}


def files(names):
    return {'tests/test_' + name + '.py' for name in names.split()}


# Reviewed snapshots, deliberately independent of the live graph.
MEDIA_COMMON = files("""
documentation general_auto health_monitor help_and_gossip_independence news_owner_panel
outgoing_voice owner_daily raid_daily_rivals raid_leaderboard_rivals snowball_handlers
user_menu voice_bot_reply voice_history_context
""")
MEDIA = {
    'handlers/voice_rec.py': MEDIA_COMMON | files("""
        voice_settings_permissions
    """),
    'handlers/image_gen.py': MEDIA_COMMON | files("""
        bender_tone bulletin_manual_video direct_photo general_bulletin_selection
        general_news_panel image_providers owner_bulletin_direct_panel owner_bulletin_panel
        owner_bulletin_video_review owner_control_panel owner_legacy_news owner_manual_media
        owner_news_actions owner_post_sender owner_tools_panel owner_video_sender response_choice
        search_images snowball_owner_panel snowball_uk_draft
    """),
    'handlers/bender_clip.py': MEDIA_COMMON | files("""
        bender_clip bender_fallback_integration bender_media_history bender_tone direct_photo
        owner_control_panel owner_news_trial owner_tools_panel response_choice search_images
        voice_studio_integration
    """),
}


MEETING = files('documentation general_cycle general_editorial general_scout health_monitor')
EDITORIAL = {
    'news_prototype/editorial_meeting.py': MEETING,
    'news_prototype/editorial_worker.py': MEETING | files("""
        general_reserve news_owner_panel owner_bulletin_panel owner_control_panel
        owner_legacy_news owner_navigation owner_news_actions owner_panel_status_navigation
    """),
}


def audited(changes):
    if changes and changes <= SOURCES:
        return AUDITED
    if changes and changes <= EDITORIAL.keys():
        return set.union(*(EDITORIAL[path] for path in changes))
    if len(changes) == 1:
        return MEDIA.get(next(iter(changes)))
    return None


def pilot():
    if os.getenv('CI_EVENT_NAME') != 'pull_request' or os.getenv('CI_SCHEDULER_SMOKE') != 'false':
        return []
    head = impact.git('rev-parse', 'HEAD').decode().strip()
    base = impact.split.resolve_diff_base('pull_request', head, base_ref=os.getenv('CI_PR_BASE_SHA', ''))
    if not base:
        return []
    changes = set(impact.split.changed_files_for_revisions(base, head))
    expected = audited(changes)
    if not expected:
        return []
    # Only an audited editorial plan may replace a scheduled studio job.
    required_mode = 'full' if changes <= EDITORIAL.keys() else 'none'
    if os.getenv('CI_STUDIO_MODE') != required_mode:
        return []
    modified = impact.git('diff', '--no-renames', '--diff-filter=M', '--name-only', '-z', base, head)
    if set(modified.decode().split('\0')[:-1]) != changes:
        return []
    tests = {str(p) for p in Path('tests').glob('test_*.py')}
    plan, _, reason = impact.analyze([], tests)
    return sorted(plan) if not reason and set(plan) == expected else []


if __name__ == '__main__':
    print(' '.join(pilot()))
