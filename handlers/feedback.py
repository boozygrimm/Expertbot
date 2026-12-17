"""User feedback collection, unobtrusive reminders, and owner digest / tester stats."""
from __future__ import annotations

import asyncio
import html
import logging

from aiogram import F, Router, types
from aiogram.exceptions import TelegramBadRequest
from aiogram.filters import Command, CommandObject
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.utils.keyboard import InlineKeyboardBuilder

from config import ADMIN_ID
from database import db
import feedback_store
from handlers.owner_nav import add_nav
from handlers import menu_locale_drafts

router = Router()
logger = logging.getLogger(__name__)

FB_PREFIX = 'fb:'
FB_OWNER_PREFIX = 'fb_owner:'
REVIEW_PAGE_SIZE = 5


class FeedbackInput(StatesGroup):
    waiting = State()


def _owner_authorized(obj) -> bool:
    user = getattr(obj, 'from_user', None)
    msg = getattr(obj, 'message', obj)
    chat = getattr(msg, 'chat', None)
    return bool(
        user and user.id == ADMIN_ID
        and chat and chat.type == 'private' and chat.id == ADMIN_ID
    )


def _display_name(user: types.User | None) -> str:
    if not user:
        return 'Пользователь'
    parts = [getattr(user, 'first_name', '') or '', getattr(user, 'last_name', '') or '']
    name = ' '.join(p for p in parts if p).strip()
    return name or (f'@{user.username}' if getattr(user, 'username', None) else f'ID {user.id}')


def _category_picker_content(*, from_menu: bool = True, lang: str = 'ru') -> tuple[str, types.InlineKeyboardMarkup]:
    draft = menu_locale_drafts.feedback_texts(lang)
    if draft is not None:
        text = draft['picker']
        labels = {
            'bug': draft['bug'], 'idea': draft['idea'],
            'review': draft['review'], 'other': draft['other'],
        }
        back_label, cancel_label = draft['back'], draft['cancel']
    else:
        text = (
            '💬 <b>Обратная связь</b>\n\n'
            'Поделись впечатлением, идеей или найденным багом — '
            'владелец читает все отзывы, а полезные репорты учитываются для наград тестеров 🏆\n\n'
            'Выбери категорию:'
        )
        if lang == 'en':
            text = ('💬 <b>Feedback</b>\n\nShare your experience, idea or a bug. '
                    'The owner reads all feedback, and helpful reports count towards tester rewards 🏆\n\n'
                    'Choose a category:')
        if lang == 'uk':
            text = ('💬 <b>Зворотний зв’язок</b>\n\nПоділися враженням, ідеєю або знайденою помилкою. '
                    'Власник читає всі відгуки, а корисні повідомлення враховуються для нагород тестерів 🏆\n\n'
                    'Обери категорію:')
        labels = {
            'bug': '🐛 Bug' if lang == 'en' else '🐛 Помилка' if lang == 'uk' else '🐛 Баг',
            'idea': '💡 Idea' if lang == 'en' else '💡 Ідея' if lang == 'uk' else '💡 Идея',
            'review': '⭐ Review' if lang == 'en' else '⭐ Враження' if lang == 'uk' else '⭐ Впечатление',
            'other': '💬 Other' if lang == 'en' else '💬 Інше' if lang == 'uk' else '💬 Другое',
        }
        back_label = ('‹ Main menu' if lang == 'en'
                      else '‹ Головне меню' if lang == 'uk' else '‹ Главное меню')
        cancel_label = ('❌ Cancel' if lang == 'en'
                        else '❌ Скасувати' if lang == 'uk' else '❌ Отмена')
    b = InlineKeyboardBuilder()
    b.row(
        types.InlineKeyboardButton(text=labels['bug'], callback_data=f'{FB_PREFIX}cat:bug'),
        types.InlineKeyboardButton(text=labels['idea'], callback_data=f'{FB_PREFIX}cat:idea'),
    )
    b.row(
        types.InlineKeyboardButton(text=labels['review'], callback_data=f'{FB_PREFIX}cat:review'),
        types.InlineKeyboardButton(text=labels['other'], callback_data=f'{FB_PREFIX}cat:other'),
    )
    if from_menu:
        b.row(
            types.InlineKeyboardButton(text=back_label, callback_data='umenu:home'),
            types.InlineKeyboardButton(text=cancel_label, callback_data=f'{FB_PREFIX}cancel'),
        )
    else:
        b.row(types.InlineKeyboardButton(text=cancel_label, callback_data=f'{FB_PREFIX}cancel'))
    return text, b.as_markup()


