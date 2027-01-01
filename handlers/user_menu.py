"""Interactive user hub (/menu and /start in private chat) for all players."""
from __future__ import annotations

import asyncio
import logging

from aiogram import F, Router, types
from aiogram.exceptions import TelegramBadRequest
from aiogram.filters import Command
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.utils.keyboard import InlineKeyboardBuilder

from database import db
from handlers.raid_public import (
    CATEGORY_META_EN,
    RAID_APK_DOWNLOAD_CB,
    format_leaderboard_html,
    get_user_raid_lang,
    raid_public_launch_url,
    replace_private_card_message,
)
from raid_api import CATEGORY_META, fetch_leaderboard_data
from snowball.settings import snowball_enabled
from snowball.languages import available_ui_languages
from handlers import menu_locale_drafts

router = Router()
logger = logging.getLogger(__name__)

USER_MENU_PREFIX = 'umenu:'
# Базовые RU/EN плюс дополнительные языки с черновым переводом (дисклеймер).
MENU_LANGUAGES = {'ru': 'Русский', 'en': 'English'}


def _menu_languages() -> dict[str, str]:
    languages = dict(MENU_LANGUAGES)
    for code, name in menu_locale_drafts.MENU_LANGUAGE_NAMES.items():
        if menu_locale_drafts.is_draft(code) and code in available_ui_languages():
            languages[code] = name
    return languages


def _draft(lang: str, key: str, fallback: str) -> str:
    return menu_locale_drafts.text(lang, key, fallback)


async def get_menu_lang(user) -> str:
    """Saved personal menu language, falling back to Telegram's language."""
    fallback = 'en' if str(getattr(user, 'language_code', '') or '').lower().startswith('en') else 'ru'
    if not user or not getattr(user, 'id', None):
        return fallback
    try:
        doc = await asyncio.wait_for(db.settings.find_one(
            {'setting': 'user_menu_lang', 'chat_id': int(user.id)}), timeout=1.5)
        if not doc:
            # Старые версии писали user_id без chat_id. Не теряем выбор.
            doc = await asyncio.wait_for(db.settings.find_one(
                {'setting': 'user_menu_lang', 'user_id': int(user.id), 'chat_id': {'$exists': False}}), timeout=1.5)
        if doc and doc.get('value') in _menu_languages():
            return doc['value']
    except Exception:
        logger.debug('Не удалось получить язык меню', exc_info=True)
    return fallback


async def set_menu_lang(user_id: int, lang: str) -> None:
    await asyncio.wait_for(db.settings.update_one(
        {'setting': 'user_menu_lang', 'chat_id': int(user_id)},
        {'$set': {'value': lang}}, upsert=True), timeout=1.5)


class UserMenuInput(StatesGroup):
    waiting = State()


