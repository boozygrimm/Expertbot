"""HTTP API for RAID: Магия стали — cloud profile sync & global leaderboard.

Mounted on the existing aiohttp healthcheck server in app_setup.py.
Completely isolated from Telegram bot handlers: any failure returns JSON
errors without affecting the bot process.
"""
import calendar
from collections import defaultdict, deque
from collections.abc import Awaitable, Callable
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
import logging
import os
from pathlib import Path
import re
import secrets
import time
from typing import Any
from urllib.parse import parse_qsl

from aiohttp import web
from pymongo.errors import DuplicateKeyError

from config import TELEGRAM_TOKEN
import feedback_store
import raid_daily_rivals
import raid_daily_rules
import raid_leaderboard_rivals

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

# Telegram leaderboard mech names must match CLASSES in config_data.js.
# The class ID identifies the mech, not the separately selectable pilot.
CLASS_LABELS = {
    'adventurer': 'Авантюрист',
    'barbarian': 'Варвар',
    'mage': 'Маг',
    'ranger': 'Разведчик',
    'rogue': 'Вор',
    'paladin': 'Паладин',
    'priest': 'Жрец',
    'raider': 'Разбойник',
    'warrior': 'Воин',
    'assassin': 'Ассасин',
}

DEFAULT_CORS_ORIGINS = frozenset({
    'https://boozygrimm.github.io',
    'https://appassets.androidplatform.net',
})
INIT_DATA_MAX_AGE_SECONDS = 7 * 24 * 60 * 60
APK_AUTH_NONCE_TTL_SECONDS = 10 * 60
APK_SESSION_TTL_SECONDS = 90 * 24 * 60 * 60
APK_SESSION_TOUCH_INTERVAL_SECONDS = 24 * 60 * 60
APK_NONCE_RE = re.compile(r'^[A-Za-z0-9_-]{16,64}$')
APK_TOKEN_PREFIX = 'raid_app_'
APK_TOKEN_RE = re.compile(r'^raid_app_[A-Za-z0-9_-]{32,96}$')
MAX_JSON_BODY_BYTES = 192 * 1024
# Profiles retain an expanding Advent archive; other endpoints keep the much
# smaller general-purpose limit.
MAX_PROFILE_JSON_BYTES = 8 * 1024 * 1024
MAX_ACTIVE_RUN_RAW_BYTES = 32 * 1024
MAX_BACKFILL_RUNS = 60
MAX_FEEDBACK_IMAGE_BYTES = 10 * 1024 * 1024
MAX_FEEDBACK_VIDEO_BYTES = 20 * 1024 * 1024
_FEEDBACK_IMAGE_EXTS = frozenset({'.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif'})
_FEEDBACK_VIDEO_EXTS = frozenset({'.mp4', '.webm', '.mov', '.m4v', '.3gp', '.mkv'})
MAX_LEADERBOARD_LIMIT = 50
MAX_ACHIEVEMENT_ID = 77
VALID_REGIONS = frozenset({'fire', 'air', 'earth', 'water'})
MAX_SPECIAL_ROSTER = 120
BEER_CHALLENGE_MIN_SCORE = 300
BEER_CHALLENGE_MIN_TURN = 10
BEER_REWARD_FRAMES = {1: 'beer_gold', 2: 'beer_silver', 3: 'beer_bronze'}
VALID_RUN_MODES = ('classic', 'sprint', 'pretzel', 'beer')
VALID_LEADERBOARD_PERIODS = ('day', 'week', 'all')
HISTORY_ID_RE = re.compile(r'^[A-Za-z0-9._:-]{1,96}$')
SKILL_ID_RE = re.compile(r'^[a-z0-9_-]{1,32}$')
DAILY_DATE_RE = re.compile(r'^\d{4}-\d{2}-\d{2}$')
COSMETIC_ID_RE = re.compile(r'^[a-z0-9_]{1,40}$')
# An archive grows every month; 64 silently discarded genuinely earned items.
# Keep a generous lifetime bound while still limiting malformed profile payloads.
MAX_UNLOCKED_COSMETICS = 20000
# Where a frame can be worn. The Garage is deliberately absent: its roster card
# is far too small for the ornate art, so the option was removed from the app
# instead of shipping an invisible one.
FRAME_SURFACES = ('arena', 'hud')
ADVENT_DAYS_MAX = 25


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


CALLSIGN_MIN_LEN = 2
CALLSIGN_MAX_LEN = 20
GUEST_SESSION_TTL_SECONDS = 365 * 24 * 3600


def _clean_text(value: Any, max_len: int) -> str:
    if not isinstance(value, str):
        return ''
    cleaned = ' '.join(value.split())
    return cleaned[:max_len]


def _default_pilot_name(tg_id: int) -> str:
    if tg_id < 0:
        return f'Пилот #{abs(tg_id) % 10000:04d}'
    return f'Пилот #{tg_id}'


def _clean_callsign(value: Any) -> str:
    if not isinstance(value, str):
        return ''
    filtered = ''.join(ch for ch in value if ch.isprintable() and ch not in '<>')
    cleaned = ' '.join(filtered.split())[:CALLSIGN_MAX_LEN].strip()
    if len(cleaned) < CALLSIGN_MIN_LEN:
        return ''
    return cleaned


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


def extract_bearer_token_from_request(request: web.Request) -> str:
    auth = request.headers.get('Authorization', '').strip()
    if auth.lower().startswith('bearer '):
        return auth[7:].strip()
    return ''


def _sha256_hex(value: str) -> str:
    return hashlib.sha256(value.encode('utf-8')).hexdigest()


def _as_utc(value: Any) -> datetime | None:
    if not isinstance(value, datetime):
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _utc_now(now_dt: datetime | None = None) -> datetime:
    if now_dt is None:
        return datetime.now(timezone.utc)
    return _as_utc(now_dt) or datetime.now(timezone.utc)


async def create_apk_auth_nonce(
    db_inst: Any,
    *,
    device_label: str = '',
    now_dt: datetime | None = None,
) -> dict[str, Any]:
    """Create a short-lived one-time login nonce for Android APK deep-link auth."""
    now = _utc_now(now_dt)
    nonce = secrets.token_urlsafe(24)
    poll_secret = secrets.token_urlsafe(24)
    clean_device = _clean_text(device_label, 64) or 'Android'
    expires_at = now + timedelta(seconds=APK_AUTH_NONCE_TTL_SECONDS)

    await db_inst.raid_auth_nonces.insert_one({
        '_id': nonce,
        'poll_secret_hash': _sha256_hex(poll_secret),
        'status': 'pending',
        'device_label': clean_device,
        'created_at': now,
        'expires_at': expires_at,
    })
    return {
        'nonce': nonce,
        'poll_secret': poll_secret,
        'device_label': clean_device,
        'expires_in': APK_AUTH_NONCE_TTL_SECONDS,
    }


async def get_apk_auth_nonce(
    db_inst: Any,
    nonce: str,
    *,
    now_dt: datetime | None = None,
) -> dict[str, Any] | None:
    """Return an active (non-expired) APK auth nonce document, or None."""
    if not isinstance(nonce, str) or not APK_NONCE_RE.match(nonce):
        return None
    coll = getattr(db_inst, 'raid_auth_nonces', None)
    if coll is None:
        return None
    doc = await coll.find_one({'_id': nonce})
    if not doc:
        return None
    exp = _as_utc(doc.get('expires_at'))
    if exp is None or exp <= _utc_now(now_dt):
        return None
    return doc


async def approve_apk_auth_nonce(
    db_inst: Any,
    nonce: str,
    user: dict[str, Any],
    *,
    now_dt: datetime | None = None,
) -> bool:
    """Mark a pending non-expired APK auth nonce as approved by a Telegram user."""
    if not isinstance(nonce, str) or not APK_NONCE_RE.match(nonce):
        return False
    coll = getattr(db_inst, 'raid_auth_nonces', None)
    if coll is None:
        return False
    tg_id = user.get('tg_id')
    if isinstance(tg_id, bool) or not isinstance(tg_id, int) or tg_id <= 0:
        return False
    now = _utc_now(now_dt)
    doc = await coll.find_one({'_id': nonce})
    if not doc or doc.get('status') != 'pending':
        return False
    exp = _as_utc(doc.get('expires_at'))
    if exp is None or exp <= now:
        return False

    display_name = _clean_text(user.get('display_name'), 48) or f'Пилот #{tg_id}'
    username = _clean_text(user.get('username'), 32).lstrip('@')
    res = await coll.update_one(
        {'_id': nonce, 'status': 'pending'},
        {
            '$set': {
                'status': 'approved',
                'approved_at': now,
                'tg_id': tg_id,
                'display_name': display_name,
                'username': username,
            },
        },
    )
    return bool(getattr(res, 'modified_count', 0))


async def deny_apk_auth_nonce(
    db_inst: Any,
    nonce: str,
    tg_id: int | None = None,
    *,
    now_dt: datetime | None = None,
) -> bool:
    """Mark a pending APK auth nonce as denied by the user."""
    if not isinstance(nonce, str) or not APK_NONCE_RE.match(nonce):
        return False
    coll = getattr(db_inst, 'raid_auth_nonces', None)
    if coll is None:
        return False
    now = _utc_now(now_dt)
    doc = await coll.find_one({'_id': nonce})
    if not doc or doc.get('status') != 'pending':
        return False
    exp = _as_utc(doc.get('expires_at'))
    if exp is None or exp <= now:
        return False
    update_fields: dict[str, Any] = {'status': 'denied', 'denied_at': now}
    if isinstance(tg_id, int) and not isinstance(tg_id, bool) and tg_id > 0:
        update_fields['denied_by_tg_id'] = tg_id
    res = await coll.update_one({'_id': nonce, 'status': 'pending'}, {'$set': update_fields})
    return bool(getattr(res, 'modified_count', 0))


async def poll_apk_auth_nonce(
    db_inst: Any,
    nonce: str,
    poll_secret: str,
    *,
    now_dt: datetime | None = None,
) -> tuple[dict[str, Any], int]:
    """Poll APK auth status; atomically mint a Bearer session token once approved."""
    if not isinstance(nonce, str) or not APK_NONCE_RE.match(nonce):
        return {'ok': False, 'error': 'invalid_nonce'}, 400
    if not isinstance(poll_secret, str) or not (16 <= len(poll_secret) <= 128):
        return {'ok': False, 'error': 'invalid_poll_secret'}, 400

    nonces_coll = getattr(db_inst, 'raid_auth_nonces', None)
    sessions_coll = getattr(db_inst, 'raid_app_sessions', None)
    if nonces_coll is None or sessions_coll is None:
        return {'ok': False, 'error': 'storage_unavailable'}, 503

    now = _utc_now(now_dt)
    secret_hash = _sha256_hex(poll_secret)
    doc = await nonces_coll.find_one({'_id': nonce})
    if not doc:
        return {'ok': False, 'error': 'nonce_expired'}, 404
    exp = _as_utc(doc.get('expires_at'))
    if exp is None or exp <= now:
        return {'ok': False, 'error': 'nonce_expired'}, 404
    stored_hash = doc.get('poll_secret_hash')
    if not isinstance(stored_hash, str) or not hmac.compare_digest(stored_hash, secret_hash):
        return {'ok': False, 'error': 'invalid_poll_secret'}, 403

    status = doc.get('status')
    if status == 'pending':
        return {'ok': True, 'status': 'pending'}, 200
    if status == 'denied':
        return {'ok': True, 'status': 'denied'}, 200
    if status == 'claimed':
        return {'ok': False, 'error': 'nonce_already_claimed'}, 410
    if status != 'approved':
        return {'ok': False, 'error': 'invalid_nonce_state'}, 409

    # Atomically claim the approved nonce so concurrent polls cannot mint two tokens.
    claim_res = await nonces_coll.update_one(
        {'_id': nonce, 'status': 'approved', 'poll_secret_hash': secret_hash},
        {'$set': {'status': 'claimed', 'claimed_at': now}},
    )
    if not getattr(claim_res, 'modified_count', 0):
        return {'ok': False, 'error': 'nonce_already_claimed'}, 410

    tg_id = int(doc['tg_id'])
    display_name = _clean_text(doc.get('display_name'), 48) or f'Пилот #{tg_id}'
    username = _clean_text(doc.get('username'), 32).lstrip('@')
    device_label = _clean_text(doc.get('device_label'), 64) or 'Android'
    has_custom_name = False
    if getattr(db_inst, 'raid_profiles', None) is not None:
        try:
            prof = await db_inst.raid_profiles.find_one({'_id': tg_id})
            if isinstance(prof, dict) and prof.get('custom_name'):
                custom_dn = _clean_text(prof.get('display_name'), 48)
                if custom_dn:
                    display_name = custom_dn
                    has_custom_name = True
        except Exception:
            pass

    raw_token = APK_TOKEN_PREFIX + secrets.token_urlsafe(32)
    token_hash = _sha256_hex(raw_token)
    session_expires = now + timedelta(seconds=APK_SESSION_TTL_SECONDS)
    await sessions_coll.insert_one({
        '_id': token_hash,
        'tg_id': tg_id,
        'display_name': display_name,
        'username': username,
        'device_label': device_label,
        'created_at': now,
        'last_used_at': now,
        'expires_at': session_expires,
    })

    user_payload: dict[str, Any] = {
        'tg_id': tg_id,
        'display_name': display_name,
        'username': username,
    }
    if has_custom_name:
        user_payload['custom_name'] = True

    return {
        'ok': True,
        'status': 'approved',
        'token': raw_token,
        'expires_in': APK_SESSION_TTL_SECONDS,
        'user': user_payload,
    }, 200


async def verify_app_session_token(
    db_inst: Any,
    raw_token: str,
    *,
    now_dt: datetime | None = None,
) -> dict[str, Any] | None:
    """Validate an Android APK Bearer session token against MongoDB."""
    if not isinstance(raw_token, str) or not APK_TOKEN_RE.match(raw_token):
        return None
    sessions_coll = getattr(db_inst, 'raid_app_sessions', None)
    if sessions_coll is None:
        return None

    now = _utc_now(now_dt)
    token_hash = _sha256_hex(raw_token)
    doc = await sessions_coll.find_one({'_id': token_hash})
    if not doc or doc.get('_raid_linked_to'):
        # A short-lived link receipt permits an idempotent retry, not login.
        return None
    exp = _as_utc(doc.get('expires_at'))
    if exp is None or exp <= now:
        return None

    tg_id = doc.get('tg_id')
    if isinstance(tg_id, bool) or not isinstance(tg_id, int) or tg_id == 0:
        return None
    is_guest = tg_id < 0 or bool(doc.get('is_guest'))
    ttl_seconds = GUEST_SESSION_TTL_SECONDS if is_guest else APK_SESSION_TTL_SECONDS

    # Sliding expiration: extend at most once per 24 hours to minimize DB writes.
    last_used = _as_utc(doc.get('last_used_at'))
    if last_used is None or (now - last_used).total_seconds() >= APK_SESSION_TOUCH_INTERVAL_SECONDS:
        try:
            await sessions_coll.update_one(
                {'_id': token_hash},
                {
                    '$set': {
                        'last_used_at': now,
                        'expires_at': now + timedelta(seconds=ttl_seconds),
                    },
                },
            )
        except Exception:
            logger.debug('Не удалось обновить last_used_at для APK-сессии %s', tg_id)

    display_name = _clean_text(doc.get('display_name'), 48) or _default_pilot_name(tg_id)
    username = _clean_text(doc.get('username'), 32).lstrip('@')
    return {
        'tg_id': tg_id,
        'display_name': display_name,
        'username': username,
        'auth_source': 'guest' if is_guest else 'apk',
        'is_guest': is_guest,
    }


async def create_guest_session(
    db_inst: Any,
    *,
    display_name: str = '',
    device_label: str = '',
    now_dt: datetime | None = None,
) -> dict[str, Any]:
    """Create an anonymous device profile Bearer token (negative tg_id) for leaderboards."""
    now = _utc_now(now_dt)
    guest_id = -(1_000_000_000 + secrets.randbelow(8_999_999_999))
    for _ in range(5):
        exists = await db_inst.raid_profiles.find_one({'_id': guest_id}, {'_id': 1})
        if not exists:
            break
        guest_id = -(1_000_000_000 + secrets.randbelow(8_999_999_999))

    cleaned_name = _clean_callsign(display_name)
    final_name = cleaned_name or _default_pilot_name(guest_id)
    raw_token = f'raid_app_{secrets.token_urlsafe(32)}'
    token_hash = _sha256_hex(raw_token)
    expires_at = now + timedelta(seconds=GUEST_SESSION_TTL_SECONDS)

    await db_inst.raid_app_sessions.insert_one({
        '_id': token_hash,
        'tg_id': guest_id,
        'is_guest': True,
        'display_name': final_name,
        'username': '',
        'device_label': _clean_text(device_label, 64) or 'Guest',
        'created_at': now,
        'last_used_at': now,
        'expires_at': expires_at,
    })

    return {
        'token': raw_token,
        'expires_in': GUEST_SESSION_TTL_SECONDS,
        'user': {
            'tg_id': guest_id,
            'display_name': final_name,
            'username': '',
            'is_guest': True,
        },
    }


class ProfileWriteConflict(Exception):
    """A busy or removed profile must be retried rather than overwritten."""


class ValentineProgressConflict(Exception):
    """An incompatible collection cannot be acknowledged as saved."""


class GuestRecordConflict(Exception):
    """A guest record lacks a key needed for a lossless transfer."""


def _profile_revision_filter(doc: dict[str, Any]) -> dict[str, Any]:
    return {'_id': doc['_id'], '_raid_revision': doc['_raid_revision']} if '_raid_revision' in doc else {
        '_id': doc['_id'], '_raid_revision': {'$exists': False},
    }