async def _edit_or_send(
    message: types.Message,
    text: str,
    reply_markup: types.InlineKeyboardMarkup | None,
    *,
    parse_mode: str | None = 'HTML',
) -> None:
    try:
        await message.edit_text(text, parse_mode=parse_mode, reply_markup=reply_markup)
    except TelegramBadRequest as exc:
        if 'message is not modified' not in str(exc).lower():
            await message.answer(text, parse_mode=parse_mode, reply_markup=reply_markup)


async def maybe_send_feedback_nudge(message: types.Message) -> bool:
    """Send a quiet, rare (<= 1 per 7 days, after 3+ visits) prompt in DM."""
    chat = getattr(message, 'chat', None)
    user = getattr(message, 'from_user', None)
    if not chat or chat.type != 'private' or not user:
        return False
    try:
        due = await asyncio.wait_for(
            feedback_store.should_show_nudge(db.db, user.id, admin_id=ADMIN_ID),
            timeout=1.5,
        )
    except Exception as exc:
        logger.debug('Не удалось проверить напоминание об отзыве: %s', type(exc).__name__)
        return False
    if not due:
        return False

    from handlers.user_menu import get_menu_lang
    lang = await get_menu_lang(user)
    draft = menu_locale_drafts.feedback_texts(lang)
    if draft is not None:
        b = InlineKeyboardBuilder()
        b.row(
            types.InlineKeyboardButton(text=draft['nudge_leave'], callback_data=f'{FB_PREFIX}open'),
            types.InlineKeyboardButton(text=draft['nudge_dismiss'], callback_data=f'{FB_PREFIX}dismiss_nudge'),
        )
        try:
            await message.answer(
                draft['nudge_text'],
                parse_mode='HTML',
                reply_markup=b.as_markup(),
                disable_notification=True,
            )
            return True
        except Exception as exc:
            logger.debug('Не удалось отправить напоминание об отзыве: %s', type(exc).__name__)
            return False
    b = InlineKeyboardBuilder()
    b.row(
        types.InlineKeyboardButton(text=('📝 Залишити відгук' if lang == 'uk' else '📝 Leave feedback' if lang == 'en' else '📝 Оставить отзыв'), callback_data=f'{FB_PREFIX}open'),
        types.InlineKeyboardButton(text=('🙅 Не нагадувати' if lang == 'uk' else '🙅 Don’t remind me' if lang == 'en' else '🙅 Не напоминать'), callback_data=f'{FB_PREFIX}dismiss_nudge'),
    )
    try:
        await message.answer(
            ('💬 <i>Якщо маєш хвилинку, поділися враженням або повідом про помилку. Активні тестери отримають нагороди!</i>' if lang == 'uk' else
             '💬 <i>If you have a minute, share your experience or report a bug. '
             'Active testers will be rewarded!</i>' if lang == 'en' else
             '💬 <i>Если есть минутка — поделись впечатлением или найденным багом. '
             'Активных тестеров будем отдельно награждать!</i>'),
            parse_mode='HTML',
            reply_markup=b.as_markup(),
            disable_notification=True,
        )
        return True
    except Exception as exc:
        logger.debug('Не удалось отправить напоминание об отзыве: %s', type(exc).__name__)
        return False