def private_hub_content(raid_lang: str | None = None, *,
                        snowball: bool | None = None, lang: str = 'ru') -> tuple[str, types.InlineKeyboardMarkup]:
    """Главный экран меню в личке: RAID, «Снежки» (при SNOWBALL_ENABLED=1) и сервисы.

    У «Снежков» отдельный экран с запуском крепости и правилами; при
    выключенном модуле (`SNOWBALL_ENABLED=0`) вход скрыт. Параметр `raid_lang`
    оставлен для совместимости с прежними вызовами: ссылку Mini App теперь
    формирует `raid_menu_content` при открытии вкладки RAID.
    """
    show_snowball = snowball_enabled() if snowball is None else bool(snowball)
    text = (
        '📱 <b>Эксперт · Главное меню</b>\n\n'
        'Выбери игру или действие:\n\n'
        '⚔️ <b>RAID</b> — игра, рейтинг и Android-приложение.\n'
        + ('❄️ <b>Снежки</b> — меню игры и крепость.\n'
           if show_snowball else '')
        + '🎨 <b>Картинка</b> — генерация изображения по твоему описанию\n'
        '🎵 <b>Музыка</b> — поиск и скачивание треков\n'
        '🎙️ <b>Голосовые</b> — публикация расшифровок в этом чате'
    )
    if lang == 'en':
        text = (
            '📱 <b>Expert · Main menu</b>\n\n'
            'Choose a game or action:\n\n'
            '⚔️ <b>RAID</b> — game, leaderboard and Android app.\n'
            + ('❄️ <b>Snowballs</b> — game menu and fortress.\n' if show_snowball else '')
            + '🎨 <b>Image</b> — generate an image from your description\n'
            '🎵 <b>Music</b> — search for and download tracks\n'
            '🎙️ <b>Voice messages</b> — transcript posting in this chat'
        )
    if menu_locale_drafts.is_draft(lang):
        text = menu_locale_drafts.text(lang, 'hub', '').format(
            snowball=menu_locale_drafts.text(lang, 'hub_snowball_line', '')
            if show_snowball else '')
        text += '\n\n<i>' + menu_locale_drafts.preview_notice(lang) + '</i>'
    snowball_label = '❄️ Snowballs · game menu' if lang == 'en' else '❄️ Снежки · меню игры'
    snowball_label = _draft(lang, 'snowball_menu', snowball_label)
    b = InlineKeyboardBuilder()
    b.row(types.InlineKeyboardButton(
        text='⚔️ RAID',
        callback_data=f'{USER_MENU_PREFIX}raid',
    ))
    if show_snowball:
        b.row(types.InlineKeyboardButton(
            text=snowball_label, callback_data=f'{USER_MENU_PREFIX}snowball',
        ))
    b.row(
        types.InlineKeyboardButton(text=_draft(lang, 'image', '🎨 Create image' if lang == 'en' else '🎨 Нарисовать картинку'), callback_data=f'{USER_MENU_PREFIX}ask:img'),
        types.InlineKeyboardButton(text=_draft(lang, 'music', '🎵 Find music' if lang == 'en' else '🎵 Найти музыку'), callback_data=f'{USER_MENU_PREFIX}ask:song'),
    )
    b.row(
        types.InlineKeyboardButton(text=_draft(lang, 'voice', '🎙️ Voice messages' if lang == 'en' else '🎙️ Голосовые'), callback_data=f'{USER_MENU_PREFIX}voice'),
        types.InlineKeyboardButton(text=_draft(lang, 'help', 'ℹ️ Help' if lang == 'en' else 'ℹ️ Справка'), callback_data=f'{USER_MENU_PREFIX}help'),
    )
    b.row(types.InlineKeyboardButton(
        text=_draft(lang, 'feedback', '💬 Feedback' if lang == 'en' else '💬 Обратная связь'), callback_data='fb:open'))
    language_codes = ' · '.join(code.upper() for code in _menu_languages())
    b.row(types.InlineKeyboardButton(
        text=f'🌐 {language_codes}', callback_data=f'{USER_MENU_PREFIX}language'))
    b.row(
        types.InlineKeyboardButton(text=_draft(lang, 'refresh', '🔄 Refresh' if lang == 'en' else '🔄 Обновить'), callback_data=f'{USER_MENU_PREFIX}home'),
        types.InlineKeyboardButton(text=_draft(lang, 'close', '❌ Close' if lang == 'en' else '❌ Закрыть'), callback_data=f'{USER_MENU_PREFIX}close'),
    )
    return text, b.as_markup()


