"""HTTP API for RAID: Магия стали — cloud profile sync & global leaderboard.

Mounted on the existing aiohttp healthcheck server in app_setup.py.
Completely isolated from Telegram bot handlers: any failure returns JSON
errors without affecting the bot process.
"""
from collections import defaultdict, deque
import hashlib
import hmac
import json
import logging
import os
import re
import time
from typing import Any
from urllib.parse import parse_qsl

from aiohttp import web

from config import TELEGRAM_TOKEN

logger = logging.getLogger(__name__)

VALID_CLASS_IDS = (
    'adventurer',
    'barbarian',
    'mage',
    'ranger',
    'rogue',
    'paladin',
    'priest',
    'raider',
    'warrior',
    'assassin',
)
VALID_CLASS_SET = frozenset(VALID_CLASS_IDS)

CATEGORY_META = (
    (0, 'Лёгкий', 'Классика · Лёгкий'),
    (1, 'Норма', 'Классика · Норма'),
    (2, 'Сложный', 'Классика · Сложный'),
    (3, 'Кошмар', 'Классика · Кошмар'),
    (4, 'Спринт', 'Спринт (5 мин)'),
    (5, 'Крендель', 'Крендель'),
)
CATEGORY_LABELS = {cid: short for cid, short, _ in CATEGORY_META}
CATEGORY_FULL_LABELS = {cid: full for cid, _, full in CATEGORY_META}

CLASS_LABELS = {
    'adventurer': 'Авангард',
    'barbarian': 'Берсерк',
    'mage': 'Арканист',
    'ranger': 'Рейнджер',
    'rogue': 'Диверсант',
    'paladin': 'Паладин',
    'priest': 'Хрономант',
    'raider': 'Рейдер',
    'warrior': 'Страж',
    'assassin': 'Фантом',
}

DEFAULT_CORS_ORIGINS = frozenset({'https://boozygrimm.github.io'})
INIT_DATA_MAX_AGE_SECONDS = 7 * 24 * 60 * 60
MAX_JSON_BODY_BYTES = 192 * 1024
MAX_ACTIVE_RUN_RAW_BYTES = 32 * 1024
MAX_BACKFILL_RUNS = 60
MAX_LEADERBOARD_LIMIT = 50
MAX_ACHIEVEMENT_ID = 77
VALID_RUN_MODES = ('classic', 'sprint', 'pretzel')
HISTORY_ID_RE = re.compile(r'^[A-Za-z0-9._:-]{1,96}$')
SKILL_ID_RE = re.compile(r'^[a-z0-9_-]{1,32}$')


class SlidingWindowLimiter:
    """Bounded in-memory per-key sliding-window rate limiter."""

    def __init__(self, max_buckets: int = 2048):
        self._buckets: dict[str, deque[float]] = defaultdict(deque)
        self._max_buckets = max_buckets

    def allow(self, key: str, limit: int, window_seconds: float, now: float | None = None) -> bool:
        ts = time.monotonic() if now is None else now
        if len(self._buckets) > self._max_buckets:
            cutoff = ts - max(window_seconds, 60.0)
            stale = [k for k, q in self._buckets.items() if not q or q[-1] < cutoff]
            for k in stale:
                self._buckets.pop(k, None)
        bucket = self._buckets[key]
        threshold = ts - window_seconds
        while bucket and bucket[0] <= threshold:
            bucket.popleft()
        if len(bucket) >= limit:
            return False
        bucket.append(ts)
        return True


def allowed_cors_origins() -> set[str]:
    origins = set(DEFAULT_CORS_ORIGINS)
    extra = os.getenv('RAID_CORS_ORIGINS', '')
    for item in extra.split(','):
        cleaned = item.strip().rstrip('/')
        if cleaned:
            origins.add(cleaned)
    return origins


def _clean_text(value: Any, max_len: int) -> str:
    if not isinstance(value, str):
        return ''
    cleaned = ' '.join(value.split())
    return cleaned[:max_len]


def _clamp_int(value: Any, lo: int, hi: int, default: int = 0) -> int:
    if isinstance(value, bool):
        return default
    try:
        num = int(value)
    except (TypeError, ValueError):
        return default
    return max(lo, min(hi, num))


