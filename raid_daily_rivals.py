"""Scheduled Daily Contract results, played by the shipped RAID engine.

The day, seed, loaned mech, region, star rules and rewards come from the same
built game and content packs used by players. A separate worker thread plays
legal chains before materializing results; request handlers never run the game.
"""
import asyncio
from copy import deepcopy
from datetime import datetime, timezone
from functools import lru_cache
import hashlib
import json
from pathlib import Path
import re
import time
from typing import Any

from pymongo.errors import DuplicateKeyError

from raid_daily_rules import DailyRule, CHALLENGES, daily_rules, spring_daily_rules, latest_challenges, latest_board_rules
from raid_leaderboard_rivals import DAY_MS, NAMES, RIVAL_ID_BASE, _insert_missing, pilot_name

ROOT = Path(__file__).resolve().parent
HTML_FILE = ROOT / 'lunapark-raid-magitech.html'
HARNESS_FILE = ROOT / 'raid_data' / 'daily_simulator_v1.js'
PACK_DIR = ROOT / 'miniapp_preview' / 'content' / 'advent'
ADVENT_COSMETIC_MONTHS = json.loads((PACK_DIR / 'cosmetic_catalog.json').read_text(encoding='utf-8'))
BACKFILL_DAYS_PER_PASS = 1
MAX_SIMULATION_RETRIES = 5


def _number(*parts: Any) -> int:
    text = '|'.join(str(part) for part in ('raid-daily-v1', *parts))
    return int.from_bytes(hashlib.sha256(text.encode('utf-8')).digest()[:8], 'big')


def _day_string(day: int) -> str:
    return datetime.fromtimestamp(day * DAY_MS / 1000, timezone.utc).strftime('%Y-%m-%d')


def _parse_day(date: str) -> int | None:
    try:
        parsed = datetime.strptime(date, '%Y-%m-%d').replace(tzinfo=timezone.utc)
        if parsed.strftime('%Y-%m-%d') != date:
            return None
        return int(parsed.timestamp() * 1000) // DAY_MS
    except (TypeError, ValueError, OverflowError):
        return None


def planned_slots(day: int) -> list[dict[str, int]]:
    """15–30 distinct, stable pilots distributed across this UTC date."""
    count = 15 + _number('count', day) % 16
    pilots = sorted(range(len(NAMES)), key=lambda index: _number('pilot', day, index))[:count]
    start = day * DAY_MS
    slots = []
    for slot, pilot in enumerate(pilots):
        left, right = slot * DAY_MS // count, (slot + 1) * DAY_MS // count
        finished = start + left + 1 + _number('time', day, slot) % (right - left - 1)
        slots.append({'slot': slot, 'tg_id': RIVAL_ID_BASE - pilot, 'finished_at': finished})
    return slots


@lru_cache(maxsize=32)
def _pack_cache(date: str) -> dict[str, Any]:
    """Load the active monthly pack as the client does; December is built in.

    Future packs are listed in the manifest but not read until their own date,
    so one incomplete future pack cannot break today's schedule. The active
    pack is included along with manifest metadata for the other months.
    """
    if _parse_day(date) is None:
        raise ValueError('Invalid Daily Contract date')
    # Match the latest shipped client. Both older manifests remain frozen for
    # builds that cannot safely grant newer cosmetics.
    manifest = json.loads((PACK_DIR / 'manifest-v3.json').read_text(encoding='utf-8'))
    if not isinstance(manifest, dict) or not isinstance(manifest.get('months'), list):
        raise ValueError('Invalid Advent manifest')
    months, packs, active = [], {}, []
    seen: set[str] = set()
    for item in manifest['months']:
        if not isinstance(item, dict):
            raise ValueError('Invalid Advent month')
        month, filename = item.get('id'), item.get('pack')
        if (not isinstance(month, str) or not re.fullmatch(r'\d{4}-\d{2}', month)
                or month in seen or not isinstance(filename, str)
                or not re.fullmatch(r'[A-Za-z0-9_.-]+\.json', filename)):
            raise ValueError('Invalid Advent pack name')
        seen.add(month)
        start, end = item.get('from'), item.get('to')
        if _parse_day(start) is None or _parse_day(end) is None or start > end:
            raise ValueError('Invalid Advent month dates')
        months.append({key: item[key] for key in ('id', 'month', 'season', 'label', 'from', 'to', 'pack') if key in item})
        if start <= date <= end:
            active.append((month, filename, start, end))
    if len(active) > 1:
        raise ValueError('Overlapping Advent month dates')
    if active:
        month, filename, start, end = active[0]
        pack = json.loads((PACK_DIR / filename).read_text(encoding='utf-8'))
        rewards = pack.get('rewards') if isinstance(pack, dict) else None
        if (not isinstance(pack, dict) or pack.get('id') != month or pack.get('from') != start or pack.get('to') != end
                or not isinstance(rewards, list) or len(rewards) != 25
                or any(not isinstance(reward, dict) or reward.get('day') != index + 1
                       or not isinstance(reward.get('id'), str) or not isinstance(reward.get('kind'), str)
                       for index, reward in enumerate(rewards))):
            raise ValueError('Invalid Advent pack')
        # These are the fields consumed by getDailyContract/getAdventDayConfig.
        packs[month] = {key: pack[key] for key in ('id', 'month', 'season', 'label', 'from', 'to', 'rewards', 'starDays')
                        if key in pack}
    return {'savedAt': 0, 'months': months, 'packs': packs}