async def _notify_owner_new_feedback(bot, doc: dict, attachment: dict | None = None) -> None:
    if bot is None or not ADMIN_ID:
        return
    emoji, label = feedback_store.CATEGORIES.get(doc['category'], ('💬', 'Другое'))
    who = html.escape(feedback_store.format_user_label(doc))
    body = html.escape(doc['text'])
    fid = doc['feedback_id']
    text = (
        f'📩 <b>Новый отзыв #{fid}</b> · {emoji} {label}\n'
        f'От: {who}\n\n'
        f'{body}'
    )
    b = InlineKeyboardBuilder()
    b.row(
        types.InlineKeyboardButton(text='⭐ Полезный', callback_data=f'{FB_OWNER_PREFIX}useful:{fid}:1'),
        types.InlineKeyboardButton(text='📋 Сводка', callback_data=f'{FB_OWNER_PREFIX}digest:new'),
    )
    markup = b.as_markup()

    if attachment and attachment.get('data'):
        kind = attachment.get('kind') or 'photo'
        filename = attachment.get('filename') or ('screenshot.png' if kind == 'photo' else 'video.mp4')
        media = types.BufferedInputFile(attachment['data'], filename=filename)
        caption_fits = len(text) <= 1024
        sent_text = False
        if not caption_fits:
            try:
                await bot.send_message(
                    ADMIN_ID,
                    text,
                    parse_mode='HTML',
                    reply_markup=markup,
                    disable_notification=True,
                )
                sent_text = True
            except Exception as exc:
                logger.warning('Не удалось отправить текст отзыва #%s: %s', fid, type(exc).__name__)
        caption = text if caption_fits else f'📎 Вложение к отзыву #{fid}'
        media_markup = markup if caption_fits else None
        try:
            if kind == 'photo':
                await bot.send_photo(
                    ADMIN_ID,
                    media,
                    caption=caption,
                    parse_mode='HTML',
                    reply_markup=media_markup,
                    disable_notification=True,
                )
                return
            try:
                await bot.send_video(
                    ADMIN_ID,
                    media,
                    caption=caption,
                    parse_mode='HTML',
                    reply_markup=media_markup,
                    disable_notification=True,
                )
                return
            except Exception:
                await bot.send_document(
                    ADMIN_ID,
                    types.BufferedInputFile(attachment['data'], filename=filename),
                    caption=caption,
                    parse_mode='HTML',
                    reply_markup=media_markup,
                    disable_notification=True,
                )
                return
        except Exception as exc:
            logger.warning('Не удалось отправить медиа к отзыву #%s: %s', fid, type(exc).__name__)
            if sent_text:
                return

    try:
        await bot.send_message(
            ADMIN_ID,
            text,
            parse_mode='HTML',
            reply_markup=markup,
            disable_notification=True,
        )
    except Exception as exc:
        logger.warning('Не удалось уведомить владельца об отзыве #%s: %s', fid, type(exc).__name__)


async def _save_and_reply(
    message: types.Message,
    *,
    category: str,
    body: str,
    source: str,
    lang: str = 'ru',
) -> dict:
    user = message.from_user
    doc = await feedback_store.save_feedback(
        db.db,
        user_id=user.id if user else message.chat.id,
        username=getattr(user, 'username', None),
        display_name=_display_name(user),
        category=category,
        text=body,
        source=source,
    )
    emoji, label = feedback_store.CATEGORIES.get(doc['category'], ('💬', 'Другое'))
    draft = menu_locale_drafts.feedback_texts(lang)
    if draft is not None:
        reply = draft['thanks'].format(id=doc['feedback_id'])
    elif lang == 'en':
        reply = (f'✅ <b>Thank you! Feedback #{doc["feedback_id"]}</b> saved.\n'
                 'The owner will receive it; helpful reports and ideas count towards tester rewards 🏆')
    elif lang == 'uk':
        reply = (f'✅ <b>Дякуємо! Відгук #{doc["feedback_id"]}</b> збережено.\n'
                 'Власник отримає його; корисні повідомлення й ідеї враховуються для нагород тестерів 🏆')
    else:
        reply = (f'✅ <b>Спасибо! Отзыв #{doc["feedback_id"]}</b> ({emoji} {label}) записан.\n'
                 'Владелец получит его в сводке, а полезные репорты и идеи учитываются для наград тестеров 🏆')
    await message.answer(reply, parse_mode='HTML')
    if not user or user.id != ADMIN_ID:
        await _notify_owner_new_feedback(getattr(message, 'bot', None), doc)
    return doc


# --- User commands & callbacks ---------------------------------------------

