"""Public Open Beta entry points for RAID: Магия стали (/raid, /raid_top, /start raid)."""
import asyncio
from functools import lru_cache
from html import escape as html_escape
import json
import logging
import os
from pathlib import Path
import re
import time
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import aiohttp
from aiogram import F, Router
from aiogram.exceptions import TelegramBadRequest
from aiogram.filters import Command
from aiogram.types import BufferedInputFile, CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup, Message, WebAppInfo

from database import db
from raid_api import (
    APK_NONCE_RE,
    CATEGORY_FULL_LABELS,
    CATEGORY_META,
    CLASS_LABELS,
    approve_apk_auth_nonce,
    deny_apk_auth_nonce,
    fetch_leaderboard_data,
    get_apk_auth_nonce,
)

logger = logging.getLogger(__name__)
router = Router()

DEFAULT_RAID_PUBLIC_URL = 'https://boozygrimm.github.io/Expertbot/lunapark-raid-magitech.html'
RAID_MANIFEST_PATH = Path(__file__).resolve().parent.parent / 'raid-manifest.json'
RAID_BUNDLE_PATH = Path(__file__).resolve().parent.parent / 'lunapark-raid-magitech.html'
RAID_BUILD_RE = re.compile(r'id="updates-build">Сборка\s+([0-9a-f]{8,16})<')
RAID_TOP_CB_PREFIX = 'raid_top:'
RAID_LAUNCH_CB = 'raid_launch'
RAID_LANG_CB_PREFIX = 'raid_lang:'
RAID_APK_OK_CB_PREFIX = 'raid_apk_ok:'
RAID_APK_NO_CB_PREFIX = 'raid_apk_no:'
RAID_APK_DOWNLOAD_CB = 'raid_apk_dl'
RAID_CLOSE_CB = 'raid_close'
RAID_APK_START_RE = re.compile(r'(?i)^/start(?:@[a-z0-9_]+)?\s+raid_apk_([A-Za-z0-9_-]{16,64})\s*$')
DEFAULT_RAID_GITHUB_REPO = 'boozygrimm/Expertbot'
APK_RELEASE_CACHE_TTL_SEC = 900.0
MAX_APK_DOWNLOAD_BYTES = 45 * 1024 * 1024
MEDALS = {1: '🥇', 2: '🥈', 3: '🥉'}

_APK_RELEASE_CACHE: dict[str, object] = {'fetched_at': 0.0, 'info': None}
_APK_UPLOAD_LOCK = asyncio.Lock()

SUPPORTED_RAID_LANGS: tuple[tuple[str, str], ...] = (
    ('ru', '🇷🇺 Русский'),
    ('en', '🇬🇧 English'),
)
VALID_RAID_LANGS = frozenset(code for code, _ in SUPPORTED_RAID_LANGS)

CATEGORY_META_EN = (
    (0, 'Easy', 'No Looking Back · Easy'),
    (1, 'Normal', 'No Looking Back · Normal'),
    (2, 'Hard', 'No Looking Back · Hard'),
    (3, 'Nightmare', 'No Looking Back · Nightmare'),
    (4, 'Sprint', 'Sprint (5 min)'),
    (5, 'Pretzel', 'Pretzel'),
)
CATEGORY_FULL_LABELS_EN = {cid: full for cid, _, full in CATEGORY_META_EN}
# Mech names from LOCALE_EN.CLASSES; pilot selection is independent.
CLASS_LABELS_EN = {
    'adventurer': 'Adventurer',
    'barbarian': 'Barbarian',
    'mage': 'Mage',
    'ranger': 'Ranger',
    'rogue': 'Rogue',
    'paladin': 'Paladin',
    'priest': 'Priest',
    'raider': 'Raider',
    'warrior': 'Warrior',
    'assassin': 'Assassin',
}


def normalize_raid_lang(raw: str | None) -> str | None:
    """Normalize a RAID language code to a supported code ('ru', 'en') or None."""
    if not raw:
        return None
    code = str(raw).strip().lower()[:2]
    return code if code in VALID_RAID_LANGS else None


async def get_user_raid_lang(user_id: int | None) -> str | None:
    """Return the user's saved RAID launch language ('ru'/'en'), or None if unset."""
    if not user_id:
        return None
    settings_col = getattr(db, 'settings', None)
    if settings_col is None:
        return None
    uid = int(user_id)
    try:
        doc = await asyncio.wait_for(
            settings_col.find_one({'setting': 'raid_lang', 'chat_id': uid}),
            timeout=1.5,
        )
        if not isinstance(doc, dict):
            doc = await asyncio.wait_for(
                settings_col.find_one({'setting': 'raid_lang', 'user_id': uid}),
                timeout=1.5,
            )
    except Exception as exc:
        logger.debug('Не удалось прочитать язык RAID из БД: %s', type(exc).__name__)
        return None
    return normalize_raid_lang(doc.get('value') if isinstance(doc, dict) else None)


async def set_user_raid_lang(user_id: int | None, lang: str) -> str:
    """Persist the user's RAID launch language preference ('ru'/'en')."""
    norm = normalize_raid_lang(lang) or 'ru'
    if not user_id:
        return norm
    settings_col = getattr(db, 'settings', None)
    if settings_col is None:
        return norm
    uid = int(user_id)
    try:
        await asyncio.wait_for(
            settings_col.update_one(
                {'setting': 'raid_lang', 'chat_id': uid},
                {'$set': {'user_id': uid, 'value': norm}},
                upsert=True,
            ),
            timeout=1.5,
        )
    except Exception as exc:
        logger.debug('Не удалось сохранить язык RAID в БД: %s', type(exc).__name__)
    return norm


