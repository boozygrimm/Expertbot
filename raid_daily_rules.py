"""Versioned Daily Contract rules for ranking during the Advent rollout.

The #135 and #136 endpoints retain their released board mapping. Newer clients
report the frozen challenge and share a previous board only when its scores are
comparable; otherwise a challenge-keyed board keeps different battles apart.
A #135 missing-pack fallback can be ambiguous on days 6, 13 and 20, so its
unmarked historical board is never assumed to contain just one rule there.
"""
from dataclasses import dataclass
from datetime import datetime
from functools import lru_cache
import json
from pathlib import Path
from typing import Any

PACK_DIR = Path(__file__).resolve().parent / 'miniapp_preview' / 'content' / 'advent'
DECEMBER = '2026-12'
CHALLENGES = frozenset({'', 'fast_boss', 'double_boss', 'fast_double_boss'})


@dataclass(frozen=True)
class DailyRule:
    day_num: int | None
    challenge: str


@dataclass(frozen=True)
class DailyRuleComparison:
    current: DailyRule
    legacy: DailyRule
    # Old scores have no pack/version marker, so all possible old rules belong
    # to the unverified board even when only one fixture can represent it.
    legacy_challenges: frozenset[str]
    isolated: bool


def _json(filename: str) -> Any:
    return json.loads((PACK_DIR / filename).read_text(encoding='utf-8'))


def _challenge(rules: Any, day: int) -> str:
    if not isinstance(rules, list):
        return ''
    for rule in rules:
        if isinstance(rule, bool):
            continue
        if isinstance(rule, int) and rule == day:
            return 'fast_boss'
        if isinstance(rule, dict) and rule.get('day') == day:
            value = rule.get('challenge') or 'fast_boss'
            if not isinstance(value, str) or value not in CHALLENGES:
                raise ValueError('Invalid Daily Contract challenge')
            return value
    return ''


def _rule_for_date(date: str, *, current: bool, manifest: str = 'manifest-v3.json') -> DailyRule:
    # December is embedded in every client; the original triple was fixed.
    if date[:7] == DECEMBER:
        day = int(date[-2:])
        if day > 25:
            return DailyRule(None, '')
        if current:
            return DailyRule(day, _challenge(_json('star_schedule_fixes.json')[DECEMBER], day))
        return DailyRule(day, 'fast_boss' if day in (6, 13, 20) else '')

    # The newest client embeds an annual cycle after the last published v3
    # month. The released v1/v2 indexes remain frozen, and v3 reports the
    # actual challenge, so different old/offline fights still get safe boards.
    if current and manifest == 'manifest-v3.json' and date[:7] >= '2027-12':
        day = int(date[-2:])
        if day > 25:
            return DailyRule(None, '')
        month = int(date[5:7])
        if month == 12:
            star_days = _json('star_schedule_fixes.json')[DECEMBER]
        else:
            suffix = '-v2' if month <= 2 else ''
            star_days = _json(f'2027-{month:02d}{suffix}.json').get('starDays')
        return DailyRule(day, _challenge(star_days, day))

    index = _json(manifest if current else 'manifest.json')
    months = index.get('months') if isinstance(index, dict) else None
    if not isinstance(months, list):
        raise ValueError('Invalid Advent manifest')
    matches = [m for m in months if isinstance(m, dict)
               and isinstance(m.get('from'), str) and isinstance(m.get('to'), str)
               and m['from'] <= date <= m['to']]
    if len(matches) > 1:
        raise ValueError('Overlapping Advent months')
    if not matches:
        return DailyRule(None, '')
    month = matches[0]
    start = datetime.strptime(month['from'], '%Y-%m-%d')
    day = (datetime.strptime(date, '%Y-%m-%d') - start).days + 1
    if not 1 <= day <= 25:
        return DailyRule(None, '')
    filename = month.get('pack')
    if not isinstance(filename, str) or Path(filename).name != filename or not filename.endswith('.json'):
        raise ValueError('Invalid Advent pack name')
    pack = _json(filename)
    if not isinstance(pack, dict) or pack.get('id') != month.get('id'):
        raise ValueError('Invalid Advent pack')
    star_days = pack.get('starDays')
    challenge = _challenge(star_days, day)
    # The new client migrates old cached winter packs by adding only missing
    # rules. Mirror that logic even if a current pack has not been refreshed.
    if current and not any((item == day if isinstance(item, int) and not isinstance(item, bool)
                            else isinstance(item, dict) and item.get('day') == day)
                           for item in (star_days if isinstance(star_days, list) else [])):
        challenge = _challenge(_json('star_schedule_fixes.json').get(month['id'], []), day)
    return DailyRule(day, challenge)


def _compare_rules(date: str, manifest: str) -> DailyRuleComparison:
    try:
        parsed = datetime.strptime(date, '%Y-%m-%d')
    except (TypeError, ValueError):
        raise ValueError('Invalid Daily Contract date') from None
    if parsed.strftime('%Y-%m-%d') != date:
        raise ValueError('Invalid Daily Contract date')
    current = _rule_for_date(date, current=True, manifest=manifest)
    legacy = _rule_for_date(date, current=False)
    possible = {legacy.challenge}
    if date[:7] != DECEMBER and (legacy.day_num is not None or current.day_num is not None):
        # No downloaded manifest: the old client plays a normal no-window run.
        possible.add('')
        # A manifest with a missing or empty pack is different: #135 inherited
        # December's defaults, making days 6, 13 and 20 fast-boss battles. Use
        # both indexes in case an old cached manifest knew a newer month.
        if any(day in (6, 13, 20) for day in (legacy.day_num, current.day_num)):
            possible.add('fast_boss')
    isolated = any(challenge != current.challenge for challenge in possible)
    return DailyRuleComparison(current, legacy, frozenset(possible), isolated)


@lru_cache(maxsize=512)
def spring_daily_rules(date: str) -> DailyRuleComparison:
    """The #136 endpoint must keep using its frozen spring index and boards."""
    return _compare_rules(date, 'manifest-v2.json')


@lru_cache(maxsize=512)
def daily_rules(date: str) -> DailyRuleComparison:
    """Rules of the newest, fully downloaded Advent pack."""
    return _compare_rules(date, 'manifest-v3.json')


def latest_challenges(date: str) -> frozenset[str]:
    """Plausible frozen contracts, including offline and older-client runs."""
    latest, spring = daily_rules(date), spring_daily_rules(date)
    return frozenset({latest.current.challenge, spring.current.challenge}
                     | latest.legacy_challenges | spring.legacy_challenges)


def latest_board_rules(date: str, challenge: Any) -> str | None:
    """Select an existing safe board, or a new board keyed by actual challenge.

    Old endpoints cannot be migrated because #135 never reported its rules.
    The spring v2 board is safe when isolated, since #136 does report them.
    The legacy v1 board is safe only if all possible #135 rules match. An old
    cached index may contain a newer month even though the public index is now
    frozen; conservatively consider the new index's partial-pack fallback too.
    """
    if not isinstance(challenge, str) or challenge not in latest_challenges(date):
        return None
    latest, spring = daily_rules(date), spring_daily_rules(date)
    if challenge == spring.current.challenge:
        if spring.isolated or latest.legacy_challenges == frozenset({challenge}):
            return 'current'
    elif challenge in spring.legacy_challenges and latest.legacy_challenges == frozenset({challenge}):
        return 'legacy'
    return f'v3:{challenge}'