@router.message(Command('feedback', 'отзыв', 'фидбек', ignore_case=True))
async def cmd_feedback(message: types.Message, command: CommandObject | None = None, state: FSMContext | None = None) -> None:
    if state is not None:
        await state.clear()
    raw_args = (command.args if command else '') or ''
    if not raw_args and message.text:
        parts = message.text.split(maxsplit=1)
        raw_args = parts[1] if len(parts) > 1 else ''
    body = raw_args.strip()
    if body:
        lang = 'ru'
        if getattr(message.chat, 'type', None) == 'private':
            from handlers.user_menu import get_menu_lang
            lang = await get_menu_lang(message.from_user)
        await _save_and_reply(message, category='other', body=body, source='command', lang=lang)
        return

    if getattr(message.chat, 'type', None) != 'private':
        await message.answer(
            '💬 Чтобы оставить отзыв, напиши <code>/feedback твой текст</code> здесь '
            'или открой личку бота и нажми «💬 Обратная связь» в <code>/menu</code>.',
            parse_mode='HTML',
        )
        return

    from handlers.user_menu import get_menu_lang
    lang = await get_menu_lang(message.from_user)
    text, markup = _category_picker_content(from_menu=True, lang=lang)
    await message.answer(text, parse_mode='HTML', reply_markup=markup)


@router.callback_query(F.data.startswith(FB_PREFIX))
async def user_feedback_callback(callback: types.CallbackQuery, state: FSMContext) -> None:
    if not callback.message or getattr(callback.message.chat, 'type', None) != 'private':
        return await callback.answer('Обратная связь доступна в личном чате с ботом.', show_alert=True)

    parts = (callback.data or '').split(':')
    op = parts[1] if len(parts) > 1 else ''

    from handlers.user_menu import get_menu_lang
    lang = await get_menu_lang(callback.from_user)

    if op == 'open':
        await state.clear()
        text, markup = _category_picker_content(from_menu=True, lang=lang)
        await _edit_or_send(callback.message, text, markup)
        return await callback.answer()

    draft = menu_locale_drafts.feedback_texts(lang)
    cancel_label = (draft['cancel'] if draft is not None else
                    '❌ Скасувати' if lang == 'uk' else
                    '❌ Cancel' if lang == 'en' else '❌ Отмена')
    cancelled_answer = menu_locale_drafts.text(
        lang, 'cancelled',
        'Скасовано' if lang == 'uk' else 'Cancelled' if lang == 'en' else 'Отменено')
    dismiss_answer = (draft['dismiss_ok'] if draft is not None else
                      'Добре, більше не нагадуватимемо 👍' if lang == 'uk' else
                      'Okay, no more reminders 👍' if lang == 'en' else
                      'Хорошо, больше не будем напоминать 👍')
    unknown_answer = (draft['unknown'] if draft is not None else
                      'Невідома кнопка.' if lang == 'uk' else
                      'Unknown button.' if lang == 'en' else 'Неизвестная кнопка.')

    if op == 'cancel':
        await state.clear()
        await callback.answer(cancelled_answer)
        try:
            await callback.message.delete()
        except Exception:
            pass
        return

    if op == 'dismiss_nudge':
        await state.clear()
        if callback.from_user:
            await feedback_store.dismiss_nudge(db.db, callback.from_user.id)
        await callback.answer(dismiss_answer)
        try:
            await callback.message.delete()
        except Exception:
            pass
        return

    if op == 'cat' and len(parts) == 3 and parts[2] in feedback_store.CATEGORIES:
        cat = parts[2]
        emoji, label = feedback_store.CATEGORIES[cat]
        await state.set_state(FeedbackInput.waiting)
        await state.update_data(category=cat, lang=lang)
        b = InlineKeyboardBuilder()
        b.row(types.InlineKeyboardButton(text=cancel_label, callback_data=f'{FB_PREFIX}cancel'))
        if draft is not None:
            prompt = draft['prompt'].format(emoji=emoji, label=draft[cat])
        elif lang == 'uk':
            label = {'bug': 'Помилка', 'idea': 'Ідея', 'review': 'Враження', 'other': 'Інше'}[cat]
            prompt = (f'{emoji} <b>Відгук · {label}</b>\n\n'
                      'Напиши відгук одним повідомленням (до 2000 символів).')
        elif lang == 'en':
            label = {'bug': 'Bug', 'idea': 'Idea', 'review': 'Review', 'other': 'Other'}[cat]
            prompt = f'{emoji} <b>Feedback · {label}</b>\n\nSend your feedback in one message (up to 2000 characters).'
        else:
            prompt = (f'{emoji} <b>Отзыв · {label}</b>\n\n'
                      'Напиши свой текст одним сообщением (до 2000 символов). '
                      'Можно подробно: где, что произошло или что хотелось бы улучшить.')
        await _edit_or_send(callback.message, prompt, b.as_markup())
        return await callback.answer()

    await callback.answer(unknown_answer)