@lru_cache(maxsize=1)
def raid_current_build_id() -> str:
    """Read the current Mini App build hash once from raid-manifest.json (fallback: built HTML)."""
    try:
        manifest = json.loads(RAID_MANIFEST_PATH.read_text(encoding='utf-8'))
        build_id = str(manifest.get('build_id') or '').strip()
        if re.fullmatch(r'[0-9a-f]{8,16}', build_id):
            return build_id
    except (OSError, ValueError, TypeError):
        pass
    try:
        text = RAID_BUNDLE_PATH.read_text(encoding='utf-8', errors='ignore')
    except OSError:
        return ''
    match = RAID_BUILD_RE.search(text)
    return match.group(1) if match else ''


def raid_public_launch_url(lang: str | None = None) -> str:
    """Build the Mini App launch URL for Open Beta players."""
    raw = (
        os.getenv('RAID_PUBLIC_URL')
        or DEFAULT_RAID_PUBLIC_URL
    ).strip()
    if not raw:
        raw = DEFAULT_RAID_PUBLIC_URL
    parts = urlsplit(raw)
    query = dict(parse_qsl(parts.query, keep_blank_values=True))
    query['telegram'] = '1'
    if 'v' not in query:
        build_id = raid_current_build_id()
        if build_id:
            query['v'] = build_id
    norm_lang = normalize_raid_lang(lang)
    if norm_lang:
        query['lang'] = norm_lang
    api_override = (os.getenv('RAID_API_URL') or '').strip().rstrip('/')
    if api_override:
        query['api'] = api_override
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))


def raid_github_repo() -> str:
    raw = (os.getenv('RAID_GITHUB_REPO') or DEFAULT_RAID_GITHUB_REPO).strip().strip('/')
    return raw if '/' in raw else DEFAULT_RAID_GITHUB_REPO


def raid_apk_releases_url() -> str:
    override = (os.getenv('RAID_APK_RELEASES_URL') or '').strip()
    if override:
        return override
    return f'https://github.com/{raid_github_repo()}/releases/latest'


def _pick_direct_apk_asset(assets: list) -> dict | None:
    """Pick the direct-release APK asset (fallback: any release APK, then any APK)."""
    if not isinstance(assets, list):
        return None
    valid: list[dict] = []
    for item in assets:
        if not isinstance(item, dict):
            continue
        name = str(item.get('name') or '').strip()
        url = str(item.get('browser_download_url') or '').strip()
        if not name.lower().endswith('.apk') or not url.startswith('https://'):
            continue
        valid.append(item)
    if not valid:
        return None
    for item in valid:
        if item['name'].lower().endswith('-direct-release.apk'):
            return item
    for item in valid:
        low = item['name'].lower()
        if 'direct' in low and 'debug' not in low:
            return item
    for item in valid:
        if 'debug' not in item['name'].lower():
            return item
    return valid[0]


async def _fetch_apk_info_via_redirect(repo: str) -> dict | None:
    """Resolve latest APK release via github.com/releases/latest 302 redirect (no API rate limit)."""
    latest_url = f'https://github.com/{repo}/releases/latest'
    headers = {'User-Agent': 'Expertbot-RAID-Launcher'}
    try:
        timeout = aiohttp.ClientTimeout(total=10)
        async with aiohttp.ClientSession(timeout=timeout, headers=headers) as session:
            async with session.get(latest_url, allow_redirects=False) as resp:
                loc = str(resp.headers.get('Location') or '').strip()
            if not loc or '/releases/tag/' not in loc:
                logger.warning('GitHub releases/latest redirect missing Location (HTTP %s)', resp.status)
                return None
            tag = loc.rsplit('/releases/tag/', 1)[-1].split('?', 1)[0].strip('/')
            if not tag:
                return None
            version = re.sub(r'^(?:apk-)?v', '', tag, flags=re.IGNORECASE) or tag
            filename = f'raid-{version}-direct-release.apk'
            download_url = f'https://github.com/{repo}/releases/download/{tag}/{filename}'
            release_url = f'https://github.com/{repo}/releases/tag/{tag}'
            size = 0
            try:
                async with session.get(
                    download_url,
                    headers={'Range': 'bytes=0-0'},
                    allow_redirects=True,
                ) as probe_resp:
                    if probe_resp.status == 404:
                        logger.warning('Expected APK asset not found at %s (HTTP 404)', download_url)
                        return None
                    if probe_resp.status == 206:
                        content_range = str(probe_resp.headers.get('Content-Range') or '')
                        if '/' in content_range:
                            total_str = content_range.rsplit('/', 1)[-1].strip()
                            if total_str.isdigit():
                                parsed_size = int(total_str)
                                if parsed_size >= 65536:
                                    size = parsed_size
                    elif probe_resp.status == 200:
                        parsed_size = int(probe_resp.headers.get('Content-Length') or 0)
                        if parsed_size >= 65536:
                            size = parsed_size
            except Exception as head_exc:
                logger.debug('Range probe for APK asset skipped: %s', type(head_exc).__name__)
            return {
                'tag': tag,
                'version': version,
                'filename': filename,
                'download_url': download_url,
                'release_url': release_url,
                'size': size,
            }
    except Exception as exc:
        logger.warning('Не удалось определить релиз APK по редиректу GitHub: %s: %s', type(exc).__name__, exc)
        return None


async def _fetch_apk_info_via_api(repo: str) -> dict | None:
    """Fallback metadata lookup via GitHub REST API (subject to anonymous IP rate limit)."""
    api_url = f'https://api.github.com/repos/{repo}/releases/latest'
    headers = {
        'Accept': 'application/vnd.github+json',
        'User-Agent': 'Expertbot-RAID-Launcher',
    }
    try:
        timeout = aiohttp.ClientTimeout(total=10)
        async with aiohttp.ClientSession(timeout=timeout, headers=headers) as session:
            async with session.get(api_url) as resp:
                if resp.status != 200:
                    logger.warning('GitHub latest release API HTTP %s (%s)', resp.status, api_url)
                    return None
                data = await resp.json()
    except Exception as exc:
        logger.warning('Не удалось получить последний релиз APK с GitHub API: %s: %s', type(exc).__name__, exc)
        return None

    asset = _pick_direct_apk_asset(data.get('assets') if isinstance(data, dict) else [])
    if not asset:
        return None

    tag = str(data.get('tag_name') or '').strip()
    version = re.sub(r'^(?:apk-)?v', '', tag, flags=re.IGNORECASE) or tag or 'latest'
    return {
        'tag': tag or asset['name'],
        'version': version,
        'filename': str(asset.get('name') or 'raid-android.apk').strip(),
        'download_url': str(asset.get('browser_download_url') or '').strip(),
        'release_url': str(data.get('html_url') or raid_apk_releases_url()).strip(),
        'size': int(asset.get('size') or 0),
    }