def raid_menu_content(raid_lang: str | None = None,
                      lang: str = 'ru') -> tuple[str, types.InlineKeyboardMarkup]:
    """Отдельная вкладка RAID внутри личного меню.

    Запуск Mini App, общий топ и Android APK собраны здесь, чтобы главный
    экран не перегружался тремя RAID-кнопками. Язык Mini App берётся из
    сохранённых настроек RAID отдельно от языка интерфейса меню.
    """
    text = (
        '⚔️ <b>RAID: Magic of Steel</b>\n\nChoose an action:'
        if lang == 'en' else
        '⚔️ <b>RAID: Магия стали</b>\n\nВыбери действие:'
    )
    text = _draft(lang, 'raid_screen', text)
    play_label = '⚔️ Play RAID: Magic of Steel' if lang == 'en' else '⚔️ Играть в RAID: Магия стали'
    play_label = _draft(lang, 'raid_play', play_label)
    top_label = _draft(lang, 'raid_top', '🏆 RAID leaderboard' if lang == 'en' else '🏆 Общий топ RAID')
    b = InlineKeyboardBuilder()
    b.row(types.InlineKeyboardButton(
        text=play_label,
        web_app=types.WebAppInfo(url=raid_public_launch_url(lang=raid_lang)),
    ))
    b.row(
        types.InlineKeyboardButton(text=top_label, callback_data=f'{USER_MENU_PREFIX}raid_top:1'),
        types.InlineKeyboardButton(text='📱 Android APK', callback_data=RAID_APK_DOWNLOAD_CB),
    )
    b.row(
        types.InlineKeyboardButton(
            text=_draft(lang, 'back', '‹ Main menu' if lang == 'en' else '‹ Главное меню'),
            callback_data=f'{USER_MENU_PREFIX}home',
        ),
        types.InlineKeyboardButton(
            text=_draft(lang, 'close', '❌ Close' if lang == 'en' else '❌ Закрыть'),
            callback_data=f'{USER_MENU_PREFIX}close',
        ),
    )
    return text, b.as_markup()


def language_menu_content(lang: str) -> tuple[str, types.InlineKeyboardMarkup]:
    """Явный выбор доступного языка личного меню без изменения языка игр."""
    text = ('🌐 <b>Language</b>\n\nChoose the language for this menu. '
            'Game languages are configured separately.' if lang == 'en' else
            '🌐 <b>Язык меню</b>\n\nВыбери язык этого меню. '
            'Язык игр настраивается отдельно.')
    if menu_locale_drafts.is_draft(lang):
        text = menu_locale_drafts.text(lang, 'language_screen', text)
    if _menu_languages().keys() - {'ru', 'en'}:
        text += '\n\n<i>' + menu_locale_drafts.preview_notice(lang) + '</i>'
    builder = InlineKeyboardBuilder()
    for code, name in _menu_languages().items():
        builder.row(types.InlineKeyboardButton(
            text=f'{"✅ " if code == lang else ""}{name}',
            callback_data=f'{USER_MENU_PREFIX}language:{code}'))
    builder.row(types.InlineKeyboardButton(
        text=_draft(lang, 'back', '‹ Main menu' if lang == 'en' else '‹ Главное меню'),
        callback_data=f'{USER_MENU_PREFIX}home'))
    return text, builder.as_markup()


def _group_menu_content(bot_username: str | None) -> tuple[str, types.InlineKeyboardMarkup]:
    text = (
        '📱 <b>Эксперт · Меню чата</b>\n\n'
        '• <code>/raid</code> и <code>/raid_top</code> — RAID: Магия стали и общий рейтинг\n'
        '• <code>/pole</code>, <code>/vis</code>, <code>/anachronism</code>, <code>/topgame</code> — игры чата\n'
        '• <code>/img запрос</code>, <code>/song трек</code>, <code>/gossip</code> — картинки, музыка, сплетни\n'
        '• <code>Экс, вопрос</code> — пообщаться с Экспертом'
    )
    if snowball_enabled():
        text += '\n• <code>/snowball</code> — Снежки, если разрешены в чате'
    rows: list[list[types.InlineKeyboardButton]] = []
    if bot_username:
        rows.append([types.InlineKeyboardButton(
            text='⚔️ Открыть RAID в личке бота',
            url=f'https://t.me/{bot_username}?start=raid',
        )])
    rows.append([
        types.InlineKeyboardButton(text='🏆 Общий топ RAID', callback_data='raid_top:1'),
        types.InlineKeyboardButton(text='📱 Android APK', callback_data=RAID_APK_DOWNLOAD_CB),
    ])
    return text, types.InlineKeyboardMarkup(inline_keyboard=rows)


