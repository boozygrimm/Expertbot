"""Public Open Beta entry points for RAID: Магия стали (/raid, /raid_top, /start raid)."""
import asyncio
from functools import lru_cache
from html import escape as html_escape
import logging
import os
from pathlib import Path
import re
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from aiogram import F, Router
from aiogram.exceptions import TelegramBadRequest
from aiogram.filters import Command
from aiogram.types import CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup, Message, WebAppInfo

from database import db
from raid_api import (
    CATEGORY_FULL_LABELS,
    CATEGORY_META,
    CLASS_LABELS,
    fetch_leaderboard_data,
)

logger = logging.getLogger(__name__)
router = Router()

DEFAULT_RAID_PUBLIC_URL = 'https://boozygrimm.github.io/Expertbot/lunapark-raid-magitech.html'
RAID_BUNDLE_PATH = Path(__file__).resolve().parent.parent / 'lunapark-raid-magitech.html'
RAID_BUILD_RE = re.compile(r'id="updates-build">Сборка\s+([0-9a-f]{8,16})<')
RAID_TOP_CB_PREFIX = 'raid_top:'
RAID_LANG_CB_PREFIX = 'raid_lang:'
MEDALS = {1: '🥇', 2: '🥈', 3: '🥉'}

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
    try:
        doc = await asyncio.wait_for(
            settings_col.find_one({'setting': 'raid_lang', 'user_id': int(user_id)}),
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
    try:
        await asyncio.wait_for(
            settings_col.update_one(
                {'setting': 'raid_lang', 'user_id': int(user_id)},
                {'$set': {'value': norm}},
                upsert=True,
            ),
            timeout=1.5,
        )
    except Exception as exc:
        logger.debug('Не удалось сохранить язык RAID в БД: %s', type(exc).__name__)
    return norm


@lru_cache(maxsize=1)
def raid_current_build_id() -> str:
    """Read the current Mini App build hash once from the built HTML (cached in RAM)."""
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


def _private_launch_text(lang: str = 'ru') -> str:
    if lang == 'en':
        return (
            '⚔️ <b>RAID: Magic of Steel</b> <i>(open beta)</i>\n\n'
            'Tactical puzzle roguelike: 10 mechs, 42 skills, 77 achievements, '
            'and a global leaderboard.\n'
            'The game is currently in open beta — all your progress, unlocked mechs, '
            'achievements, and high scores are saved automatically in the cloud.\n\n'
            'Tap the button below to enter the raid 👇'
        )
    return (
        '⚔️ <b>RAID: Магия стали</b> <i>(открытая бета)</i>\n\n'
        'Тактический рогалик-головоломка: 10 мехов, 35 модулей, 77 достижений '
        'и общий рейтинг игроков.\n'
        'Игра сейчас в открытой бете — весь твой прогресс, открытые мехи, '
        'достижения и рекорды автоматически сохраняются в облаке.\n\n'
        'Жми кнопку ниже, чтобы войти в рейд 👇'
    )


def _private_launch_keyboard(url: str, lang: str = 'ru') -> InlineKeyboardMarkup:
    play_label = '⚔️ Play RAID: Magic of Steel' if lang == 'en' else '⚔️ Играть в RAID: Магия стали'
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
        [InlineKeyboardButton(text=top_label, callback_data=f'{RAID_TOP_CB_PREFIX}1')],
        lang_row,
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
    rows.append([InlineKeyboardButton(text='🏆 Общий топ игроков', callback_data=f'{RAID_TOP_CB_PREFIX}1')])
    return InlineKeyboardMarkup(inline_keyboard=rows)


def _leaderboard_keyboard(active_category: int, lang: str = 'ru') -> InlineKeyboardMarkup:
    meta = CATEGORY_META_EN if lang == 'en' else CATEGORY_META
    row1 = []
    row2 = []
    for cid, short_label, _ in meta:
        label = f'• {short_label} •' if cid == active_category else short_label
        btn = InlineKeyboardButton(text=label, callback_data=f'{RAID_TOP_CB_PREFIX}{cid}')
        if cid < 3:
            row1.append(btn)
        else:
            row2.append(btn)
    return InlineKeyboardMarkup(inline_keyboard=[row1, row2])


def format_leaderboard_html(board: dict, lang: str = 'ru') -> str:
    """Format global leaderboard payload into a compact Telegram HTML message."""
    is_en = lang == 'en'
    cat = board.get('category', 1)
    title_map = CATEGORY_FULL_LABELS_EN if is_en else CATEGORY_FULL_LABELS
    class_map = CLASS_LABELS_EN if is_en else CLASS_LABELS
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
        class_name = class_map.get(entry.get('class_id', 'adventurer'), 'Adventurer' if is_en else 'Авангард')
        turn = int(entry.get('turn') or 1)
        win_mark = ' 👑' if entry.get('won') else ''
        if is_en:
            you_mark = ' <b>(you)</b>' if entry.get('is_me') else ''
            lines.append(f'{medal} <b>{name}</b>{you_mark} — <b>{score}</b> pts · {class_name}, turn {turn}{win_mark}')
        else:
            you_mark = ' <b>(ты)</b>' if entry.get('is_me') else ''
            lines.append(f'{medal} <b>{name}</b>{you_mark} — <b>{score}</b> очк. · {class_name}, ход {turn}{win_mark}')

    if me and all(int(e.get('tg_id') or 0) != int(me.get('tg_id') or -1) for e in entries):
        raw_my = int(me.get('score') or 0)
        my_score = f'{raw_my:,}' if is_en else f'{raw_my:,}'.replace(',', ' ')
        my_class = class_map.get(me.get('class_id', 'adventurer'), 'Adventurer' if is_en else 'Авангард')
        lines.append('')
        if is_en:
            lines.append(f"📍 Your rank: <b>#{me['rank']}</b> of {total} — <b>{my_score}</b> pts ({my_class})")
        else:
            lines.append(f"📍 Твоё место: <b>#{me['rank']}</b> из {total} — <b>{my_score}</b> очк. ({my_class})")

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
    lang = (await get_user_raid_lang(tg_id)) or 'ru'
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
        reply_markup=_leaderboard_keyboard(category, lang=lang),
    )


@router.callback_query(F.data.startswith(RAID_TOP_CB_PREFIX))
async def cb_raid_top(callback: CallbackQuery) -> None:
    raw_cat = (callback.data or '')[len(RAID_TOP_CB_PREFIX):]
    try:
        category = max(0, min(5, int(raw_cat)))
    except ValueError:
        category = 1

    tg_id = callback.from_user.id if callback.from_user else None
    lang = (await get_user_raid_lang(tg_id)) or 'ru'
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
    markup = _leaderboard_keyboard(category, lang=lang)
    if callback.message is not None:
        try:
            await callback.message.edit_text(text, parse_mode='HTML', reply_markup=markup)
        except TelegramBadRequest as exc:
            if 'message is not modified' not in str(exc).lower():
                await callback.message.answer(text, parse_mode='HTML', reply_markup=markup)
    await callback.answer()