async def fetch_latest_android_apk_info(*, force: bool = False) -> dict | None:
    """Fetch latest Android APK release metadata from GitHub Releases (15-min cache)."""
    now = time.monotonic()
    cached = _APK_RELEASE_CACHE.get('info')
    fetched_at = float(_APK_RELEASE_CACHE.get('fetched_at') or 0.0)
    if not force and isinstance(cached, dict) and (now - fetched_at) < APK_RELEASE_CACHE_TTL_SEC:
        return dict(cached)

    repo = raid_github_repo()
    info = await _fetch_apk_info_via_redirect(repo)
    if not info:
        info = await _fetch_apk_info_via_api(repo)
    if not info:
        return dict(cached) if isinstance(cached, dict) else None

    _APK_RELEASE_CACHE['fetched_at'] = now
    _APK_RELEASE_CACHE['info'] = info
    return dict(info)


async def download_apk_bytes(download_url: str) -> bytes | None:
    """Download APK bytes from GitHub Releases within Telegram's upload limit."""
    if not download_url or not download_url.startswith('https://'):
        return None
    headers = {'User-Agent': 'Expertbot-RAID-Launcher'}
    try:
        timeout = aiohttp.ClientTimeout(total=90, sock_read=30)
        async with aiohttp.ClientSession(timeout=timeout, headers=headers) as session:
            async with session.get(download_url, allow_redirects=True) as resp:
                if resp.status != 200:
                    logger.warning('APK download HTTP %s (%s)', resp.status, download_url)
                    return None
                content_len = int(resp.headers.get('Content-Length') or 0)
                if content_len > MAX_APK_DOWNLOAD_BYTES:
                    logger.warning('APK превышает лимит Telegram: %s байт', content_len)
                    return None
                buf = bytearray()
                async for chunk in resp.content.iter_chunked(64 * 1024):
                    buf.extend(chunk)
                    if len(buf) > MAX_APK_DOWNLOAD_BYTES:
                        logger.warning('APK превысил лимит при скачивании (> %s байт)', MAX_APK_DOWNLOAD_BYTES)
                        return None
                return bytes(buf) if buf else None
    except Exception as exc:
        logger.warning('Не удалось скачать APK: %s: %s', type(exc).__name__, exc)
        return None


async def _get_cached_apk_entry(tag: str) -> dict | None:
    if not tag:
        return None
    settings_col = getattr(db, 'settings', None)
    if settings_col is None:
        return None
    try:
        doc = await asyncio.wait_for(
            settings_col.find_one({'setting': f'raid_apk_file_id:{tag}', 'chat_id': 0}),
            timeout=1.5,
        )
        if not isinstance(doc, dict):
            doc = await asyncio.wait_for(
                settings_col.find_one({'setting': 'raid_apk_file_id', 'tag': tag}),
                timeout=1.5,
            )
    except Exception as exc:
        logger.debug('Не удалось прочитать кэш APK file_id: %s', type(exc).__name__)
        return None
    if not isinstance(doc, dict):
        return None
    val = doc.get('file_id')
    if not isinstance(val, str) or not val.strip():
        return None
    return {'file_id': val.strip(), 'size': int(doc.get('size') or 0)}


async def _set_cached_apk_file_id(tag: str, file_id: str, filename: str, size: int = 0) -> None:
    if not tag or not file_id:
        return
    settings_col = getattr(db, 'settings', None)
    if settings_col is None:
        return
    try:
        await asyncio.wait_for(
            settings_col.update_one(
                {'setting': f'raid_apk_file_id:{tag}', 'chat_id': 0},
                {'$set': {'tag': tag, 'file_id': file_id, 'filename': filename, 'size': int(size or 0)}},
                upsert=True,
            ),
            timeout=1.5,
        )
    except Exception as exc:
        logger.debug('Не удалось сохранить кэш APK file_id: %s', type(exc).__name__)


def _apk_document_caption(info: dict, lang: str = 'ru') -> str:
    ver = html_escape(str(info.get('version') or 'latest'))
    size_bytes = int(info.get('size') or 0)
    size_str = f' · {size_bytes / (1024 * 1024):.1f} MB' if size_bytes > 0 else ''
    if lang == 'en':
        return (
            f'📱 <b>RAID: Magic of Steel — Android v{ver}</b>{size_str}\n\n'
            '<b>Why try the Android app:</b>\n'
            '• smoother full-screen performance on Android;\n'
            '• automatic Web-OTA &amp; APK updates without reinstalling;\n'
            '• shared cloud saves and leaderboard with Telegram.\n\n'
            '<b>How to install:</b>\n'
            '1) Tap the APK file above and allow installs from Telegram.\n'
            '2) In the Garage, tap <b>«Sign in with Telegram»</b> to sync your saves.'
        )
    size_ru = f' · {size_bytes / (1024 * 1024):.1f} МБ' if size_bytes > 0 else ''
    return (
        f'📱 <b>RAID: Магия стали — Android v{ver}</b>{size_ru}\n\n'
        '<b>Плюсы отдельного приложения:</b>\n'
        '• работает плавнее на телефоне и на весь экран;\n'
        '• само подтягивает обновления игры (Web-OTA и APK);\n'
        '• общие облачные сейвы и Топ с Telegram.\n\n'
        '<b>Установка за 2 шага:</b>\n'
        '1) Нажми на файл выше и разреши установку из Telegram.\n'
        '2) В Гараже нажми <b>«Войти через Telegram»</b>, чтобы подтянуть сейвы и рекорды.'
    )


