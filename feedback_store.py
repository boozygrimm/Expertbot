"""MongoDB storage and analytics for user feedback and tester usefulness."""
from __future__ import annotations

import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

FEEDBACK_COLLECTION = 'user_feedback'
PROMPTS_COLLECTION = 'user_feedback_prompts'

CATEGORIES: dict[str, tuple[str, str]] = {
    'bug': ('🐛', 'Баг'),
    'idea': ('💡', 'Идея'),
    'review': ('⭐', 'Впечатление'),
    'other': ('💬', 'Другое'),
}

CATEGORY_ORDER = ('bug', 'idea', 'review', 'other')

NUDGE_MIN_VISITS = 3
NUDGE_COOLDOWN_DAYS = 7
MAX_FEEDBACK_LENGTH = 2000


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _clean_text(value: str | None, limit: int) -> str:
    if not value:
        return ''
    return ' '.join(str(value).replace('\r', '\n').split())[:limit]


def _clean_body(value: str | None) -> str:
    if not value:
        return ''
    return str(value).strip()[:MAX_FEEDBACK_LENGTH]


async def _generate_feedback_code(database) -> str:
    """Generate a unique, non-sequential feedback code.

    A random URL-safe token replaces the old sequential counter so the code
    carries no information about how many reviews exist or their order (which
    a sequential id would leak to any sender who sees it). Collision is
    practically impossible, but the existence check makes uniqueness explicit.
    """
    col = database[FEEDBACK_COLLECTION]
    for _ in range(8):
        code = secrets.token_urlsafe(8)
        if not await col.find_one({'feedback_id': code}, {'_id': 1}):
            return code
    # Extremely unlikely fallback: extend entropy rather than reuse a code.
    return secrets.token_urlsafe(16)


async def save_feedback(
    database,
    *,
    user_id: int,
    username: str | None,
    display_name: str | None,
    category: str,
    text: str,
    source: str = 'menu',
) -> dict[str, Any]:
    cat = category if category in CATEGORIES else 'other'
    body = _clean_body(text)
    if not body:
        raise ValueError('Пустой текст отзыва')

    now = _now_utc()
    fid = await _generate_feedback_code(database)
    doc = {
        'feedback_id': fid,
        'user_id': int(user_id),
        'username': _clean_text((username or '').lstrip('@'), 64),
        'display_name': _clean_text(display_name, 80) or f'ID {user_id}',
        'category': cat,
        'text': body,
        'source': source,
        'useful': False,
        'reviewed': False,
        'created_at': now,
    }
    await database[FEEDBACK_COLLECTION].insert_one(doc)

    # Reset nudge timer so an active contributor isn't nudged right after writing.
    await database[PROMPTS_COLLECTION].update_one(
        {'user_id': int(user_id)},
        {'$set': {'last_feedback_at': now, 'last_prompt_at': now}},
        upsert=True,
    )
    return doc


async def set_feedback_useful(database, feedback_id, useful: bool) -> dict[str, Any] | None:
    col = database[FEEDBACK_COLLECTION]
    # New feedbacks carry a unique string code; legacy docs keep an int id.
    # A numeric string may refer to a legacy int id, so match both forms and
    # keep the owner "useful" toggle working on records created before the switch.
    if isinstance(feedback_id, str) and feedback_id.isdigit():
        query = {'feedback_id': {'$in': [feedback_id, int(feedback_id)]}}
    else:
        query = {'feedback_id': feedback_id}
    await col.update_one(query, {'$set': {'useful': bool(useful)}})
    return await col.find_one(query)


async def mark_all_reviewed(database) -> int:
    col = database[FEEDBACK_COLLECTION]
    res = await col.update_many(
        {'reviewed': {'$ne': True}},
        {'$set': {'reviewed': True, 'reviewed_at': _now_utc()}},
    )
    return int(getattr(res, 'modified_count', 0))


async def get_overview_counts(database) -> dict[str, int]:
    col = database[FEEDBACK_COLLECTION]
    total = await col.count_documents({})
    unread = await col.count_documents({'reviewed': {'$ne': True}})
    useful = await col.count_documents({'useful': True})
    docs = await col.find({}, {'user_id': 1}).to_list(length=5000)
    testers = len({d.get('user_id') for d in docs if d.get('user_id') is not None})
    return {
        'total': total,
        'unread': unread,
        'useful': useful,
        'testers': testers,
    }


async def list_feedback(
    database,
    *,
    only_unread: bool = False,
    limit: int = 30,
    skip: int = 0,
) -> list[dict[str, Any]]:
    col = database[FEEDBACK_COLLECTION]
    query: dict[str, Any] = {'reviewed': {'$ne': True}} if only_unread else {}
    cursor = col.find(query).sort('created_at', -1)
    if skip > 0:
        cursor = cursor.skip(skip)
    return await cursor.limit(limit).to_list(length=limit)


async def get_tester_stats(database, limit: int = 25) -> list[dict[str, Any]]:
    """Aggregate per-user counts by category and usefulness for tester rewards."""
    col = database[FEEDBACK_COLLECTION]
    docs = await col.find({}).sort('created_at', 1).to_list(length=5000)
    by_user: dict[int, dict[str, Any]] = {}
    for d in docs:
        uid = d.get('user_id')
        if uid is None:
            continue
        entry = by_user.get(uid)
        if entry is None:
            entry = {
                'user_id': uid,
                'username': d.get('username') or '',
                'display_name': d.get('display_name') or f'ID {uid}',
                'total': 0,
                'useful': 0,
                'bugs': 0,
                'ideas': 0,
                'reviews': 0,
                'other': 0,
                'last_at': d.get('created_at'),
            }
            by_user[uid] = entry
        if d.get('username'):
            entry['username'] = d['username']
        if d.get('display_name'):
            entry['display_name'] = d['display_name']
        entry['total'] += 1
        if d.get('useful'):
            entry['useful'] += 1
        cat = d.get('category', 'other')
        if cat == 'bug':
            entry['bugs'] += 1
        elif cat == 'idea':
            entry['ideas'] += 1
        elif cat == 'review':
            entry['reviews'] += 1
        else:
            entry['other'] += 1
        if d.get('created_at'):
            entry['last_at'] = d['created_at']

    ranked = sorted(
        by_user.values(),
        key=lambda e: (-e['useful'], -e['bugs'], -e['total'], e['user_id']),
    )
    return ranked[:limit]