def _raid_top_markup(active_category: int, lang: str = 'ru') -> types.InlineKeyboardMarkup:
    meta = CATEGORY_META_EN if lang == 'en' else CATEGORY_META
    row1 = []
    row2 = []
    for cid, short_label, _ in meta:
        label = f'• {short_label} •' if cid == active_category else short_label
        btn = types.InlineKeyboardButton(text=label, callback_data=f'{USER_MENU_PREFIX}raid_top:{cid}')
        if cid < 3:
            row1.append(btn)
        else:
            row2.append(btn)
    row3 = [
        types.InlineKeyboardButton(text=_draft(lang, 'back', '‹ Main menu' if lang == 'en' else '‹ Главное меню'), callback_data=f'{USER_MENU_PREFIX}home'),
        types.InlineKeyboardButton(text=_draft(lang, 'close', '❌ Close' if lang == 'en' else '❌ Закрыть'), callback_data=f'{USER_MENU_PREFIX}close'),
    ]
    return types.InlineKeyboardMarkup(inline_keyboard=[row1, row2, row3])


async def _voice_screen_content(chat_id: int, lang: str = 'ru') -> tuple[str, types.InlineKeyboardMarkup]:
    doc = await db.settings.find_one({'setting': 'auto_voice', 'chat_id': chat_id})
    enabled = bool(doc and doc.get('value'))
    status = 'ВКЛЮЧЕНА ✅' if enabled else 'ВЫКЛЮЧЕНА ❌'
    text = (
        f'🎙️ <b>Расшифровка голосовых</b>\n\n'
        f'Сейчас публикация расшифровок в этом чате: <b>{status}</b>\n\n'
        'Когда включено — бот автоматически присылает текстом содержание '
        'голосовых сообщений и видеокружков.\n\nОтключение публикации не отключает распознавание и сохранение текста в истории.'
    )
    if lang == 'en':
        status = 'ON ✅' if enabled else 'OFF ❌'
        text = (f'🎙️ <b>Voice transcription</b>\n\n'
                f'Posting transcripts in this chat: <b>{status}</b>\n\n'
                'When enabled, the bot posts transcripts of voice and video notes.\n\nTurning off posting does not disable recognition or saving transcripts in chat history.')
    if menu_locale_drafts.is_draft(lang):
        text = menu_locale_drafts.text(lang, 'voice_screen', '').format(
            status=menu_locale_drafts.text(
                lang, 'voice_on' if enabled else 'voice_off', ''))
    b = InlineKeyboardBuilder()
    b.row(types.InlineKeyboardButton(
        text=_draft(lang, 'turn_off' if enabled else 'turn_on', ('🔴 Turn off' if enabled else '🟢 Turn on') if lang == 'en' else ('🔴 Выключить' if enabled else '🟢 Включить')),
        callback_data=f'{USER_MENU_PREFIX}voice_toggle:{"off" if enabled else "on"}',
    ))
    b.row(
        types.InlineKeyboardButton(text=_draft(lang, 'back', '‹ Main menu' if lang == 'en' else '‹ Главное меню'), callback_data=f'{USER_MENU_PREFIX}home'),
        types.InlineKeyboardButton(text=_draft(lang, 'close', '❌ Close' if lang == 'en' else '❌ Закрыть'), callback_data=f'{USER_MENU_PREFIX}close'),
    )
    return text, b.as_markup()