async def _merge_and_store_profile(
    profiles: Any, user: dict[str, Any], incoming: dict[str, Any],
    *, adjust: Callable[[dict[str, Any] | None, dict[str, Any]], None] | None = None,
) -> tuple[dict[str, Any] | None, dict[str, Any]]:
    """Retry a profile union against the latest atomic revision.

    An unconditional read/replace lets two devices both succeed while the
    second erases the first one's earned IDs. A random internal revision also
    protects the write against callsign edits that happen in the same millisecond.
    """
    collided = False
    first_epoch: str | None = None
    observed_epoch = False
    for _ in range(16):
        existing = await profiles.find_one({'_id': user['tg_id']})
        if existing and existing.get('_raid_closed'):
            # Even a request authorized before the guest was linked must not
            # recreate or update that closed profile.
            raise ProfileWriteConflict()
        epoch = existing.get('_raid_reset_epoch') if existing else None
        if '_raid_observed_reset_epoch' in user and epoch != user['_raid_observed_reset_epoch']:
            # Authentication already observed an older generation. Do not
            # accept a delayed request that first reads the profile only now.
            raise ProfileWriteConflict()
        if observed_epoch and epoch != first_epoch:
            # The profile was explicitly reset while this request was running,
            # even if a fresh sync has already populated the new generation.
            raise ProfileWriteConflict()
        if not observed_epoch:
            first_epoch, observed_epoch = epoch, True
        if existing is None and collided:
            # A concurrent reset/deletion is not permission to resurrect the
            # old request's stale profile. The client retains a dirty snapshot.
            raise ProfileWriteConflict()
        merged = merge_raid_profile(existing, incoming, user)
        if not _guest_valentine_survives_transfer(incoming, existing, merged):
            raise ValentineProgressConflict()
        if adjust is not None:
            adjust(existing, merged)
        merged['_raid_revision'] = secrets.token_hex(16)
        if epoch is not None:
            merged['_raid_reset_epoch'] = epoch
        if existing is None:
            try:
                await profiles.insert_one(merged)
                return None, merged
            except DuplicateKeyError:
                collided = True
                continue
        result = await profiles.replace_one(_profile_revision_filter(existing), merged, upsert=False)
        if result.matched_count == 1:
            return existing, merged
        collided = True
    raise ProfileWriteConflict()


def _guest_valentine_survives_transfer(guest: dict[str, Any], existing: dict[str, Any] | None, merged: dict[str, Any]) -> bool:
    """Do not delete the sole copy of a future, invalid or oversized union."""
    incoming = guest.get('valentine')
    if incoming is None:
        return True
    known = sanitize_valentine(incoming)
    if known is None or (existing and existing.get('valentine') is not None and sanitize_valentine(existing['valentine']) is None):
        return False
    out = sanitize_valentine(merged.get('valentine'))
    if out is None:
        return False
    if any(out.get(key) != value for key, value in known.items() if key not in ('version', 'years')):
        return False
    for year, bucket in known['years'].items():
        saved = out['years'].get(year)
        if not saved or any(not set(bucket[field]).issubset(saved[field]) for field in ('collected', 'cards', 'shownCards')):
            return False
        if VALENTINE_STAGES.index(saved['stage']) < VALENTINE_STAGES.index(bucket['stage']):
            return False
        if 'combatStats' in bucket:
            source_stats, saved_stats = bucket['combatStats'], saved.get('combatStats')
            if not isinstance(saved_stats, dict):
                return False
            if any(field in source_stats and (field not in saved_stats or saved_stats[field] < source_stats[field])
                   for field in VALENTINE_COMBAT_COUNTER_FIELDS):
                return False
            if 'regionsVisited' in source_stats and (
                'regionsVisited' not in saved_stats
                or not set(source_stats['regionsVisited']).issubset(saved_stats['regionsVisited'])
            ):
                return False
            # Unknown nested data must survive too; JSON comparison keeps bools
            # distinct from numbers, unlike Python's ordinary equality.
            if any(key not in saved_stats or json.dumps(saved_stats[key], sort_keys=True, ensure_ascii=False)
                   != json.dumps(value, sort_keys=True, ensure_ascii=False)
                   for key, value in source_stats.items() if key not in VALENTINE_COMBAT_FIELDS):
                return False
        if any(saved.get(key) != value for key, value in bucket.items()
               if key not in ('stage', 'collected', 'cards', 'shownCards', 'combatStats')):
            return False
    return True


async def _merge_guest_profile_into_target(
    profiles: Any, guest_prof: dict[str, Any], target_user: dict[str, Any],
) -> tuple[dict[str, Any] | None, dict[str, Any]]:
    guest_name = _clean_text(guest_prof.get('display_name'), 48) if guest_prof.get('custom_name') else ''

    def adjust(existing: dict[str, Any] | None, merged: dict[str, Any]) -> None:
        target_has_custom = bool(existing and existing.get('custom_name') and _clean_text(existing.get('display_name'), 48))
        if not target_has_custom and guest_name:
            merged['display_name'] = guest_name
            merged['custom_name'] = True

    return await _merge_and_store_profile(profiles, target_user, guest_prof, adjust=adjust)


async def update_user_callsign(
    db_inst: Any,
    user: dict[str, Any],
    new_name: str,
    *,
    now_ms: int | None = None,
) -> str:
    """Update a user's custom callsign across sessions, profile, global runs and daily runs."""
    uid = user['tg_id']
    ts = now_ms if now_ms is not None else int(time.time() * 1000)

    if getattr(db_inst, 'raid_profiles', None) is not None:
        profiles = db_inst.raid_profiles
        changes = {'display_name': new_name, 'custom_name': True, 'updated_at': ts, '_raid_revision': secrets.token_hex(16)}
        # An atomic $set bumps the same revision used by profile unions, so an
        # in-flight sync cannot overwrite a newer name with a stale snapshot.
        writable = {'_id': uid, '_raid_closed': {'$ne': True}}
        if '_raid_observed_reset_epoch' in user:
            # Mongo's equality-to-null also matches an old absent epoch.
            writable['_raid_reset_epoch'] = user['_raid_observed_reset_epoch']
        update = {'$set': changes, '$unset': {'_raid_reset': ''}}
        result = await profiles.update_one(writable, update)
        if not result.matched_count:
            seeded = merge_raid_profile(None, {}, {**user, 'display_name': new_name}, now_ms=ts)
            seeded.update(changes)
            try:
                await profiles.insert_one(seeded)
            except DuplicateKeyError:
                result = await profiles.update_one(writable, update)
                if not result.matched_count:
                    raise ProfileWriteConflict()

    # Only update secondary copies after the profile's generation accepted the
    # name; otherwise an old request could leak its callsign past a reset.
    sessions_coll = getattr(db_inst, 'raid_app_sessions', None)
    if sessions_coll is not None:
        try:
            await sessions_coll.update_many({'tg_id': uid}, {'$set': {'display_name': new_name}})
        except Exception:
            logger.warning('Не удалось обновить позывной в raid_app_sessions для %s', uid)

    if getattr(db_inst, 'raid_runs', None) is not None:
        try:
            await db_inst.raid_runs.update_many({'tg_id': uid}, {'$set': {'display_name': new_name}})
        except Exception:
            logger.warning('Не удалось обновить позывной в raid_runs для %s', uid)

    for daily_coll in _all_daily_collections(db_inst):
        try:
            await daily_coll.update_many({'tg_id': uid}, {'$set': {'display_name': new_name}})
        except Exception:
            logger.warning('Не удалось обновить позывной в дневном рейтинге для %s', uid)

    ch_coll = _challenges_collection(db_inst)
    if ch_coll is not None:
        try:
            await ch_coll.update_many({'challenger_tg_id': uid}, {'$set': {'challenger_name': new_name}})
            await ch_coll.update_many({'target_tg_id': uid}, {'$set': {'target_name': new_name}})
        except Exception:
            logger.warning('Не удалось обновить позывной в raid_challenges для %s', uid)

    return new_name


async def reset_user_profile(db_inst: Any, user: dict[str, Any]) -> dict[str, Any]:
    """Delete a user's cloud profile and leaderboard records so they can start fresh."""
    uid = user['tg_id']
    is_guest = uid < 0
    if getattr(db_inst, 'raid_profiles', None) is not None:
        # Retain only a non-public generation marker, not player data. It
        # prevents already-authorized writes from resurrecting a reset profile.
        marker = {'_id': uid, '_raid_revision': secrets.token_hex(16),
                  '_raid_reset_epoch': secrets.token_hex(16), '_raid_reset': True}
        if is_guest:
            marker['_raid_closed'] = True
        try:
            await db_inst.raid_profiles.replace_one({'_id': uid}, marker, upsert=True)
        except DuplicateKeyError:
            await db_inst.raid_profiles.replace_one({'_id': uid}, marker, upsert=False)
    if getattr(db_inst, 'raid_runs', None) is not None:
        await db_inst.raid_runs.delete_many({'tg_id': uid})
    for daily_coll in _all_daily_collections(db_inst):
        await daily_coll.delete_many({'tg_id': uid})
    ch_coll = _challenges_collection(db_inst)
    if ch_coll is not None:
        await ch_coll.delete_many({'challenger_tg_id': uid})
        await ch_coll.delete_many({'target_tg_id': uid})
    if is_guest and getattr(db_inst, 'raid_app_sessions', None) is not None:
        await db_inst.raid_app_sessions.delete_many({'tg_id': uid})
    return {'deleted': True, 'was_guest': is_guest}


async def _mark_guest_sessions_linked(db_inst: Any, guest_id: int, target_id: int) -> None:
    sessions = getattr(db_inst, 'raid_app_sessions', None)
    if sessions is None:
        return
    # Unlike a live session, this minimal, time-limited receipt cannot be used
    # to authenticate; it only recognizes retries from the same target after a
    # successful transfer whose HTTP response was lost.
    await sessions.update_many({'tg_id': guest_id}, {
        '$set': {'_raid_linked_to': target_id, 'expires_at': _utc_now() + timedelta(days=30)},
        '$unset': {'display_name': '', 'username': '', 'device_label': '', 'last_used_at': ''},
    })


async def _move_guest_related_records(
    db_inst: Any, guest_id: int, target_user: dict[str, Any], effective_name: str,
) -> tuple[int, int]:
    """Copy validated guest records one by one; a retry resumes safely."""
    target_id = target_user['tg_id']
    merged_runs = 0
    if getattr(db_inst, 'raid_runs', None) is not None:
        runs = db_inst.raid_runs
        # Copy and remove each verified record, not the first 500 followed by a
        # blanket delete. A transient insert failure leaves the source intact.
        async for row in runs.find({'tg_id': guest_id}):
            hid = row.get('history_id')
            if not isinstance(hid, str) or not hid:
                raise GuestRecordConflict()
            key = {'tg_id': target_id, 'history_id': hid}
            if not await runs.find_one(key, {'_id': 1}):
                cloned = {k: v for k, v in row.items() if k != '_id'}
                cloned.update(tg_id=target_id, display_name=effective_name, username=target_user['username'])
                try:
                    await runs.insert_one(cloned)
                    merged_runs += 1
                except DuplicateKeyError:
                    if not await runs.find_one(key, {'_id': 1}):
                        raise
            await runs.delete_one({'_id': row['_id'], 'tg_id': guest_id})

    merged_daily = 0
    for daily_coll in _all_daily_collections(db_inst):
        # Daily results accumulate across years and multiple v3 challenges.
        async for row in daily_coll.find({'tg_id': guest_id}):
            ddate = row.get('daily_date')
            if not isinstance(ddate, str) or not ddate:
                raise GuestRecordConflict()
            key = {'daily_date': ddate, 'tg_id': target_id}
            if 'daily_challenge' in row:
                key['daily_challenge'] = row['daily_challenge']
            cloned = {k: v for k, v in row.items() if k != '_id'}
            cloned.update(tg_id=target_id, display_name=effective_name, username=target_user['username'])
            for _ in range(16):
                existing = await daily_coll.find_one(key)
                if existing and int(row.get('score', 0)) <= int(existing.get('score', 0)):
                    break
                if existing:
                    # A simultaneous better score cannot be replaced by an
                    # older, weaker snapshot from this guest.
                    observed_score = existing['score'] if 'score' in existing else {'$exists': False}
                    result = await daily_coll.replace_one({'_id': existing['_id'], 'score': observed_score}, cloned)
                    if result.matched_count:
                        merged_daily += 1
                        break
                else:
                    try:
                        await daily_coll.insert_one(cloned)
                        merged_daily += 1
                        break
                    except DuplicateKeyError:
                        continue
            else:
                raise ProfileWriteConflict()
            # A source score that changed after we read it remains recoverable.
            observed_source_score = row['score'] if 'score' in row else {'$exists': False}
            await daily_coll.delete_one({'_id': row['_id'], 'tg_id': guest_id, 'score': observed_source_score})

    ch_coll = _challenges_collection(db_inst)
    if ch_coll is not None:
        async for row in ch_coll.find({'challenger_tg_id': guest_id}):
            if not isinstance(row.get('target_tg_id'), int) or not isinstance(row.get('target_history_id'), str) or not row['target_history_id']:
                raise GuestRecordConflict()
            if row.get('target_tg_id') != target_id:
                key = {'challenger_tg_id': target_id, 'target_tg_id': row.get('target_tg_id'),
                       'target_history_id': row.get('target_history_id')}
                if not await ch_coll.find_one(key, {'_id': 1}):
                    cloned = {k: v for k, v in row.items() if k != '_id'}
                    cloned.update(challenger_tg_id=target_id, challenger_name=effective_name)
                    try:
                        await ch_coll.insert_one(cloned)
                    except DuplicateKeyError:
                        if not await ch_coll.find_one(key, {'_id': 1}):
                            raise
            # A guest-vs-target result becomes a self-challenge after linking.
            await ch_coll.delete_one({'_id': row['_id'], 'challenger_tg_id': guest_id})

        async for row in ch_coll.find({'target_tg_id': guest_id}):
            if not isinstance(row.get('challenger_tg_id'), int) or not isinstance(row.get('target_history_id'), str) or not row['target_history_id']:
                raise GuestRecordConflict()
            if row.get('challenger_tg_id') != target_id:
                key = {'challenger_tg_id': row.get('challenger_tg_id'), 'target_tg_id': target_id,
                       'target_history_id': row.get('target_history_id')}
                if not await ch_coll.find_one(key, {'_id': 1}):
                    cloned = {k: v for k, v in row.items() if k != '_id'}
                    cloned.update(target_tg_id=target_id, target_name=effective_name)
                    try:
                        await ch_coll.insert_one(cloned)
                    except DuplicateKeyError:
                        if not await ch_coll.find_one(key, {'_id': 1}):
                            raise
            await ch_coll.delete_one({'_id': row['_id'], 'target_tg_id': guest_id})

    return merged_runs, merged_daily


async def merge_guest_into_user(
    db_inst: Any,
    target_user: dict[str, Any],
    guest_token: str,
) -> dict[str, Any]:
    """Move an anonymous guest's runs and daily scores into a linked Telegram account."""
    target_id = target_user['tg_id']
    if target_id <= 0:
        return {'ok': False, 'error': 'target_not_telegram'}
    sessions = getattr(db_inst, 'raid_app_sessions', None)
    if sessions is not None and isinstance(guest_token, str) and APK_TOKEN_RE.match(guest_token):
        receipt = await sessions.find_one({'_id': _sha256_hex(guest_token)})
        receipt_expiry = _as_utc(receipt.get('expires_at')) if receipt else None
        if receipt and receipt.get('_raid_linked_to') == target_id and receipt_expiry and receipt_expiry > _utc_now():
            return {'ok': True, 'already_linked': True, 'merged_runs': 0, 'merged_daily': 0}
    guest = await verify_app_session_token(db_inst, guest_token)
    if not guest or guest['tg_id'] >= 0:
        return {'ok': False, 'error': 'invalid_guest_token'}
    guest_id = guest['tg_id']
    effective_name = target_user['display_name']

    profiles_coll = getattr(db_inst, 'raid_profiles', None)
    if profiles_coll is not None:
        guest_prof = await profiles_coll.find_one({'_id': guest_id})
        if isinstance(guest_prof, dict) and guest_prof.get('_raid_closed') and guest_prof.get('_raid_merged_to') != target_id:
            return {'ok': False, 'error': 'invalid_guest_token'}
        if isinstance(guest_prof, dict) and not guest_prof.get('_raid_closed'):
            guest_custom_name = _clean_text(guest_prof.get('display_name'), 48) if guest_prof.get('custom_name') else ''
            try:
                target_prof, merged_prof = await _merge_guest_profile_into_target(profiles_coll, guest_prof, target_user)
            except ValentineProgressConflict:
                return {'ok': False, 'error': 'guest_valentine_conflict'}
            except ProfileWriteConflict:
                return {'ok': False, 'error': 'profile_busy'}
            effective_name = _clean_text(merged_prof.get('display_name'), 48) or effective_name
            target_has_custom = bool(target_prof and target_prof.get('custom_name') and _clean_text(target_prof.get('display_name'), 48))
            if not target_has_custom and guest_custom_name and getattr(db_inst, 'raid_app_sessions', None) is not None:
                await db_inst.raid_app_sessions.update_many(
                    {'tg_id': target_id}, {'$set': {'display_name': effective_name}},
                )
        else:
            target_prof = await profiles_coll.find_one({'_id': target_id})
            if isinstance(target_prof, dict) and target_prof.get('custom_name'):
                effective_name = _clean_text(target_prof.get('display_name'), 48) or effective_name

    merged_runs, merged_daily = await _move_guest_related_records(db_inst, guest_id, target_user, effective_name)

    if profiles_coll is not None:
        # Atomically close the precise revision already copied to the target.
        # Keep an empty sentinel: deleting the document would let a previously
        # authorized sync that observed an absent profile insert it again.
        for _ in range(16):
            latest_guest = await profiles_coll.find_one({'_id': guest_id})
            if latest_guest and latest_guest.get('_raid_closed'):
                if latest_guest.get('_raid_merged_to') != target_id:
                    return {'ok': False, 'error': 'invalid_guest_token'}
                break
            if latest_guest is not None:
                try:
                    await _merge_guest_profile_into_target(profiles_coll, latest_guest, target_user)
                except ValentineProgressConflict:
                    return {'ok': False, 'error': 'guest_valentine_conflict'}
                except ProfileWriteConflict:
                    return {'ok': False, 'error': 'profile_busy'}
            marker = {'_id': guest_id, '_raid_closed': True, '_raid_merged_to': target_id,
                      '_raid_revision': secrets.token_hex(16)}
            if latest_guest is None:
                try:
                    await profiles_coll.insert_one(marker)
                    break
                except DuplicateKeyError:
                    continue
            result = await profiles_coll.replace_one(_profile_revision_filter(latest_guest), marker, upsert=False)
            if result.matched_count:
                break
        else:
            return {'ok': False, 'error': 'profile_busy'}
    # Closing blocks new guest requests. Sweep once more for records written
    # while the first pass was in progress; if this fails, the same token can
    # retry this target against the closed marker before we issue a receipt.
    later_runs, later_daily = await _move_guest_related_records(db_inst, guest_id, target_user, effective_name)
    merged_runs += later_runs
    merged_daily += later_daily
    await _mark_guest_sessions_linked(db_inst, guest_id, target_id)

    return {'ok': True, 'merged_runs': merged_runs, 'merged_daily': merged_daily}