async def should_show_nudge(
    database,
    user_id: int,
    *,
    admin_id: int | None = None,
    now: datetime | None = None,
) -> bool:
    """Increment visit counter and return True only when an unobtrusive nudge is due."""
    if admin_id is not None and int(user_id) == int(admin_id):
        return False

    ts = now or _now_utc()
    col = database[PROMPTS_COLLECTION]
    doc = await col.find_one({'user_id': int(user_id)}) or {}
    if doc.get('dismissed'):
        return False

    visits = int(doc.get('visits', 0)) + 1
    await col.update_one(
        {'user_id': int(user_id)},
        {'$set': {'visits': visits}},
        upsert=True,
    )
    if visits < NUDGE_MIN_VISITS:
        return False

    cooldown = timedelta(days=NUDGE_COOLDOWN_DAYS)
    for field in ('last_prompt_at', 'last_feedback_at'):
        prev = doc.get(field)
        if isinstance(prev, datetime):
            if prev.tzinfo is None:
                prev = prev.replace(tzinfo=timezone.utc)
            if ts - prev < cooldown:
                return False

    await col.update_one(
        {'user_id': int(user_id)},
        {'$set': {'last_prompt_at': ts}},
        upsert=True,
    )
    return True


async def dismiss_nudge(database, user_id: int) -> None:
    await database[PROMPTS_COLLECTION].update_one(
        {'user_id': int(user_id)},
        {'$set': {'dismissed': True, 'dismissed_at': _now_utc()}},
        upsert=True,
    )


def format_user_label(entry: dict[str, Any]) -> str:
    name = entry.get('display_name') or f"ID {entry.get('user_id')}"
    uname = entry.get('username')
    uid = entry.get('user_id')
    if uname:
        return f'{name} (@{uname}, ID {uid})'
    return f'{name} (ID {uid})'


def format_digest_text(
    items: list[dict[str, Any]],
    testers: list[dict[str, Any]],
    *,
    title: str,
) -> str:
    """Format a clean, copy-paste-ready digest for forwarding or pasting into chat."""
    if not items:
        return f'{title}\n\nПока нет записей.'

    grouped: dict[str, list[dict[str, Any]]] = {k: [] for k in CATEGORY_ORDER}
    for item in items:
        cat = item.get('category') if item.get('category') in CATEGORIES else 'other'
        grouped[cat].append(item)

    lines = [
        f'📋 {title}',
        f'Всего в сводке: {len(items)}',
    ]

    for cat in CATEGORY_ORDER:
        bucket = grouped[cat]
        if not bucket:
            continue
        emoji, label = CATEGORIES[cat]
        lines.append('')
        lines.append(f'{emoji} {label} ({len(bucket)}):')
        for item in bucket:
            fid = item.get('feedback_id', '?')
            star = ' ⭐' if item.get('useful') else ''
            dt = item.get('created_at')
            date_str = dt.strftime('%d.%m') if isinstance(dt, datetime) else ''
            who = format_user_label(item)
            body = str(item.get('text', '')).strip()
            lines.append(f'• #{fid}{star} [{date_str}] {who}: {body}')

    if testers:
        lines.append('')
        lines.append('🏆 Статистика тестеров:')
        for idx, t in enumerate(testers[:10], 1):
            parts = []
            if t['bugs']:
                parts.append(f"🐛{t['bugs']}")
            if t['ideas']:
                parts.append(f"💡{t['ideas']}")
            if t['reviews']:
                parts.append(f"⭐{t['reviews']}")
            if t['other']:
                parts.append(f"💬{t['other']}")
            breakdown = ' '.join(parts)
            useful_part = f" · полезных: {t['useful']}" if t['useful'] else ''
            lines.append(f"{idx}. {format_user_label(t)} — {t['total']} ({breakdown}){useful_part}")

    text = '\n'.join(lines)
    if len(text) > 3950:
        text = text[:3940].rstrip() + '\n… (обрезано по лимиту Telegram)'
    return text


def format_testers_text(testers: list[dict[str, Any]]) -> str:
    if not testers:
        return '🏆 Статистика тестеров\n\nПока никто не оставлял отзывов.'
    lines = [
        '🏆 Статистика тестеров (для награждения)',
        'Сортировка: полезные → баги → всего отзывов',
        '',
    ]
    for idx, t in enumerate(testers, 1):
        parts = []
        if t['bugs']:
            parts.append(f"🐛 {t['bugs']}")
        if t['ideas']:
            parts.append(f"💡 {t['ideas']}")
        if t['reviews']:
            parts.append(f"⭐ {t['reviews']}")
        if t['other']:
            parts.append(f"💬 {t['other']}")
        breakdown = ' · '.join(parts)
        lines.append(
            f"{idx}. {format_user_label(t)}\n"
            f"   Всего: {t['total']} ({breakdown}) · Полезных: {t['useful']}"
        )
    text = '\n'.join(lines)
    if len(text) > 3950:
        text = text[:3940].rstrip() + '\n…'
    return text