def _close_button(lang: str = 'ru') -> InlineKeyboardButton:
    return InlineKeyboardButton(
        text='❌ Close' if lang == 'en' else '❌ Закрыть',
        callback_data=RAID_CLOSE_CB,
    )


def _apk_release_keyboard(release_url: str, lang: str = 'ru', *, show_close: bool = True) -> InlineKeyboardMarkup:
    label = '🌐 GitHub Release Page' if lang == 'en' else '🌐 Страница релиза на GitHub'
    rows = [[InlineKeyboardButton(text=label, url=release_url or raid_apk_releases_url())]]
    if show_close:
        rows.append([_close_button(lang)])
    return InlineKeyboardMarkup(inline_keyboard=rows)


def _apk_fallback_text(lang: str = 'ru') -> str:
    if lang == 'en':
        return (
            '📱 <b>RAID: Magic of Steel — Android APK</b>\n\n'
            'Could not send the APK file directly right now. '
            'You can download the latest <code>direct-release.apk</code> from GitHub Releases below:\n'
            '• smoother full-screen play on Android;\n'
            '• automatic Web-OTA updates &amp; shared Telegram cloud saves.'
        )
    return (
        '📱 <b>RAID: Магия стали — Android APK</b>\n\n'
        'Не получилось прислать APK прямо в чат, но свежую сборку '
        '(<code>direct-release.apk</code>) можно скачать со страницы релизов на GitHub:\n'
        '• плавнее на телефоне и на весь экран;\n'
        '• автообновления (Web-OTA) и общие облачные сейвы с Telegram.'
    )


def _private_launch_text(lang: str = 'ru') -> str:
    if lang == 'en':
        return (
            '⚔️ <b>RAID: Magic of Steel</b> <i>(open beta)</i>\n\n'
            'Tactical puzzle roguelike: 10 mechs, 42 skills, 77 achievements, '
            'and a global leaderboard.\n'
            'The game is currently in open beta — all your progress, unlocked mechs, '
            'achievements, and high scores are saved automatically in the cloud.\n\n'
            '📱 <b>Android app (APK) also available:</b>\n'
            '• smoother full-screen performance on Android;\n'
            '• standalone app with automatic Web-OTA updates;\n'
            '• shared cloud saves &amp; leaderboard with Telegram.\n\n'
            'Play right here or download the APK below 👇'
        )
    return (
        '⚔️ <b>RAID: Магия стали</b> <i>(открытая бета)</i>\n\n'
        'Тактический рогалик-головоломка: 10 мехов, 42 модуля, 77 достижений '
        'и общий рейтинг игроков.\n'
        'Игра сейчас в открытой бете — весь твой прогресс, открытые мехи, '
        'достижения и рекорды автоматически сохраняются в облаке.\n\n'
        '📱 <b>Также есть Android-приложение (APK):</b>\n'
        '• плавнее и отзывчивее на телефоне, на весь экран;\n'
        '• работает отдельно и само обновляется (Web-OTA);\n'
        '• общие облачные сейвы и Топ с Telegram.\n\n'
        'Играй прямо здесь или скачай APK по кнопке ниже 👇'
    )


def _private_launch_keyboard(url: str, lang: str = 'ru') -> InlineKeyboardMarkup:
    play_label = '⚔️ Play RAID: Magic of Steel' if lang == 'en' else '⚔️ Играть в RAID: Магия стали'
    apk_label = '📱 Download Android APK' if lang == 'en' else '📱 Скачать Android APK'
    top_label = '🏆 Global Leaderboard' if lang == 'en' else '🏆 Общий топ игроков'
    lang_row = [
        InlineKeyboardButton(
            text=f'• {label} •' if code == lang else label,
            callback_data=f'{RAID_LANG_CB_PREFIX}{code}',
        )
        for code, label in SUPPORTED_RAID_LANGS
    ]
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text=play_label, web_app=WebAppInfo(url=url))],
        [InlineKeyboardButton(text=apk_label, callback_data=RAID_APK_DOWNLOAD_CB)],
        [InlineKeyboardButton(text=top_label, callback_data=f'{RAID_TOP_CB_PREFIX}L1')],
        lang_row,
        [_close_button(lang)],
    ])


def _group_launch_keyboard(bot_username: str | None) -> InlineKeyboardMarkup:
    rows: list[list[InlineKeyboardButton]] = []
    if bot_username:
        rows.append([
            InlineKeyboardButton(
                text='⚔️ Открыть RAID в личке бота',
                url=f'https://t.me/{bot_username}?start=raid',
            )
        ])
    rows.append([
        InlineKeyboardButton(text='📱 Скачать Android APK', callback_data=RAID_APK_DOWNLOAD_CB),
        InlineKeyboardButton(text='🏆 Общий топ', callback_data=f'{RAID_TOP_CB_PREFIX}G1'),
    ])
    return InlineKeyboardMarkup(inline_keyboard=rows)


def _leaderboard_keyboard(
    active_category: int,
    lang: str = 'ru',
    *,
    show_back: bool = False,
    show_close: bool = True,
) -> InlineKeyboardMarkup:
    meta = CATEGORY_META_EN if lang == 'en' else CATEGORY_META
    cat_prefix = f'{RAID_TOP_CB_PREFIX}L' if show_back else RAID_TOP_CB_PREFIX
    row1 = []
    row2 = []
    for cid, short_label, _ in meta:
        label = f'• {short_label} •' if cid == active_category else short_label
        btn = InlineKeyboardButton(text=label, callback_data=f'{cat_prefix}{cid}')
        if cid < 3:
            row1.append(btn)
        else:
            row2.append(btn)
    rows = [row1, row2]
    bottom_row: list[InlineKeyboardButton] = []
    if show_back:
        back_label = '⬅️ Back to game' if lang == 'en' else '⬅️ К запуску'
        bottom_row.append(InlineKeyboardButton(text=back_label, callback_data=RAID_LAUNCH_CB))
    if show_close:
        bottom_row.append(_close_button(lang))
    if bottom_row:
        rows.append(bottom_row)
    return InlineKeyboardMarkup(inline_keyboard=rows)