async def revoke_app_session_token(db_inst: Any, raw_token: str) -> bool:
    """Delete an Android APK Bearer session token on logout."""
    if not isinstance(raw_token, str) or not APK_TOKEN_RE.match(raw_token):
        return False
    sessions_coll = getattr(db_inst, 'raid_app_sessions', None)
    if sessions_coll is None:
        return False
    res = await sessions_coll.delete_one({'_id': _sha256_hex(raw_token)})
    return bool(getattr(res, 'deleted_count', 0))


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

    raw_seed = payload.get('seed')
    seed = 0
    if isinstance(raw_seed, int) and not isinstance(raw_seed, bool) and 0 <= raw_seed <= 0xFFFFFFFF:
        seed = raw_seed

    raw_region = payload.get('region')
    region = raw_region if isinstance(raw_region, str) and raw_region in VALID_REGIONS else 'earth'

    class_config = None
    raw_cfg = payload.get('class_config') or payload.get('classConfig')
    if isinstance(raw_cfg, dict):
        encoded_cfg = json.dumps(raw_cfg, ensure_ascii=False)
        if len(encoded_cfg) <= 2048:
            class_config = raw_cfg

    special_roster: list[int] = []
    raw_roster = payload.get('special_roster') or payload.get('specialRoster')
    if isinstance(raw_roster, list):
        for entry in raw_roster[:MAX_SPECIAL_ROSTER]:
            if isinstance(entry, int) and not isinstance(entry, bool) and 1 <= entry <= 32:
                special_roster.append(entry)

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
        'seed': seed,
        'region': region,
        'class_config': class_config,
        'special_roster': special_roster,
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


# The same release index is embedded in the Web/Android client. Event cosmetics
# are deliberately absent: their timing is a separate, not-yet-decided rule.
ADVENT_COSMETIC_MONTHS = json.loads(
    (Path(__file__).resolve().parent / 'miniapp_preview/content/advent/cosmetic_catalog.json').read_text(encoding='utf-8')
)
ADVENT_MONTH_SEASONS = {
    12: ('winter', 0), 1: ('winter', 1), 2: ('winter', 2),
    3: ('spring', 0), 4: ('spring', 1), 5: ('spring', 2),
    6: ('summer', 0), 7: ('summer', 1), 8: ('summer', 2),
    9: ('autumn', 0), 10: ('autumn', 1), 11: ('autumn', 2),
}
MAX_ADVENT_SOUVENIRS = 1200


def _annual_advent_badge_year(cid: Any) -> int:
    match = re.fullmatch(r'badge_advent_(\d{4})', cid) if isinstance(cid, str) else None
    year = int(match.group(1)) if match else 0
    return year if year >= 2026 else 0


def _advent_cosmetic_first_month(cid: Any) -> str:
    if not isinstance(cid, str):
        return ''
    year = _annual_advent_badge_year(cid)
    return f'{year}-12' if year else ADVENT_COSMETIC_MONTHS.get(cid, '')


def _sanitize_advent_stamps(raw: Any, unlocked: list[str] | None = None) -> dict[str, int]:
    if not isinstance(raw, dict):
        return {}
    owned = None if unlocked is None else set(unlocked)
    result: dict[str, int] = {}
    for cid, year in list(raw.items())[:MAX_UNLOCKED_COSMETICS]:
        first = _advent_cosmetic_first_month(cid)
        # An annual badge's ID names its exclusive December; an actual later
        # acquisition year is still a valid stamp and must survive cloud sync.
        if (not first or (owned is not None and cid not in owned) or isinstance(year, bool)
                or not isinstance(year, int) or year < int(first[:4]) or year > 9999):
            continue
        result[cid] = year
    return result


def _merge_advent_stamps(left: dict[str, int], right: dict[str, int]) -> dict[str, int]:
    result = dict(left)
    for cid, year in right.items():
        if cid not in result or year < result[cid]:
            result[cid] = year
    return result


def _advent_transition(now: datetime) -> tuple[str, str] | None:
    """UTC: the last three days of a season and the first four of the next."""
    month, year, day = now.month, now.year, now.day
    if month in (2, 5, 8, 11):
        last = (datetime(year, month + 1, 1, tzinfo=timezone.utc) - timedelta(days=1)).day
        end_month = month if day >= last - 2 else 0
    elif month in (3, 6, 9, 12) and day <= 4:
        end_month = month - 1
    else:
        end_month = 0
    if not end_month:
        return None
    season = ADVENT_MONTH_SEASONS[end_month][0]
    return f'{year}-{season}', season


def _sanitize_advent_souvenirs(raw: Any, unlocked: list[str]) -> dict[str, dict[str, Any]]:
    if not isinstance(raw, dict):
        return {}
    out: dict[str, dict[str, Any]] = {}
    owned = set(unlocked)
    for cycle, rec in list(raw.items())[:MAX_ADVENT_SOUVENIRS]:
        if (not isinstance(cycle, str) or not re.fullmatch(r'\d{4}-(winter|spring|summer|autumn)', cycle)
                or not isinstance(rec, dict)):
            continue
        cid = rec.get('id')
        chosen_at = rec.get('chosenAt')
        first = _advent_cosmetic_first_month(cid)
        if (not isinstance(cid, str) or cid not in owned or not first
                or isinstance(chosen_at, bool) or not isinstance(chosen_at, int) or chosen_at <= 0):
            continue
        try:
            chosen = datetime.fromtimestamp(chosen_at / 1000, tz=timezone.utc)
            season = ADVENT_MONTH_SEASONS[int(first[5:7])][0]
        except (ValueError, TypeError, OverflowError, OSError, KeyError):
            continue
        if _advent_transition(chosen) != (cycle, season) or chosen.strftime('%Y-%m') < first:
            continue
        out[cycle] = {'id': cid, 'chosenAt': chosen_at}
    return out


def _merge_advent_souvenirs(left: dict[str, dict], right: dict[str, dict]) -> dict[str, dict]:
    result = dict(left)
    for cycle, candidate in right.items():
        existing = result.get(cycle)
        if not existing or (candidate['chosenAt'], candidate['id']) < (existing['chosenAt'], existing['id']):
            result[cycle] = candidate
    return result


def advent_cosmetic_available(cid: str, souvenirs: dict[str, dict], now: datetime | None = None) -> bool:
    """Filter worn Advent items for the leaderboard without changing storage."""
    first = _advent_cosmetic_first_month(cid)
    if not first:
        return True  # Event and legacy rewards are independent.
    current = now or datetime.now(timezone.utc)
    if current.strftime('%Y-%m') < first:
        return False
    if any(rec.get('id') == cid for rec in souvenirs.values()):
        return True
    season, release_order = ADVENT_MONTH_SEASONS[int(first[5:7])]
    transition = _advent_transition(current)
    if transition and transition[1] == season:
        return True
    current_season, current_order = ADVENT_MONTH_SEASONS[current.month]
    return current_season == season and current_order >= release_order


def _clean_cosmetic_id(value: Any) -> str:
    if not isinstance(value, str):
        return ''
    s = value.strip()
    return s if COSMETIC_ID_RE.match(s) else ''


def sanitize_cosmetics(raw: Any) -> dict[str, Any]:
    """Sanitize player cosmetics (unlocked list + equipped slots)."""
    src = raw if isinstance(raw, dict) else {}
    raw_unlocked = src.get('unlocked')
    unlocked: list[str] = []
    seen: set[str] = set()
    if isinstance(raw_unlocked, list):
        for item in raw_unlocked:
            cid = _clean_cosmetic_id(item)
            if cid and cid not in seen:
                seen.add(cid)
                unlocked.append(cid)
                if len(unlocked) >= MAX_UNLOCKED_COSMETICS:
                    break
    raw_eq = src.get('equipped') if isinstance(src.get('equipped'), dict) else {}
    unlocked_set = set(unlocked)
    # A frame can be worn per surface, so the legacy single `frame` slot is not
    # enough: it used to be the only one kept, which silently dropped the
    # per-surface pick on every cloud round-trip. `frames` mirrors the client
    # shape ({surface: {id, on}}) and `frame` stays as the first enabled one.
    raw_frames = raw_eq.get('frames') if isinstance(raw_eq.get('frames'), dict) else {}
    frames: dict[str, dict[str, Any]] = {}
    for surface in FRAME_SURFACES:
        rec = raw_frames.get(surface) if isinstance(raw_frames.get(surface), dict) else {}
        frame_id = _clean_cosmetic_id(rec.get('id', ''))
        if frame_id not in unlocked_set:
            frame_id = ''
        frames[surface] = {'id': frame_id, 'on': rec.get('on') is not False}
    first_frame = next((frames[s]['id'] for s in FRAME_SURFACES if frames[s]['id']), '')
    equipped = {
        'ribbon': _clean_cosmetic_id(raw_eq.get('ribbon', '')),
        'frame': first_frame,
        'frames': frames,
        'badge': _clean_cosmetic_id(raw_eq.get('badge', '')),
        'title': _clean_cosmetic_id(raw_eq.get('title', '')),
        'trail': _clean_cosmetic_id(raw_eq.get('trail', '')),
        'snow': bool(raw_eq.get('snow', False)),
    }
    # Ensure equipped IDs belong to unlocked (empty string means default/none)
    for slot in ('ribbon', 'badge', 'title', 'trail'):
        if equipped[slot] and equipped[slot] not in unlocked_set:
            equipped[slot] = ''
    if equipped['snow'] and 'snow_garage' not in unlocked_set:
        equipped['snow'] = False
    # No per-surface pick at all (old save or old client): a legacy single
    # `frame` still has to reach the surfaces, otherwise the pilot's frame
    # disappears the first time the profile goes through the server.
    if not raw_frames:
        legacy = _clean_cosmetic_id(raw_eq.get('frame', ''))
        if legacy in unlocked_set:
            equipped['frames'] = {s: {'id': legacy, 'on': True} for s in FRAME_SURFACES}
            equipped['frame'] = legacy
    return {
        'unlocked': unlocked,
        'equipped': equipped,
        'souvenirs': _sanitize_advent_souvenirs(src.get('souvenirs'), unlocked),
        'stamps': _sanitize_advent_stamps(src.get('stamps'), unlocked),
    }


ADVENT_MONTH_RE = re.compile(r'^\d{4}-\d{2}$')
MAX_ADVENT_MONTHS = 1200  # 100 years of monthly progress
# Progress written before monthly buckets existed is December's.
LEGACY_ADVENT_MONTH = '2026-12'


def _advent_claim_year(at: Any, month: str, day: int) -> int:
    """Validate a receipt against the playable UTC window, including catch-up."""
    if (isinstance(at, bool) or not isinstance(at, (int, float)) or not 0 < at <= 9_999_999_999_999
            or at != int(at) or not isinstance(month, str)
            or not re.fullmatch(r'\d{4}-(0[1-9]|1[0-2])', month) or not 1 <= day <= ADVENT_DAYS_MAX):
        return 0
    try:
        when = datetime.fromtimestamp(at / 1000, tz=timezone.utc)
        year, number = int(month[:4]), int(month[5:])
        first = f'{month}-{day:02d}'
        last = f'{month}-{calendar.monthrange(year, number)[1]:02d}'
        if number in (2, 5, 8, 11):
            last = f'{year:04d}-{number + 1:02d}-04'
        return when.year if first <= when.strftime('%Y-%m-%d') <= last else 0
    except (ValueError, OverflowError, OSError):
        return 0


def _sanitize_advent_reward_claims(raw: Any, reward_ids: list[str], month: str, day: int) -> dict[str, int]:
    if not isinstance(raw, dict):
        return {}
    ids = set(reward_ids)
    return {cid: int(at) for cid, at in list(raw.items())[:16]
            if cid in ids and _advent_cosmetic_first_month(cid) and _advent_claim_year(at, month, day)}


def _merge_advent_reward_claims(left: dict[str, int], right: dict[str, int]) -> dict[str, int]:
    out = dict(left)
    for cid, at in right.items():
        if cid not in out or at < out[cid]:
            out[cid] = at
    return out


def _merge_advent_claim_times(left: int, right: int, month: str, day: int) -> int:
    dates = [at for at in (left, right) if at > 0]
    valid = [at for at in dates if _advent_claim_year(at, month, day)]
    return min(valid or dates, default=0)


def _sanitize_advent_days(raw_days: Any, month: str) -> dict[str, dict[str, Any]]:
    days: dict[str, dict[str, Any]] = {}
    src = raw_days if isinstance(raw_days, dict) else {}
    for day_num in range(1, ADVENT_DAYS_MAX + 1):
        key = str(day_num)
        entry = src.get(key)
        if not isinstance(entry, dict):
            continue
        best_score = _clamp_int(entry.get('bestScore', 0), 0, 250_000, 0)
        best_turn = _clamp_int(entry.get('bestTurn', 0), 0, 500, 0)
        won = bool(entry.get('won', False))
        completed = bool(entry.get('completed', False)) or won or best_turn >= 50
        claimed = bool(entry.get('claimed', False))
        claimed_at = _clamp_int(entry.get('claimedAt', 0), 0, 9_999_999_999_999, 0) if claimed else 0
        trophy_claimed = bool(entry.get('trophyClaimed', False))
        raw_rewards = entry.get('rewardIds') if claimed and isinstance(entry.get('rewardIds'), list) else []
        reward_ids = list(dict.fromkeys(cid for cid in raw_rewards
                                       if isinstance(cid, str) and _advent_cosmetic_first_month(cid)))[:16]
        reward_claimed_at = _sanitize_advent_reward_claims(entry.get('rewardClaimedAt'), reward_ids, month, day_num)
        if best_score or best_turn or won or completed or claimed or trophy_claimed:
            days[key] = {
                'bestScore': best_score,
                'bestTurn': best_turn,
                'won': won,
                'completed': completed,
                'claimed': claimed,
                'claimedAt': claimed_at,
                'trophyClaimed': trophy_claimed,
            }
            if reward_ids:
                days[key]['rewardIds'] = reward_ids
            if reward_claimed_at:
                days[key]['rewardClaimedAt'] = reward_claimed_at
    return days


def sanitize_advent(raw: Any) -> dict[str, Any]:
    """Sanitize Winter Advent & Daily Raid progress, bucketed per month.

    v2 keeps ``events['YYYY-MM'].days`` so January can never overwrite December.
    A flat pre-v2 document (``days`` at the top level) is folded into the month
    its daily seeds belong to.
    """
    src = raw if isinstance(raw, dict) else {}
    events: dict[str, dict[str, Any]] = {}
    raw_events = src.get('events') if isinstance(src.get('events'), dict) else None
    if raw_events is not None:
        for month_key in list(raw_events.keys())[:MAX_ADVENT_MONTHS]:
            if not isinstance(month_key, str) or not ADVENT_MONTH_RE.match(month_key):
                continue
            bucket = raw_events.get(month_key)
            if not isinstance(bucket, dict):
                continue
            events[month_key] = {'days': _sanitize_advent_days(bucket.get('days'), month_key)}
    elif isinstance(src.get('days'), dict):
        raw_best = src.get('dailyBest') if isinstance(src.get('dailyBest'), dict) else {}
        seed_dates = sorted(k for k in raw_best.keys() if isinstance(k, str) and DAILY_DATE_RE.match(k))
        legacy_month = seed_dates[-1][:7] if seed_dates else LEGACY_ADVENT_MONTH
        days = _sanitize_advent_days(src.get('days'), legacy_month)
        if days:
            events[legacy_month] = {'days': days}
    raw_daily_best = src.get('dailyBest') if isinstance(src.get('dailyBest'), dict) else {}
    daily_best: dict[str, dict[str, Any]] = {}
    for dkey, dval in list(raw_daily_best.items())[:45]:
        if not isinstance(dkey, str) or not DAILY_DATE_RE.match(dkey) or not isinstance(dval, dict):
            continue
        daily_best[dkey] = {
            'score': _clamp_int(dval.get('score', 0), 0, 250_000, 0),
            'turn': _clamp_int(dval.get('turn', 0), 0, 500, 0),
            'won': bool(dval.get('won', False)),
        }
    return {
        'events': events,
        'dailyBest': daily_best,
    }


