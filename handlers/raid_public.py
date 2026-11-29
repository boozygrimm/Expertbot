"""Public Open Beta entry points for RAID: Магия стали (/raid, /raid_top, /start raid)."""
from html import escape as html_escape
import logging
import os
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
RAID_TOP_CB_PREFIX = 'raid_top:'
MEDALS = {1: '🥇', 2: '🥈', 3: '🥉'}


def raid_public_launch_url() -> str:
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
    api_override = (os.getenv('RAID_API_URL') or '').strip().rstrip('/')
    if api_override:
        query['api'] = api_override
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))


def _private_launch_keyboard(url: str) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text='⚔️ Играть в RAID: Магия стали', web_app=WebAppInfo(url=url))],
        [InlineKeyboardButton(text='🏆 Общий топ игроков', callback_data=f'{RAID_TOP_CB_PREFIX}1')],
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


def _leaderboard_keyboard(active_category: int) -> InlineKeyboardMarkup:
    row1 = []
    row2 = []
    for cid, short_label, _ in CATEGORY_META:
        label = f'• {short_label} •' if cid == active_category else short_label
        btn = InlineKeyboardButton(text=label, callback_data=f'{RAID_TOP_CB_PREFIX}{cid}')
        if cid < 3:
            row1.append(btn)
        else:
            row2.append(btn)
    return InlineKeyboardMarkup(inline_keyboard=[row1, row2])


def format_leaderboard_html(board: dict) -> str:
    """Format global leaderboard payload into a compact Telegram HTML message."""
    cat = board.get('category', 1)
    title = CATEGORY_FULL_LABELS.get(cat, 'Классика · Норма')
    entries = board.get('entries') or []
    total = int(board.get('total_players') or 0)
    me = board.get('me')

    lines = [f'🏆 <b>RAID: Магия стали — Общий топ</b>', f'📌 Категория: <b>{html_escape(title)}</b>']
    if not entries:
        lines.append('')
        lines.append('В этой категории пока нет рекордов. Будь первым — запускай /raid!')
        return '\n'.join(lines)

    lines.append(f'👥 Игроков в рейтинге: <b>{total}</b>')
    lines.append('')

    for entry in entries:
        rank = int(entry.get('rank') or 0)
        medal = MEDALS.get(rank, f'{rank}.')
        name = html_escape(str(entry.get('display_name') or 'Пилот'))
        score = f"{int(entry.get('score') or 0):,}".replace(',', ' ')
        class_name = CLASS_LABELS.get(entry.get('class_id', 'adventurer'), 'Авангард')
        turn = int(entry.get('turn') or 1)
        win_mark = ' 👑' if entry.get('won') else ''
        you_mark = ' <b>(ты)</b>' if entry.get('is_me') else ''
        lines.append(f'{medal} <b>{name}</b>{you_mark} — <b>{score}</b> очк. · {class_name}, ход {turn}{win_mark}')

    if me and all(int(e.get('tg_id') or 0) != int(me.get('tg_id') or -1) for e in entries):
        my_score = f"{int(me.get('score') or 0):,}".replace(',', ' ')
        my_class = CLASS_LABELS.get(me.get('class_id', 'adventurer'), 'Авангард')
        lines.append('')
        lines.append(f"📍 Твоё место: <b>#{me['rank']}</b> из {total} — <b>{my_score}</b> очк. ({my_class})")

    return '\n'.join(lines)


async def _send_raid_launcher(message: Message) -> None:
    chat_type = getattr(message.chat, 'type', None)
    if chat_type == 'private':
        text = (
            '⚔️ <b>RAID: Магия стали</b> <i>(открытая бета)</i>\n\n'
            'Тактический рогалик-головоломка: 10 мехов, 35 модулей, 77 достижений '
            'и общий рейтинг игроков.\n'
            'Игра сейчас в открытой бете — весь твой прогресс, открытые мехи, '
            'достижения и рекорды автоматически сохраняются в облаке.\n\n'
            'Жми кнопку ниже, чтобы войти в рейд 👇'
        )
        await message.answer(
            text,
            parse_mode='HTML',
            reply_markup=_private_launch_keyboard(raid_public_launch_url()),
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
            '3': 3, 'кошмар': 3, 'harder': 3,
            '4': 4, 'спринт': 4, 'sprint': 4,
            '5': 5, 'крендель': 5, 'pretzel': 5,
        }
        category = alias_map.get(arg, 1)

    tg_id = message.from_user.id if message.from_user else None
    try:
        board = await fetch_leaderboard_data(db, category, limit=10, tg_id=tg_id)
    except Exception:
        logger.exception('Не удалось загрузить общий топ RAID для /raid_top')
        await message.answer('Не удалось загрузить общий топ RAID. Попробуй чуть позже.')
        return

    await message.answer(
        format_leaderboard_html(board),
        parse_mode='HTML',
        reply_markup=_leaderboard_keyboard(category),
    )


@router.callback_query(F.data.startswith(RAID_TOP_CB_PREFIX))
async def cb_raid_top(callback: CallbackQuery) -> None:
    raw_cat = (callback.data or '')[len(RAID_TOP_CB_PREFIX):]
    try:
        category = max(0, min(5, int(raw_cat)))
    except ValueError:
        category = 1

    tg_id = callback.from_user.id if callback.from_user else None
    try:
        board = await fetch_leaderboard_data(db, category, limit=10, tg_id=tg_id)
    except Exception:
        logger.exception('Не удалось загрузить общий топ RAID по callback')
        await callback.answer('Не удалось обновить рейтинг. Попробуй позже.', show_alert=False)
        return

    text = format_leaderboard_html(board)
    markup = _leaderboard_keyboard(category)
    if callback.message is not None:
        try:
            await callback.message.edit_text(text, parse_mode='HTML', reply_markup=markup)
        except TelegramBadRequest as exc:
            if 'message is not modified' not in str(exc).lower():
                await callback.message.answer(text, parse_mode='HTML', reply_markup=markup)
    await callback.answer()