@router.message(FeedbackInput.waiting, F.chat.type == 'private', F.text, ~F.text.startswith('/'))
async def receive_user_feedback(message: types.Message, state: FSMContext) -> None:
    data = await state.get_data()
    cat = data.get('category', 'other')
    body = (message.text or '').strip()
    await state.clear()
    if not body:
        return
    await _save_and_reply(message, category=cat, body=body, source='menu', lang=data.get('lang', 'ru'))


# --- Owner digest & tester stats -------------------------------------------

async def owner_home_content() -> tuple[str, types.InlineKeyboardMarkup]:
    counts = await feedback_store.get_overview_counts(db.db)
    text = (
        '💬 Отзывы и тестеры\n'
        'Пульт › Отзывы и тестеры\n\n'
        f"· Всего отзывов: {counts['total']}\n"
        f"· Новых (непросмотренных): {counts['unread']}\n"
        f"· Отмечено полезными: {counts['useful']}\n"
        f"· Уникальных тестеров: {counts['testers']}\n\n"
        '«Сводка» выдаёт чистый текст без лишней разметки — удобно скопировать и переслать.'
    )
    b = InlineKeyboardBuilder()
    new_label = f"📋 Сводка новых ({counts['unread']})" if counts['unread'] else '📋 Сводка новых'
    b.button(text=new_label, callback_data=f'{FB_OWNER_PREFIX}digest:new')
    b.button(text='📋 Сводка за всё время', callback_data=f'{FB_OWNER_PREFIX}digest:all')
    b.button(text='🏆 Статистика тестеров', callback_data=f'{FB_OWNER_PREFIX}testers')
    b.button(text='⭐ Оценить отзывы', callback_data=f'{FB_OWNER_PREFIX}review:0')
    b.adjust(1)
    add_nav(b, back='owner_panel:home', refresh=f'{FB_OWNER_PREFIX}home')
    return text, b.as_markup()


async def _owner_review_content(page: int) -> tuple[str, types.InlineKeyboardMarkup]:
    page = max(0, page)
    rows = await feedback_store.list_feedback(
        db.db, only_unread=False, limit=REVIEW_PAGE_SIZE + 1, skip=page * REVIEW_PAGE_SIZE,
    )
    has_next = len(rows) > REVIEW_PAGE_SIZE
    items = rows[:REVIEW_PAGE_SIZE]
    if not items:
        text = '⭐ Оценка отзывов\nПульт › Отзывы › Оценка\n\nОтзывов пока нет.'
    else:
        lines = [f'⭐ Оценка отзывов (стр. {page + 1})', 'Пульт › Отзывы › Оценка', '']
        for it in items:
            emoji, _ = feedback_store.CATEGORIES.get(it.get('category', 'other'), ('💬', 'Другое'))
            star = '⭐' if it.get('useful') else '☆'
            who = feedback_store.format_user_label(it)
            snippet = str(it.get('text', '')).replace('\n', ' ').strip()
            if len(snippet) > 140:
                snippet = snippet[:137] + '…'
            lines.append(f"{star} #{it['feedback_id']} {emoji} {who}\n   {snippet}")
        text = '\n'.join(lines)

    b = InlineKeyboardBuilder()
    for it in items:
        fid = it['feedback_id']
        is_useful = bool(it.get('useful'))
        next_val = 0 if is_useful else 1
        label = f"{'⭐ Убрать' if is_useful else '☆ Полезный'} #{fid}"
        b.row(types.InlineKeyboardButton(
            text=label,
            callback_data=f'{FB_OWNER_PREFIX}useful_page:{fid}:{next_val}:{page}',
        ))
    nav_row = []
    if page > 0:
        nav_row.append(types.InlineKeyboardButton(text='‹ Пред.', callback_data=f'{FB_OWNER_PREFIX}review:{page - 1}'))
    if has_next:
        nav_row.append(types.InlineKeyboardButton(text='След. ›', callback_data=f'{FB_OWNER_PREFIX}review:{page + 1}'))
    if nav_row:
        b.row(*nav_row)
    add_nav(b, back=f'{FB_OWNER_PREFIX}home', refresh=f'{FB_OWNER_PREFIX}review:{page}')
    return text, b.as_markup()