@lru_cache(maxsize=1)
def _simulation_source() -> str:
    """Evaluate precisely the shipped game script, with one pack-cache hook."""
    html = HTML_FILE.read_text(encoding='utf-8')
    opening, closing = '<script>', '</script>'
    if html.count(opening) != 1 or html.count(closing) != 1:
        raise ValueError('Unexpected built RAID script')
    script = html.split(opening, 1)[1].split(closing, 1)[0]
    api_marker = 'window.RAID=_RAID_PUBLIC_API,'
    if script.count(api_marker) != 1:
        raise ValueError('RAID simulation hook not found')
    script = script.replace(api_marker, '_RAID_PUBLIC_API._loadCachedAdventPacks=applyCachedAdventPacks,' + api_marker, 1)
    harness = HARNESS_FILE.read_text(encoding='utf-8')
    marker = '/*__SHIPPED_RAID_SCRIPT__*/'
    if harness.count(marker) != 1:
        raise ValueError('Invalid Daily Contract simulation harness')
    return harness.replace(marker, script, 1)


def _whole_number(value: Any, minimum: int, maximum: int) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and minimum <= value <= maximum


def _check_simulation(result: Any, date: str) -> dict[str, Any]:
    if not isinstance(result, dict) or not isinstance(result.get('contract'), dict):
        raise ValueError('Missing Daily Contract simulation result')
    contract = result['contract']
    if (contract.get('date') != date or not _whole_number(contract.get('seed'), 1, 0xFFFFFFFF)
            or not isinstance(contract.get('classId'), str)
            or contract.get('region') not in ('fire', 'air', 'earth', 'water')
            or contract.get('mode') != 'sprint' or contract.get('difficulty') != 1
            or not _whole_number(contract.get('targetTurn'), 1, 150)
            or not _whole_number(contract.get('goldTurn'), 1, 150)):
        raise ValueError('Invalid Daily Contract')
    for field, upper in (('score', 250_000), ('turn', 150), ('kills', 50_000),
                         ('xp', 1_000_000), ('gold', 1_000_000), ('upgrade', 1_000_000)):
        if not _whole_number(result.get(field), 1 if field == 'turn' else 0, upper):
            raise ValueError(f'Invalid Daily Contract {field}')
    # The shipped sprint currently ends in victory on turn 100, including
    # star days, even where their gold threshold is described as turn 50.
    if not isinstance(result.get('won'), bool) or (result['won'] and result['turn'] < 100):
        raise ValueError('Invalid Daily Contract victory')
    expected = sum(result[field] // 4 for field in ('xp', 'gold', 'upgrade')) * (2 if result['won'] else 1)
    if result['score'] != expected:
        raise ValueError('Daily Contract score differs from the game resources')
    rewards = result.get('rewards')
    if not isinstance(rewards, list) or any(not isinstance(item, str) or not re.fullmatch(r'(?:badge|title)_[a-z0-9_]{1,34}', item) for item in rewards):
        raise ValueError('Invalid Daily Contract rewards')
    if rewards and (not contract.get('dayNum') or not (result['won'] or result['turn'] >= contract['targetTurn'])):
        raise ValueError('Daily Contract rewards were not earned')
    return result


@lru_cache(maxsize=2)
def _compiled_source(source: str) -> bytes:
    """Байткод симуляции: компилируем один раз на исходник, а не парсим 1,5 МБ JS на каждую игру.

    Контекст остаётся свежим на каждый _play_one (изоляция обязательна:
    переиспользуемый контекст падает на второй игре), экономится только парсинг.
    """
    import quickjs  # deployed wheel; not needed to serve real-player scores

    return quickjs.Context().compile(source)


def _play_one(date: str, salt: int, source: str | None = None, packs: str | None = None, *,
              legacy: bool = False, rule: DailyRule | None = None) -> dict[str, Any]:
    import quickjs  # deployed wheel; not needed to serve real-player scores

    source = source if source is not None else _simulation_source()
    packs = packs if packs is not None else json.dumps(_pack_cache(date), ensure_ascii=True, separators=(',', ':'))
    if legacy and rule is not None:
        raise ValueError('Choose one Daily Contract snapshot')
    selected = daily_rules(date).legacy if legacy else rule
    snapshot = {'day_num': selected.day_num, 'challenge': selected.challenge} if selected is not None else None
    context = quickjs.Context()
    context.set_memory_limit(128 * 1024 * 1024)
    context.set_max_stack_size(8 * 1024 * 1024)
    context.set_time_limit(15)
    context.eval_bytecode(_compiled_source(source))
    raw = context.eval(f'simulateDaily({json.dumps(date)}, {salt}, {packs}, {json.dumps(snapshot)})')
    return _check_simulation(json.loads(raw), date)


def _fixture_rule(date: str, rules: str) -> DailyRule:
    latest, spring = daily_rules(date), spring_daily_rules(date)
    if rules == 'legacy':
        return spring.legacy
    if rules == 'current':
        return spring.current
    if rules.startswith('v3:'):
        challenge = rules[3:]
        if challenge == latest.current.challenge:
            return latest.current
        if challenge == spring.current.challenge:
            return spring.current
        if challenge == spring.legacy.challenge:
            return spring.legacy
        # A #135 partial pack can freeze an early boss despite the full old
        # pack having another rule. There is no trustworthy reward in that run.
        return DailyRule(None, challenge)
    raise ValueError('Invalid Daily Contract ruleset')


def _generate_fixture(day: int, *, legacy: bool = False, rules: str | None = None) -> dict[str, Any]:
    """Play each scheduled slot under the board's actual contract rules."""
    date, slots = _day_string(day), planned_slots(day)
    if legacy and rules is not None:
        raise ValueError('Choose one Daily Contract ruleset')
    latest = daily_rules(date).current
    board = 'legacy' if legacy else (rules if rules is not None else latest_board_rules(date, latest.challenge))
    if board is None:
        raise ValueError('Invalid Daily Contract ruleset')
    expected = daily_rules(date).legacy if legacy else (_fixture_rule(date, board) if rules is not None else latest)
    fixture_key = _fixture_id(date, board)
    source, packs = _simulation_source(), json.dumps(_pack_cache(date), ensure_ascii=True, separators=(',', ':'))
    rows, shared_contract = [], None
    contract_fields = ('date', 'dayNum', 'seed', 'classId', 'region', 'mode', 'difficulty',
                       'targetTurn', 'goldTurn', 'star', 'starChallenge')
    for slot in slots:
        last_error = None
        for attempt in range(MAX_SIMULATION_RETRIES):
            salt = _number('choice', day, slot['tg_id'], attempt) & 0xFFFFFFFF
            try:
                if legacy:
                    result = _play_one(date, salt, source, packs, legacy=True)
                elif rules is not None:
                    result = _play_one(date, salt, source, packs, rule=expected)
                else:
                    result = _play_one(date, salt, source, packs)
                if (result['contract'].get('dayNum') != expected.day_num
                        or result['contract'].get('starChallenge') != expected.challenge):
                    raise ValueError('Simulated Daily Contract rules do not match the leaderboard')
                break
            except Exception as exc:
                last_error = exc
        else:
            raise RuntimeError(f'Could not complete Daily Contract for {date}, slot {slot["slot"]}') from last_error
        contract = {key: result['contract'].get(key) for key in contract_fields}
        if shared_contract is None:
            shared_contract = contract
        elif contract != shared_contract:
            raise ValueError('Daily Contract changed during simulation')
        finished = slot['finished_at']
        row = {
            '_id': f'raid-daily-{fixture_key}:{slot["slot"]:02d}',
            'daily_date': date,
            **board_filter(board),
            'tg_id': slot['tg_id'],
            'display_name': pilot_name(slot['tg_id']),
            'username': '',
            'class_id': contract['classId'],
            'score': result['score'],
            'turn': result['turn'],
            'kills': result['kills'],
            'won': result['won'],
            'finished_at': finished,
            'updated_at': finished,
            'synthetic': True,
        }
        if result['rewards']:
            row['pending_rewards'] = list(dict.fromkeys(result['rewards']))
        rows.append(row)
    digest = hashlib.sha256(source.encode('utf-8') + b'\0' + packs.encode('utf-8') + b'\0' + fixture_key.encode('ascii')).hexdigest()
    return {'_id': fixture_key, 'contract': shared_contract, 'simulation_sha256': digest, 'rows': rows}


def _board_version(date: str, rules: str) -> str:
    if rules == 'legacy':
        return 'v1'
    if rules == 'current':
        return 'v2' if spring_daily_rules(date).isolated else 'v1'
    if rules.startswith('v3:') and rules[3:] in CHALLENGES:
        return 'v3'
    raise ValueError('Invalid Daily Contract ruleset')


def board_filter(rules: str) -> dict[str, str]:
    # Old rows do not have challenge metadata. Only v3 rows are partitioned by
    # challenge; the empty string is the ordinary (no-star) contract.
    return {'daily_challenge': rules[3:]} if rules.startswith('v3:') else {}


def _fixture_id(date: str, rules: str) -> str:
    version = _board_version(date, rules)
    if version == 'v3':
        return f'v3:{date}:{rules[3:] or "ordinary"}'
    return f'{version}:{date}'


def daily_collection(db_inst: Any, date: str, rules: str = 'legacy') -> Any:
    version = _board_version(date, rules)
    name = {'v1': 'raid_daily_runs', 'v2': 'raid_daily_runs_v2', 'v3': 'raid_daily_runs_v3'}[version]
    coll = getattr(db_inst, name, None)
    if coll is not None:
        return coll
    mongo_db = getattr(db_inst, 'db', None)
    return mongo_db[name] if mongo_db is not None else None


async def _grant_due_rewards(db_inst: Any, date: str, now_ms: int, *, rules: str = 'legacy') -> None:
    profiles, daily = getattr(db_inst, 'raid_profiles', None), daily_collection(db_inst, date, rules)
    if profiles is None or daily is None:
        return
    pending = await daily.find({
        'daily_date': date, **board_filter(rules), 'synthetic': True, 'finished_at': {'$lte': now_ms},
        'pending_rewards': {'$exists': True},
    }).to_list(length=32)
    for row in pending:
        uid, rewards = row['tg_id'], row['pending_rewards']
        if not pilot_name(uid) or not isinstance(rewards, list) or not rewards:
            continue
        year = int(date[:4])
        stamps = {}
        for cid in rewards:
            first = ADVENT_COSMETIC_MONTHS.get(cid, '')
            annual = re.fullmatch(r'badge_advent_(\d{4})', cid)
            if (first and first <= date[:7]) or (annual and int(annual.group(1)) == year and date[5:7] == '12'):
                stamps[f'cosmetics.stamps.{cid}'] = year
        update = {
            '$setOnInsert': {'tg_id': uid, 'display_name': pilot_name(uid), 'username': ''},
            '$addToSet': {'cosmetics.unlocked': {'$each': rewards}},
        }
        if stamps:
            update['$min'] = stamps  # Earlier backfills retain the first acquisition year.
        await profiles.update_one({'_id': uid}, update, upsert=True)
        # A later earned cosmetic cannot be displaced by an older backfill.
        for kind in ('badge', 'title'):
            chosen = next((item for item in reversed(rewards) if item.startswith(kind + '_')), None)
            if not chosen:
                continue
            marker = f'daily_awards.{kind}_at'
            await profiles.update_one({'_id': uid, '$or': [
                {marker: {'$exists': False}}, {marker: {'$lt': row['finished_at']}},
            ]}, {'$set': {f'cosmetics.equipped.{kind}': chosen, marker: row['finished_at']}})
        await daily.update_one({'_id': row['_id']}, {'$unset': {'pending_rewards': ''}})


async def materialize_day(db_inst: Any, date: str, now_ms: int | None = None, *,
                          fixture: dict[str, Any] | None = None, rules: str = 'legacy') -> int:
    """Insert only due results from an existing fixture; never generate on a request."""
    mongo_db = getattr(db_inst, 'db', None)
    if mongo_db is None or _parse_day(date) is None:
        return 0
    daily = daily_collection(db_inst, date, rules)
    if daily is None:
        return 0
    fixture_id = _fixture_id(date, rules)
    ts = int(time.time() * 1000) if now_ms is None else int(now_ms)
    record = fixture if fixture is not None else await mongo_db['raid_daily_schedule'].find_one({'_id': fixture_id})
    if not isinstance(record, dict):
        return 0
    rows = [deepcopy(row) for row in record.get('rows', []) if row.get('finished_at', ts + 1) <= ts]
    inserted = await _insert_missing(daily, rows)
    await _grant_due_rewards(db_inst, date, ts, rules=rules)
    return inserted


async def _ensure_day(db_inst: Any, day: int, now_ms: int) -> int:
    date = _day_string(day)
    schedule = db_inst.db['raid_daily_schedule']
    spring = spring_daily_rules(date)
    latest = daily_rules(date).current
    canonical = latest_board_rules(date, latest.challenge)
    if canonical is None:
        raise ValueError('Invalid latest Daily Contract')
    variants = list(('legacy', 'current') if spring.isolated else ('legacy',))
    # When an old board is ambiguous, even a resumed/offline contract gets its
    # own comparable v3 board, with separately played rivals for each rule.
    for challenge in sorted(latest_challenges(date)):
        board = latest_board_rules(date, challenge)
        if board and board.startswith('v3:') and board not in variants:
            variants.append(board)
    canonical_id = _fixture_id(date, canonical)
    total = 0
    for rules in variants:
        key = _fixture_id(date, rules)
        record = await schedule.find_one({'_id': key})
        if not record:
            # Existing v1/v2 fixtures remain untouched across upgrades. When a
            # board is shared, simulate the newest complete pack; on a separate
            # board play the precise earlier or frozen challenge instead.
            if key == canonical_id:
                candidate = await asyncio.to_thread(_generate_fixture, day)
            elif rules == 'legacy':
                candidate = await asyncio.to_thread(_generate_fixture, day, legacy=True)
            else:
                candidate = await asyncio.to_thread(_generate_fixture, day, rules=rules)
            try:
                await schedule.update_one({'_id': key}, {'$setOnInsert': candidate}, upsert=True)
            except DuplicateKeyError:
                pass
            record = await schedule.find_one({'_id': key})
        if not record:
            raise RuntimeError('Daily Contract fixture was not stored')
        total += await materialize_day(db_inst, date, now_ms, fixture=record, rules=rules)
    return total


async def ensure_daily_schedule(db_inst: Any, now_ms: int | None = None) -> int:
    """Generate today and bounded outage catch-up without inventing pre-install history."""
    if getattr(db_inst, 'db', None) is None or getattr(db_inst, 'raid_daily_runs', None) is None:
        return 0
    ts = int(time.time() * 1000) if now_ms is None else int(now_ms)
    today = ts // DAY_MS
    schedule = db_inst.db['raid_daily_schedule']
    key = 'schedule:v1'
    try:
        await schedule.update_one({'_id': key}, {'$setOnInsert': {
            'started_day': today, 'completed_through': today - 1,
        }}, upsert=True)
    except DuplicateKeyError:
        pass
    state = await schedule.find_one({'_id': key})
    if not state:
        raise RuntimeError('Daily Contract schedule was not initialized')
    first, completed = int(state['started_day']), int(state['completed_through'])
    if today < first:
        return 0
    backlog = list(range(max(first, completed + 1), min(today - 1, completed + BACKFILL_DAYS_PER_PASS) + 1))
    # Today and yesterday are the user-facing tabs, so catch them up first.
    days = list(dict.fromkeys([today, *([today - 1] if today - 1 >= first else []), *backlog]))
    total = 0
    for day in days:
        total += await _ensure_day(db_inst, day, ts)
        if day == completed + 1 and day < today:
            completed = day
            await schedule.update_one({'_id': key}, {'$max': {'completed_through': completed}})
    return total