def verify_telegram_init_data(
    init_data: str,
    bot_token: str | None = None,
    *,
    max_age_seconds: int = INIT_DATA_MAX_AGE_SECONDS,
    now_ts: int | None = None,
) -> dict[str, Any] | None:
    """Validate Telegram Mini App initData using HMAC-SHA256.

    Returns sanitized user dict `{tg_id, display_name, username, auth_date}`
    or None if signature, timestamp, or user payload is invalid.
    """
    token = (bot_token if bot_token is not None else (TELEGRAM_TOKEN or '')).strip()
    if not token or not isinstance(init_data, str) or not init_data.strip():
        return None
    if len(init_data) > 8192:
        return None

    try:
        pairs = parse_qsl(init_data, keep_blank_values=True, strict_parsing=False)
    except Exception:
        return None

    received_hash = ''
    data_pairs: list[tuple[str, str]] = []
    values: dict[str, str] = {}
    for key, val in pairs:
        if key == 'hash':
            received_hash = val
        else:
            data_pairs.append((key, val))
            values[key] = val

    if not received_hash or len(received_hash) != 64:
        return None

    data_pairs.sort(key=lambda item: item[0])
    check_string = '\n'.join(f'{k}={v}' for k, v in data_pairs)

    secret_key = hmac.new(b'WebAppData', token.encode('utf-8'), hashlib.sha256).digest()
    expected_hash = hmac.new(secret_key, check_string.encode('utf-8'), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected_hash, received_hash.lower()):
        return None

    try:
        auth_date = int(values.get('auth_date', '0'))
    except ValueError:
        return None
    current_ts = int(time.time()) if now_ts is None else int(now_ts)
    if auth_date <= 0 or auth_date > current_ts + 300:
        return None
    if max_age_seconds > 0 and (current_ts - auth_date) > max_age_seconds:
        return None

    raw_user = values.get('user', '')
    if not raw_user:
        return None
    try:
        user_obj = json.loads(raw_user)
    except Exception:
        return None
    if not isinstance(user_obj, dict):
        return None

    raw_id = user_obj.get('id')
    if isinstance(raw_id, bool) or not isinstance(raw_id, int) or raw_id <= 0:
        return None

    first_name = _clean_text(user_obj.get('first_name'), 40)
    last_name = _clean_text(user_obj.get('last_name'), 40)
    username = _clean_text(user_obj.get('username'), 32).lstrip('@')
    full_name = f'{first_name} {last_name}'.strip()
    display_name = (full_name or (f'@{username}' if username else f'Пилот #{raw_id}'))[:48]

    return {
        'tg_id': raw_id,
        'display_name': display_name,
        'username': username,
        'auth_date': auth_date,
    }


def extract_init_data_from_request(request: web.Request) -> str:
    auth = request.headers.get('Authorization', '').strip()
    if auth.lower().startswith('tma '):
        return auth[4:].strip()
    return request.headers.get('X-Telegram-Init-Data', '').strip()