def _leaderboard_mech_label(class_id: object, *, is_en: bool) -> str:
    """Name the saved mech without guessing a missing ID or the run's pilot."""
    class_map = CLASS_LABELS_EN if is_en else CLASS_LABELS
    name = class_map.get(class_id) if isinstance(class_id, str) else None
    if not name:
        return 'unknown mech' if is_en else 'мех неизвестен'
    escaped = html_escape(name)
    return f'mech {escaped}' if is_en else f'мех «{escaped}»'


def format_leaderboard_html(board: dict, lang: str = 'ru') -> str:
    """Format global leaderboard payload into a compact Telegram HTML message."""
    is_en = lang == 'en'
    cat = board.get('category', 1)
    title_map = CATEGORY_FULL_LABELS_EN if is_en else CATEGORY_FULL_LABELS
    title = title_map.get(cat, 'No Looking Back · Normal' if is_en else 'Классика · Норма')
    entries = board.get('entries') or []
    total = int(board.get('total_players') or 0)
    me = board.get('me')

    if is_en:
        lines = ['🏆 <b>RAID: Magic of Steel — Global Leaderboard</b>', f'📌 Category: <b>{html_escape(title)}</b>']
        if not entries:
            lines.append('')
            lines.append('No scores in this category yet. Be the first — launch /raid!')
            return '\n'.join(lines)
        lines.append(f'👥 Ranked players: <b>{total}</b>')
    else:
        lines = ['🏆 <b>RAID: Магия стали — Общий топ</b>', f'📌 Категория: <b>{html_escape(title)}</b>']
        if not entries:
            lines.append('')
            lines.append('В этой категории пока нет рекордов. Будь первым — запускай /raid!')
            return '\n'.join(lines)
        lines.append(f'👥 Игроков в рейтинге: <b>{total}</b>')
    lines.append('')

    for entry in entries:
        rank = int(entry.get('rank') or 0)
        medal = MEDALS.get(rank, f'{rank}.')
        default_name = 'Pilot' if is_en else 'Пилот'
        name = html_escape(str(entry.get('display_name') or default_name))
        raw_score = int(entry.get('score') or 0)
        score = f'{raw_score:,}' if is_en else f'{raw_score:,}'.replace(',', ' ')
        mech = _leaderboard_mech_label(entry.get('class_id'), is_en=is_en)
        turn = int(entry.get('turn') or 1)
        win_mark = ' 👑' if entry.get('won') else ''
        if is_en:
            you_mark = ' <b>(you)</b>' if entry.get('is_me') else ''
            lines.append(f'{medal} <b>{name}</b>{you_mark} — <b>{score}</b> pts · {mech}, turn {turn}{win_mark}')
        else:
            you_mark = ' <b>(ты)</b>' if entry.get('is_me') else ''
            lines.append(f'{medal} <b>{name}</b>{you_mark} — <b>{score}</b> очк. · {mech}, ход {turn}{win_mark}')

    if me and all(int(e.get('tg_id') or 0) != int(me.get('tg_id') or -1) for e in entries):
        raw_my = int(me.get('score') or 0)
        my_score = f'{raw_my:,}' if is_en else f'{raw_my:,}'.replace(',', ' ')
        my_mech = _leaderboard_mech_label(me.get('class_id'), is_en=is_en)
        lines.append('')
        if is_en:
            lines.append(f"📍 Your rank: <b>#{me['rank']}</b> of {total} — <b>{my_score}</b> pts ({my_mech})")
        else:
            lines.append(f"📍 Твоё место: <b>#{me['rank']}</b> из {total} — <b>{my_score}</b> очк. ({my_mech})")

    return '\n'.join(lines)


async def replace_private_card_message(
    bot,
    chat_id: int | None,
    setting_key: str,
    new_message_id: int | None,
    *,
    db_inst=None,
) -> None:
    """Remember the latest private card message_id and delete the previous one."""
    if not chat_id or not isinstance(new_message_id, int) or new_message_id <= 0:
        return
    target_db = db if db_inst is None else db_inst
    settings_col = getattr(target_db, 'settings', None)
    if settings_col is None:
        return
    prev_id = None
    try:
        doc = await asyncio.wait_for(
            settings_col.find_one({'setting': setting_key, 'chat_id': int(chat_id)}),
            timeout=1.5,
        )
        raw_prev = doc.get('value') if isinstance(doc, dict) else None
        if isinstance(raw_prev, int) and raw_prev > 0:
            prev_id = raw_prev
    except Exception as exc:
        logger.debug('Не удалось прочитать предыдущий %s: %s', setting_key, type(exc).__name__)
    try:
        await asyncio.wait_for(
            settings_col.update_one(
                {'setting': setting_key, 'chat_id': int(chat_id)},
                {'$set': {'value': new_message_id}},
                upsert=True,
            ),
            timeout=1.5,
        )
    except Exception as exc:
        logger.debug('Не удалось сохранить %s: %s', setting_key, type(exc).__name__)
    if prev_id and prev_id != new_message_id and bot is not None:
        try:
            await bot.delete_message(chat_id=int(chat_id), message_id=prev_id)
        except Exception:
            pass