def _help_screen_content(lang: str = 'ru') -> tuple[str, types.InlineKeyboardMarkup]:
    text = (
        'ℹ️ <b>Краткая справка</b>\n\n'
        '<b>В личке бота:</b>\n'
        '• Открой <code>/menu</code> — основные действия и настройки\n'
        '• Напиши <code>Экс, вопрос</code> (или ответь на сообщение бота) — диалог с ИИ\n'
        '• <code>/raid</code> — запуск игры RAID: Магия стали\n'
        '• <code>/raid_top</code> — общий рейтинг игроков\n'
        '• <code>/snowball</code> — меню «Снежков» и крепость\n\n'
        '<b>В группах:</b>\n'
        '• <code>/pole</code>, <code>/vis</code>, <code>/anachronism</code> — игры чата\n'
        '• <code>/gossip</code> — краткая сводка последних сообщений\n'
        '• <code>/img запрос</code> — генерация картинки (2 бесплатно в день)\n'
        '• <code>/song трек</code> — поиск музыки'
    )
    if lang == 'en':
        text = (
            'ℹ️ <b>Quick help</b>\n\n'
            '<b>In a private chat:</b>\n'
            '• Open <code>/menu</code> to see the available actions.\n'
            '• Message <code>Экс, вопрос</code> or reply to the bot to chat.\n'
            '• <code>/raid</code> — play RAID: Magic of Steel.\n'
            '• <code>/raid_top</code> — leaderboard.\n'
            '• <code>/snowball</code> — Snowballs menu and fortress.\n\n'
            '<b>In groups:</b>\n'
            '• <code>/pole</code>, <code>/vis</code>, <code>/anachronism</code> — games.\n'
            '• <code>/gossip</code> — recent chat summary.\n'
            '• <code>/img prompt</code> — generate an image.\n'
            '• <code>/song track</code> — find music.'
        )
    if menu_locale_drafts.is_draft(lang):
        text = menu_locale_drafts.text(lang, 'help_screen', text)
    if not snowball_enabled():
        text = '\n'.join(line for line in text.splitlines() if '/snowball' not in line)
    b = InlineKeyboardBuilder()
    b.row(
        types.InlineKeyboardButton(text=_draft(lang, 'back', '‹ Main menu' if lang == 'en' else '‹ Главное меню'), callback_data=f'{USER_MENU_PREFIX}home'),
        types.InlineKeyboardButton(text=_draft(lang, 'close', '❌ Close' if lang == 'en' else '❌ Закрыть'), callback_data=f'{USER_MENU_PREFIX}close'),
    )
    return text, b.as_markup()


def _support_screen_content() -> tuple[str, types.InlineKeyboardMarkup]:
    text = (
        '✉️ <b>Связь с владельцем</b>\n\n'
        'Если нашёл баг, хочешь предложить идею для бота или подключить '
        'Эксперта в свою группу — напиши владельцу напрямую.'
    )
    b = InlineKeyboardBuilder()
    b.row(types.InlineKeyboardButton(text='💬 Написать @boozygrimm', url='https://t.me/boozygrimm'))
    b.row(
        types.InlineKeyboardButton(text='‹ Главное меню', callback_data=f'{USER_MENU_PREFIX}home'),
        types.InlineKeyboardButton(text='❌ Закрыть', callback_data=f'{USER_MENU_PREFIX}close'),
    )
    return text, b.as_markup()


