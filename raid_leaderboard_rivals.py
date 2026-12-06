"""Shared, scheduled RAID leaderboard entries based on completed game fixtures.

Only the server writes these runs. The public API serializes exactly the same
fields as for any other player. Fixtures and schedule version 1 must remain
immutable: old target run IDs are part of saved Beer Challenges.
"""
from copy import deepcopy
from datetime import datetime, timezone
from functools import lru_cache
import hashlib
import json
import logging
from pathlib import Path
import time
from typing import Any

from pymongo.errors import BulkWriteError, DuplicateKeyError

logger = logging.getLogger(__name__)

DAY_MS = 24 * 60 * 60 * 1000
MAX_DAILY_RUNS = 15
FIXTURES_PER_PILOT = 4
BACKFILL_DAYS_PER_PASS = 7
# Telegram IDs are positive, and Android guests are in [-9_999_999_998,
# -1_000_000_000]. This fixed range is disjoint and safe in JavaScript.
RIVAL_ID_BASE = -10_000_000_001
# Match the ordinary guest callsign format; IDs remain independent of names.
# The coprime stride makes the four-digit suffix stable and distinct per pilot.
NAMES = tuple(f'Пилот #{(5839 + 6307 * index) % 10000:04d}' for index in range(32))
FIXTURE_FILE = Path(__file__).resolve().parent / 'raid_data' / 'leaderboard_runs_v1.json'


def pilot_name(tg_id: Any) -> str | None:
    """Current callsign for one of our reserved IDs; other users are untouched."""
    if isinstance(tg_id, bool) or not isinstance(tg_id, int):
        return None
    index = RIVAL_ID_BASE - tg_id
    return NAMES[index] if 0 <= index < len(NAMES) else None


@lru_cache(maxsize=1)
def fixture_pools() -> list[list[dict[str, Any]]]:
    """Read immutable, offline-recorded runs; included in the production image."""
    with FIXTURE_FILE.open(encoding='utf-8') as file:
        data = json.load(file)
    pools = data.get('categories')
    if data.get('version') != 1 or not isinstance(pools, list) or len(pools) != 6:
        raise ValueError('Invalid RAID leaderboard fixture file')
    if any(not isinstance(pool, list) or len(pool) != len(NAMES) * FIXTURES_PER_PILOT for pool in pools):
        raise ValueError('Invalid RAID leaderboard fixture allocation')
    return pools


def _number(*parts: Any) -> int:
    text = '|'.join(str(part) for part in ('raid-leaderboard-v1', *parts))
    return int.from_bytes(hashlib.sha256(text.encode('utf-8')).digest()[:8], 'big')


def planned_runs(day: int, category: int) -> list[dict[str, Any]]:
    """Deterministic events in UTC order, including future events for this day.

    This is planning only: callers must insert solely events due by `now_ms`.
    Multiple days share stable identities while each completed run has its own
    permanent ID. Each pilot owns a disjoint set of recorded runs: two different
    pilots can never acquire identical seeds in the all-time leaderboard.
    """
    if not 0 <= category <= 5:
        raise ValueError('invalid category')
    pool = fixture_pools()[category]
    count = 10 + _number('count', day, category) % 6
    # Unix day zero was a Thursday. Rotate a weekly ordering through the 32
    # pilots: no one appears twice in one day, and at most four times a week.
    week = (day + 3) // 7
    monday = week * 7 - 3
    first_slot = sum(10 + _number('count', previous, category) % 6 for previous in range(monday, day))
    pilots = sorted(range(len(NAMES)), key=lambda index: _number('week-pilot', week, category, index))
    day_start = day * DAY_MS
    date_key = datetime.fromtimestamp(day_start / 1000, tz=timezone.utc).strftime('%Y%m%d')
    rows = []
    for slot in range(count):
        position = first_slot + slot
        pilot = pilots[position % len(pilots)]
        appearance = position // len(pilots)
        start = slot * DAY_MS // count
        end = (slot + 1) * DAY_MS // count
        finished_at = day_start + start + 1 + _number('time', day, category, slot) % (end - start - 1)
        # Four recordings per pilot, cycled without repetition within the same
        # ISO week. The pool is finite and scores are never fabricated.
        sample_index = pilot * FIXTURES_PER_PILOT + (week + appearance) % FIXTURES_PER_PILOT
        row = deepcopy(pool[sample_index])
        row.update({
            '_id': f'raid-lb-v1:{date_key}:{category}:{slot:02d}',
            'tg_id': RIVAL_ID_BASE - pilot,
            'history_id': f'run-{date_key}-{category}-{slot:02d}',
            'display_name': NAMES[pilot],
            'username': '',
            'created_at': finished_at,
            'finished_at': finished_at,
            # Internal only: lets a query made with an earlier clock hide a
            # previously inserted future event, without changing real runs.
            'synthetic': True,
        })
        rows.append(row)
    return rows