async def _send_raid_launcher(message: Message) -> None:
    chat_type = getattr(message.chat, 'type', None)
    if chat_type == 'private':
        user_id = message.from_user.id if getattr(message, 'from_user', None) else None
        saved_lang = await get_user_raid_lang(user_id)
        display_lang = saved_lang or 'ru'
        sent = await message.answer(
            _private_launch_text(display_lang),
            parse_mode='HTML',
            reply_markup=_private_launch_keyboard(
                raid_public_launch_url(lang=saved_lang),
                lang=display_lang,
            ),
        )
        await replace_private_card_message(
            getattr(message, 'bot', None),
            getattr(message.chat, 'id', None),
            'raid_launcher_msg_id',
            getattr(sent, 'message_id', None),
        )
        from handlers.feedback import maybe_send_feedback_nudge
        await maybe_send_feedback_nudge(message)
        return

    bot_username = None
    if message.bot is not None:
        try:
            me = await message.bot.get_me()
            bot_username = getattr(me, 'username', None)
        except Exception:
            bot_username = None

    text = (
        '⚔️ <b>RAID: Магия стали</b> <i>(открытая бета)</i>\n\n'
        'Мини-приложения Telegram запускаются в личном чате с ботом. '
        'Открой рейд по кнопке ниже — прогресс и рекорды сохраняются в облаке '
        'и попадают в общий топ.'
    )
    await message.answer(
        text,
        parse_mode='HTML',
        reply_markup=_group_launch_keyboard(bot_username),
    )


@router.message(Command('raid', ignore_case=True))
async def cmd_raid(message: Message) -> None:
    await _send_raid_launcher(message)


def _apk_user_payload(from_user) -> dict | None:
    if from_user is None or not getattr(from_user, 'id', None):
        return None
    first = (getattr(from_user, 'first_name', None) or '').strip()
    last = (getattr(from_user, 'last_name', None) or '').strip()
    username = (getattr(from_user, 'username', None) or '').strip().lstrip('@')
    full_name = f'{first} {last}'.strip()
    display_name = (full_name or (f'@{username}' if username else f'Пилот #{from_user.id}'))[:48]
    return {
        'tg_id': int(from_user.id),
        'display_name': display_name,
        'username': username,
    }


def _apk_confirm_keyboard(nonce: str, lang: str = 'ru') -> InlineKeyboardMarkup:
    if lang == 'en':
        ok_label, no_label = '✅ Confirm login', '❌ Cancel'
    else:
        ok_label, no_label = '✅ Подтвердить вход', '❌ Отменить'
    return InlineKeyboardMarkup(
        inline_keyboard=[[
            InlineKeyboardButton(text=ok_label, callback_data=f'{RAID_APK_OK_CB_PREFIX}{nonce}'),
            InlineKeyboardButton(text=no_label, callback_data=f'{RAID_APK_NO_CB_PREFIX}{nonce}'),
        ]]
    )


@router.message(
    Command('start', ignore_case=True),
    F.text.regexp(RAID_APK_START_RE),
)
async def cmd_start_raid_apk_deeplink(message: Message) -> None:
    if message.chat.type != 'private':
        return
    match = RAID_APK_START_RE.match(message.text or '')
    nonce = match.group(1) if match else ''
    user_id = message.from_user.id if message.from_user else None
    lang = (await get_user_raid_lang(user_id)) or 'ru'

    doc = await get_apk_auth_nonce(db, nonce)
    if not doc or doc.get('status') != 'pending':
        text = (
            '⏳ <b>This Android login link has expired or was already used.</b>\n\n'
            'Open the <b>RAID: Magic of Steel</b> Android app and tap «Sign in with Telegram» again.'
            if lang == 'en' else
            '⏳ <b>Ссылка для входа в Android-приложение устарела или уже использована.</b>\n\n'
            'Открой приложение <b>RAID: Магия стали</b> и нажми «Войти через Telegram» ещё раз.'
        )
        await message.answer(text, parse_mode='HTML')
        return

    device = html_escape(str(doc.get('device_label') or 'Android'))
    if lang == 'en':
        text = (
            '📱 <b>Android App Login — RAID: Magic of Steel</b>\n\n'
            f'Device: <b>{device}</b>\n\n'
            'Confirm linking this device to your Telegram account? Your mechs, achievements, '
            'active runs and leaderboard records will sync automatically.\n\n'
            '<i>If you did not request this login, tap Cancel.</i>'
        )
    else:
        text = (
            '📱 <b>Вход в Android-приложение — RAID: Магия стали</b>\n\n'
            f'Устройство: <b>{device}</b>\n\n'
            'Подтвердить привязку этого устройства к твоему Telegram? Мехи, достижения, '
            'активные забеги и рекорды в общем топе начнут синхронизироваться автоматически.\n\n'
            '<i>Если это был не ты — нажми «Отменить».</i>'
        )
    await message.answer(text, parse_mode='HTML', reply_markup=_apk_confirm_keyboard(nonce, lang=lang))


@router.callback_query(F.data.startswith(RAID_APK_OK_CB_PREFIX))
async def cb_raid_apk_approve(callback: CallbackQuery) -> None:
    nonce = (callback.data or '')[len(RAID_APK_OK_CB_PREFIX):].strip()
    user_payload = _apk_user_payload(callback.from_user)
    lang = (await get_user_raid_lang(user_payload['tg_id'] if user_payload else None)) or 'ru'

    if not user_payload or not APK_NONCE_RE.match(nonce):
        await callback.answer('Invalid request' if lang == 'en' else 'Некорректный запрос', show_alert=True)
        return

    approved = await approve_apk_auth_nonce(db, nonce, user_payload)
    if not approved:
        expired_text = (
            '⏳ This login link has expired or was already handled.'
            if lang == 'en' else
            '⏳ Ссылка для входа уже устарела или была обработана.'
        )
        if callback.message is not None:
            try:
                await callback.message.edit_text(expired_text, parse_mode='HTML')
            except TelegramBadRequest:
                pass
        await callback.answer(expired_text, show_alert=False)
        return

    done_text = (
        '✅ <b>Login confirmed!</b>\n\n'
        'Return to the <b>RAID: Magic of Steel</b> app — cloud sync will connect automatically.'
        if lang == 'en' else
        '✅ <b>Вход подтверждён!</b>\n\n'
        'Вернись в приложение <b>RAID: Магия стали</b> — облачная синхронизация подключится автоматически.'
    )
    if callback.message is not None:
        try:
            await callback.message.edit_text(done_text, parse_mode='HTML')
        except TelegramBadRequest:
            pass
    await callback.answer('Confirmed!' if lang == 'en' else 'Подтверждено!', show_alert=False)