def _snowball_rules_content(lang: str, page: str = 'throws') -> tuple[str, types.InlineKeyboardMarkup]:
    """Короткие страницы правил с навигацией внутри меню игры."""
    page = 'fortress' if page == 'fortress' else 'throws'
    if lang == 'en':
        if page == 'throws':
            text = (
                '❄️ <b>Snowballs · Throws</b> (1/2)\n\n'
                '• Reply with <code>/snowball</code> or use <code>/snowball @username</code> '
                'for a player known to the bot.\n'
                '• <code>/snowball random</code> picks a random player; '
                '<code>/snowball in chat 3</code> picks up to 3 chat members.\n'
                '• <code>/snowball @username 3</code> throws a series: '
                'all 3 are spent; the first non-miss ends it.\n'
                '• A targeted freeze blocks another targeted throw at that player for 12 hours.\n'
                '• A frozen player cannot throw, but can still craft.'
            )
        else:
            text = (
                '🏰 <b>Snowballs · Fortress</b> (2/2)\n\n'
                '• Open the fortress from the game menu. Snowballs are made automatically; '
                'manual crafting also works while frozen.\n'
                '• Earn 1 energy for freezing an unfrozen target and 1 for an effect '
                'not currently active on that target.\n'
                '• Spend energy on buildings. Level jumps take time; only one build runs at once.\n'
                '• <code>/форт</code> shows your fortress; reply or add @username to view another. '
                '<code>+форт</code> / <code>-форт</code> opens / hides yours.\n'
                '• The season runs October 1–May 1 (UTC); progress resets afterwards.'
            )
        next_label = '🏰 Fortress ›' if page == 'throws' else '‹ ❄️ Throws'
        back_label, close_label = '‹ Snowballs', '❌ Close'
    else:
        if page == 'throws':
            text = (
                '❄️ <b>Снежки · Броски</b> (1/2)\n\n'
                '• Ответь игроку командой <code>снежок</code> или напиши <code>снежок @username</code> '
                '(бот должен знать этот ник).\n'
                '• <code>снежок рандом</code> выбирает случайную цель; '
                '<code>снежок в чат 3</code> — до трёх участников беседы.\n'
                '• <code>снежок @username 3</code> — серия: тратятся все три, '
                'а первый исход не «мимо» её завершает.\n'
                '• После прицельной заморозки нельзя прицельно бросать в эту цель 12 часов.\n'
                '• При заморозке бросать нельзя, но лепить снежки можно.\n\n'
                '<i>Команды без / в группе работают, если бот получает обычные сообщения.</i>'
            )
        else:
            text = (
                '🏰 <b>Снежки · Крепость</b> (2/2)\n\n'
                '• Открой крепость из меню игры. Снежки появляются сами; '
                'ручная лепка доступна и при заморозке.\n'
                '• +1 энергия за заморозку размороженной цели и +1 за эффект, '
                'который на ней сейчас не действует.\n'
                '• Энергия нужна для построек. Скачки уровня строятся по одному заказу.\n'
                '• <code>форт</code> показывает свою крепость; ответ или @username — чужую. '
                '<code>+форт</code> / <code>-форт</code> открывает / скрывает твою.\n'
                '• Сезон: с 1 октября до 1 мая (UTC), затем прогресс обнуляется.'
            )
        next_label = '🏰 Крепость ›' if page == 'throws' else '‹ ❄️ Броски'
        back_label, close_label = '‹ Снежки', '❌ Закрыть'
    if menu_locale_drafts.is_draft(lang):
        text = menu_locale_drafts.text(lang, 'rules_' + page, text)
        next_label = menu_locale_drafts.text(
            lang, 'rules_to_fortress' if page == 'throws' else 'rules_to_throws', next_label)
        back_label = menu_locale_drafts.text(lang, 'back_snowball', back_label)
        close_label = menu_locale_drafts.text(lang, 'close', close_label)
    other = 'fortress' if page == 'throws' else 'throws'
    markup = types.InlineKeyboardMarkup(inline_keyboard=[[
        types.InlineKeyboardButton(text=next_label, callback_data=f'{USER_MENU_PREFIX}snowball_rules:{other}'),
    ], [
        types.InlineKeyboardButton(text=back_label, callback_data=f'{USER_MENU_PREFIX}snowball'),
        types.InlineKeyboardButton(text=close_label, callback_data=f'{USER_MENU_PREFIX}close'),
    ]])
    return text, markup


async def _edit_or_send(message: types.Message, text: str, reply_markup: types.InlineKeyboardMarkup) -> None:
    try:
        await message.edit_text(text, parse_mode='HTML', reply_markup=reply_markup)
    except TelegramBadRequest as exc:
        if 'message is not modified' not in str(exc).lower():
            await message.answer(text, parse_mode='HTML', reply_markup=reply_markup)