def validate_run_payload(payload: Any) -> tuple[dict[str, Any] | None, str | None]:
    """Validate and normalize a completed run payload with anti-cheat bounds."""
    if not isinstance(payload, dict):
        return None, 'invalid_payload'

    raw_id = payload.get('history_id') or payload.get('id')
    if not isinstance(raw_id, str) or not HISTORY_ID_RE.match(raw_id.strip()):
        return None, 'invalid_history_id'
    history_id = raw_id.strip()

    raw_category = payload.get('category')
    if raw_category is None:
        raw_category = payload.get('type')
    if isinstance(raw_category, bool) or not isinstance(raw_category, int) or not (0 <= raw_category <= 5):
        return None, 'invalid_category'
    category = raw_category

    class_id = payload.get('class_id') or payload.get('classId')
    if not isinstance(class_id, str) or class_id not in VALID_CLASS_SET:
        return None, 'invalid_class_id'

    raw_diff = payload.get('difficulty')
    if isinstance(raw_diff, bool) or not isinstance(raw_diff, int) or not (0 <= raw_diff <= 3):
        return None, 'invalid_difficulty'
    difficulty = raw_diff
    if category <= 3 and difficulty != category:
        return None, 'difficulty_category_mismatch'

    raw_score = payload.get('score')
    raw_turn = payload.get('turn')
    if isinstance(raw_score, bool) or not isinstance(raw_score, int) or not (0 <= raw_score <= 250_000):
        return None, 'invalid_score'
    if isinstance(raw_turn, bool) or not isinstance(raw_turn, int) or not (1 <= raw_turn <= 15_000):
        return None, 'invalid_turn'

    kills = _clamp_int(payload.get('kills', 0), 0, 50_000, 0)
    xp = _clamp_int(payload.get('xp', 0), 0, 150_000, 0)
    gold = _clamp_int(payload.get('gold', 0), 0, 150_000, 0)
    upgrade = _clamp_int(payload.get('upgrade', 0), 0, 150_000, 0)
    won = bool(payload.get('won', False))

    # Sanity anti-cheat envelope: generous for legitimate 2x Nightmare / Pretzel runs,
    # rejects trivially forged scores with 1 turn and zero resources.
    if category != 5 and raw_score > 0:
        ceiling = max(1_500, (xp + gold + upgrade) * 6 + raw_turn * 250 + 5_000)
        if raw_score > ceiling:
            return None, 'score_out_of_bounds'
    elif category == 5 and raw_score > 0:
        ceiling = max(2_000, raw_turn * 500 + 10_000)
        if raw_score > ceiling:
            return None, 'score_out_of_bounds'

    raw_skills = payload.get('skills')
    skills: list[dict[str, Any]] = []
    if isinstance(raw_skills, list):
        for item in raw_skills[:8]:
            if not isinstance(item, dict):
                continue
            sid = item.get('id')
            if isinstance(sid, str) and SKILL_ID_RE.match(sid):
                skills.append({
                    'id': sid,
                    'level': _clamp_int(item.get('level', 1), 1, 15, 1),
                })

    pretzel = None
    raw_pretzel = payload.get('pretzel')
    if isinstance(raw_pretzel, dict):
        pretzel = {
            'avgTimes10': _clamp_int(raw_pretzel.get('avgTimes10', 0), 0, 5_000, 0),
            'maxCross': _clamp_int(raw_pretzel.get('maxCross', 0), 0, 500, 0),
            'scoringChains': _clamp_int(raw_pretzel.get('scoringChains', 0), 0, 15_000, 0),
        }

    now_ms = int(time.time() * 1000)
    raw_finished = payload.get('finished_at') or payload.get('finishedAt')
    finished_at = _clamp_int(raw_finished, 1_577_836_800_000, now_ms + 300_000, now_ms)

    return {
        'history_id': history_id,
        'category': category,
        'class_id': class_id,
        'difficulty': difficulty,
        'score': raw_score,
        'turn': raw_turn,
        'kills': kills,
        'xp': xp,
        'gold': gold,
        'upgrade': upgrade,
        'won': won,
        'skills': skills,
        'pretzel': pretzel,
        'finished_at': finished_at,
    }, None


def sanitize_class_levels(raw: Any) -> dict[str, int]:
    result = {cid: (1 if cid == 'adventurer' else 0) for cid in VALID_CLASS_IDS}
    if not isinstance(raw, dict):
        return result
    for cid in VALID_CLASS_IDS:
        val = _clamp_int(raw.get(cid, result[cid]), 0, 10, result[cid])
        result[cid] = max(1, val) if cid == 'adventurer' else val
    return result


def sanitize_achievements(raw: Any) -> dict[str, int]:
    result: dict[str, int] = {}
    if not isinstance(raw, dict):
        return result
    for key, val in raw.items():
        try:
            aid = int(key)
        except (TypeError, ValueError):
            continue
        if not (1 <= aid <= MAX_ACHIEVEMENT_ID):
            continue
        num = _clamp_int(val, 0, 10_000_000, 0)
        if num > 0:
            result[str(aid)] = num
    return result