@router.callback_query(F.data.startswith(RAID_APK_NO_CB_PREFIX))
async def cb_raid_apk_deny(callback: CallbackQuery) -> None:
    nonce = (callback.data or '')[len(RAID_APK_NO_CB_PREFIX):].strip()
    tg_id = callback.from_user.id if callback.from_user else None
    lang = (await get_user_raid_lang(tg_id)) or 'ru'

    if APK_NONCE_RE.match(nonce):
        await deny_apk_auth_nonce(db, nonce, tg_id=tg_id)

    cancelled_text = (
        '❌ <b>Android login cancelled.</b>'
        if lang == 'en' else
        '❌ <b>Вход в Android-приложение отменён.</b>'
    )
    if callback.message is not None:
        try:
            await callback.message.edit_text(cancelled_text, parse_mode='HTML')
        except TelegramBadRequest:
            pass
    await callback.answer('Cancelled' if lang == 'en' else 'Отменено', show_alert=False)


@router.message(
    Command('start', ignore_case=True),
    F.text.regexp(r'(?i)^/start(?:@[a-z0-9_]+)?\s+raid\b'),
)
async def cmd_start_raid_deeplink(message: Message) -> None:
    await _send_raid_launcher(message)


@router.callback_query(F.data.startswith(RAID_LANG_CB_PREFIX))
async def cb_raid_lang(callback: CallbackQuery) -> None:
    raw_lang = (callback.data or '')[len(RAID_LANG_CB_PREFIX):]
    target = normalize_raid_lang(raw_lang)
    if not target:
        await callback.answer()
        return

    user_id = callback.from_user.id if callback.from_user else None
    saved_lang = await set_user_raid_lang(user_id, target)
    text = _private_launch_text(saved_lang)
    markup = _private_launch_keyboard(raid_public_launch_url(lang=saved_lang), lang=saved_lang)

    if callback.message is not None:
        try:
            await callback.message.edit_text(text, parse_mode='HTML', reply_markup=markup)
        except TelegramBadRequest as exc:
            if 'message is not modified' not in str(exc).lower():
                await callback.message.answer(text, parse_mode='HTML', reply_markup=markup)

    toast = 'Language: English 🇬🇧' if saved_lang == 'en' else 'Язык: Русский 🇷🇺'
    await callback.answer(toast, show_alert=False)


@router.message(Command('raid_top', ignore_case=True))
async def cmd_raid_top(message: Message) -> None:
    category = 1
    parts = (message.text or '').split(maxsplit=1)
    if len(parts) > 1:
        arg = parts[1].strip().lower()
        alias_map = {
            '0': 0, 'лёгкий': 0, 'легкий': 0, 'easy': 0,
            '1': 1, 'норма': 1, 'normal': 1,
            '2': 2, 'сложный': 2, 'hard': 2,
            '3': 3, 'кошмар': 3, 'harder': 3, 'nightmare': 3,
            '4': 4, 'спринт': 4, 'sprint': 4,
            '5': 5, 'крендель': 5, 'pretzel': 5,
        }
        category = alias_map.get(arg, 1)

    tg_id = message.from_user.id if message.from_user else None
    chat_type = getattr(getattr(message, 'chat', None), 'type', 'private')
    is_group = chat_type in ('group', 'supergroup')
    tg_id = None if is_group else (message.from_user.id if message.from_user else None)
    lang = 'ru' if is_group else ((await get_user_raid_lang(tg_id)) or 'ru')
    try:
        board = await fetch_leaderboard_data(db, category, limit=10, tg_id=tg_id)
    except Exception:
        logger.exception('Не удалось загрузить общий топ RAID для /raid_top')
        err_text = (
            'Failed to load the RAID leaderboard. Please try again later.'
            if lang == 'en' else
            'Не удалось загрузить общий топ RAID. Попробуй чуть позже.'
        )
        await message.answer(err_text)
        return

    await message.answer(
        format_leaderboard_html(board, lang=lang),
        parse_mode='HTML',
        reply_markup=_leaderboard_keyboard(category, lang=lang, show_close=not is_group),
    )


@router.callback_query(F.data == RAID_CLOSE_CB)
async def cb_raid_close(callback: CallbackQuery) -> None:
    msg = callback.message
    chat_type = getattr(getattr(msg, 'chat', None), 'type', 'private') if msg is not None else 'private'
    if chat_type in ('group', 'supergroup'):
        try:
            await callback.answer('В общем чате закрытие отключено', show_alert=False)
        except Exception:
            pass
        return
    try:
        await callback.answer()
    except Exception:
        pass
    if msg is None:
        return
    try:
        await msg.delete()
    except Exception:
        try:
            await msg.edit_reply_markup(reply_markup=None)
        except Exception:
            pass


@router.callback_query(F.data == RAID_LAUNCH_CB)
async def cb_raid_back_to_launch(callback: CallbackQuery) -> None:
    user_id = callback.from_user.id if callback.from_user else None
    saved_lang = await get_user_raid_lang(user_id)
    display_lang = saved_lang or 'ru'
    text = _private_launch_text(display_lang)
    markup = _private_launch_keyboard(raid_public_launch_url(lang=saved_lang), lang=display_lang)
    if callback.message is not None:
        try:
            await callback.message.edit_text(text, parse_mode='HTML', reply_markup=markup)
        except TelegramBadRequest as exc:
            if 'message is not modified' not in str(exc).lower():
                await callback.message.answer(text, parse_mode='HTML', reply_markup=markup)
    await callback.answer()