SEASONAL_STAGES = ('none', 'artifact_found', 'surprise_pending', 'active')
SEASONAL_STAGE_RANK = {name: i for i, name in enumerate(SEASONAL_STAGES)}
MAX_SEASONAL_EVENTS = 12
MAX_SEASONAL_ITEMS = 64
MAX_FORTUNE_IDS = 512
TREE_TRAIL_IDS = frozenset({
    'trail_frost_mist', 'trail_stardust', 'trail_ember_comet',
    'trail_neon_blade', 'trail_sparkler', 'trail_firework',
})


def sanitize_tree_souvenir(raw: Any) -> dict[str, Any] | None:
    if not isinstance(raw, dict) or not isinstance(raw.get('id'), str) or raw['id'] not in TREE_TRAIL_IDS:
        return None
    chosen_at = raw.get('chosenAt')
    if isinstance(chosen_at, bool) or not isinstance(chosen_at, int) or not 0 < chosen_at <= 9_999_999_999_999:
        return None
    return {'id': raw['id'], 'chosenAt': chosen_at}


def merge_tree_souvenirs(a: Any, b: Any) -> dict[str, Any] | None:
    choices = [candidate for raw in (a, b) if (candidate := sanitize_tree_souvenir(raw))]
    return min(choices, key=lambda choice: (choice['chosenAt'], choice['id'])) if choices else None


def sanitize_seasonal(raw: Any) -> dict[str, Any]:
    """Sanitize seasonal holiday installations (e.g. New Year tree) & off-season fortunes."""
    if not isinstance(raw, dict):
        return {'events': {}, 'fortunes': {'unopened': 0, 'openedIds': [], 'favorites': []}}

    events_out: dict[str, dict[str, Any]] = {}
    raw_events = raw.get('events') if isinstance(raw.get('events'), dict) else {}
    for ev_key, ev_val in list(raw_events.items())[:MAX_SEASONAL_EVENTS]:
        ek = _clean_cosmetic_id(ev_key)
        if not ek or not isinstance(ev_val, dict):
            continue
        stage = ev_val.get('stage') if ev_val.get('stage') in SEASONAL_STAGE_RANK else 'none'
        items: list[str] = []
        seen_items: set[str] = set()
        if isinstance(ev_val.get('items'), list):
            for it in ev_val['items'][:MAX_SEASONAL_ITEMS]:
                cid = _clean_cosmetic_id(it)
                if cid and cid not in seen_items:
                    seen_items.add(cid)
                    items.append(cid)
        first_art = _clean_cosmetic_id(ev_val.get('firstArtifact'))
        claimed_days: list[int] = []
        if isinstance(ev_val.get('claimedDays'), list):
            for d in ev_val['claimedDays'][:31]:
                dn = _clamp_int(d, 1, 31, 0)
                if dn and dn not in claimed_days:
                    claimed_days.append(dn)
        claimed_days.sort()
        claimed_ms: list[int] = []
        if isinstance(ev_val.get('claimedMilestones'), list):
            for m in ev_val['claimedMilestones'][:32]:
                mn = _clamp_int(m, 1, 100, 0)
                if mn and mn not in claimed_ms:
                    claimed_ms.append(mn)
        claimed_ms.sort()
        raw_stats = ev_val.get('stats') if isinstance(ev_val.get('stats'), dict) else {}
        regions_visited: list[str] = []
        if isinstance(raw_stats.get('regionsVisited'), list):
            for r in raw_stats['regionsVisited'][:8]:
                if isinstance(r, str) and r in ('fire', 'air', 'earth', 'water') and r not in regions_visited:
                    regions_visited.append(r)
        pilot_hats: list[str] = []
        if isinstance(ev_val.get('pilotHats'), list):
            for cid in ev_val['pilotHats'][:len(VALID_CLASS_IDS)]:
                if isinstance(cid, str) and cid in VALID_CLASS_SET and cid not in pilot_hats:
                    pilot_hats.append(cid)
        mech_garlands: list[str] = []
        if isinstance(ev_val.get('mechGarlands'), list):
            for cid in ev_val['mechGarlands'][:len(VALID_CLASS_IDS)]:
                if isinstance(cid, str) and cid in VALID_CLASS_SET and cid not in mech_garlands:
                    mech_garlands.append(cid)
        events_out[ek] = {
            'stage': stage,
            'firstArtifact': first_art,
            'startedAt': _clamp_int(ev_val.get('startedAt', 0), 0, 9_999_999_999_999, 0),
            'items': items,
            'dupes': _clamp_int(ev_val.get('dupes', 0), 0, 100_000, 0),
            'stats': {
                'specialsKilled': _clamp_int(raw_stats.get('specialsKilled', 0), 0, 100_000, 0),
                'maxChain': _clamp_int(raw_stats.get('maxChain', 0), 0, 64, 0),
                'chains5Plus': _clamp_int(raw_stats.get('chains5Plus', 0), 0, 100_000, 0),
                'tilesCleared': _clamp_int(raw_stats.get('tilesCleared', 0), 0, 1_000_000, 0),
                'regionsVisited': regions_visited,
            },
            'claimedDays': claimed_days,
            'claimedMilestones': claimed_ms,
            'starLit': bool(ev_val.get('starLit', False)),
            'surpriseShown': bool(ev_val.get('surpriseShown', False)),
            'keepInGarage': bool(ev_val.get('keepInGarage', True)),
            'pilotHats': pilot_hats,
            'mechGarlands': mech_garlands,
            'showFestiveGear': bool(ev_val.get('showFestiveGear', True)),
        }
        souvenir = sanitize_tree_souvenir(ev_val.get('treeSouvenir'))
        if souvenir:
            events_out[ek]['treeSouvenir'] = souvenir

    raw_fort = raw.get('fortunes') if isinstance(raw.get('fortunes'), dict) else {}
    opened_ids: list[int] = []
    seen_f: set[int] = set()
    if isinstance(raw_fort.get('openedIds'), list):
        for fid in raw_fort['openedIds'][:MAX_FORTUNE_IDS]:
            n = _clamp_int(fid, 1, 10_000, 0)
            if n and n not in seen_f:
                seen_f.add(n)
                opened_ids.append(n)
    favorites: list[int] = []
    seen_fav: set[int] = set()
    if isinstance(raw_fort.get('favorites'), list):
        for fid in raw_fort['favorites'][:MAX_FORTUNE_IDS]:
            n = _clamp_int(fid, 1, 10_000, 0)
            if n and n in seen_f and n not in seen_fav:
                seen_fav.add(n)
                favorites.append(n)
    fortunes_out = {
        'unopened': _clamp_int(raw_fort.get('unopened', 0), 0, 500, 0),
        'openedIds': opened_ids,
        'favorites': favorites,
    }
    return {'events': events_out, 'fortunes': fortunes_out}


def merge_seasonal(prev_raw: Any, inc_raw: Any, *, prefer_incoming_prefs: bool = True) -> dict[str, Any]:
    """Monotonic union merge for seasonal holiday progress & fortune cookies."""
    prev = sanitize_seasonal(prev_raw)
    inc = sanitize_seasonal(inc_raw)
    merged_events: dict[str, dict[str, Any]] = {}
    all_keys = list(dict.fromkeys(list(prev['events'].keys()) + list(inc['events'].keys())))[:MAX_SEASONAL_EVENTS]
    for ek in all_keys:
        p = prev['events'].get(ek)
        c = inc['events'].get(ek)
        if not p:
            merged_events[ek] = c
            continue
        if not c:
            merged_events[ek] = p
            continue
        stage = c['stage'] if SEASONAL_STAGE_RANK[c['stage']] >= SEASONAL_STAGE_RANK[p['stage']] else p['stage']
        starts = [t for t in (p['startedAt'], c['startedAt']) if t > 0]
        merged_items = list(dict.fromkeys(p['items'] + c['items']))[:MAX_SEASONAL_ITEMS]
        merged_regions = list(dict.fromkeys(p['stats']['regionsVisited'] + c['stats']['regionsVisited']))
        merged_events[ek] = {
            'stage': stage,
            'firstArtifact': p['firstArtifact'] or c['firstArtifact'],
            'startedAt': min(starts) if starts else 0,
            'items': merged_items,
            'dupes': max(p['dupes'], c['dupes']),
            'stats': {
                'specialsKilled': max(p['stats']['specialsKilled'], c['stats']['specialsKilled']),
                'maxChain': max(p['stats']['maxChain'], c['stats']['maxChain']),
                'chains5Plus': max(p['stats']['chains5Plus'], c['stats']['chains5Plus']),
                'tilesCleared': max(p['stats']['tilesCleared'], c['stats']['tilesCleared']),
                'regionsVisited': merged_regions,
            },
            'claimedDays': sorted(set(p['claimedDays']) | set(c['claimedDays'])),
            'claimedMilestones': sorted(set(p['claimedMilestones']) | set(c['claimedMilestones'])),
            'starLit': bool(p['starLit'] or c['starLit']),
            'surpriseShown': bool(p['surpriseShown'] or c['surpriseShown']),
            'keepInGarage': c['keepInGarage'] if prefer_incoming_prefs else p['keepInGarage'],
            'pilotHats': list(dict.fromkeys(p.get('pilotHats', []) + c.get('pilotHats', []))),
            'mechGarlands': list(dict.fromkeys(p.get('mechGarlands', []) + c.get('mechGarlands', []))),
            'showFestiveGear': c['showFestiveGear'] if prefer_incoming_prefs else p['showFestiveGear'],
        }
        souvenir = merge_tree_souvenirs(p.get('treeSouvenir'), c.get('treeSouvenir'))
        if souvenir:
            merged_events[ek]['treeSouvenir'] = souvenir

    pf, cf = prev['fortunes'], inc['fortunes']
    merged_opened = list(dict.fromkeys(pf['openedIds'] + cf['openedIds']))[:MAX_FORTUNE_IDS]
    opened_set = set(merged_opened)
    raw_pf_favs = prev_raw.get('fortunes', {}).get('favorites', []) if isinstance(prev_raw, dict) and isinstance(prev_raw.get('fortunes'), dict) else pf['favorites']
    raw_cf_favs = inc_raw.get('fortunes', {}).get('favorites', []) if isinstance(inc_raw, dict) and isinstance(inc_raw.get('fortunes'), dict) else cf['favorites']
    fav_candidates = list(pf['favorites']) + list(cf['favorites']) + [
        fid for fid in (list(raw_pf_favs) + list(raw_cf_favs))
        if isinstance(fid, int) and not isinstance(fid, bool)
    ]
    merged_favs = [fid for fid in dict.fromkeys(fav_candidates) if fid in opened_set][:MAX_FORTUNE_IDS]
    newly_opened_by_inc = len(set(cf['openedIds']) - set(pf['openedIds']))
    merged_unopened = (
        cf['unopened']
        if prefer_incoming_prefs
        else max(cf['unopened'], max(0, pf['unopened'] - newly_opened_by_inc))
    )
    return {
        'events': merged_events,
        'fortunes': {
            'unopened': merged_unopened,
            'openedIds': merged_opened,
            'favorites': merged_favs,
        },
    }


# February progress is a distinct versioned document, never a tree ornament or
# Advent reward. The server does not need the artwork pack to union earned IDs.
# Reject a malformed input wholesale instead of silently truncating a player's
# collection; an older client that omits this field must not erase it.
VALENTINE_STAGES = ('none', 'artifact_found', 'surprise_pending', 'active')
VALENTINE_BOX = 'val_water_shell_box'
MAX_VALENTINE_BYTES = 64 * 1024
MAX_VALENTINE_YEARS = 64
MAX_VALENTINE_IDS = 128
VALENTINE_COMBAT_COUNTER_FIELDS = ('maxChain', 'chains5Plus', 'tilesCleared', 'specialsKilled')
VALENTINE_COMBAT_FIELDS = frozenset((*VALENTINE_COMBAT_COUNTER_FIELDS, 'regionsVisited'))
MAX_VALENTINE_COMBAT_REGIONS = 128
MAX_VALENTINE_COMBAT_COUNT = 9_007_199_254_740_991  # JavaScript safe integer


def _valid_valentine_combat_stats(raw: Any) -> bool:
    if not isinstance(raw, dict):
        return False
    for field in VALENTINE_COMBAT_COUNTER_FIELDS:
        if field in raw and (type(raw[field]) is not int or not 0 <= raw[field] <= MAX_VALENTINE_COMBAT_COUNT):
            return False
    if 'regionsVisited' in raw:
        regions = raw['regionsVisited']
        if not isinstance(regions, list) or len(regions) > MAX_VALENTINE_COMBAT_REGIONS or any(
            not isinstance(region, str) or not re.fullmatch(r'[a-z0-9_]{1,40}', region) for region in regions
        ):
            return False
    return True


def _safe_valentine_json(raw: Any) -> bool:
    def safe(value: Any, depth: int = 0) -> bool:
        if depth > 8:
            return False
        if value is None or isinstance(value, (bool, int, float, str)):
            return True
        if isinstance(value, list):
            return len(value) <= 256 and all(safe(item, depth + 1) for item in value)
        if isinstance(value, dict):
            return len(value) <= 256 and all(
                isinstance(key, str) and 0 < len(key) <= 128
                and '.' not in key and not key.startswith('$') and key not in ('__proto__', 'constructor', 'prototype')
                and safe(item, depth + 1) for key, item in value.items()
            )
        return False
    try:
        return safe(raw) and len(json.dumps(raw, ensure_ascii=False, allow_nan=False).encode('utf-8')) <= MAX_VALENTINE_BYTES
    except (ValueError, TypeError, OverflowError, RecursionError):
        return False


def sanitize_valentine(raw: Any) -> dict[str, Any] | None:
    if not isinstance(raw, dict) or type(raw.get('version')) is not int or raw['version'] != 1 or not _safe_valentine_json(raw):
        return None
    years = raw.get('years')
    if not isinstance(years, dict) or len(years) > MAX_VALENTINE_YEARS:
        return None
    out = {**raw, 'years': {}}
    for year, bucket in years.items():
        if not re.fullmatch(r'[1-9]\d{3}', year) or not isinstance(bucket, dict):
            return None
        clean = dict(bucket)
        for field in ('collected', 'cards', 'shownCards'):
            ids = bucket.get(field, [])
            if not isinstance(ids, list) or len(ids) > MAX_VALENTINE_IDS or any(
                not isinstance(item, str) or not re.fullmatch(r'[a-z0-9_]{1,40}', item) for item in ids
            ):
                return None
            clean[field] = list(dict.fromkeys(ids))
        stage = bucket.get('stage', 'active' if VALENTINE_BOX in clean['collected'] else 'none')
        if stage not in VALENTINE_STAGES or (stage in ('active', 'surprise_pending') and VALENTINE_BOX not in clean['collected']):
            return None
        if 'combatStats' in bucket and not _valid_valentine_combat_stats(bucket['combatStats']):
            return None
        clean['stage'] = stage
        out['years'][year] = clean
    return out


def merge_valentine(prev_raw: Any, inc_raw: Any) -> dict[str, Any] | None:
    if prev_raw is None and inc_raw is None:
        return None
    prev = sanitize_valentine(prev_raw) if prev_raw is not None else {'version': 1, 'years': {}}
    # Preserve existing data, including a version unknown to this server.
    if prev is None:
        return prev_raw
    inc = sanitize_valentine(inc_raw) if inc_raw is not None else {'version': 1, 'years': {}}
    if inc is None:
        return prev if prev_raw is not None else None
    years: dict[str, dict[str, Any]] = {}
    for year in dict.fromkeys([*prev['years'], *inc['years']]):
        a = prev['years'].get(year, {})
        b = inc['years'].get(year, {})
        merged = {**b, **a}
        merged['collected'] = list(dict.fromkeys(a.get('collected', []) + b.get('collected', [])))
        merged['cards'] = list(dict.fromkeys(a.get('cards', []) + b.get('cards', [])))
        merged['shownCards'] = list(dict.fromkeys(a.get('shownCards', []) + b.get('shownCards', [])))
        merged['stage'] = max((a.get('stage', 'none'), b.get('stage', 'none')), key=VALENTINE_STAGES.index)
        if 'combatStats' in a or 'combatStats' in b:
            left_stats, right_stats = a.get('combatStats', {}), b.get('combatStats', {})
            stats = {**right_stats, **left_stats}
            # As with the tree, max avoids double-counting overlapping saves;
            # separately played offline increments are not added together.
            for field in VALENTINE_COMBAT_COUNTER_FIELDS:
                if field in left_stats or field in right_stats:
                    stats[field] = max(left_stats.get(field, 0), right_stats.get(field, 0))
            if 'regionsVisited' in left_stats or 'regionsVisited' in right_stats:
                stats['regionsVisited'] = list(dict.fromkeys(
                    left_stats.get('regionsVisited', []) + right_stats.get('regionsVisited', [])
                ))
            merged['combatStats'] = stats
        years[year] = merged
    merged = {**inc, **prev, 'version': 1, 'years': years}
    # If two otherwise valid inputs exceed the limits together, retain the
    # stored document; never truncate either collection into a misleading one.
    return sanitize_valentine(merged) or (prev if prev_raw is not None else None)