def sanitize_class_configs(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        return {}
    clean: dict[str, Any] = {}
    for cid, cfg in raw.items():
        if cid not in VALID_CLASS_SET or not isinstance(cfg, dict):
            continue
        encoded = json.dumps(cfg, ensure_ascii=False)
        if len(encoded) > 2048:
            continue
        clean[cid] = cfg
    return clean


def sanitize_classes_stats(raw: Any) -> dict[str, dict[str, Any]]:
    result: dict[str, dict[str, Any]] = {}
    if not isinstance(raw, dict):
        return result
    for cid in VALID_CLASS_IDS:
        entry = raw.get(cid)
        if not isinstance(entry, dict):
            continue
        best_raw = entry.get('best')
        best = [0, 0, 0]
        if isinstance(best_raw, list):
            for idx in range(min(3, len(best_raw))):
                best[idx] = _clamp_int(best_raw[idx], 0, 250_000, 0)
        result[cid] = {
            'games': _clamp_int(entry.get('games', 0), 0, 100_000, 0),
            'kills': _clamp_int(entry.get('kills', 0), 0, 5_000_000, 0),
            'best': best,
        }
    return result


def sanitize_active_runs(raw: Any, now_ms: int | None = None) -> dict[str, dict[str, Any]]:
    """Sanitize per-mode active run checkpoints ('classic', 'sprint', 'pretzel').

    Each slot holds either:
      - status='active' with a validated-size JSON snapshot string `raw`, or
      - status='finished' tombstone (empty `raw`) so other devices clear stale runs.
    """
    if not isinstance(raw, dict):
        return {}
    ts = int(time.time() * 1000) if now_ms is None else int(now_ms)
    clean: dict[str, dict[str, Any]] = {}
    for mode in VALID_RUN_MODES:
        entry = raw.get(mode)
        if not isinstance(entry, dict):
            continue
        status = entry.get('status')
        if status not in ('active', 'finished'):
            continue
        saved_at = _clamp_int(entry.get('saved_at', 0), 0, ts + 300_000, 0)
        if saved_at <= 0:
            continue
        raw_hid = entry.get('history_id')
        history_id = str(raw_hid).strip()[:80] if isinstance(raw_hid, str) else ''
        turn = _clamp_int(entry.get('turn', 0), 0, 15_000, 0)
        if status == 'active':
            blob = entry.get('raw')
            if not isinstance(blob, str) or not blob or len(blob.encode('utf-8')) > MAX_ACTIVE_RUN_RAW_BYTES:
                continue
            clean[mode] = {
                'status': 'active',
                'saved_at': saved_at,
                'history_id': history_id,
                'turn': turn,
                'raw': blob,
            }
        else:
            clean[mode] = {
                'status': 'finished',
                'saved_at': saved_at,
                'history_id': history_id,
                'turn': turn,
                'raw': '',
            }
    return clean


def _pick_newer_active_run(prev: dict[str, Any], inc: dict[str, Any]) -> dict[str, Any]:
    """Choose the fresher checkpoint between two valid slots for the same mode."""
    same_run = bool(prev.get('history_id') and prev.get('history_id') == inc.get('history_id'))
    if same_run:
        if prev['status'] == 'finished' and inc['status'] != 'finished':
            return prev
        if inc['status'] == 'finished' and prev['status'] != 'finished':
            return inc
        if inc['turn'] != prev['turn']:
            return inc if inc['turn'] > prev['turn'] else prev
        return inc if inc['saved_at'] >= prev['saved_at'] else prev
    return inc if inc['saved_at'] >= prev['saved_at'] else prev


def merge_active_runs(
    prev_raw: Any,
    inc_raw: Any,
    now_ms: int | None = None,
) -> dict[str, dict[str, Any]]:
    prev_runs = sanitize_active_runs(prev_raw, now_ms=now_ms)
    inc_runs = sanitize_active_runs(inc_raw, now_ms=now_ms)
    merged: dict[str, dict[str, Any]] = {}
    for mode in VALID_RUN_MODES:
        p = prev_runs.get(mode)
        c = inc_runs.get(mode)
        if p and c:
            merged[mode] = _pick_newer_active_run(p, c)
        elif c:
            merged[mode] = c
        elif p:
            merged[mode] = p
    return merged


def merge_raid_profile(
    existing: dict[str, Any] | None,
    incoming: dict[str, Any],
    user: dict[str, Any],
    now_ms: int | None = None,
) -> dict[str, Any]:
    """Monotonically merge client profile with stored cloud profile.

    Never loses unlocked mechs, class levels, achievements, or best stats.
    """
    ts = int(time.time() * 1000) if now_ms is None else int(now_ms)
    prev = existing if isinstance(existing, dict) else {}

    prev_levels = sanitize_class_levels(prev.get('class_levels'))
    inc_levels = sanitize_class_levels(incoming.get('class_levels'))
    merged_levels = {
        cid: max(prev_levels[cid], inc_levels[cid])
        for cid in VALID_CLASS_IDS
    }

    prev_ach = sanitize_achievements(prev.get('achievements_progress'))
    inc_ach = sanitize_achievements(incoming.get('achievements_progress'))
    merged_ach: dict[str, int] = dict(prev_ach)
    for k, v in inc_ach.items():
        merged_ach[k] = max(merged_ach.get(k, 0), v)

    prev_stats = sanitize_classes_stats(prev.get('classes_stats'))
    inc_stats = sanitize_classes_stats(incoming.get('classes_stats'))
    merged_stats: dict[str, dict[str, Any]] = {}
    for cid in VALID_CLASS_IDS:
        p = prev_stats.get(cid) or {'games': 0, 'kills': 0, 'best': [0, 0, 0]}
        c = inc_stats.get(cid) or {'games': 0, 'kills': 0, 'best': [0, 0, 0]}
        merged_stats[cid] = {
            'games': max(p['games'], c['games']),
            'kills': max(p['kills'], c['kills']),
            'best': [max(p['best'][i], c['best'][i]) for i in range(3)],
        }

    prev_client_ts = _clamp_int(prev.get('client_updated_at', 0), 0, ts + 300_000, 0)
    inc_client_ts = _clamp_int(incoming.get('client_updated_at', ts), 0, ts + 300_000, ts)

    prev_configs = sanitize_class_configs(prev.get('class_configs'))
    inc_configs = sanitize_class_configs(incoming.get('class_configs'))
    if inc_configs and (inc_client_ts >= prev_client_ts or not prev_configs):
        merged_configs = {**prev_configs, **inc_configs}
    else:
        merged_configs = {**inc_configs, **prev_configs}

    prev_trophy = _clamp_int(prev.get('trophy_remaining', 0), 0, 30, 0)
    inc_trophy = _clamp_int(incoming.get('trophy_remaining', prev_trophy), 0, 30, prev_trophy)
    if inc_client_ts >= prev_client_ts or not prev:
        merged_trophy = inc_trophy
    else:
        merged_trophy = prev_trophy

    merged_active_runs = merge_active_runs(prev.get('active_runs'), incoming.get('active_runs'), now_ms=ts)

    return {
        '_id': user['tg_id'],
        'tg_id': user['tg_id'],
        'display_name': user['display_name'],
        'username': user['username'],
        'class_levels': merged_levels,
        'class_configs': merged_configs,
        'trophy_remaining': merged_trophy,
        'achievements_progress': merged_ach,
        'classes_stats': merged_stats,
        'active_runs': merged_active_runs,
        'client_updated_at': max(prev_client_ts, inc_client_ts),
        'updated_at': ts,
        'schema_version': 1,
    }


def _public_profile_view(doc: dict[str, Any] | None) -> dict[str, Any] | None:
    if not doc:
        return None
    return {
        'tg_id': doc.get('tg_id', doc.get('_id')),
        'display_name': doc.get('display_name', ''),
        'username': doc.get('username', ''),
        'class_levels': sanitize_class_levels(doc.get('class_levels')),
        'class_configs': sanitize_class_configs(doc.get('class_configs')),
        'trophy_remaining': _clamp_int(doc.get('trophy_remaining', 0), 0, 30, 0),
        'achievements_progress': sanitize_achievements(doc.get('achievements_progress')),
        'classes_stats': sanitize_classes_stats(doc.get('classes_stats')),
        'active_runs': sanitize_active_runs(doc.get('active_runs')),
        'client_updated_at': _clamp_int(doc.get('client_updated_at', 0), 0, 9_999_999_999_999, 0),
        'updated_at': _clamp_int(doc.get('updated_at', 0), 0, 9_999_999_999_999, 0),
    }


async def upsert_raid_run(
    db_inst: Any,
    user: dict[str, Any],
    run: dict[str, Any],
    now_ms: int | None = None,
) -> tuple[bool, bool]:
    """Insert a run idempotently by (tg_id, history_id).

    Returns (inserted, is_new_best_for_player_in_category).
    """
    ts = int(time.time() * 1000) if now_ms is None else int(now_ms)
    tg_id = user['tg_id']
    existing = await db_inst.raid_runs.find_one({'tg_id': tg_id, 'history_id': run['history_id']})
    if existing is not None:
        return False, False

    prev_best_doc = await db_inst.raid_runs.find_one(
        {'tg_id': tg_id, 'category': run['category']},
        sort=[('score', -1), ('created_at', 1)],
    )
    prev_best = int(prev_best_doc.get('score', -1)) if isinstance(prev_best_doc, dict) else -1

    doc = {
        'tg_id': tg_id,
        'display_name': user['display_name'],
        'username': user['username'],
        'history_id': run['history_id'],
        'category': run['category'],
        'class_id': run['class_id'],
        'difficulty': run['difficulty'],
        'score': run['score'],
        'turn': run['turn'],
        'kills': run['kills'],
        'xp': run['xp'],
        'gold': run['gold'],
        'upgrade': run['upgrade'],
        'won': run['won'],
        'skills': run['skills'],
        'pretzel': run['pretzel'],
        'finished_at': run['finished_at'],
        'created_at': ts,
    }
    try:
        await db_inst.raid_runs.insert_one(doc)
    except Exception as exc:
        # Handle race condition on unique index (tg_id, history_id)
        if 'duplicate' in str(exc).lower() or 'e11000' in str(exc).lower():
            return False, False
        raise
    return True, run['score'] > prev_best


async def fetch_leaderboard_data(
    db_inst: Any,
    category: int,
    limit: int = 50,
    tg_id: int | None = None,
) -> dict[str, Any]:
    """Compute per-player best leaderboard for one category (0..5) plus caller rank."""
    cat = _clamp_int(category, 0, 5, 1)
    lim = _clamp_int(limit, 1, MAX_LEADERBOARD_LIMIT, 50)

    pipeline = [
        {'$match': {'category': cat}},
        {'$sort': {'score': -1, 'created_at': 1}},
        {
            '$group': {
                '_id': '$tg_id',
                'tg_id': {'$first': '$tg_id'},
                'display_name': {'$first': '$display_name'},
                'username': {'$first': '$username'},
                'class_id': {'$first': '$class_id'},
                'difficulty': {'$first': '$difficulty'},
                'score': {'$first': '$score'},
                'turn': {'$first': '$turn'},
                'kills': {'$first': '$kills'},
                'won': {'$first': '$won'},
                'finished_at': {'$first': '$finished_at'},
                'created_at': {'$first': '$created_at'},
                'pretzel': {'$first': '$pretzel'},
            }
        },
        {'$sort': {'score': -1, 'created_at': 1}},
    ]

    cursor = db_inst.raid_runs.aggregate(pipeline)
    all_rows = await cursor.to_list(length=5000)
    total_players = len(all_rows)

    def _serialize(row: dict[str, Any], rank: int) -> dict[str, Any]:
        return {
            'rank': rank,
            'tg_id': row.get('tg_id', row.get('_id')),
            'display_name': row.get('display_name') or f"Пилот #{row.get('tg_id', '')}",
            'username': row.get('username') or '',
            'class_id': row.get('class_id') or 'adventurer',
            'difficulty': _clamp_int(row.get('difficulty', cat if cat <= 3 else 1), 0, 3, 1),
            'score': _clamp_int(row.get('score', 0), 0, 250_000, 0),
            'turn': _clamp_int(row.get('turn', 1), 1, 15_000, 1),
            'kills': _clamp_int(row.get('kills', 0), 0, 50_000, 0),
            'won': bool(row.get('won', False)),
            'finished_at': _clamp_int(row.get('finished_at', 0), 0, 9_999_999_999_999, 0),
            'pretzel': row.get('pretzel'),
            'is_me': bool(tg_id is not None and row.get('tg_id', row.get('_id')) == tg_id),
        }

    entries = [_serialize(row, idx + 1) for idx, row in enumerate(all_rows[:lim])]
    me = None
    if tg_id is not None:
        for idx, row in enumerate(all_rows):
            if row.get('tg_id', row.get('_id')) == tg_id:
                me = _serialize(row, idx + 1)
                break

    return {
        'ok': True,
        'category': cat,
        'label': CATEGORY_LABELS.get(cat, 'Норма'),
        'full_label': CATEGORY_FULL_LABELS.get(cat, 'Классика · Норма'),
        'total_players': total_players,
        'entries': entries,
        'me': me,
    }


def _client_ip(request: web.Request) -> str:
    forwarded = request.headers.get('X-Forwarded-For', '')
    if forwarded:
        return forwarded.split(',')[0].strip()
    return request.remote or 'unknown'


async def _read_json_body(request: web.Request) -> tuple[dict[str, Any] | None, web.Response | None]:
    raw = await request.read()
    if len(raw) > MAX_JSON_BODY_BYTES:
        return None, web.json_response({'ok': False, 'error': 'payload_too_large'}, status=413)
    try:
        data = json.loads(raw.decode('utf-8')) if raw else {}
    except Exception:
        return None, web.json_response({'ok': False, 'error': 'invalid_json'}, status=400)
    if not isinstance(data, dict):
        return None, web.json_response({'ok': False, 'error': 'invalid_json_object'}, status=400)
    return data, None


def create_raid_cors_middleware(origins: set[str] | None = None):
    allowed = origins if origins is not None else allowed_cors_origins()

    @web.middleware
    async def raid_cors_middleware(request: web.Request, handler):
        if not request.path.startswith('/api/raid/'):
            return await handler(request)

        origin = (request.headers.get('Origin') or '').rstrip('/')
        cors_headers: dict[str, str] = {'Vary': 'Origin'}
        if origin and origin in allowed:
            cors_headers['Access-Control-Allow-Origin'] = origin
            cors_headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS'
            cors_headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, X-Telegram-Init-Data'
            cors_headers['Access-Control-Max-Age'] = '86400'

        if request.method == 'OPTIONS':
            return web.Response(status=204, headers=cors_headers)

        try:
            response = await handler(request)
        except web.HTTPException as exc:
            for k, v in cors_headers.items():
                exc.headers[k] = v
            raise
        except Exception:
            logger.exception('Unexpected error in RAID API %s', request.path)
            response = web.json_response({'ok': False, 'error': 'internal_error'}, status=500)

        for k, v in cors_headers.items():
            response.headers[k] = v
        return response

    return raid_cors_middleware


def register_raid_routes(
    app: web.Application,
    db_inst: Any,
    *,
    bot_token: str | None = None,
    cors_origins: set[str] | None = None,
) -> None:
    """Attach RAID API CORS middleware and endpoints to an aiohttp Application."""
    app.middlewares.append(create_raid_cors_middleware(cors_origins))
    limiter = SlidingWindowLimiter()

    def _auth_user(request: web.Request) -> dict[str, Any] | None:
        raw = extract_init_data_from_request(request)
        return verify_telegram_init_data(raw, bot_token=bot_token)

    async def handle_health(_request: web.Request) -> web.Response:
        return web.json_response({
            'ok': True,
            'service': 'raid',
            'db': db_inst is not None,
        })

    async def handle_get_profile(request: web.Request) -> web.Response:
        user = _auth_user(request)
        if not user:
            return web.json_response({'ok': False, 'error': 'unauthorized'}, status=401)
        if not limiter.allow(f"profile:get:{user['tg_id']}", limit=60, window_seconds=60.0):
            return web.json_response({'ok': False, 'error': 'rate_limited'}, status=429)
        if db_inst is None:
            return web.json_response({'ok': False, 'error': 'storage_unavailable'}, status=503)

        doc = await db_inst.raid_profiles.find_one({'_id': user['tg_id']})
        return web.json_response({
            'ok': True,
            'user': {
                'tg_id': user['tg_id'],
                'display_name': user['display_name'],
                'username': user['username'],
            },
            'profile': _public_profile_view(doc),
        })

    async def handle_sync_profile(request: web.Request) -> web.Response:
        user = _auth_user(request)
        if not user:
            return web.json_response({'ok': False, 'error': 'unauthorized'}, status=401)
        if not limiter.allow(f"profile:sync:{user['tg_id']}", limit=30, window_seconds=60.0):
            return web.json_response({'ok': False, 'error': 'rate_limited'}, status=429)
        if db_inst is None:
            return web.json_response({'ok': False, 'error': 'storage_unavailable'}, status=503)

        payload, err_resp = await _read_json_body(request)
        if err_resp is not None:
            return err_resp

        existing = await db_inst.raid_profiles.find_one({'_id': user['tg_id']})
        merged = merge_raid_profile(existing, payload or {}, user)
        await db_inst.raid_profiles.replace_one({'_id': user['tg_id']}, merged, upsert=True)

        # Refresh display_name / username on existing runs if user changed their TG name
        if existing and (
            existing.get('display_name') != user['display_name']
            or existing.get('username') != user['username']
        ):
            try:
                await db_inst.raid_runs.update_many(
                    {'tg_id': user['tg_id']},
                    {'$set': {'display_name': user['display_name'], 'username': user['username']}},
                )
            except Exception:
                logger.warning('Не удалось обновить имя игрока %s в raid_runs', user['tg_id'])

        # Optional one-time backfill of local completed runs into the global leaderboard
        backfill_imported = 0
        raw_runs = (payload or {}).get('backfill_runs')
        if isinstance(raw_runs, list) and raw_runs:
            for item in raw_runs[:MAX_BACKFILL_RUNS]:
                valid_run, run_err = validate_run_payload(item)
                if run_err or valid_run is None:
                    continue
                inserted, _ = await upsert_raid_run(db_inst, user, valid_run)
                if inserted:
                    backfill_imported += 1

        return web.json_response({
            'ok': True,
            'profile': _public_profile_view(merged),
            'backfill_imported': backfill_imported,
        })

    async def handle_submit_run(request: web.Request) -> web.Response:
        user = _auth_user(request)
        if not user:
            return web.json_response({'ok': False, 'error': 'unauthorized'}, status=401)
        if not limiter.allow(f"runs:post:{user['tg_id']}", limit=15, window_seconds=60.0):
            return web.json_response({'ok': False, 'error': 'rate_limited'}, status=429)
        if db_inst is None:
            return web.json_response({'ok': False, 'error': 'storage_unavailable'}, status=503)

        payload, err_resp = await _read_json_body(request)
        if err_resp is not None:
            return err_resp

        run, err_code = validate_run_payload(payload)
        if err_code or run is None:
            return web.json_response({'ok': False, 'error': err_code or 'invalid_run'}, status=400)

        inserted, is_new_best = await upsert_raid_run(db_inst, user, run)
        board = await fetch_leaderboard_data(db_inst, run['category'], limit=10, tg_id=user['tg_id'])
        me = board.get('me')
        return web.json_response({
            'ok': True,
            'duplicate': not inserted,
            'is_new_best': is_new_best,
            'rank': me['rank'] if me else None,
            'best_score': me['score'] if me else run['score'],
            'total_players': board['total_players'],
        })

    async def handle_leaderboard(request: web.Request) -> web.Response:
        user = _auth_user(request)
        rate_key = f"lb:u:{user['tg_id']}" if user else f"lb:ip:{_client_ip(request)}"
        if not limiter.allow(rate_key, limit=60, window_seconds=60.0):
            return web.json_response({'ok': False, 'error': 'rate_limited'}, status=429)
        if db_inst is None:
            return web.json_response({'ok': False, 'error': 'storage_unavailable'}, status=503)

        raw_cat = request.query.get('category', '1')
        raw_lim = request.query.get('limit', '50')
        cat = _clamp_int(raw_cat, 0, 5, 1)
        lim = _clamp_int(raw_lim, 1, MAX_LEADERBOARD_LIMIT, 50)
        data = await fetch_leaderboard_data(
            db_inst,
            cat,
            limit=lim,
            tg_id=user['tg_id'] if user else None,
        )
        return web.json_response(data)

    app.router.add_get('/api/raid/health', handle_health)
    app.router.add_get('/api/raid/profile', handle_get_profile)
    app.router.add_post('/api/raid/profile/sync', handle_sync_profile)
    app.router.add_post('/api/raid/runs', handle_submit_run)
    app.router.add_get('/api/raid/leaderboard', handle_leaderboard)
