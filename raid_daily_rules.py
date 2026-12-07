"""Versioned Daily Contract rules for ranking during the Advent rollout.

Old clients cannot report which pack they loaded. Keep their rankings separate
on days with changed boss mechanics, and on pack-based star days where an old
client without a pack can still play a normal no-window contract. Both boards
use the same date, seed, mech and engine; only scores from comparable rules are
shown together on the current board.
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


def _rule_for_date(date: str, *, current: bool) -> DailyRule:
    # December is embedded in every client; the original triple was fixed.
    if date[:7] == DECEMBER:
        day = int(date[-2:])
        if day > 25:
            return DailyRule(None, '')
        if current:
            return DailyRule(day, _challenge(_json('star_schedule_fixes.json')[DECEMBER], day))
        return DailyRule(day, 'fast_boss' if day in (6, 13, 20) else '')

    index = _json('manifest-v2.json' if current else 'manifest.json')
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


@lru_cache(maxsize=512)
def daily_rules(date: str) -> DailyRuleComparison:
    try:
        parsed = datetime.strptime(date, '%Y-%m-%d')
    except (TypeError, ValueError):
        raise ValueError('Invalid Daily Contract date') from None
    if parsed.strftime('%Y-%m-%d') != date:
        raise ValueError('Invalid Daily Contract date')
    current = _rule_for_date(date, current=True)
    legacy = _rule_for_date(date, current=False)
    # For downloaded months the old build can also lack its manifest/pack and
    # play a no-window normal contract. Its untagged results are unverifiable.
    isolated = current.challenge != legacy.challenge or bool(current.challenge and date[:7] != DECEMBER)
    return DailyRuleComparison(current, legacy, isolated)