def merge_raid_profile(
    existing: dict[str, Any] | None,
    incoming: dict[str, Any],
    user: dict[str, Any],
    now_ms: int | None = None,
) -> dict[str, Any]:
    """Monotonically merge client profile with stored cloud profile.

    Never loses unlocked mechs, class levels, achievements, cosmetics, advent progress, or best stats.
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

    # Monotonic merge for cosmetics (union of unlocked, latest equipped)
    prev_cos = sanitize_cosmetics(prev.get('cosmetics'))
    inc_cos = sanitize_cosmetics(incoming.get('cosmetics'))
    merged_unlocked = list(dict.fromkeys(prev_cos['unlocked'] + inc_cos['unlocked']))[:MAX_UNLOCKED_COSMETICS]
    has_inc_cos = isinstance(incoming.get('cosmetics'), dict)
    inc_newer = has_inc_cos and (inc_client_ts >= prev_client_ts or not prev)
    raw_merged_eq = inc_cos['equipped'] if inc_newer else prev_cos['equipped']
    # `equipped` is a latest-wins blob, but a client that says nothing about
    # per-surface frames (an old build, or a partial payload) must not erase
    # them: it would look like the pilot's frames vanished after a sync.
    if inc_newer:
        raw_inc_eq = incoming['cosmetics'].get('equipped')
        sent_frames = isinstance(raw_inc_eq, dict) and isinstance(raw_inc_eq.get('frames'), dict)
        if not sent_frames:
            raw_merged_eq = {**raw_merged_eq, 'frames': prev_cos['equipped']['frames']}
    # Choices are immutable per season cycle. Older clients and partial saves
    # cannot erase them; concurrent offline choices converge on the earliest.
    raw_inc_souvenirs = incoming['cosmetics'].get('souvenirs') if has_inc_cos else None
    inc_souvenirs = _sanitize_advent_souvenirs(raw_inc_souvenirs, merged_unlocked)
    merged_souvenirs = _merge_advent_souvenirs(prev_cos['souvenirs'], inc_souvenirs)
    raw_inc_stamps = incoming['cosmetics'].get('stamps') if has_inc_cos else None
    inc_stamps = _sanitize_advent_stamps(raw_inc_stamps, merged_unlocked)
    merged_stamps = _merge_advent_stamps(prev_cos['stamps'], inc_stamps)
    merged_cos = sanitize_cosmetics({'unlocked': merged_unlocked, 'equipped': raw_merged_eq,
                                    'souvenirs': merged_souvenirs, 'stamps': merged_stamps})

    # Monotonic merge for Advent & daily progress, month by month: a device that
    # still only knows December must never drop January from the cloud document.
    prev_adv = sanitize_advent(prev.get('advent'))
    inc_adv = sanitize_advent(incoming.get('advent'))
    merged_adv_events: dict[str, dict[str, Any]] = {}
    for month_key in sorted(set(prev_adv['events']) | set(inc_adv['events'])):
        prev_days = prev_adv['events'].get(month_key, {}).get('days', {})
        inc_days = inc_adv['events'].get(month_key, {}).get('days', {})
        days_out: dict[str, dict[str, Any]] = {}
        for day_num in range(1, ADVENT_DAYS_MAX + 1):
            dk = str(day_num)
            pd = prev_days.get(dk)
            cd = inc_days.get(dk)
            if not pd and not cd:
                continue
            p = pd or {}
            c = cd or {}
            claimed = bool(p.get('claimed') or c.get('claimed'))
            days_out[dk] = {
                'bestScore': max(int(p.get('bestScore', 0)), int(c.get('bestScore', 0))),
                'bestTurn': max(int(p.get('bestTurn', 0)), int(c.get('bestTurn', 0))),
                'won': bool(p.get('won') or c.get('won')),
                'completed': bool(p.get('completed') or c.get('completed') or p.get('won') or c.get('won')),
                'claimed': claimed,
                'claimedAt': _merge_advent_claim_times(p.get('claimedAt', 0), c.get('claimedAt', 0), month_key, day_num),
                'trophyClaimed': bool(p.get('trophyClaimed') or c.get('trophyClaimed')),
            }
            reward_ids = list(dict.fromkeys(p.get('rewardIds', []) + c.get('rewardIds', [])))[:16]
            if claimed and reward_ids:
                days_out[dk]['rewardIds'] = reward_ids
            reward_claimed_at = _sanitize_advent_reward_claims(_merge_advent_reward_claims(
                p.get('rewardClaimedAt', {}), c.get('rewardClaimedAt', {})), reward_ids, month_key, day_num)
            if reward_claimed_at:
                days_out[dk]['rewardClaimedAt'] = reward_claimed_at
        if days_out:
            merged_adv_events[month_key] = {'days': days_out}
    if len(merged_adv_events) > MAX_ADVENT_MONTHS:
        keep_months = sorted(merged_adv_events.keys())[-MAX_ADVENT_MONTHS:]
        merged_adv_events = {k: merged_adv_events[k] for k in keep_months}
    merged_daily_best: dict[str, dict[str, Any]] = dict(prev_adv['dailyBest'])
    for dkey, cval in inc_adv['dailyBest'].items():
        pval = merged_daily_best.get(dkey)
        if not pval or cval['score'] > pval['score'] or (cval['score'] == pval['score'] and cval['turn'] > pval['turn']):
            merged_daily_best[dkey] = {
                'score': max(cval['score'], pval['score'] if pval else 0),
                'turn': max(cval['turn'], pval['turn'] if pval else 0),
                'won': bool(cval['won'] or (pval['won'] if pval else False)),
            }
        elif pval and cval['won'] and not pval['won']:
            merged_daily_best[dkey] = {**pval, 'won': True}
    # Keep most recent 45 dates
    if len(merged_daily_best) > 45:
        keep_keys = sorted(merged_daily_best.keys(), reverse=True)[:45]
        merged_daily_best = {k: merged_daily_best[k] for k in keep_keys}
    merged_advent = {'events': merged_adv_events, 'dailyBest': merged_daily_best}
    has_inc_seasonal = isinstance(incoming.get('seasonal'), dict)
    merged_seasonal = merge_seasonal(
        prev.get('seasonal'),
        incoming.get('seasonal'),
        prefer_incoming_prefs=bool(has_inc_seasonal and (inc_client_ts >= prev_client_ts or not prev)),
    )

    has_custom_name = bool(prev.get('custom_name')) and bool(_clean_text(prev.get('display_name'), 48))
    final_display_name = _clean_text(prev.get('display_name'), 48) if has_custom_name else user['display_name']

    doc_out = {
        '_id': user['tg_id'],
        'tg_id': user['tg_id'],
        'display_name': final_display_name,
        'username': user['username'],
        'class_levels': merged_levels,
        'class_configs': merged_configs,
        'trophy_remaining': merged_trophy,
        'achievements_progress': merged_ach,
        'classes_stats': merged_stats,
        'active_runs': merged_active_runs,
        'cosmetics': merged_cos,
        'advent': merged_advent,
        'seasonal': merged_seasonal,
        'client_updated_at': max(prev_client_ts, inc_client_ts),
        'updated_at': ts,
        'schema_version': 1,
    }
    if has_custom_name:
        doc_out['custom_name'] = True
    valentine = merge_valentine(prev.get('valentine'), incoming.get('valentine'))
    if valentine is not None:
        doc_out['valentine'] = valentine
    return doc_out


def _public_profile_view(doc: dict[str, Any] | None) -> dict[str, Any] | None:
    if not doc or doc.get('_raid_reset') or doc.get('_raid_closed'):
        return None
    result = {
        'tg_id': doc.get('tg_id', doc.get('_id')),
        'display_name': doc.get('display_name', ''),
        'custom_name': bool(doc.get('custom_name', False)),
        'username': doc.get('username', ''),
        'class_levels': sanitize_class_levels(doc.get('class_levels')),
        'class_configs': sanitize_class_configs(doc.get('class_configs')),
        'trophy_remaining': _clamp_int(doc.get('trophy_remaining', 0), 0, 30, 0),
        'achievements_progress': sanitize_achievements(doc.get('achievements_progress')),
        'classes_stats': sanitize_classes_stats(doc.get('classes_stats')),
        'active_runs': sanitize_active_runs(doc.get('active_runs')),
        'cosmetics': sanitize_cosmetics(doc.get('cosmetics')),
        'advent': sanitize_advent(doc.get('advent')),
        'seasonal': sanitize_seasonal(doc.get('seasonal')),
        'client_updated_at': _clamp_int(doc.get('client_updated_at', 0), 0, 9_999_999_999_999, 0),
        'updated_at': _clamp_int(doc.get('updated_at', 0), 0, 9_999_999_999_999, 0),
    }
    valentine = doc.get('valentine')
    if isinstance(valentine, dict) and _safe_valentine_json(valentine):
        result['valentine'] = sanitize_valentine(valentine) or valentine
    return result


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
        'seed': run.get('seed', 0),
        'region': run.get('region', 'earth'),
        'class_config': run.get('class_config'),
        'special_roster': run.get('special_roster') or [],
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


def _daily_runs_collection(db_inst: Any) -> Any:
    coll = getattr(db_inst, 'raid_daily_runs', None)
    if coll is not None:
        return coll
    mongo_db = getattr(db_inst, 'db', None)
    return mongo_db['raid_daily_runs'] if mongo_db is not None else None


def _all_daily_collections(db_inst: Any) -> list[Any]:
    mongo_db = getattr(db_inst, 'db', None)
    collections = [_daily_runs_collection(db_inst)]
    for name in ('raid_daily_runs_v2', 'raid_daily_runs_v3'):
        coll = getattr(db_inst, name, None)
        if coll is None and mongo_db is not None:
            coll = mongo_db[name]
        collections.append(coll)
    return [coll for coll in collections if coll is not None]


def _challenges_collection(db_inst: Any) -> Any:
    coll = getattr(db_inst, 'raid_challenges', None)
    if coll is not None:
        return coll
    mongo_db = getattr(db_inst, 'db', None)
    return mongo_db['raid_challenges'] if mongo_db is not None else None


def _iso_week_key(dt: datetime | None = None) -> str:
    now = dt or datetime.now(timezone.utc)
    iso = now.isocalendar()
    return f'{iso[0]:04d}-W{iso[1]:02d}'


def _prev_iso_week_key(dt: datetime | None = None) -> str:
    now = dt or datetime.now(timezone.utc)
    prev = now - timedelta(days=7)
    return _iso_week_key(prev)


def _beer_reward_for_rank(rank: int | None) -> str:
    if rank in BEER_REWARD_FRAMES:
        return BEER_REWARD_FRAMES[rank]
    return ''


async def _load_run_beaten_stats(
    db_inst: Any,
    run_keys: list[tuple[Any, str]],
    viewer_tg_id: int | None = None,
) -> dict[tuple[Any, str], dict[str, Any]]:
    """Load how many unique players beat each (tg_id, history_id) run."""
    ch_coll = _challenges_collection(db_inst)
    if ch_coll is None or not run_keys:
        return {}
    unique_targets = list(dict.fromkeys(tid for tid, hid in run_keys if tid is not None and hid))
    if not unique_targets:
        return {}
    key_set = {(tid, hid) for tid, hid in run_keys if tid is not None and hid}
    stats: dict[tuple[Any, str], dict[str, Any]] = {}
    try:
        docs = await ch_coll.find(
            {'target_tg_id': {'$in': unique_targets}},
            {
                'target_tg_id': 1,
                'target_history_id': 1,
                'challenger_tg_id': 1,
                'challenger_name': 1,
                'created_at': 1,
            },
        ).to_list(length=5000)
    except Exception:
        return {}
    for doc in docs:
        key = (doc.get('target_tg_id'), str(doc.get('target_history_id') or ''))
        if key not in key_set:
            continue
        cur = stats.get(key)
        ts = int(doc.get('created_at') or 0)
        cname = str(doc.get('challenger_name') or '')
        by_me = bool(viewer_tg_id is not None and doc.get('challenger_tg_id') == viewer_tg_id)
        if cur is None:
            stats[key] = {
                'beaten_count': 1,
                'last_beaten_by': cname,
                'last_beaten_at': ts,
                'beaten_by_me': by_me,
            }
        else:
            cur['beaten_count'] += 1
            if ts >= cur['last_beaten_at']:
                cur['last_beaten_at'] = ts
                cur['last_beaten_by'] = cname
            if by_me:
                cur['beaten_by_me'] = True
    return stats


async def submit_beer_challenge(
    db_inst: Any,
    user: dict[str, Any],
    payload: Any,
    now_ms: int | None = None,
    now_dt: datetime | None = None,
) -> tuple[dict[str, Any] | None, str | None, int]:
    """Validate and record a 'Hold My Beer' seed challenge attempt against another player's run."""
    if not isinstance(payload, dict):
        return None, 'invalid_payload', 400

    target_tg_id = payload.get('target_tg_id')
    if isinstance(target_tg_id, bool) or not isinstance(target_tg_id, int) or target_tg_id == 0:
        return None, 'invalid_target_tg_id', 400
    target_history_id = payload.get('target_history_id')
    if not isinstance(target_history_id, str) or not HISTORY_ID_RE.match(target_history_id.strip()):
        return None, 'invalid_target_history_id', 400
    target_history_id = target_history_id.strip()

    if target_tg_id == user['tg_id']:
        return None, 'self_challenge', 400

    raw_score = payload.get('score')
    raw_turn = payload.get('turn')
    if isinstance(raw_score, bool) or not isinstance(raw_score, int) or not (0 <= raw_score <= 250_000):
        return None, 'invalid_score', 400
    if isinstance(raw_turn, bool) or not isinstance(raw_turn, int) or not (1 <= raw_turn <= 15_000):
        return None, 'invalid_turn', 400

    kills = _clamp_int(payload.get('kills', 0), 0, 50_000, 0)
    won = bool(payload.get('won', False))

    if raw_score > max(2_500, raw_turn * 600 + 15_000):
        return None, 'score_out_of_bounds', 400

    target_run = await db_inst.raid_runs.find_one({
        'tg_id': target_tg_id,
        'history_id': target_history_id,
    })
    if not isinstance(target_run, dict):
        return None, 'target_run_not_found', 404

    target_seed = _clamp_int(target_run.get('seed', 0), 0, 0xFFFFFFFF, 0)
    target_score = _clamp_int(target_run.get('score', 0), 0, 250_000, 0)
    target_turn = _clamp_int(target_run.get('turn', 1), 1, 15_000, 1)
    if target_seed <= 0 or (target_score < BEER_CHALLENGE_MIN_SCORE and target_turn < BEER_CHALLENGE_MIN_TURN):
        return None, 'target_not_challengeable', 400

    margin = raw_score - target_score
    if raw_score <= target_score:
        return {
            'ok': True,
            'beaten': False,
            'already_beaten': False,
            'target_score': target_score,
            'score': raw_score,
            'margin': margin,
            'week_key': _iso_week_key(now_dt),
        }, None, 200

    ch_coll = _challenges_collection(db_inst)
    if ch_coll is None:
        return None, 'storage_unavailable', 503

    existing = await ch_coll.find_one({
        'challenger_tg_id': user['tg_id'],
        'target_tg_id': target_tg_id,
        'target_history_id': target_history_id,
    })
    week_key = _iso_week_key(now_dt)
    if existing is not None:
        return {
            'ok': True,
            'beaten': True,
            'already_beaten': True,
            'target_score': target_score,
            'score': raw_score,
            'margin': margin,
            'week_key': existing.get('week_key') or week_key,
        }, None, 200

    ts = int(time.time() * 1000) if now_ms is None else int(now_ms)
    doc = {
        'challenge_id': secrets.token_urlsafe(12),
        'week_key': week_key,
        'challenger_tg_id': user['tg_id'],
        'challenger_name': user['display_name'],
        'target_tg_id': target_tg_id,
        'target_name': (raid_leaderboard_rivals.pilot_name(target_tg_id)
                        or target_run.get('display_name') or f'Пилот #{target_tg_id}'),
        'target_history_id': target_history_id,
        'category': _clamp_int(target_run.get('category', 1), 0, 5, 1),
        'class_id': target_run.get('class_id') or 'adventurer',
        'seed': target_seed,
        'target_score': target_score,
        'challenger_score': raw_score,
        'margin': margin,
        'turn': raw_turn,
        'kills': kills,
        'won': won,
        'acknowledged_at': None,
        'created_at': ts,
    }
    try:
        await ch_coll.insert_one(doc)
    except Exception as exc:
        if 'duplicate' in str(exc).lower() or 'e11000' in str(exc).lower():
            return {
                'ok': True,
                'beaten': True,
                'already_beaten': True,
                'target_score': target_score,
                'score': raw_score,
                'margin': margin,
                'week_key': week_key,
            }, None, 200
        raise

    return {
        'ok': True,
        'beaten': True,
        'already_beaten': False,
        'target_score': target_score,
        'score': raw_score,
        'margin': margin,
        'week_key': week_key,
    }, None, 200


async def _compute_week_beer_ranking(
    db_inst: Any,
    week_key: str,
) -> list[dict[str, Any]]:
    ch_coll = _challenges_collection(db_inst)
    if ch_coll is None:
        return []
    docs = await ch_coll.find({'week_key': week_key}).to_list(length=5000)
    by_user: dict[Any, dict[str, Any]] = {}
    for doc in docs:
        uid = doc.get('challenger_tg_id')
        if uid is None:
            continue
        margin = max(0, int(doc.get('margin') or 0))
        ts = int(doc.get('created_at') or 0)
        name = str(doc.get('challenger_name') or f'Пилот #{uid}')
        cur = by_user.get(uid)
        if cur is None:
            by_user[uid] = {
                'tg_id': uid,
                'display_name': name,
                'wins': 1,
                'total_margin': margin,
                'best_margin': margin,
                'first_win_at': ts,
                'last_win_at': ts,
            }
        else:
            cur['wins'] += 1
            cur['total_margin'] += margin
            if margin > cur['best_margin']:
                cur['best_margin'] = margin
            if ts < cur['first_win_at']:
                cur['first_win_at'] = ts
            if ts >= cur['last_win_at']:
                cur['last_win_at'] = ts
                cur['display_name'] = name
    rows = list(by_user.values())
    rows.sort(key=lambda r: (-r['wins'], -r['total_margin'], r['first_win_at']))
    return rows