@router.message(Command('menu', ignore_case=True))
async def cmd_menu(message: types.Message, state: FSMContext | None = None) -> None:
    if state is not None:
        await state.clear()
    chat_type = getattr(getattr(message, 'chat', None), 'type', None)
    if chat_type == 'private':
        text, markup = private_hub_content(lang=await get_menu_lang(message.from_user))
        sent = await message.answer(text, parse_mode='HTML', reply_markup=markup)
        await replace_private_card_message(
            getattr(message, 'bot', None),
            getattr(message.chat, 'id', None),
            'user_menu_msg_id',
            getattr(sent, 'message_id', None),
            db_inst=db,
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
    text, markup = _group_menu_content(bot_username)
    await message.answer(text, parse_mode='HTML', reply_markup=markup)


@router.message(
    Command('start', ignore_case=True),
    F.chat.type == 'private',
    F.text.regexp(r'(?i)^/start(?:@[a-z0-9_]+)?\s*$'),
)
async def cmd_start_private_hub(message: types.Message, state: FSMContext | None = None) -> None:
    await cmd_menu(message, state)


@router.callback_query(F.data.startswith(USER_MENU_PREFIX))
async def user_menu_callback(callback: types.CallbackQuery, state: FSMContext) -> None:
    if not callback.message or getattr(callback.message.chat, 'type', None) != 'private':
        return await callback.answer('Меню доступно в личном чате с ботом.', show_alert=True)

    parts = (callback.data or '').split(':')
    op = parts[1] if len(parts) > 1 else ''

    lang = await get_menu_lang(callback.from_user)
    if op == 'language':
        if len(parts) == 2:
            await state.clear()
            text, markup = language_menu_content(lang)
            await _edit_or_send(callback.message, text, markup)
            return await callback.answer()
        if len(parts) != 3 or parts[2] not in _menu_languages():
            return await callback.answer(_draft(lang, 'language_unavailable',
                                         'Language unavailable.' if lang == 'en'
                                         else 'Этот язык пока недоступен.'), show_alert=True)
        new_lang = parts[2]
        try:
            await set_menu_lang(callback.from_user.id, new_lang)
        except Exception:
            logger.warning('Не удалось сохранить язык меню', exc_info=True)
            return await callback.answer(_draft(lang, 'language_save_error',
                                         'Could not save language. Try again.' if lang == 'en'
                                         else 'Не удалось сохранить язык. Попробуй ещё раз.'), show_alert=True)
        await state.clear()
        text, markup = private_hub_content(lang=new_lang)
        await _edit_or_send(callback.message, text, markup)
        return await callback.answer(_menu_languages()[new_lang])

    if op == 'close':
        await state.clear()
        await callback.answer()
        try:
            await callback.message.delete()
        except Exception:
            pass
        return

    if op == 'home':
        await state.clear()
        text, markup = private_hub_content(lang=lang)
        await _edit_or_send(callback.message, text, markup)
        return await callback.answer()

    if op == 'cancel_input':
        await state.clear()
        text, markup = private_hub_content(lang=lang)
        await _edit_or_send(callback.message, text, markup)
        return await callback.answer(_draft(lang, 'cancelled', 'Cancelled' if lang == 'en' else 'Отменено'))

    if op in ('snowball', 'snowball_rules'):
        if not snowball_enabled():
            return await callback.answer(_draft(lang, 'snowball_disabled', 'Snowballs is currently disabled.' if lang == 'en' else 'Игра «Снежки» сейчас выключена.'), show_alert=True)
        await state.clear()
        from handlers.snowball import (LAUNCHER_TEXTS, snowball_launcher_keyboard)
        claimed = False
        if op == 'snowball':
            from snowball.onboarding import claim_welcome, release_welcome, welcome_content
            claimed = await claim_welcome(db, callback.from_user.id)
            if claimed:
                text, markup = welcome_content(lang)
            else:
                text = LAUNCHER_TEXTS[lang]['private']
                markup = snowball_launcher_keyboard(lang)
        else:
            text, markup = _snowball_rules_content(lang, parts[2] if len(parts) > 2 else 'throws')
        try:
            await _edit_or_send(callback.message, text, markup)
        except Exception:
            if claimed:
                await release_welcome(db, callback.from_user.id)
            raise
        return await callback.answer()

    if op == 'raid' and len(parts) == 2:
        await state.clear()
        user_id = callback.from_user.id if callback.from_user else None
        raid_lang = await get_user_raid_lang(user_id)
        text, markup = raid_menu_content(raid_lang=raid_lang, lang=lang)
        await _edit_or_send(callback.message, text, markup)
        return await callback.answer()

    if op == 'raid_top':
        await state.clear()
        try:
            cat = max(0, min(5, int(parts[2]))) if len(parts) > 2 else 1
        except ValueError:
            cat = 1
        tg_id = callback.from_user.id if callback.from_user else None
        raid_lang = lang
        try:
            board = await fetch_leaderboard_data(db, cat, limit=10, tg_id=tg_id)
        except Exception:
            logger.exception('Не удалось загрузить общий топ RAID в /menu')
            return await callback.answer(_draft(lang, 'top_error', 'Could not load the leaderboard. Try again later.' if lang == 'en' else 'Не удалось загрузить рейтинг. Попробуй позже.'), show_alert=False)
        await _edit_or_send(
            callback.message,
            format_leaderboard_html(board, lang=raid_lang),
            _raid_top_markup(cat, lang=raid_lang),
        )
        return await callback.answer()

    if op == 'voice':
        await state.clear()
        text, markup = await _voice_screen_content(callback.message.chat.id, lang)
        await _edit_or_send(callback.message, text, markup)
        return await callback.answer()

    if op == 'voice_toggle' and len(parts) == 3 and parts[2] in ('on', 'off'):
        await state.clear()
        new_val = parts[2] == 'on'
        await db.settings.update_one(
            {'setting': 'auto_voice', 'chat_id': callback.message.chat.id},
            {'$set': {'value': new_val}},
            upsert=True,
        )
        text, markup = await _voice_screen_content(callback.message.chat.id, lang)
        await _edit_or_send(callback.message, text, markup)
        return await callback.answer(_draft(lang, 'enabled' if new_val else 'disabled', ('Enabled ✅' if new_val else 'Disabled ❌') if lang == 'en' else ('Включено ✅' if new_val else 'Выключено ❌')))

    if op == 'help':
        await state.clear()
        text, markup = _help_screen_content(lang)
        await _edit_or_send(callback.message, text, markup)
        return await callback.answer()

    if op == 'support':
        await state.clear()
        text, markup = _support_screen_content()
        await _edit_or_send(callback.message, text, markup)
        return await callback.answer()

    if op == 'ask' and len(parts) == 3 and parts[2] in ('img', 'song'):
        kind = parts[2]
        await state.set_state(UserMenuInput.waiting)
        await state.update_data(action=kind)
        prompt = (
            '🎨 <b>Генерация картинки</b>\n\n'
            'Напиши, что нарисовать — просто обычным сообщением в ответ.\n'
            '<i>2 бесплатные генерации в день, далее 250 очков.</i>'
            if kind == 'img' else
            '🎵 <b>Поиск музыки</b>\n\n'
            'Напиши название песни или исполнителя — просто обычным сообщением в ответ.'
        )
        if lang == 'en':
            prompt = ('🎨 <b>Create an image</b>\n\nDescribe what to draw in a message.\n'
                      '<i>2 free generations per day, then 250 points.</i>' if kind == 'img'
                      else '🎵 <b>Find music</b>\n\nSend the song title or artist in a message.')
        if menu_locale_drafts.is_draft(lang):
            prompt = menu_locale_drafts.text(
                lang, 'ask_image' if kind == 'img' else 'ask_song', prompt)
        b = InlineKeyboardBuilder()
        b.row(types.InlineKeyboardButton(text=_draft(lang, 'cancel', '❌ Cancel' if lang == 'en' else '❌ Отмена'), callback_data=f'{USER_MENU_PREFIX}cancel_input'))
        await _edit_or_send(callback.message, prompt, b.as_markup())
        return await callback.answer()

    await callback.answer(_draft(lang, 'unknown_button', 'Unknown button.' if lang == 'en' else 'Неизвестная кнопка.'), show_alert=False)


@router.message(UserMenuInput.waiting, F.chat.type == 'private', F.text, ~F.text.startswith('/'))
async def receive_user_menu_input(message: types.Message, state: FSMContext) -> None:
    data = await state.get_data()
    action = data.get('action')
    query = (message.text or '').strip()
    await state.clear()
    if not query:
        return
    if action == 'img':
        from handlers.image_gen import process_image_request
        await process_image_request(message, query)
    elif action == 'song':
        from handlers.music import handle_music_request
        await handle_music_request(message, query)