async def _insert_missing(collection: Any, rows: list[dict[str, Any]]) -> int:
    if not rows:
        return 0
    ids = [row['_id'] for row in rows]
    found = await collection.find({'_id': {'$in': ids}}, {'_id': 1}).to_list(length=len(ids))
    present = {row['_id'] for row in found}
    missing = [row for row in rows if row['_id'] not in present]
    if not missing:
        return 0
    try:
        result = await collection.insert_many(missing, ordered=False)
        return len(result.inserted_ids)
    except BulkWriteError as exc:
        # Another process can materialize the same immutable events at once.
        # Suppress only duplicate-key errors; retry all other failures later.
        details = exc.details or {}
        errors = details.get('writeErrors') or []
        if details.get('writeConcernErrors') or not errors or any(error.get('code') != 11000 for error in errors):
            raise
        return int(details.get('nInserted', 0))


async def ensure_category_runs(db_inst: Any, category: int, now_ms: int | None = None) -> int:
    """Materialize due events, plus bounded outage catch-up, without rewriting runs.

    A durable per-category cursor starts on the first server use, so a fresh
    installation does not invent historical data. Current-week catch-up is
    prioritized as well as older backlog; today is always available on demand.
    """
    if not 0 <= category <= 5:
        raise ValueError('invalid category')
    mongo_db = getattr(db_inst, 'db', None)
    runs = getattr(db_inst, 'raid_runs', None)
    if mongo_db is None or runs is None:
        return 0
    ts = int(time.time() * 1000) if now_ms is None else int(now_ms)
    today = ts // DAY_MS
    progress = mongo_db['raid_leaderboard_schedule']
    key = f'v1:{category}'
    try:
        await progress.update_one({'_id': key}, {'$setOnInsert': {
            'started_day': today, 'completed_through': today - 1,
        }}, upsert=True)
    except DuplicateKeyError:
        pass  # concurrent first initialization
    state = await progress.find_one({'_id': key})
    if not state:
        raise RuntimeError('RAID leaderboard schedule was not initialized')
    first = int(state['started_day'])
    completed = int(state['completed_through'])
    if today < first:
        return 0
    through = min(today - 1, completed + BACKFILL_DAYS_PER_PASS)
    days = set(range(max(first, completed + 1), through + 1))
    weekday = datetime.fromtimestamp(ts / 1000, tz=timezone.utc).weekday()
    monday = today - weekday
    days.update(range(max(first, completed + 1, monday), today))
    days.add(today)
    due = [row for day in sorted(days) for row in planned_runs(day, category) if row['finished_at'] <= ts]
    inserted = await _insert_missing(runs, due)
    if through > completed:
        await progress.update_one({'_id': key}, {'$max': {'completed_through': through}})
    return inserted


async def refresh_pilot_names(db_inst: Any) -> None:
    """Update old callsigns without touching run or challenge identities.

    Check again on every scheduled pass so that a run inserted by an older
    process during a rolling deploy is corrected too. Updates are idempotent,
    and a failed pass can be retried; public serialization is normalized even
    before this maintenance succeeds.
    """
    collections = (
        (getattr(db_inst, 'raid_runs', None), 'tg_id', 'display_name', {'synthetic': True}),
        (getattr(db_inst, 'raid_challenges', None), 'target_tg_id', 'target_name', {}),
    )
    for collection, id_field, name_field, extra in collections:
        if collection is None:
            continue
        changes = [
            {**extra, id_field: RIVAL_ID_BASE - index, name_field: {'$ne': name}}
            for index, name in enumerate(NAMES)
        ]
        if await collection.find_one({'$or': changes}, {'_id': 1}) is None:
            continue
        for condition, name in zip(changes, NAMES):
            await collection.update_many(condition, {'$set': {name_field: name}})


async def ensure_all_categories(db_inst: Any, now_ms: int | None = None) -> int:
    ts = int(time.time() * 1000) if now_ms is None else int(now_ms)
    try:
        await refresh_pilot_names(db_inst)
    except Exception:
        # A failed maintenance write must not stop the leaderboard schedule.
        logger.exception('Could not update RAID leaderboard callsigns')
    total = 0
    for category in range(6):
        total += await ensure_category_runs(db_inst, category, now_ms=ts)
    return total