async def get_user_beer_reward(
    db_inst: Any,
    tg_id: int | None,
    now_dt: datetime | None = None,
) -> dict[str, Any]:
    """Return active weekly combat mech-frame reward earned from previous week's Top-3."""
    cur_week = _iso_week_key(now_dt)
    prev_week = _prev_iso_week_key(now_dt)
    empty = {'frame': '', 'rank': 0, 'week_key': cur_week, 'earned_week': prev_week}
    if tg_id is None:
        return empty
    prev_rows = await _compute_week_beer_ranking(db_inst, prev_week)
    for idx, row in enumerate(prev_rows[:3]):
        if row['tg_id'] == tg_id:
            rank = idx + 1
            return {
                'frame': _beer_reward_for_rank(rank),
                'rank': rank,
                'wins': row['wins'],
                'week_key': cur_week,
                'earned_week': prev_week,
            }
    return empty


async def fetch_beer_leaderboard_data(
    db_inst: Any,
    week_mode: str = 'current',
    limit: int = 50,
    tg_id: int | None = None,
    now_dt: datetime | None = None,
) -> dict[str, Any]:
    """Return weekly 'Hold My Beer' challenge rankings plus last week's Top-3 frame winners."""
    mode = 'prev' if week_mode == 'prev' else 'current'
    lim = _clamp_int(limit, 1, MAX_LEADERBOARD_LIMIT, 50)
    cur_week = _iso_week_key(now_dt)
    prev_week = _prev_iso_week_key(now_dt)
    target_week = prev_week if mode == 'prev' else cur_week

    all_rows = await _compute_week_beer_ranking(db_inst, target_week)
    prev_rows = all_rows if mode == 'prev' else await _compute_week_beer_ranking(db_inst, prev_week)

    visible_ids = [r['tg_id'] for r in all_rows[:lim]] + [r['tg_id'] for r in prev_rows[:3]]
    if tg_id is not None:
        visible_ids.append(tg_id)
    cos_map = await _load_profile_cosmetics_map(db_inst, visible_ids)

    def _serialize(row: dict[str, Any], rank: int) -> dict[str, Any]:
        uid = row['tg_id']
        cos = cos_map.get(uid) or {}
        return {
            'rank': rank,
            'tg_id': uid,
            'display_name': row['display_name'],
            'wins': row['wins'],
            'total_margin': row['total_margin'],
            'best_margin': row['best_margin'],
            'reward_frame': _beer_reward_for_rank(rank),
            'badge': cos.get('badge', ''),
            'badge_year': cos.get('badge_year', 0),
            'title': cos.get('title', ''),
            'title_year': cos.get('title_year', 0),
            'frame': cos.get('frame', ''),
            'frame_year': cos.get('frame_year', 0),
            'is_me': bool(tg_id is not None and uid == tg_id),
        }

    entries = [_serialize(r, i + 1) for i, r in enumerate(all_rows[:lim])]
    prev_winners = [_serialize(r, i + 1) for i, r in enumerate(prev_rows[:3])]

    me = None
    if tg_id is not None:
        for i, r in enumerate(all_rows):
            if r['tg_id'] == tg_id:
                me = _serialize(r, i + 1)
                break

    my_reward = {'frame': '', 'rank': 0, 'wins': 0, 'week_key': cur_week, 'earned_week': prev_week}
    if tg_id is not None:
        for i, r in enumerate(prev_rows[:3]):
            if r['tg_id'] == tg_id:
                rank = i + 1
                my_reward = {
                    'frame': _beer_reward_for_rank(rank),
                    'rank': rank,
                    'wins': r['wins'],
                    'week_key': cur_week,
                    'earned_week': prev_week,
                }
                break

    return {
        'ok': True,
        'mode': mode,
        'week_key': target_week,
        'current_week_key': cur_week,
        'prev_week_key': prev_week,
        'total_players': len(all_rows),
        'entries': entries,
        'me': me,
        'prev_winners': prev_winners,
        'my_reward': my_reward,
    }


async def fetch_unacked_challenge_notices(
    db_inst: Any,
    tg_id: int | None,
    limit: int = 5,
) -> list[dict[str, Any]]:
    ch_coll = _challenges_collection(db_inst)
    if ch_coll is None or tg_id is None:
        return []
    lim = _clamp_int(limit, 1, 20, 5)
    try:
        docs = await ch_coll.find(
            {'target_tg_id': tg_id, 'acknowledged_at': None},
        ).sort('created_at', -1).to_list(length=lim)
    except Exception:
        return []
    out: list[dict[str, Any]] = []
    for doc in docs:
        out.append({
            'id': str(doc.get('challenge_id') or doc.get('_id') or ''),
            'challenger_name': str(doc.get('challenger_name') or 'Пилот'),
            'challenger_score': _clamp_int(doc.get('challenger_score', 0), 0, 250_000, 0),
            'target_score': _clamp_int(doc.get('target_score', 0), 0, 250_000, 0),
            'margin': _clamp_int(doc.get('margin', 0), 0, 250_000, 0),
            'category': _clamp_int(doc.get('category', 1), 0, 5, 1),
            'class_id': doc.get('class_id') or 'adventurer',
            'seed': _clamp_int(doc.get('seed', 0), 0, 0xFFFFFFFF, 0),
            'created_at': int(doc.get('created_at') or 0),
        })
    return out


async def ack_challenge_notices(
    db_inst: Any,
    tg_id: int,
    challenge_ids: list[str] | None = None,
    now_ms: int | None = None,
) -> int:
    ch_coll = _challenges_collection(db_inst)
    if ch_coll is None:
        return 0
    ts = int(time.time() * 1000) if now_ms is None else int(now_ms)
    filt: dict[str, Any] = {'target_tg_id': tg_id, 'acknowledged_at': None}
    if isinstance(challenge_ids, list) and challenge_ids:
        clean_ids = [str(cid).strip() for cid in challenge_ids[:20] if isinstance(cid, str) and cid.strip()]
        if clean_ids:
            filt['challenge_id'] = {'$in': clean_ids}
    res = await ch_coll.update_many(filt, {'$set': {'acknowledged_at': ts}})
    return int(getattr(res, 'modified_count', 0))


async def _load_profile_cosmetics_map(
    db_inst: Any,
    tg_ids: list[Any],
) -> dict[Any, dict[str, Any]]:
    """Batch-load visible appearance and earned Advent stamps for public rows."""
    unique_ids = list(dict.fromkeys(tid for tid in tg_ids if tid is not None))
    if not unique_ids or getattr(db_inst, 'raid_profiles', None) is None:
        return {}
    out: dict[Any, dict[str, Any]] = {}
    try:
        cursor = db_inst.raid_profiles.find(
            {'_id': {'$in': unique_ids}},
            {'_id': 1, 'cosmetics': 1},
        )
        docs = await cursor.to_list(length=len(unique_ids) + 10)
        for doc in docs:
            raw = doc.get('cosmetics')
            if raid_leaderboard_rivals.pilot_name(doc.get('_id')) and isinstance(raw, dict):
                # Scheduled pilots can collect cosmetics indefinitely. Keep
                # worn, genuinely unlocked IDs inside the defensive sanitizer
                # bound without discarding their older awards.
                unlocked = raw.get('unlocked') if isinstance(raw.get('unlocked'), list) else []
                worn = raw.get('equipped') if isinstance(raw.get('equipped'), dict) else {}
                pinned = [worn.get(slot) for slot in ('badge', 'title', 'frame') if worn.get(slot) in unlocked]
                frames = worn.get('frames') if isinstance(worn.get('frames'), dict) else {}
                pinned += [rec.get('id') for rec in frames.values()
                           if isinstance(rec, dict) and rec.get('id') in unlocked]
                raw = {**raw, 'unlocked': pinned + unlocked}
            cos = sanitize_cosmetics(raw)
            eq = cos.get('equipped') or {}
            souvenirs = cos.get('souvenirs') or {}
            stamps = cos.get('stamps') or {}
            badge, title = eq.get('badge', ''), eq.get('title', '')
            frame = next((eq['frames'][surface]['id'] for surface in FRAME_SURFACES
                          if eq['frames'][surface]['on'] and eq['frames'][surface]['id']
                          and advent_cosmetic_available(eq['frames'][surface]['id'], souvenirs)), '')
            badge = badge if badge and advent_cosmetic_available(badge, souvenirs) else ''
            title = title if title and advent_cosmetic_available(title, souvenirs) else ''
            out[doc.get('_id')] = {
                'badge': badge, 'badge_year': stamps.get(badge, 0),
                'title': title, 'title_year': stamps.get(title, 0),
                'frame': frame, 'frame_year': stamps.get(frame, 0),
            }
    except Exception:
        logger.warning('Не удалось подгрузить косметику игроков для лидерборда')
    return out


def validate_daily_run_payload(payload: Any) -> tuple[dict[str, Any] | None, str | None]:
    """Validate a Daily Raid Sprint submission payload."""
    if not isinstance(payload, dict):
        return None, 'invalid_payload'
    raw_date = payload.get('daily_date')
    if not isinstance(raw_date, str) or not DAILY_DATE_RE.match(raw_date.strip()):
        return None, 'invalid_daily_date'
    daily_date = raw_date.strip()
    try:
        parsed_dt = datetime.strptime(daily_date, '%Y-%m-%d').replace(tzinfo=timezone.utc)
    except ValueError:
        return None, 'invalid_daily_date'
    # Allow submitting today or within ±1 day (timezone grace window), reject far future/past dates
    today_utc = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    if abs((parsed_dt - today_utc).days) > 2:
        return None, 'daily_date_out_of_window'

    class_id = payload.get('class_id')
    if not isinstance(class_id, str) or class_id not in VALID_CLASS_IDS:
        return None, 'invalid_class_id'

    score = _clamp_int(payload.get('score', -1), -1, 250_000, -1)
    if score < 0:
        return None, 'invalid_score'

    turn = _clamp_int(payload.get('turn', 0), 0, 150, 0)
    if turn < 1:
        return None, 'invalid_turn'

    kills = _clamp_int(payload.get('kills', 0), 0, 50_000, 0)
    won = bool(payload.get('won', False))
    if won and turn < 100:
        won = False

    finished_at = _clamp_int(payload.get('finished_at', int(time.time() * 1000)), 0, 9_999_999_999_999, 0)
    return {
        'daily_date': daily_date,
        'class_id': class_id,
        'score': score,
        'turn': turn,
        'kills': kills,
        'won': won,
        'finished_at': finished_at or int(time.time() * 1000),
    }, None


def _submission_daily_rules(date: str, challenge: Any) -> str | None:
    """Route the actual frozen contract, not the version of the running app."""
    if not isinstance(challenge, str) or challenge not in raid_daily_rules.CHALLENGES:
        return None
    # This is the released #136 endpoint: its leaderboard must continue to
    # select the same spring boards even after a newer manifest is published.
    comparison = raid_daily_rules.spring_daily_rules(date)
    if challenge == comparison.current.challenge:
        return 'current'
    if comparison.isolated and challenge in comparison.legacy_challenges:
        # Missing manifests and missing packs yield different legacy rules; both
        # belong to the unverifiable legacy board, never the current one.
        return 'legacy'
    return None


def _latest_daily_ruleset(date: str, challenge: str, rules: str) -> str:
    if challenge != raid_daily_rules.daily_rules(date).current.challenge:
        return 'legacy'
    if rules.startswith('v3:') or raid_daily_rules.spring_daily_rules(date).isolated:
        return 'current'
    return 'shared'


async def upsert_daily_run(
    db_inst: Any,
    user: dict[str, Any],
    run: dict[str, Any],
    now_ms: int | None = None,
    *,
    rules: str = 'legacy',
) -> tuple[bool, int]:
    """Keep the player's best Daily Raid score for the date and ruleset.

    Returns (is_new_best, best_score).
    """
    coll = raid_daily_rivals.daily_collection(db_inst, run['daily_date'], rules)
    ts = int(time.time() * 1000) if now_ms is None else int(now_ms)
    key = {'daily_date': run['daily_date'], 'tg_id': user['tg_id'], **raid_daily_rivals.board_filter(rules)}
    doc = {
        **key,
        'display_name': user['display_name'],
        'username': user['username'],
        'class_id': run['class_id'],
        'score': run['score'],
        'turn': run['turn'],
        'kills': run['kills'],
        'won': run['won'],
        'finished_at': run['finished_at'],
        'updated_at': ts,
    }
    # Compare in Mongo, not with a stale read: overlapping submissions must
    # never replace a better result with an inferior one. Preserve the existing
    # equal-score tie rules (a newly won run or a longer run).
    alternatives = [
        {'score': {'$lt': run['score']}},
        {'score': run['score'], 'turn': {'$lt': run['turn']}},
    ]
    if run['won']:
        alternatives.append({'score': run['score'], 'won': {'$ne': True}})
    better_query = {**key, '$or': alternatives}
    for _ in range(8):
        changed = await coll.update_one(better_query, {'$set': doc})
        if changed.matched_count:
            return True, run['score']
        existing = await coll.find_one(key, {'score': 1, 'turn': 1, 'won': 1})
        if existing is not None:
            prev_score = int(existing.get('score', 0))
            better = (run['score'] > prev_score
                      or (run['score'] == prev_score and run['won'] and not existing.get('won', False))
                      or (run['score'] == prev_score and run['turn'] > int(existing.get('turn', 0))))
            if better:
                # Another request inserted a worse result between the update
                # and the read. Retry the atomic comparison against that result.
                continue
            return False, prev_score
        try:
            await coll.insert_one(doc)
            return True, run['score']
        except DuplicateKeyError:
            # A parallel first submission won the unique (date, pilot) insert.
            # Re-evaluate against it; any other storage error remains visible.
            continue
    raise RuntimeError('Could not update Daily Contract best after concurrent changes')


async def fetch_daily_leaderboard_data(
    db_inst: Any,
    daily_date: str,
    limit: int = 50,
    tg_id: int | None = None,
    now_ms: int | None = None,
    *,
    rules: str = 'legacy',
) -> dict[str, Any]:
    """Return per-player best Daily Raid leaderboard for the selected rules."""
    lim = _clamp_int(limit, 1, MAX_LEADERBOARD_LIMIT, 50)
    ts = int(time.time() * 1000) if now_ms is None else int(now_ms)
    try:
        # This only reads an existing fixture; actual gameplay stays off the request path.
        await raid_daily_rivals.materialize_day(db_inst, daily_date, now_ms=ts, rules=rules)
    except Exception:
        logger.exception('Could not update Daily Contract leaderboard entries')
    coll = raid_daily_rivals.daily_collection(db_inst, daily_date, rules)
    cursor = coll.find({
        'daily_date': daily_date, **raid_daily_rivals.board_filter(rules),
        '$or': [{'synthetic': {'$ne': True}}, {'finished_at': {'$lte': ts}}],
    }).sort([('score', -1), ('updated_at', 1)])
    all_rows = await cursor.to_list(length=5000)
    total_players = len(all_rows)

    visible_ids = [r.get('tg_id') for r in all_rows[:lim]]
    if tg_id is not None:
        visible_ids.append(tg_id)
    cos_map = await _load_profile_cosmetics_map(db_inst, visible_ids)

    def _serialize(row: dict[str, Any], rank: int) -> dict[str, Any]:
        uid = row.get('tg_id')
        cos = cos_map.get(uid) or {}
        return {
            'rank': rank,
            'tg_id': uid,
            'display_name': (raid_leaderboard_rivals.pilot_name(uid)
                             or row.get('display_name') or f"Пилот #{uid or ''}"),
            'username': row.get('username') or '',
            'class_id': row.get('class_id') or 'adventurer',
            'score': _clamp_int(row.get('score', 0), 0, 250_000, 0),
            'turn': _clamp_int(row.get('turn', 1), 1, 150, 1),
            'kills': _clamp_int(row.get('kills', 0), 0, 50_000, 0),
            'won': bool(row.get('won', False)),
            'finished_at': _clamp_int(row.get('finished_at', 0), 0, 9_999_999_999_999, 0),
            'badge': cos.get('badge', ''),
            'badge_year': cos.get('badge_year', 0),
            'title': cos.get('title', ''),
            'title_year': cos.get('title_year', 0),
            'frame': cos.get('frame', ''),
            'frame_year': cos.get('frame_year', 0),
            'is_me': bool(tg_id is not None and uid == tg_id),
        }

    entries = [_serialize(row, idx + 1) for idx, row in enumerate(all_rows[:lim])]
    me = None
    if tg_id is not None:
        for idx, row in enumerate(all_rows):
            if row.get('tg_id') == tg_id:
                me = _serialize(row, idx + 1)
                break

    return {
        'ok': True,
        'daily_date': daily_date,
        'total_players': total_players,
        'entries': entries,
        'me': me,
    }