@router.callback_query(F.data == RAID_APK_DOWNLOAD_CB)
async def cb_raid_apk_download(callback: CallbackQuery) -> None:
    tg_id = callback.from_user.id if callback.from_user else None
    lang = (await get_user_raid_lang(tg_id)) or 'ru'
    msg = callback.message
    if msg is None:
        await callback.answer()
        return

    wait_toast = (
        'Preparing the latest Android APK…'
        if lang == 'en' else
        'Готовлю последнюю сборку Android APK…'
    )
    try:
        await callback.answer(wait_toast, show_alert=False)
    except Exception:
        pass

    chat_type = getattr(getattr(msg, 'chat', None), 'type', 'private')
    is_group = chat_type in ('group', 'supergroup')

    info = await fetch_latest_android_apk_info()
    if not info:
        await msg.answer(
            _apk_fallback_text(lang),
            parse_mode='HTML',
            reply_markup=_apk_release_keyboard(raid_apk_releases_url(), lang=lang, show_close=not is_group),
        )
        return

    markup = _apk_release_keyboard(info['release_url'], lang=lang, show_close=not is_group)

    # Fast path: send instantaneously using cached Telegram file_id for this release tag.
    cached = await _get_cached_apk_entry(info['tag'])
    cached_id = cached['file_id'] if cached else None
    if cached and cached.get('size') and not info.get('size'):
        info = {**info, 'size': cached['size']}
    if cached_id:
        try:
            await msg.answer_document(
                document=cached_id,
                caption=_apk_document_caption(info, lang=lang),
                parse_mode='HTML',
                reply_markup=markup,
            )
            return
        except Exception as exc:
            logger.warning('Кэшированный APK file_id не сработал (%s: %s), перекачиваю с GitHub', type(exc).__name__, exc)

    async with _APK_UPLOAD_LOCK:
        # Another concurrent click might have uploaded and cached the file_id already.
        fresh_cached = await _get_cached_apk_entry(info['tag'])
        fresh_cached_id = fresh_cached['file_id'] if fresh_cached else None
        if fresh_cached_id and fresh_cached_id != cached_id:
            if fresh_cached and fresh_cached.get('size') and not info.get('size'):
                info = {**info, 'size': fresh_cached['size']}
            try:
                await msg.answer_document(
                    document=fresh_cached_id,
                    caption=_apk_document_caption(info, lang=lang),
                    parse_mode='HTML',
                    reply_markup=markup,
                )
                return
            except Exception:
                pass

        bot = getattr(msg, 'bot', None) or getattr(callback, 'bot', None)
        chat_id = getattr(getattr(msg, 'chat', None), 'id', None)
        if bot is not None and chat_id is not None:
            try:
                await bot.send_chat_action(chat_id=int(chat_id), action='upload_document')
            except Exception:
                pass

        apk_bytes = await download_apk_bytes(info['download_url'])
        if not apk_bytes:
            await msg.answer(
                _apk_fallback_text(lang),
                parse_mode='HTML',
                reply_markup=markup,
            )
            return

        if not info.get('size'):
            info = {**info, 'size': len(apk_bytes)}
            _APK_RELEASE_CACHE['info'] = dict(info)

        try:
            sent = await msg.answer_document(
                document=BufferedInputFile(apk_bytes, filename=info['filename']),
                caption=_apk_document_caption(info, lang=lang),
                parse_mode='HTML',
                reply_markup=markup,
            )
        except Exception as exc:
            logger.warning('Не удалось отправить APK документом в Telegram: %s: %s', type(exc).__name__, exc)
            await msg.answer(
                _apk_fallback_text(lang),
                parse_mode='HTML',
                reply_markup=markup,
            )
            return

        doc = getattr(sent, 'document', None)
        new_file_id = getattr(doc, 'file_id', None)
        if isinstance(new_file_id, str) and new_file_id.strip():
            await _set_cached_apk_file_id(info['tag'], new_file_id.strip(), info['filename'], size=len(apk_bytes))


@router.callback_query(F.data.startswith(RAID_TOP_CB_PREFIX))
async def cb_raid_top(callback: CallbackQuery) -> None:
    raw_cat = (callback.data or '')[len(RAID_TOP_CB_PREFIX):].strip()
    from_launch = raw_cat.startswith('L')
    from_group_launch = raw_cat.startswith('G')
    if from_launch or from_group_launch:
        raw_cat = raw_cat[1:]
    try:
        category = max(0, min(5, int(raw_cat)))
    except ValueError:
        category = 1

    msg = callback.message
    chat_type = getattr(getattr(msg, 'chat', None), 'type', 'private') if msg is not None else 'private'
    is_group = chat_type in ('group', 'supergroup') or from_group_launch

    tg_id = None if is_group else (callback.from_user.id if callback.from_user else None)
    lang = 'ru' if is_group else ((await get_user_raid_lang(tg_id)) or 'ru')
    try:
        board = await fetch_leaderboard_data(db, category, limit=10, tg_id=tg_id)
    except Exception:
        logger.exception('Не удалось загрузить общий топ RAID по callback')
        err_text = (
            'Failed to refresh leaderboard. Please try again later.'
            if lang == 'en' else
            'Не удалось обновить рейтинг. Попробуй позже.'
        )
        await callback.answer(err_text, show_alert=False)
        return

    text = format_leaderboard_html(board, lang=lang)
    markup = _leaderboard_keyboard(
        category,
        lang=lang,
        show_back=(from_launch and not is_group),
        show_close=not is_group,
    )
    if msg is not None:
        if from_group_launch:
            await msg.answer(text, parse_mode='HTML', reply_markup=markup)
        else:
            try:
                await msg.edit_text(text, parse_mode='HTML', reply_markup=markup)
            except TelegramBadRequest as exc:
                if 'message is not modified' not in str(exc).lower():
                    await msg.answer(text, parse_mode='HTML', reply_markup=markup)
    await callback.answer()