@router.message(Command('feedback_summary', ignore_case=True))
async def cmd_feedback_summary(message: types.Message) -> None:
    if not _owner_authorized(message):
        return
    text, markup = await owner_home_content()
    await message.answer(text, reply_markup=markup, parse_mode=None)


@router.callback_query(F.data.startswith(FB_OWNER_PREFIX))
async def owner_feedback_callback(callback: types.CallbackQuery, state: FSMContext | None = None) -> None:
    if not _owner_authorized(callback):
        return await callback.answer('Доступно только владельцу в личке.', show_alert=True)
    if state is not None:
        await state.clear()

    parts = (callback.data or '').split(':')
    op = parts[1] if len(parts) > 1 else ''

    if op == 'home':
        text, markup = await owner_home_content()
        await _edit_or_send(callback.message, text, markup, parse_mode=None)
        return await callback.answer()

    if op == 'digest' and len(parts) == 3 and parts[2] in ('new', 'all'):
        only_unread = parts[2] == 'new'
        items = await feedback_store.list_feedback(db.db, only_unread=only_unread, limit=30)
        testers = await feedback_store.get_tester_stats(db.db, limit=15)
        title = 'Сводка новых отзывов ExpertBot' if only_unread else 'Сводка отзывов ExpertBot (последние 30)'
        text = feedback_store.format_digest_text(items, testers, title=title)
        b = InlineKeyboardBuilder()
        if only_unread and items:
            b.button(text='✅ Отметить новые просмотренными', callback_data=f'{FB_OWNER_PREFIX}mark_read')
        b.adjust(1)
        add_nav(b, back=f'{FB_OWNER_PREFIX}home', refresh=f'{FB_OWNER_PREFIX}digest:{parts[2]}')
        await _edit_or_send(callback.message, text, b.as_markup(), parse_mode=None)
        return await callback.answer()

    if op == 'mark_read':
        updated = await feedback_store.mark_all_reviewed(db.db)
        text, markup = await owner_home_content()
        await _edit_or_send(callback.message, text, markup, parse_mode=None)
        return await callback.answer(f'Отмечено просмотренными: {updated}')

    if op == 'testers':
        testers = await feedback_store.get_tester_stats(db.db, limit=25)
        text = feedback_store.format_testers_text(testers)
        b = InlineKeyboardBuilder()
        add_nav(b, back=f'{FB_OWNER_PREFIX}home', refresh=f'{FB_OWNER_PREFIX}testers')
        await _edit_or_send(callback.message, text, b.as_markup(), parse_mode=None)
        return await callback.answer()

    if op == 'review' and len(parts) == 3:
        try:
            page = int(parts[2])
        except ValueError:
            page = 0
        text, markup = await _owner_review_content(page)
        await _edit_or_send(callback.message, text, markup, parse_mode=None)
        return await callback.answer()

    if op == 'useful' and len(parts) == 4:
        fid = parts[2]
        useful = parts[3] == '1'
        doc = await feedback_store.set_feedback_useful(db.db, fid, useful)
        if not doc:
            return await callback.answer('Отзыв не найден.', show_alert=True)
        b = InlineKeyboardBuilder()
        b.row(
            types.InlineKeyboardButton(
                text='⭐ Полезный (убрать)' if useful else '☆ Отметить полезным',
                callback_data=f'{FB_OWNER_PREFIX}useful:{fid}:{0 if useful else 1}',
            ),
            types.InlineKeyboardButton(text='📋 Сводка', callback_data=f'{FB_OWNER_PREFIX}digest:new'),
        )
        try:
            await callback.message.edit_reply_markup(reply_markup=b.as_markup())
        except Exception:
            pass
        return await callback.answer('Засчитано полезным ⭐' if useful else 'Отметка снята')

    if op == 'useful_page' and len(parts) == 5:
        fid = parts[2]
        useful = parts[3] == '1'
        try:
            page = int(parts[4])
        except ValueError:
            return await callback.answer('Неверная кнопка.')
        await feedback_store.set_feedback_useful(db.db, fid, useful)
        text, markup = await _owner_review_content(page)
        await _edit_or_send(callback.message, text, markup, parse_mode=None)
        return await callback.answer('Засчитано полезным ⭐' if useful else 'Отметка снята')

    await callback.answer('Неизвестная кнопка.')