def _leaderboard_period_bounds(
    period: str | None = 'all',
    now_ms: int | None = None,
) -> tuple[str, int | None, str]:
    """Normalize leaderboard period ('day' | 'week' | 'all') -> (norm, since_ms, period_key)."""
    raw = str(period or 'all').strip().lower()
    norm = raw if raw in VALID_LEADERBOARD_PERIODS else 'all'
    if norm == 'all':
        return 'all', None, 'all'
    ts = int(time.time() * 1000) if now_ms is None else int(now_ms)
    dt = datetime.fromtimestamp(ts / 1000.0, tz=timezone.utc)
    if norm == 'day':
        start_dt = dt.replace(hour=0, minute=0, second=0, microsecond=0)
        return 'day', int(start_dt.timestamp() * 1000), start_dt.strftime('%Y-%m-%d')
    monday = (dt - timedelta(days=dt.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
    return 'week', int(monday.timestamp() * 1000), _iso_week_key(dt)


async def fetch_leaderboard_data(
    db_inst: Any,
    category: int,
    limit: int = 50,
    tg_id: int | None = None,
    period: str = 'all',
    now_ms: int | None = None,
) -> dict[str, Any]:
    """Compute per-player best leaderboard for one category (0..5) and period ('day'|'week'|'all')."""
    cat = _clamp_int(category, 0, 5, 1)
    lim = _clamp_int(limit, 1, MAX_LEADERBOARD_LIMIT, 50)
    ts = int(time.time() * 1000) if now_ms is None else int(now_ms)
    norm_period, since_ms, period_key = _leaderboard_period_bounds(period, now_ms=ts)
    try:
        await raid_leaderboard_rivals.ensure_category_runs(db_inst, cat, now_ms=ts)
    except Exception:
        # An unavailable fixture/scheduler must not hide actual player scores.
        logger.exception('Could not update RAID leaderboard entries')

    # Only synthetic entries are bounded above: a real client may have a clock
    # a little ahead, and its existing ranking semantics must remain unchanged.
    conditions: list[dict[str, Any]] = [
        {'$or': [{'synthetic': {'$ne': True}}, {'finished_at': {'$lte': ts}}]},
    ]
    if since_ms is not None:
        conditions.append({'$or': [
            {'finished_at': {'$gte': since_ms}},
            {'finished_at': {'$lte': 0}, 'created_at': {'$gte': since_ms}},
        ]})
    match_stage: dict[str, Any] = {'category': cat, '$and': conditions}

    pipeline = [
        {'$match': match_stage},
        {'$sort': {'score': -1, 'created_at': 1}},
        {
            '$group': {
                '_id': '$tg_id',
                'tg_id': {'$first': '$tg_id'},
                'history_id': {'$first': '$history_id'},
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
                'seed': {'$first': '$seed'},
                'region': {'$first': '$region'},
                'class_config': {'$first': '$class_config'},
                'special_roster': {'$first': '$special_roster'},
            }
        },
        {'$sort': {'score': -1, 'created_at': 1}},
    ]

    cursor = db_inst.raid_runs.aggregate(pipeline)
    all_rows = await cursor.to_list(length=5000)
    total_players = len(all_rows)

    visible_rows = all_rows[:lim]
    visible_ids = [r.get('tg_id', r.get('_id')) for r in visible_rows]
    run_keys = [(r.get('tg_id', r.get('_id')), str(r.get('history_id') or '')) for r in visible_rows]
    if tg_id is not None:
        visible_ids.append(tg_id)
        for r in all_rows:
            if r.get('tg_id', r.get('_id')) == tg_id:
                run_keys.append((tg_id, str(r.get('history_id') or '')))
                break
    cos_map = await _load_profile_cosmetics_map(db_inst, visible_ids)
    beaten_map = await _load_run_beaten_stats(db_inst, run_keys, viewer_tg_id=tg_id)

    def _serialize(row: dict[str, Any], rank: int) -> dict[str, Any]:
        uid = row.get('tg_id', row.get('_id'))
        hid = str(row.get('history_id') or '')
        cos = cos_map.get(uid) or {}
        bstat = beaten_map.get((uid, hid)) or {}
        score_val = _clamp_int(row.get('score', 0), 0, 250_000, 0)
        turn_val = _clamp_int(row.get('turn', 1), 1, 15_000, 1)
        seed_val = _clamp_int(row.get('seed', 0), 0, 0xFFFFFFFF, 0)
        is_me = bool(tg_id is not None and uid == tg_id)
        challengeable = bool(
            not is_me
            and hid
            and seed_val > 0
            and (score_val >= BEER_CHALLENGE_MIN_SCORE or turn_val >= BEER_CHALLENGE_MIN_TURN)
        )
        return {
            'rank': rank,
            'tg_id': uid,
            'history_id': hid,
            'display_name': (raid_leaderboard_rivals.pilot_name(uid)
                             or row.get('display_name') or f"Пилот #{uid or ''}"),
            'username': row.get('username') or '',
            # Do not invent a mech for a legacy or malformed row with no ID.
            'class_id': row.get('class_id'),
            'difficulty': _clamp_int(row.get('difficulty', cat if cat <= 3 else 1), 0, 3, 1),
            'score': score_val,
            'turn': turn_val,
            'kills': _clamp_int(row.get('kills', 0), 0, 50_000, 0),
            'won': bool(row.get('won', False)),
            'finished_at': _clamp_int(row.get('finished_at', 0), 0, 9_999_999_999_999, 0),
            'pretzel': row.get('pretzel'),
            'seed': seed_val,
            'region': row.get('region') if row.get('region') in VALID_REGIONS else 'earth',
            'class_config': row.get('class_config') if isinstance(row.get('class_config'), dict) else None,
            'special_roster': row.get('special_roster') if isinstance(row.get('special_roster'), list) else [],
            'challengeable': challengeable,
            'beaten_count': int(bstat.get('beaten_count', 0)),
            'last_beaten_by': str(bstat.get('last_beaten_by', '')),
            'beaten_by_me': bool(bstat.get('beaten_by_me', False)),
            'badge': cos.get('badge', ''),
            'badge_year': cos.get('badge_year', 0),
            'title': cos.get('title', ''),
            'title_year': cos.get('title_year', 0),
            'frame': cos.get('frame', ''),
            'frame_year': cos.get('frame_year', 0),
            'is_me': is_me,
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
        'period': norm_period,
        'period_key': period_key,
        'since_ms': since_ms or 0,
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


async def _read_json_body(
    request: web.Request, *, max_bytes: int = MAX_JSON_BODY_BYTES,
) -> tuple[dict[str, Any] | None, web.Response | None]:
    raw = await request.read()
    if len(raw) > max_bytes:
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
    bot_username: str | None = None,
    bot_username_resolver: Callable[[], Awaitable[str | None]] | None = None,
    feedback_notifier: Callable[[dict[str, Any]], Awaitable[None]] | None = None,
) -> None:
    """Attach RAID API CORS middleware and endpoints to an aiohttp Application."""
    app.middlewares.append(create_raid_cors_middleware(cors_origins))
    limiter = SlidingWindowLimiter()
    cached_bot_username: dict[str, str | None] = {
        'value': (bot_username or os.getenv('RAID_BOT_USERNAME', '')).strip().lstrip('@') or None,
    }

    async def _resolve_bot_username() -> str | None:
        if cached_bot_username['value']:
            return cached_bot_username['value']
        if bot_username_resolver is not None:
            try:
                resolved = await bot_username_resolver()
            except Exception:
                resolved = None
            cleaned = (resolved or '').strip().lstrip('@')
            if cleaned:
                cached_bot_username['value'] = cleaned
                return cleaned
        return None

    async def _auth_user(request: web.Request) -> dict[str, Any] | None:
        user: dict[str, Any] | None = None
        raw_tma = extract_init_data_from_request(request)
        if raw_tma:
            user = verify_telegram_init_data(raw_tma, bot_token=bot_token)
        else:
            raw_bearer = extract_bearer_token_from_request(request)
            if raw_bearer and db_inst is not None:
                user = await verify_app_session_token(db_inst, raw_bearer)
        if user and db_inst is not None and getattr(db_inst, 'raid_profiles', None) is not None:
            try:
                pdoc = await db_inst.raid_profiles.find_one(
                    {'_id': user['tg_id']},
                    {'display_name': 1, 'custom_name': 1, '_raid_closed': 1, '_raid_reset_epoch': 1},
                )
                if user['tg_id'] < 0 and pdoc and pdoc.get('_raid_closed'):
                    return None
                # Bind later writes to the generation that authenticated this
                # request, not just the generation seen during a later read.
                user = {**user, '_raid_observed_reset_epoch': pdoc.get('_raid_reset_epoch') if pdoc else None}
                if pdoc and pdoc.get('custom_name') and pdoc.get('display_name'):
                    cleaned = _clean_text(pdoc.get('display_name'), 48)
                    if cleaned:
                        user = {**user, 'display_name': cleaned, 'custom_name': True}
            except Exception:
                pass
        return user

    async def handle_health(_request: web.Request) -> web.Response:
        return web.json_response({
            'ok': True,
            'service': 'raid',
            'db': db_inst is not None,
        })

    async def handle_auth_start(request: web.Request) -> web.Response:
        ip = _client_ip(request)
        if not limiter.allow(f'auth:start:{ip}', limit=15, window_seconds=60.0):
            return web.json_response({'ok': False, 'error': 'rate_limited'}, status=429)
        if db_inst is None or getattr(db_inst, 'raid_auth_nonces', None) is None:
            return web.json_response({'ok': False, 'error': 'storage_unavailable'}, status=503)

        payload, err_resp = await _read_json_body(request)
        if err_resp is not None:
            return err_resp

        uname = await _resolve_bot_username()
        if not uname:
            return web.json_response({'ok': False, 'error': 'bot_username_unavailable'}, status=503)

        device_label = (payload or {}).get('device_label') or (payload or {}).get('device') or 'Android'
        created = await create_apk_auth_nonce(db_inst, device_label=str(device_label))
        return web.json_response({
            'ok': True,
            'nonce': created['nonce'],
            'poll_secret': created['poll_secret'],
            'expires_in': created['expires_in'],
            'bot_username': uname,
            'bot_url': f"https://t.me/{uname}?start=raid_apk_{created['nonce']}",
        })

    async def handle_auth_poll(request: web.Request) -> web.Response:
        ip = _client_ip(request)
        if not limiter.allow(f'auth:poll:{ip}', limit=60, window_seconds=60.0):
            return web.json_response({'ok': False, 'error': 'rate_limited'}, status=429)
        if db_inst is None:
            return web.json_response({'ok': False, 'error': 'storage_unavailable'}, status=503)

        payload, err_resp = await _read_json_body(request)
        if err_resp is not None:
            return err_resp

        nonce = (payload or {}).get('nonce', '')
        poll_secret = (payload or {}).get('poll_secret', '')
        body, status = await poll_apk_auth_nonce(db_inst, nonce, poll_secret)
        return web.json_response(body, status=status)

    async def handle_auth_logout(request: web.Request) -> web.Response:
        ip = _client_ip(request)
        if not limiter.allow(f'auth:logout:{ip}', limit=30, window_seconds=60.0):
            return web.json_response({'ok': False, 'error': 'rate_limited'}, status=429)
        if db_inst is None:
            return web.json_response({'ok': False, 'error': 'storage_unavailable'}, status=503)

        raw_bearer = extract_bearer_token_from_request(request)
        if not raw_bearer:
            return web.json_response({'ok': False, 'error': 'unauthorized'}, status=401)
        revoked = await revoke_app_session_token(db_inst, raw_bearer)
        return web.json_response({'ok': True, 'revoked': revoked})

    async def handle_get_profile(request: web.Request) -> web.Response:
        user = await _auth_user(request)
        if not user:
            return web.json_response({'ok': False, 'error': 'unauthorized'}, status=401)
        if not limiter.allow(f"profile:get:{user['tg_id']}", limit=60, window_seconds=60.0):
            return web.json_response({'ok': False, 'error': 'rate_limited'}, status=429)
        if db_inst is None:
            return web.json_response({'ok': False, 'error': 'storage_unavailable'}, status=503)

        doc = await db_inst.raid_profiles.find_one({'_id': user['tg_id']})
        beer_reward = await get_user_beer_reward(db_inst, user['tg_id'])
        challenge_notices = await fetch_unacked_challenge_notices(db_inst, user['tg_id'])
        return web.json_response({
            'ok': True,
            'user': {
                'tg_id': user['tg_id'],
                'display_name': user['display_name'],
                'username': user['username'],
            },
            'profile': _public_profile_view(doc),
            'beer_reward': beer_reward,
            'challenge_notices': challenge_notices,
        })

    async def handle_sync_profile(request: web.Request) -> web.Response:
        user = await _auth_user(request)
        if not user:
            return web.json_response({'ok': False, 'error': 'unauthorized'}, status=401)
        if not limiter.allow(f"profile:sync:{user['tg_id']}", limit=30, window_seconds=60.0):
            return web.json_response({'ok': False, 'error': 'rate_limited'}, status=429)
        if db_inst is None:
            return web.json_response({'ok': False, 'error': 'storage_unavailable'}, status=503)

        payload, err_resp = await _read_json_body(request, max_bytes=MAX_PROFILE_JSON_BYTES)
        if err_resp is not None:
            return err_resp
        if '_raid_observed_reset_epoch' not in user:
            return web.json_response({'ok': False, 'error': 'profile_busy'}, status=503)

        try:
            existing, merged = await _merge_and_store_profile(db_inst.raid_profiles, user, payload or {})
        except ProfileWriteConflict:
            # The client keeps its local progress dirty and can retry later.
            return web.json_response({'ok': False, 'error': 'profile_busy'}, status=503)
        except ValentineProgressConflict:
            # Do not acknowledge a future, malformed or oversized union as
            # saved: the client must retain its own pending copy for recovery.
            return web.json_response({'ok': False, 'error': 'valentine_conflict'}, status=409)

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

        beer_reward = await get_user_beer_reward(db_inst, user['tg_id'])
        challenge_notices = await fetch_unacked_challenge_notices(db_inst, user['tg_id'])
        return web.json_response({
            'ok': True,
            'profile': _public_profile_view(merged),
            'backfill_imported': backfill_imported,
            'beer_reward': beer_reward,
            'challenge_notices': challenge_notices,
        })

    async def handle_submit_run(request: web.Request) -> web.Response:
        user = await _auth_user(request)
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
        user = await _auth_user(request)
        rate_key = f"lb:u:{user['tg_id']}" if user else f"lb:ip:{_client_ip(request)}"
        if not limiter.allow(rate_key, limit=60, window_seconds=60.0):
            return web.json_response({'ok': False, 'error': 'rate_limited'}, status=429)
        if db_inst is None:
            return web.json_response({'ok': False, 'error': 'storage_unavailable'}, status=503)

        raw_cat = request.query.get('category', '1')
        raw_lim = request.query.get('limit', '50')
        raw_period = request.query.get('period', 'all')
        cat = _clamp_int(raw_cat, 0, 5, 1)
        lim = _clamp_int(raw_lim, 1, MAX_LEADERBOARD_LIMIT, 50)
        data = await fetch_leaderboard_data(
            db_inst,
            cat,
            limit=lim,
            tg_id=user['tg_id'] if user else None,
            period=raw_period,
        )
        return web.json_response(data)

    async def handle_submit_daily_run(request: web.Request) -> web.Response:
        user = await _auth_user(request)
        if not user:
            return web.json_response({'ok': False, 'error': 'unauthorized'}, status=401)
        if not limiter.allow(f"daily:post:{user['tg_id']}", limit=20, window_seconds=60.0):
            return web.json_response({'ok': False, 'error': 'rate_limited'}, status=429)
        if db_inst is None:
            return web.json_response({'ok': False, 'error': 'storage_unavailable'}, status=503)

        payload, err_resp = await _read_json_body(request)
        if err_resp is not None:
            return err_resp

        daily_run, err_code = validate_daily_run_payload(payload)
        if err_code or daily_run is None:
            return web.json_response({'ok': False, 'error': err_code or 'invalid_daily_run'}, status=400)

        is_v2 = request.path == '/api/raid/daily/v2/submit'
        is_v3 = request.path == '/api/raid/daily/v3/submit'
        rules = 'legacy'
        comparison = None
        challenge = payload.get('daily_challenge')
        if is_v2 or is_v3:
            try:
                if is_v3:
                    comparison = raid_daily_rules.daily_rules(daily_run['daily_date'])
                    rules = raid_daily_rules.latest_board_rules(daily_run['daily_date'], challenge)
                else:
                    comparison = raid_daily_rules.spring_daily_rules(daily_run['daily_date'])
                    rules = _submission_daily_rules(daily_run['daily_date'], challenge)
            except (OSError, ValueError, KeyError, TypeError):
                logger.exception('Could not read Daily Contract rules')
                return web.json_response({'ok': False, 'error': 'daily_rules_unavailable'}, status=503)
            if rules is None:
                return web.json_response({'ok': False, 'error': 'daily_rules_mismatch'}, status=409)

        is_new_best, best_score = await upsert_daily_run(db_inst, user, daily_run, rules=rules)
        board = await fetch_daily_leaderboard_data(
            db_inst,
            daily_run['daily_date'],
            limit=10,
            tg_id=user['tg_id'],
            rules=rules,
        )
        me = board.get('me')
        response = {
            'ok': True,
            'daily_date': daily_run['daily_date'],
            'is_new_best': is_new_best,
            'rank': me['rank'] if me else None,
            'best_score': best_score,
            'total_players': board['total_players'],
        }
        if is_v3:
            response['ruleset'] = _latest_daily_ruleset(daily_run['daily_date'], challenge, rules)
        elif is_v2:
            response['ruleset'] = rules if comparison.isolated else 'shared'
        return web.json_response(response)

    async def handle_daily_leaderboard(request: web.Request) -> web.Response:
        user = await _auth_user(request)
        rate_key = f"dlb:u:{user['tg_id']}" if user else f"dlb:ip:{_client_ip(request)}"
        if not limiter.allow(rate_key, limit=60, window_seconds=60.0):
            return web.json_response({'ok': False, 'error': 'rate_limited'}, status=429)
        if db_inst is None:
            return web.json_response({'ok': False, 'error': 'storage_unavailable'}, status=503)

        raw_date = (request.query.get('date') or '').strip()
        if not raw_date:
            raw_date = datetime.now(timezone.utc).strftime('%Y-%m-%d')
        if not DAILY_DATE_RE.match(raw_date):
            return web.json_response({'ok': False, 'error': 'invalid_daily_date'}, status=400)
        is_v2 = request.path == '/api/raid/daily/v2/leaderboard'
        is_v3 = request.path == '/api/raid/daily/v3/leaderboard'
        rules, comparison, challenge = 'legacy', None, None
        if is_v2 or is_v3:
            if raid_daily_rivals._parse_day(raw_date) is None:
                return web.json_response({'ok': False, 'error': 'invalid_daily_date'}, status=400)
            try:
                if is_v3:
                    # An explicit challenge makes the viewed board agree with
                    # a frozen run even after a pack downloads or an update.
                    if 'daily_challenge' not in request.query:
                        return web.json_response({'ok': False, 'error': 'daily_challenge_required'}, status=400)
                    challenge = request.query['daily_challenge']
                    comparison = raid_daily_rules.daily_rules(raw_date)
                    rules = raid_daily_rules.latest_board_rules(raw_date, challenge)
                    if rules is None:
                        return web.json_response({'ok': False, 'error': 'daily_rules_mismatch'}, status=409)
                else:
                    comparison = raid_daily_rules.spring_daily_rules(raw_date)
                    rules = 'current'
            except (OSError, ValueError, KeyError, TypeError):
                logger.exception('Could not read Daily Contract rules')
                return web.json_response({'ok': False, 'error': 'daily_rules_unavailable'}, status=503)
        raw_lim = request.query.get('limit', '50')
        lim = _clamp_int(raw_lim, 1, MAX_LEADERBOARD_LIMIT, 50)
        data = await fetch_daily_leaderboard_data(
            db_inst,
            raw_date,
            limit=lim,
            tg_id=user['tg_id'] if user else None,
            rules=rules,
        )
        if is_v3:
            data['ruleset'] = _latest_daily_ruleset(raw_date, challenge, rules)
            data['daily_challenge'] = challenge
            data['available_challenges'] = sorted(raid_daily_rules.latest_challenges(raw_date))
        elif is_v2:
            data['ruleset'] = 'current' if comparison.isolated else 'shared'

        return web.json_response(data)

    def _classify_feedback_attachment(content_type: str, filename: str) -> str | None:
        ct = (content_type or '').split(';', 1)[0].strip().lower()
        _, ext = os.path.splitext((filename or '').strip().lower())
        if ct.startswith('image/') or ext in _FEEDBACK_IMAGE_EXTS:
            return 'photo'
        if ct.startswith('video/') or ext in _FEEDBACK_VIDEO_EXTS:
            return 'video'
        return None

    def _format_bytes(size: int) -> str:
        if size >= 1024 * 1024:
            return f'{size / (1024 * 1024):.1f} МБ'
        return f'{max(1, round(size / 1024))} КБ'

    async def _read_feedback_request(
        request: web.Request,
    ) -> tuple[dict[str, Any] | None, dict[str, Any] | None, web.Response | None]:
        ct = (request.content_type or '').lower()
        if ct != 'multipart/form-data':
            payload, err_resp = await _read_json_body(request)
            return payload, None, err_resp

        fields: dict[str, str] = {}
        attachment: dict[str, Any] | None = None
        allowed_fields = {'category', 'text', 'contact', 'build_id', 'device_label', 'platform'}
        try:
            reader = await request.multipart()
            while True:
                part = await reader.next()
                if part is None:
                    break
                name = (part.name or '').strip()
                if name in allowed_fields:
                    raw_val = await part.read(decode=False)
                    if len(raw_val) > 8192:
                        raw_val = raw_val[:8192]
                    fields[name] = raw_val.decode('utf-8', errors='replace')
                elif name == 'file' and attachment is None:
                    raw_filename = os.path.basename((part.filename or '').strip())[:120]
                    part_ct = part.headers.get('Content-Type', '')
                    kind = _classify_feedback_attachment(part_ct, raw_filename)
                    if kind is None:
                        return None, None, web.json_response(
                            {'ok': False, 'error': 'unsupported_attachment_type'},
                            status=400,
                        )
                    max_bytes = MAX_FEEDBACK_IMAGE_BYTES if kind == 'photo' else MAX_FEEDBACK_VIDEO_BYTES
                    buf = bytearray()
                    while True:
                        chunk = await part.read_chunk(65536)
                        if not chunk:
                            break
                        if len(buf) + len(chunk) > max_bytes:
                            return None, None, web.json_response(
                                {'ok': False, 'error': 'attachment_too_large'},
                                status=413,
                            )
                        buf.extend(chunk)
                    if buf:
                        safe_name = raw_filename or ('screenshot.png' if kind == 'photo' else 'video.mp4')
                        attachment = {
                            'kind': kind,
                            'filename': safe_name,
                            'content_type': part_ct or ('image/png' if kind == 'photo' else 'video/mp4'),
                            'size': len(buf),
                            'data': bytes(buf),
                        }
                else:
                    await part.release()
        except web.HTTPRequestEntityTooLarge:
            return None, None, web.json_response({'ok': False, 'error': 'attachment_too_large'}, status=413)
        except Exception:
            return None, None, web.json_response({'ok': False, 'error': 'invalid_multipart'}, status=400)
        return fields, attachment, None

    async def handle_feedback(request: web.Request) -> web.Response:
        user = await _auth_user(request)
        rate_key = f"fb:u:{user['tg_id']}" if user else f"fb:ip:{_client_ip(request)}"
        if not limiter.allow(rate_key, limit=3, window_seconds=600.0):
            return web.json_response({'ok': False, 'error': 'rate_limited'}, status=429)
        mongo_db = getattr(db_inst, 'db', None)
        if mongo_db is None:
            return web.json_response({'ok': False, 'error': 'storage_unavailable'}, status=503)

        payload, attachment, err_resp = await _read_feedback_request(request)
        if err_resp is not None:
            return err_resp

        raw_text = str((payload or {}).get('text') or '').strip()
        if len(raw_text) < 5:
            return web.json_response({'ok': False, 'error': 'feedback_too_short'}, status=400)
        if len(raw_text) > 1500:
            raw_text = raw_text[:1500]

        category = str((payload or {}).get('category') or 'other').strip().lower()
        if category not in feedback_store.CATEGORIES:
            category = 'other'

        contact = _clean_text((payload or {}).get('contact'), 80)
        build_id = _clean_text((payload or {}).get('build_id'), 24)
        device_label = _clean_text((payload or {}).get('device_label'), 64)
        platform = _clean_text((payload or {}).get('platform'), 24) or 'web'

        meta_parts: list[str] = []
        if platform:
            meta_parts.append(platform)
        if build_id:
            meta_parts.append(f'build {build_id}')
        if device_label:
            meta_parts.append(device_label)
        if contact and (not user or user.get('is_guest')):
            meta_parts.append(f'контакт: {contact}')
        if attachment:
            att_icon = '🖼 скриншот' if attachment['kind'] == 'photo' else '🎬 видео'
            meta_parts.append(f"{att_icon}: {attachment['filename']} ({_format_bytes(attachment['size'])})")
        body = raw_text
        if meta_parts:
            body = f"{raw_text}\n\n[{' · '.join(meta_parts)}]"

        if user and not user.get('is_guest'):
            user_id = int(user['tg_id'])
            username = user.get('username') or ''
            display_name = user.get('display_name') or _default_pilot_name(user_id)
            source = 'raid_apk' if user.get('auth_source') == 'apk' else 'raid_tma'
        elif user and user.get('is_guest'):
            user_id = int(user['tg_id'])
            username = ''
            pilot_name = user.get('display_name') or _default_pilot_name(user_id)
            display_name = f'{pilot_name} ({contact})' if contact else pilot_name
            source = 'raid_apk_guest' if platform.startswith('android') else 'raid_web_guest'
        else:
            user_id = 0
            username = ''
            display_name = f'Гость ({contact})' if contact else 'Гость APK'
            source = 'raid_apk_guest' if platform.startswith('android') else 'raid_web_guest'

        doc = await feedback_store.save_feedback(
            mongo_db,
            user_id=user_id,
            username=username,
            display_name=display_name,
            category=category,
            text=body,
            source=source,
        )
        if feedback_notifier is not None:
            try:
                try:
                    await feedback_notifier(doc, attachment)
                except TypeError:
                    await feedback_notifier(doc)
            except Exception:
                logger.warning('Не удалось уведомить владельца о фидбеке #%s из RAID', doc.get('feedback_id'))

        return web.json_response({
            'ok': True,
            'feedback_id': doc['feedback_id'],
            'has_attachment': bool(attachment),
        })

    async def handle_guest_register(request: web.Request) -> web.Response:
        ip = _client_ip(request)
        if not limiter.allow(f'guest:reg:{ip}', limit=12, window_seconds=600.0):
            return web.json_response({'ok': False, 'error': 'rate_limited'}, status=429)
        if db_inst is None or getattr(db_inst, 'raid_app_sessions', None) is None:
            return web.json_response({'ok': False, 'error': 'storage_unavailable'}, status=503)

        payload, err_resp = await _read_json_body(request)
        if err_resp is not None:
            return err_resp

        raw_name = (payload or {}).get('display_name', '')
        device_label = (payload or {}).get('device_label') or (payload or {}).get('device') or 'Android'
        created = await create_guest_session(
            db_inst,
            display_name=str(raw_name) if isinstance(raw_name, str) else '',
            device_label=str(device_label),
        )
        return web.json_response({'ok': True, **created})

    async def handle_guest_merge(request: web.Request) -> web.Response:
        user = await _auth_user(request)
        if not user or user['tg_id'] <= 0:
            return web.json_response({'ok': False, 'error': 'unauthorized'}, status=401)
        if not limiter.allow(f"guest:merge:{user['tg_id']}", limit=10, window_seconds=600.0):
            return web.json_response({'ok': False, 'error': 'rate_limited'}, status=429)
        if db_inst is None:
            return web.json_response({'ok': False, 'error': 'storage_unavailable'}, status=503)

        payload, err_resp = await _read_json_body(request)
        if err_resp is not None:
            return err_resp

        guest_token = str((payload or {}).get('guest_token') or '').strip()
        if not guest_token:
            return web.json_response({'ok': False, 'error': 'missing_guest_token'}, status=400)
        if '_raid_observed_reset_epoch' not in user:
            return web.json_response({'ok': False, 'error': 'profile_busy'}, status=503)
        try:
            res = await merge_guest_into_user(db_inst, user, guest_token)
        except ProfileWriteConflict:
            res = {'ok': False, 'error': 'profile_busy'}
        except GuestRecordConflict:
            res = {'ok': False, 'error': 'guest_record_conflict'}
        status = 200 if res.get('ok') else 503 if res.get('error') == 'profile_busy' else 409 if res.get('error') == 'guest_record_conflict' else 400
        return web.json_response(res, status=status)

    async def handle_set_callsign(request: web.Request) -> web.Response:
        user = await _auth_user(request)
        if not user:
            return web.json_response({'ok': False, 'error': 'unauthorized'}, status=401)
        if not limiter.allow(f"profile:name:{user['tg_id']}", limit=12, window_seconds=300.0):
            return web.json_response({'ok': False, 'error': 'rate_limited'}, status=429)
        if db_inst is None:
            return web.json_response({'ok': False, 'error': 'storage_unavailable'}, status=503)

        payload, err_resp = await _read_json_body(request)
        if err_resp is not None:
            return err_resp

        cleaned = _clean_callsign((payload or {}).get('display_name'))
        if not cleaned:
            return web.json_response({'ok': False, 'error': 'invalid_callsign'}, status=400)
        if '_raid_observed_reset_epoch' not in user:
            return web.json_response({'ok': False, 'error': 'profile_busy'}, status=503)
        try:
            saved = await update_user_callsign(db_inst, user, cleaned)
        except ProfileWriteConflict:
            return web.json_response({'ok': False, 'error': 'profile_busy'}, status=503)
        return web.json_response({'ok': True, 'display_name': saved})

    async def handle_reset_profile(request: web.Request) -> web.Response:
        user = await _auth_user(request)
        if not user:
            return web.json_response({'ok': False, 'error': 'unauthorized'}, status=401)
        if not limiter.allow(f"profile:reset:{user['tg_id']}", limit=6, window_seconds=600.0):
            return web.json_response({'ok': False, 'error': 'rate_limited'}, status=429)
        if db_inst is None:
            return web.json_response({'ok': False, 'error': 'storage_unavailable'}, status=503)

        payload, err_resp = await _read_json_body(request)
        if err_resp is not None:
            return err_resp

        if not bool((payload or {}).get('confirm')):
            return web.json_response({'ok': False, 'error': 'confirmation_required'}, status=400)
        res = await reset_user_profile(db_inst, user)
        return web.json_response({'ok': True, **res})

    async def handle_submit_challenge(request: web.Request) -> web.Response:
        user = await _auth_user(request)
        if not user:
            return web.json_response({'ok': False, 'error': 'unauthorized'}, status=401)
        if not limiter.allow(f"challenge:post:{user['tg_id']}", limit=20, window_seconds=60.0):
            return web.json_response({'ok': False, 'error': 'rate_limited'}, status=429)
        if db_inst is None:
            return web.json_response({'ok': False, 'error': 'storage_unavailable'}, status=503)

        payload, err_resp = await _read_json_body(request)
        if err_resp is not None:
            return err_resp

        res, err_code, status = await submit_beer_challenge(db_inst, user, payload)
        if err_code or res is None:
            return web.json_response({'ok': False, 'error': err_code or 'invalid_payload'}, status=status)
        return web.json_response(res)

    async def handle_challenges_leaderboard(request: web.Request) -> web.Response:
        user = await _auth_user(request)
        rate_key = f"challenge:lb:{user['tg_id']}" if user else f"challenge:lb:ip:{_client_ip(request)}"
        if not limiter.allow(rate_key, limit=60, window_seconds=60.0):
            return web.json_response({'ok': False, 'error': 'rate_limited'}, status=429)
        if db_inst is None:
            return web.json_response({'ok': False, 'error': 'storage_unavailable'}, status=503)

        week_mode = str(request.query.get('week', 'current')).strip().lower()
        try:
            limit = int(request.query.get('limit', '50'))
        except ValueError:
            limit = 50
        data = await fetch_beer_leaderboard_data(
            db_inst,
            week_mode=week_mode,
            limit=limit,
            tg_id=user['tg_id'] if user else None,
        )
        return web.json_response(data)

    async def handle_ack_challenges(request: web.Request) -> web.Response:
        user = await _auth_user(request)
        if not user:
            return web.json_response({'ok': False, 'error': 'unauthorized'}, status=401)
        if not limiter.allow(f"challenge:ack:{user['tg_id']}", limit=30, window_seconds=60.0):
            return web.json_response({'ok': False, 'error': 'rate_limited'}, status=429)
        if db_inst is None:
            return web.json_response({'ok': False, 'error': 'storage_unavailable'}, status=503)

        payload, err_resp = await _read_json_body(request)
        if err_resp is not None:
            return err_resp

        ids = (payload or {}).get('ids')
        acked = await ack_challenge_notices(
            db_inst,
            user['tg_id'],
            ids if isinstance(ids, list) else None,
        )
        return web.json_response({'ok': True, 'acked': acked})

    app.router.add_get('/api/raid/health', handle_health)
    app.router.add_post('/api/raid/auth/start', handle_auth_start)
    app.router.add_post('/api/raid/auth/poll', handle_auth_poll)
    app.router.add_post('/api/raid/auth/logout', handle_auth_logout)
    app.router.add_post('/api/raid/guest/register', handle_guest_register)
    app.router.add_post('/api/raid/guest/merge', handle_guest_merge)
    app.router.add_post('/api/raid/feedback', handle_feedback)
    app.router.add_get('/api/raid/profile', handle_get_profile)
    app.router.add_post('/api/raid/profile/sync', handle_sync_profile)
    app.router.add_post('/api/raid/profile/name', handle_set_callsign)
    app.router.add_post('/api/raid/profile/reset', handle_reset_profile)
    app.router.add_post('/api/raid/runs', handle_submit_run)
    app.router.add_get('/api/raid/leaderboard', handle_leaderboard)
    app.router.add_post('/api/raid/daily/submit', handle_submit_daily_run)
    app.router.add_get('/api/raid/daily/leaderboard', handle_daily_leaderboard)
    # A distinct route fails closed on an old server during a rolling deploy;
    # an old handler cannot silently mix new scores into the old board.
    app.router.add_post('/api/raid/daily/v2/submit', handle_submit_daily_run)
    app.router.add_get('/api/raid/daily/v2/leaderboard', handle_daily_leaderboard)
    app.router.add_post('/api/raid/daily/v3/submit', handle_submit_daily_run)
    app.router.add_get('/api/raid/daily/v3/leaderboard', handle_daily_leaderboard)
    app.router.add_post('/api/raid/challenges/submit', handle_submit_challenge)
    app.router.add_get('/api/raid/challenges/leaderboard', handle_challenges_leaderboard)
    app.router.add_post('/api/raid/challenges/ack', handle_ack_challenges)
