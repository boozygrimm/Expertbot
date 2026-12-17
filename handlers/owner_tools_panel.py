"""Guided owner actions and explicit, one-use confirmations in private chat."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import asyncio
import io
import os
import logging
import secrets
from types import SimpleNamespace

from aiogram import F, Router, types
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.utils.keyboard import InlineKeyboardBuilder

from config import ADMIN_ID, get_msk_now
from database import db
from handlers.owner_nav import add_nav
from news_prototype import owner_drafts, owner_trial

router = Router()
logger = logging.getLogger(__name__)
# Only one owner private chat uses these forms; serialize opening/cancelling them.
_input_lock = asyncio.Lock()


class OwnerInput(StatesGroup):
    waiting = State()


def authorized(user, chat) -> bool:
    return bool(user and user.id == ADMIN_ID and chat and chat.type == 'private' and chat.id == ADMIN_ID)


def proxy(message, user, *, text=None, for_program=False):
    """Pass actual owner identity and the real incoming/message ID to old handlers."""
    return SimpleNamespace(from_user=user, chat=message.chat, message_id=message.message_id,
        text=text, panel_mode=True, for_program=for_program, answer=message.answer, reply=getattr(message, 'reply', message.answer),
        answer_photo=getattr(message, 'answer_photo', None), reply_to_message=getattr(message, 'reply_to_message', None))


def menu(title, buttons):
    builder = InlineKeyboardBuilder()
    for text, action in buttons:
        builder.button(text=text, callback_data=action)
    builder.adjust(1)
    add_nav(builder, back='owner_panel:home', back_label='‹ Пульт')
    return title, builder.as_markup()


async def new_confirmation(message, owner_id: int, action: str, text: str, *,
                           cleanup_messages=None, selection_id=None, **data):
    token = secrets.token_hex(8)
    now = datetime.now(timezone.utc)
    await db.db.owner_panel_confirmations.delete_many({'expires_at': {'$lt': now}})
    record = {'_id': token, 'owner_id': owner_id, 'action': action, 'data': data,
              'stage': 'ready', 'expires_at': now + timedelta(minutes=15)}
    if action in ('collect_bulletin_sources', 'prepare_bulletin', 'run_bulletin_editor'):
        record['cleanup_messages'] = [i for i in (cleanup_messages or []) if type(i) is int and i > 0][:20]
        if selection_id:
            record['selection_id'] = selection_id
    await db.db.owner_panel_confirmations.insert_one(record)
    builder = InlineKeyboardBuilder()
    builder.button(text='✅ Подтвердить', callback_data=f'owner_tools:run:{token}')
    builder.button(text='❌ Отмена', callback_data=f'owner_tools:cancel:{token}')
    builder.adjust(1)
    await message.answer(text, reply_markup=builder.as_markup(), parse_mode=None, disable_web_page_preview=True)


async def _cleanup_bulletin_messages(bot, chat_id, message_ids, *, keep=()):
    """Best effort: only explicit bot-created messages for this flow, never chat history."""
    if bot is None:
        return
    for ident in dict.fromkeys(message_ids or []):
        if type(ident) is not int or ident <= 0 or ident in keep:
            continue
        try:
            await bot.delete_message(chat_id=chat_id, message_id=ident)
        except Exception as exc:
            logger.debug('Не удалось убрать сообщение вестника: %s', type(exc).__name__)


async def ask(callback, state: FSMContext, action: str, prompt: str, *, answer_text: str | None = None, **data):
    token = secrets.token_hex(8)
    async with _input_lock:
        await state.clear()
        await state.set_state(OwnerInput.waiting)
        await state.update_data(action=action, input_token=token, **data)
    builder = InlineKeyboardBuilder()
    builder.button(text='❌ Отменить ввод', callback_data=f'owner_tools:cancel_input:{token}')
    if answer_text:
        await callback.answer(answer_text, show_alert=True)
    else:
        await callback.answer()
    sent = await callback.message.answer(prompt, reply_markup=builder.as_markup(), parse_mode=None, disable_web_page_preview=True)
    if action == 'owner_send_video':
        from handlers import owner_video_sender
        await owner_video_sender.track_bot_message(state, token, sent, callback.message.bot, callback.message.chat.id)
    elif action in ('owner_send_post', 'owner_send_post_reply_link'):
        from handlers import owner_post_sender
        await owner_post_sender.track_bot_message(state, token, sent, callback.message.bot, callback.message.chat.id)


class _LimitedVideoBuffer(io.BytesIO):
    def write(self, data):
        from news_prototype.bulletin_manual_media import MAX_BYTES
        if self.tell() + len(data) > MAX_BYTES:
            raise ValueError('Фрагмент больше 20 МБ')
        return super().write(data)


@router.message(OwnerInput.waiting, F.animation | F.sticker | F.voice)
async def receive_post_extra_media(message: types.Message, state: FSMContext):
    if not authorized(message.from_user, message.chat):
        return
    data = await state.get_data()
    if data.get('action') == 'owner_send_post':
        from handlers import owner_post_sender
        return await owner_post_sender.receive_extra_media(message, state, data)
    return await message.answer('Сейчас ожидается другой ввод. Отмени его или пришли нужные данные.', parse_mode=None)


@router.message(OwnerInput.waiting, F.video | F.document | F.video_note)
async def receive_bulletin_video(message: types.Message, state: FSMContext):
    if not authorized(message.from_user, message.chat):
        return
    data = await state.get_data()
    if data.get('action') == 'owner_send_video':
        from handlers import owner_video_sender
        return await owner_video_sender.receive_video(message, state, data)
    if data.get('action') == 'owner_send_post':
        from handlers import owner_post_sender
        return await owner_post_sender.receive_media_or_doc(message, state, data)
    if data.get('action') == 'news_video':
        # This router entry is registered first, so the story fragment is
        # handed to its own handler explicitly.
        from handlers.owner_tools_panel import receive_draft_video
        return await receive_draft_video(message, state)
    if data.get('action') != 'bulletin_manual_video':
        return await message.answer('Сейчас ожидается другой ввод. Отмени его или пришли нужные данные.', parse_mode=None)
    from news_prototype import owner_bulletin, owner_trial, bulletin_manual_media
    from news_prototype.news_worker_client import NewsWorkerClient, NewsWorkerError
    media = message.video or message.document
    size = getattr(media, 'file_size', None)
    if (type(size) is not int or size <= 0 or size > bulletin_manual_media.MAX_BYTES
            or (message.document and getattr(message.document, 'mime_type', '') not in ('video/mp4', 'application/octet-stream'))):
        return await message.answer('Нужен MP4-фрагмент до 20 МБ. Обрежь видео в Telegram и пришли его снова.', parse_mode=None)
    item = await owner_bulletin.get(db.db, message.from_user.id, data['number'])
    if (not await owner_trial.drafts_enabled(db.db) or not item or item.get('stage') != 'ready_for_review'
            or item.get('revision') != data['revision'] or item.get('mode') != 'direct'
            or not await owner_bulletin._sources_current(db.db, message.from_user.id, item)
            or not any(s['id'] == data['section_id'] and not s.get('video') for s in item['sections'])):
        await state.clear()
        return await message.answer('Версия изменилась. Открой новость заново.', parse_mode=None)
    try:
        client = NewsWorkerClient(os.getenv('BENDER_WORKER_URL', ''), os.getenv('BENDER_WORKER_KEY', ''))
        if not await client.supports_bulletin_manual_video():
            return await message.answer('Воркер пока не поддерживает загрузку фрагментов. Видео не добавлено.', parse_mode=None)
        buffer = _LimitedVideoBuffer()
        await asyncio.wait_for(message.bot.download(media.file_id, destination=buffer), timeout=120)
        payload = buffer.getvalue()
        if len(payload) != size or payload[4:8] != b'ftyp':
            raise ValueError('Неверный MP4')
        digest = await client.upload_bulletin_video(payload)
    except (ValueError, NewsWorkerError, OSError, TimeoutError):
        return await message.answer('Не удалось получить или проверить MP4-фрагмент. Попробуй короче или отмени ввод.', parse_mode=None)
    except Exception as exc:
        logger.warning('Не удалось принять фрагмент: %s', type(exc).__name__)
        return await message.answer('Не удалось получить или проверить фрагмент; попробуй позже.', parse_mode=None)
    # The owner may cancel or start another input while download/validation runs.
    async with _input_lock:
        current = await state.get_data()
        if (current.get('action') != 'bulletin_manual_video'
                or current.get('input_token') != data.get('input_token')):
            return await message.answer('Ввод уже отменён или заменён; фрагмент не выбран.', parse_mode=None)
        await state.clear()
    await new_confirmation(message, message.from_user.id, 'use_manual_bulletin_video',
        'Добавить именно присланный фрагмент в эту новость? Проверь видео, звук и права на использование. '
        'Фрагмент будет на экране студии и примерно 10 секунд на весь экран; короткий фрагмент может повторяться. '
        'Озвучка и рендер сейчас не запускаются.',
        number=data['number'], section_id=data['section_id'], revision=data['revision'], digest=digest)


@router.message(OwnerInput.waiting, F.photo)
async def receive_draft_image(message: types.Message, state: FSMContext):
    """Owner-supplied picture for one reviewed story draft."""
    if not authorized(message.from_user, message.chat):
        return
    data = await state.get_data()
    if data.get('action') == 'owner_send_post':
        from handlers import owner_post_sender
        return await owner_post_sender.receive_photo(message, state, data)
    if data.get('action') != 'news_picture':
        return await message.answer('Сейчас ожидается другой ввод. Отмени его или пришли нужные данные.', parse_mode=None)
    media = message.photo[-1] if message.photo else None
    size = getattr(media, 'file_size', None)
    if media is None or type(size) is not int or not 0 < size <= 10 * 1024 * 1024:
        return await message.answer('Пришли одно фото как изображение (до 10 МБ), не файлом.', parse_mode=None)
    try:
        buffer = io.BytesIO()
        await asyncio.wait_for(message.bot.download(media.file_id, destination=buffer), timeout=120)
        payload = buffer.getvalue()
        if len(payload) != size:
            raise ValueError('Файл получен не полностью')
    except Exception as exc:
        logger.warning('Не удалось принять картинку: %s', type(exc).__name__)
        return await message.answer('Не удалось получить фото. Попробуй ещё раз или отмени ввод.', parse_mode=None)
    async with _input_lock:
        current = await state.get_data()
        if (current.get('action') != 'news_picture'
                or current.get('input_token') != data.get('input_token')):
            return await message.answer('Ввод уже отменён или заменён; фото не выбрано.', parse_mode=None)
        await state.clear()
    await new_confirmation(message, message.from_user.id, 'use_news_image',
        'Поставить именно это фото в черновик? Автоматические области увеличения будут сняты, '
        'кадрирование проверишь после сохранения.', payload=payload,
        number=data['number'], revision=data['revision'])


@router.message(OwnerInput.waiting, F.video | F.document | F.video_note)
async def receive_draft_video(message: types.Message, state: FSMContext):
    """Owner-supplied MP4 fragment for one reviewed story draft."""
    if not authorized(message.from_user, message.chat):
        return
    data = await state.get_data()
    if data.get('action') == 'owner_send_video':
        from handlers import owner_video_sender
        return await owner_video_sender.receive_video(message, state, data)
    if data.get('action') == 'bulletin_manual_video':
        from handlers.owner_tools_panel import receive_bulletin_video
        return await receive_bulletin_video(message, state)
    if data.get('action') != 'news_video':
        return await message.answer('Сейчас ожидается другой ввод. Отмени его или пришли нужные данные.', parse_mode=None)
    media = message.video or message.document
    size = getattr(media, 'file_size', None)
    if (media is None or type(size) is not int or not 0 < size <= 20 * 1024 * 1024
            or (message.document and getattr(message.document, 'mime_type', '') not in ('video/mp4', 'application/octet-stream'))):
        return await message.answer('Нужен MP4-фрагмент до 20 МБ. Обрежь видео в Telegram и пришли его снова.', parse_mode=None)
    from news_prototype.news_worker_client import NewsWorkerClient, NewsWorkerError
    from handlers.owner_control_panel import video_fragment_status
    try:
        client = NewsWorkerClient(os.getenv('BENDER_WORKER_URL', ''), os.getenv('BENDER_WORKER_KEY', ''))
        worker = await client.media_capabilities()
        if 'news-story-manual-video-v1' not in (worker.get('capabilities') or set()):
            # "Not supported" alone gave the owner nothing to do: name the gap
            # and point at the read-only check screen.
            return await message.answer('Видео не добавлено.\nПричина: ' + video_fragment_status(worker)
                                        + '\nПроверка: пульт → Статус → «🎬 Воркер видео».', parse_mode=None)
        buffer = _LimitedVideoBuffer()
        await asyncio.wait_for(message.bot.download(media.file_id, destination=buffer), timeout=120)
        payload = buffer.getvalue()
        if len(payload) != size or payload[4:8] != b'ftyp':
            raise ValueError('Неверный MP4')
        digest = await client.upload_bulletin_video(payload)
    except (ValueError, NewsWorkerError, OSError, TimeoutError):
        return await message.answer('Не удалось получить или проверить MP4-фрагмент. Попробуй короче или отмени ввод.', parse_mode=None)
    except Exception as exc:
        logger.warning('Не удалось принять фрагмент сюжета: %s', type(exc).__name__)
        return await message.answer('Не удалось получить или проверить фрагмент; попробуй позже.', parse_mode=None)
    async with _input_lock:
        current = await state.get_data()
        if (current.get('action') != 'news_video'
                or current.get('input_token') != data.get('input_token')):
            return await message.answer('Ввод уже отменён или заменён; фрагмент не выбран.', parse_mode=None)
        await state.clear()
    await new_confirmation(message, message.from_user.id, 'use_news_video',
        'Поставить этот фрагмент в конец сюжета? Он прозвучит в паузе между репликами, '
        'видео будет на экране студии примерно 10 секунд. Проверь звук и права. '
        'Озвучка и рендер сейчас не запускаются.',
        number=data['number'], revision=data['revision'], digest=digest)


@router.message(OwnerInput.waiting, F.text, ~F.text.regexp(r'^/(?:panel|панель)(?:@\w+)?(?:\s|$)'))
async def receive_input(message: types.Message, state: FSMContext):
    if not authorized(message.from_user, message.chat):
        return
    data = await state.get_data()
    action = data.get('action')
    if action == 'owner_send_video':
        from handlers import owner_video_sender
        return await owner_video_sender.input_notice(message, state, data,
            'Пришли видео, кружок или MP4-файл, либо отмени ввод кнопкой.')
    if action == 'owner_send_post':
        from handlers import owner_post_sender
        return await owner_post_sender.receive_text(message, state, data)
    if action == 'owner_send_post_reply_link':
        from handlers import owner_post_sender
        return await owner_post_sender.receive_reply_link(message, state, data)
    text = (message.text or '').strip()
    if not text:
        return await message.answer('Нужно текстовое сообщение. Можно отменить ввод кнопкой.', parse_mode=None)
    try:
        if action in ('gnews_addtg', 'gnews_addrss', 'gnews_addnews'):
            from news_prototype import general_queue, general_sources
            from handlers import general_news_panel
            if action == 'gnews_addnews':
                await general_queue.add_news(db.db, text)
                result = 'Новость добавлена или возвращена. Сценарий не запускался.'
            else:
                lines = [line.strip() for line in text.splitlines() if line.strip()]
                if len(lines) != 2:
                    raise ValueError('Нужно название и адрес')
                kind = 'telegram' if action == 'gnews_addtg' else 'rss'
                await general_sources.add_source(db.db, kind, lines[0], lines[1])
                result = 'Источник добавлен или возвращён. Сбор автоматически не запускался.'
            await state.clear()
            await message.answer(result, parse_mode=None, reply_markup=general_news_panel.home_markup())
        elif action == 'prepare':
            # Accept one or several links, plus an optional accent line.
            lines = [line.strip() for line in text.splitlines() if line.strip()]
            count = len(lines) - int(bool(lines and lines[-1].casefold().startswith('акцент:')))
            if count == 1:
                content = '/news_prepare ' + lines[0] + ('\n' + lines[-1] if len(lines) > 1 else '')
                owner_drafts.prepare_input(content)
                handler_name = 'prepare'
            else:
                content = '/news_prepare_many\n' + '\n'.join(lines)
                owner_drafts.prepare_many_input(content)
                handler_name = 'prepare_many'
            await state.clear()
            from handlers import news_owner_drafts
            await getattr(news_owner_drafts, handler_name)(proxy(message, message.from_user, text=content))
        elif action == 'legacy_news':
            from handlers import owner_legacy_news, news_intake
            from news_prototype.manual_news import make_candidate
            if not owner_legacy_news.enabled():
                await state.clear()
                return await message.answer('Дополнительный режим выключен.', parse_mode=None)
            reply = getattr(message, 'reply_to_message', None)
            reply_user = getattr(reply, 'from_user', None) if reply else None
            reply_text = (getattr(reply, 'text', None) or getattr(reply, 'caption', None)) if reply and not getattr(reply_user, 'is_bot', False) else None
            if reply and not reply_text and not getattr(reply_user, 'is_bot', False):
                raise ValueError('В ответе нужен текст новости')
            command_text = '/news ' + text
            body, accent, url = news_intake.parse_input(command_text, reply_text)
            candidate = make_candidate(user_id=message.from_user.id, admin_id=ADMIN_ID, chat_type='private',
                message_id=message.message_id, text=body, accent=accent, url=url)
            summary = ' '.join((candidate['text'] or candidate['url']).split())[:300]
            source_preview = candidate['url'][:500] if candidate['text'] and candidate['url'] else ''
            accent_preview = ' '.join(candidate['accent'].split())[:200]
            await state.clear()
            await new_confirmation(message, message.from_user.id, 'legacy_news',
                'Сохранить непроверенный материал?\n' + summary +
                (('\nИсточник: ' + source_preview) if source_preview else '') +
                (('\nАкцент: ' + accent_preview) if accent_preview else '') +
                '\n\n' + owner_legacy_news.mode_notice(),
                command_text=command_text, reply_text=reply_text, original_message_id=message.message_id,
                mode_flags=owner_legacy_news.flag_snapshot())
        elif action == 'draw':
            if len(text) > 500:
                raise ValueError('Слишком длинный запрос')
            await state.clear()
            await new_confirmation(message, message.from_user.id, 'draw',
                f'Нарисовать по запросу «{text}»? Будут действовать обычные бесплатные попытки и стоимость в очках.', query=text)
        elif action == 'search_query':
            if len(text) > 500:
                raise ValueError('Слишком длинный запрос')
            await state.clear()
            await new_confirmation(message, message.from_user.id, 'search_probe',
                f'Проверить поиск картинки по запросу «{text}»? Это может расходовать квоту.', query=text)
        elif action == 'trial':
            content = '/news_trial\n' + text
            owner_trial.parse_message(content)
            await state.clear()
            await new_confirmation(message, message.from_user.id, 'trial',
                'Поставить этот проверенный сценарий на рендер? Видео придёт в личку, публикации не будет.',
                content=content)
        elif action == 'bulletin_manual_video':
            return await message.answer('Пришли обрезанный MP4-фрагмент как видео или файл, либо отмени ввод.', parse_mode=None)
        elif action in ('bulletin_selection_links', 'bulletin_more_sources'):
            if not await owner_trial.drafts_enabled(db.db):
                await state.clear()
                return await message.answer('Подготовка сценариев выключена.', parse_mode=None)
            from handlers import owner_bulletin_panel
            from news_prototype import owner_bulletin, owner_bulletin_sources, article_fetch, news_image_fetch
            try:
                if action == 'bulletin_selection_links':
                    result = await owner_bulletin_panel.add_selection_links(message, message.from_user.id, data, text)
                else:
                    urls = owner_bulletin_sources.parse_urls(text)
                    result = await owner_bulletin_sources.append_sources(db.db, message.from_user.id, data['number'],
                        data['source_revision'], urls, article_fetch.fetch_article, news_image_fetch.fetch_thumbnail)
            except ValueError as exc:
                return await message.answer(str(exc) + ' Исправь ссылки или отмени ввод.', parse_mode=None)
            await state.clear()
            if result == 'stale':
                return await message.answer('Версия изменилась. Открой выбор или вестник заново.', parse_mode=None)
            if action == 'bulletin_more_sources':
                await message.answer('Новые источники добавлены; редактор пока не запускался.', parse_mode=None)
                item = await owner_bulletin.get(db.db, message.from_user.id, data['number'])
                await owner_bulletin_panel.show_sources(message, item)
        elif action == 'bulletin_source':
            if not await owner_trial.drafts_enabled(db.db):
                await state.clear()
                return await message.answer('Подготовка сценариев выключена.', parse_mode=None)
            from handlers import owner_bulletin_panel
            from news_prototype import owner_bulletin, owner_bulletin_sources
            result = await owner_bulletin_sources.provide_source(db.db, message.from_user.id, data['number'],
                data['section_id'], data['source_revision'], text)
            await state.clear()
            if result in ('new', 'source_missing', 'source_too_few'):
                item = await owner_bulletin.get(db.db, message.from_user.id, data['number'])
                await message.answer('Текст сохранён; редактор пока не запускался.', parse_mode=None)
                await owner_bulletin_panel.show_sources(message, item)
            else:
                await message.answer('Источник изменился. Открой вестник заново.', parse_mode=None)
        elif action == 'bulletin_video_remarks':
            if not await owner_trial.drafts_enabled(db.db):
                await state.clear()
                return await message.answer('Подготовка сценариев выключена.', parse_mode=None)
            from handlers import owner_bulletin_panel
            from news_prototype import owner_bulletin
            result = await owner_bulletin.change_video_remarks(db.db, message.from_user.id, data['number'],
                data['revision'], data['section_id'], text)
            await state.clear()
            if result in ('saved', 'unchanged'):
                item = await owner_bulletin.get(db.db, message.from_user.id, data['number'])
                await message.answer('Реплики сохранены; проверь новую версию и выбери видео заново.' if result == 'saved'
                                     else 'Изменений нет.', parse_mode=None)
                section = next(s for s in item['sections'] if s['id'] == data['section_id'])
                await owner_bulletin_panel.show_section(message, message.from_user.id, item, section)
            else:
                await message.answer('Версия или источник изменились. Открой вестник заново.', parse_mode=None)
        elif action == 'bulletin_edit':
            if not await owner_trial.drafts_enabled(db.db):
                await state.clear()
                return await message.answer('Подготовка сценариев выключена.', parse_mode=None)
            from handlers import owner_bulletin_panel
            from news_prototype import owner_bulletin
            owner_bulletin.parse_section_edit(text)
            before = await owner_bulletin.get(db.db, message.from_user.id, data['number'])
            selected = [i for i, section in enumerate(before.get('sections', []), 1) if section.get('video')] if (
                before and before.get('revision') == data['revision']) else []
            result = await owner_bulletin.change_section(db.db, message.from_user.id, data['number'],
                data['revision'], data['section_id'], text=text)
            await state.clear()
            if result in ('saved', 'unchanged'):
                item = await owner_bulletin.get(db.db, message.from_user.id, data['number'])
                notice = 'Изменения сохранены; проверь новую версию. Остальные новости открой из списка вестников.' if result == 'saved' else 'Изменений нет.'
                if result == 'saved' and selected:
                    notice += (' ВНИМАНИЕ: из-за правки сняты выбранные видео для новостей '
                               + ', '.join(map(str, selected)) + '. До рендера выбери и подтверди их заново; '
                               'присланные фрагменты нужно отправить повторно.')
                await message.answer(notice, parse_mode=None)
                section = next(s for s in item['sections'] if s['id'] == data['section_id'])
                await owner_bulletin_panel.show_section(message, message.from_user.id, item, section)
            else:
                await message.answer('Версия или источник изменились. Открой вестник заново.', parse_mode=None)
        elif action in ('news_source', 'news_edit'):
            if not await owner_trial.drafts_enabled(db.db):
                await state.clear()
                return await message.answer('Подготовка сценариев выключена.', parse_mode=None)
            if action == 'news_source':
                if len(text) > 8000:
                    raise ValueError('Слишком длинный текст')
                content = f'/news_source {data["number"]}\n{text}'
                handler = 'provide_source'
            else:
                content = f'/news_edit {data["number"]} {data["revision"]}\n{text}'
                owner_drafts.parse_edit(content)
                handler = 'edit_draft'
            await state.clear()
            from handlers import news_owner_drafts
            await getattr(news_owner_drafts, handler)(proxy(message, message.from_user, text=content,
                                                             for_program=data.get('for_program', False)))
        elif action == 'snowball_clean_interval':
            # Автоочистка ответов в чатах: настройка обратима — применяется
            # сразу, без подтверждения (как и тумблеры «Снежков»).
            from snowball.cleanup import (interval_label, parse_interval_hours,
                                         set_interval)
            try:
                minutes = parse_interval_hours(text)
                await set_interval(db, minutes)
            except ValueError as exc:
                # Остаёмся в состоянии ввода: владелец может исправить сообщение.
                return await message.answer(str(exc) + ' Исправь ввод или отмени.',
                                            parse_mode=None)
            await state.clear()
            await message.answer(
                f'🧹 Автоочистка: {interval_label(minutes)} — сохранено '
                '(действует на новые сообщения; личка не чистится).',
                parse_mode=None)
        elif action == 'snowball_grant':
            from handlers import snowball_owner_panel as snowball_panel
            try:
                target, kind, amount = snowball_panel.parse_grant(text)
                tg_id, name = await snowball_panel.resolve_grant_target(db, target)
            except ValueError as exc:
                # Остаёмся в состоянии ввода: владелец может исправить сообщение.
                return await message.answer(str(exc) + ' Исправь ввод или отмени.', parse_mode=None)
            await state.clear()
            symbol = snowball_panel.GRANT_SYMBOLS[kind]
            await new_confirmation(message, message.from_user.id, 'snowball_grant',
                f'Выдать {amount} {symbol} игроку {name} (ID {tg_id})? '
                'Запишем в профиль текущего сезона; лимита суммы нет.',
                target_tg_id=tg_id, target_name=name, kind=kind, amount=amount)
        elif action in ('points', 'points_amount'):
            parts = text.split() if action == 'points' else [str(data['player_id']), text]
            if len(parts) != 2 or not parts[0].isascii() or not parts[0].isdigit() or len(parts[0]) > 15:
                raise ValueError('Нужны ID и сумма')
            player_id = int(parts[0])
            if player_id < 1 or not parts[1].lstrip('-').isascii() or not parts[1].lstrip('-').isdigit() or len(parts[1]) > 8:
                raise ValueError('Неверная сумма')
            amount = int(parts[1])
            if not amount or abs(amount) > 1000000:
                raise ValueError('Недопустимая сумма')
            player = await db.db.economy.find_one({'chat_id': data['chat_id'], 'user_id': player_id})
            if not player:
                await state.update_data(action='points_new_name', player_id=player_id, amount=amount)
                await message.answer('У этого ID пока нет записей очков в выбранной группе. Если это нужный игрок, пришли его имя; иначе отмени ввод. Перед изменением будет подтверждение.', parse_mode=None)
                return
            name = str(player.get('user_name') or 'Игрок')[:100]
            await state.clear()
            await new_confirmation(message, message.from_user.id, 'points',
                f'Изменить очки на {amount:+d} игроку {name} (ID {player_id}) в группе «{data["chat_title"]}» (ID {data["chat_id"]})?',
                chat_id=data['chat_id'], player_id=player_id, player_name=name, amount=amount)
        elif action == 'points_new_name':
            if len(text) > 100 or '\n' in text:
                raise ValueError('Нужно имя игрока одной строкой')
            await state.clear()
            await new_confirmation(message, message.from_user.id, 'points',
                f'Изменить очки на {data["amount"]:+d} новому игроку {text} (ID {data["player_id"]}) в группе «{data["chat_title"]}» (ID {data["chat_id"]})? Проверь ID и группу.',
                chat_id=data['chat_id'], player_id=data['player_id'], player_name=text, amount=data['amount'], allow_new=True)
        else:
            await state.clear()
            await message.answer('Ввод устарел. Открой /panel.', parse_mode=None)
    except ValueError:
        await message.answer('Не удалось прочитать данные. Проверь формат и попробуй снова или отмени ввод.', parse_mode=None)
    except Exception as exc:
        logger.warning('Не удалось выполнить ввод владельца: %s', type(exc).__name__)
        await state.clear()
        await message.answer('Результат не подтверждён. Проверь состояние в панели.', parse_mode=None)


@router.callback_query(F.data.startswith('owner_tools:'))
async def action(callback: types.CallbackQuery, state: FSMContext, bot):
    if not authorized(callback.from_user, callback.message.chat if callback.message else None):
        await callback.answer('Доступно только владельцу в личке.', show_alert=True)
        return
    parts = (callback.data or '').split(':')
    op = parts[1] if len(parts) > 1 else ''
    try:
        if op == 'cancel_input':
            if len(parts) not in (2, 3) or (len(parts) == 3 and
                    (len(parts[2]) != 16 or any(c not in '0123456789abcdef' for c in parts[2]))):
                return await callback.answer('Некорректная кнопка.', show_alert=True)
            async with _input_lock:
                current = await state.get_state()
                data = await state.get_data()
                # Old deployed prompts have no token. They may cancel only an
                # equally old owner-input state, never a newer form or cron/lore.
                matches = (current == OwnerInput.waiting.state and
                           (data.get('input_token') == parts[2] if len(parts) == 3
                            else not data.get('input_token')))
                if matches:
                    await state.clear()
            await callback.answer('Ввод отменён' if matches else 'Этот ввод уже завершён')
            if matches and data.get('action') == 'owner_send_video':
                from handlers import owner_video_sender
                await owner_video_sender.cleanup_bot_messages(bot, callback.message.chat.id,
                    data.get('video_bot_messages'), keep=[callback.message.message_id])
            elif matches and data.get('action') in ('owner_send_post', 'owner_send_post_reply_link'):
                from handlers import owner_post_sender
                await owner_post_sender.cleanup_bot_messages(bot, callback.message.chat.id,
                    data.get('post_bot_messages'), keep=[callback.message.message_id])
            back_home = InlineKeyboardBuilder()
            add_nav(back_home, back='owner_panel:home', back_label='‹ Пульт')
            await callback.message.edit_text('Ввод отменён. Ничего не изменилось.' if matches else
                                             'Этот ввод уже завершён; повторно он не выполняется.',
                                             reply_markup=back_home.as_markup(), parse_mode=None)
            return
        if op == 'prepare':
            if not await owner_trial.drafts_enabled(db.db):
                await callback.answer('Включи подготовку сценариев в разделе новостей.', show_alert=True)
                return
            await ask(callback, state, 'prepare',
                'Пришли от одной до четырёх ссылок, каждую с новой строки. '
                'При желании последней строкой напиши «Акцент: ...». '
                'Подготовка расходует квоту Gemini. Рендер и публикация не начнутся.')
            return
        if op == 'draw':
            await ask(callback, state, 'draw', 'Напиши, что нарисовать (до 500 символов). Действуют обычные бесплатные попытки и стоимость в очках; запрос потребуется подтвердить.')
            return
        if op == 'help':
            await state.clear()
            from handlers.ex_logic import HELP_TEXT
            await callback.answer()
            await callback.message.answer(HELP_TEXT, parse_mode='Markdown')
            return
        if op == 'search_query':
            await ask(callback, state, 'search_query', 'Напиши поисковый запрос (до 500 символов). Проверка использует квоту поиска; перед запросом нужно подтверждение.')
            return
        if op == 'trial':
            if not await owner_trial.runtime_enabled(db.db):
                return await callback.answer('Пробный режим выключен или конфликтует с другими новостными режимами.', show_alert=True)
            await ask(callback, state, 'trial', 'Пришли проверенный сценарий одним сообщением в формате:\n'
                'Источник: https://...\nСтрока: ...\nБендер: ...\nКиберсенсей: ...\n'
                'Добавь остальные реплики отдельными строками. Перед рендером потребуется подтверждение.')
            return
        if op == 'trial_status':
            from handlers.news_owner_trial import trial_status
            await callback.answer()
            await trial_status(proxy(callback.message, callback.from_user))
            if await owner_trial.runtime_enabled(db.db):
                stage, finished_id = await owner_trial.status_info(db.db)
                if stage == 'review_sent' and finished_id:
                    await new_confirmation(callback.message, callback.from_user.id, 'trial_next',
                        'Освободить слот после отправленного видео? Новая задача автоматически не запустится.',
                        finished_id=finished_id)
            return
        if op == 'points':
            from handlers.admin_cron import get_known_groups
            groups = await get_known_groups(bot)
            b = InlineKeyboardBuilder()
            for cid, title in groups.items():
                b.button(text=str(title)[:80], callback_data=f'owner_tools:pointsgroup:{cid}')
            b.adjust(1)
            add_nav(b, back='owner_panel:group_menu', back_label='‹ Группы', refresh='owner_tools:points')
            await callback.answer()
            await callback.message.answer('Выбери группу для изменения очков:' if groups else 'Доступные группы с историей не найдены.', reply_markup=b.as_markup(), parse_mode=None)
            return
        if op in ('pointsgroup', 'pointsinput', 'pointspick'):
            from handlers.admin_cron import get_known_groups
            if len(parts) != (4 if op == 'pointspick' else 3):
                raise ValueError('Неверная группа')
            try:
                group_id = int(parts[2])
            except ValueError:
                return await callback.answer('Неверная группа.', show_alert=True)
            groups = await get_known_groups(bot)
            if group_id not in groups or group_id >= 0:
                return await callback.answer('Группа недоступна. Выбери её заново.', show_alert=True)
            title = str(groups[group_id])[:100]
            if op == 'pointsgroup':
                # A bounded recent scan avoids an expensive full collection grouping.
                rows = await db.db.economy.find({'chat_id': group_id}, {'user_id': 1, 'user_name': 1}).sort(
                    '_id', -1).limit(200).to_list(length=200)
                seen = set()
                b = InlineKeyboardBuilder()
                for row in rows:
                    player_id = row.get('user_id')
                    if type(player_id) is not int or player_id < 1 or player_id in seen:
                        continue
                    seen.add(player_id)
                    name = str(row.get('user_name') or 'Игрок')[:40]
                    b.button(text=f'{name} · {player_id}', callback_data=f'owner_tools:pointspick:{group_id}:{player_id}')
                    if len(seen) == 20:
                        break
                b.button(text='⌨️ Ввести ID вручную', callback_data=f'owner_tools:pointsinput:{group_id}')
                b.adjust(1)
                add_nav(b, back='owner_tools:points', back_label='‹ Группы',
                        refresh=f'owner_tools:pointsgroup:{group_id}')
                await state.clear()
                await callback.answer()
                await callback.message.answer(f'Группа «{title}». Выбери игрока из недавних записей или введи ID вручную. '
                    'Будут изменены только очки этой группы.', reply_markup=b.as_markup(), parse_mode=None)
                return
            if op == 'pointsinput':
                await ask(callback, state, 'points', f'Группа «{title}». Пришли ID игрока и сумму через пробел, например: 123456789 100. '
                          'Для списания укажи минус. Перед изменением будет подтверждение.', chat_id=group_id, chat_title=title)
                return
            value = parts[3]
            if not value.isascii() or not value.isdigit() or not 1 <= len(value) <= 15 or int(value) < 1:
                raise ValueError('Неверный игрок')
            player_id = int(value)
            player = await db.db.economy.find_one({'chat_id': group_id, 'user_id': player_id})
            if not player:
                return await callback.answer('Игрок не найден в этой группе.', show_alert=True)
            name = str(player.get('user_name') or 'Игрок')[:100]
            await ask(callback, state, 'points_amount', f'Группа «{title}», игрок {name} (ID {player_id}). '
                      'Пришли сумму изменения, например 100 или -100. Перед изменением будет подтверждение.',
                      chat_id=group_id, chat_title=title, player_id=player_id)
            return
        if op == 'reports':
            from handlers.admin_cron import cmd_set_daily
            await callback.answer()
            await cmd_set_daily(proxy(callback.message, callback.from_user), bot, state)
            return
        prompts = {
            'image_probe': 'Проверить Cloudflare и OVHcloud? Это реальные запросы, они расходуют квоту.',
            'search_probe': 'Проверить поиск картинки? Это реальный запрос, который может расходовать квоту.',
        }
        if op in prompts:
            await callback.answer()
            await new_confirmation(callback.message, callback.from_user.id, op, prompts[op])
            return
        if op in ('run', 'cancel') and len(parts) == 3:
            token = parts[2]
            if len(token) != 16 or any(c not in '0123456789abcdef' for c in token):
                raise ValueError('Неверный идентификатор')
            query = {'_id': token, 'owner_id': callback.from_user.id, 'stage': 'ready',
                     'expires_at': {'$gt': datetime.now(timezone.utc)}}
            if op == 'cancel':
                # Cancellation must also close an expired confirmation.  The CAS
                # still competes atomically with run's ready -> running claim.
                cancel_query = {'_id': token, 'owner_id': callback.from_user.id, 'stage': 'ready'}
                changed = await db.db.owner_panel_confirmations.update_one(cancel_query, {'$set': {'stage': 'cancelled'}})
                record = None if changed.modified_count else await db.db.owner_panel_confirmations.find_one(
                    {'_id': token, 'owner_id': callback.from_user.id})
                if record and record.get('stage') in ('running', 'done'):
                    # Do not delete or edit this message while run might be using
                    # it; cancellation cannot stop an already claimed operation.
                    await callback.answer('Действие уже обрабатывается или обработано. Отменить его кнопкой нельзя.', show_alert=True)
                    return
                cancelled = bool(changed.modified_count or (record and record.get('stage') == 'cancelled'))
                if changed.modified_count:
                    record = await db.db.owner_panel_confirmations.find_one({'_id': token, 'owner_id': callback.from_user.id})
                    if record and record.get('selection_id'):
                        # Cancellation restores the original selection; don't delete it.
                        await db.db.owner_bulletin_selections.update_one(
                            {'_id': record['selection_id'], 'owner_id': callback.from_user.id, 'stage': 'confirmed'},
                            {'$set': {'stage': 'open'}})
                    if record and record.get('selection_id'):
                        selection = await db.db.owner_bulletin_selections.find_one(
                            {'_id': record['selection_id'], 'owner_id': callback.from_user.id})
                        keep = [selection['message_id']] if selection else []
                        await _cleanup_bulletin_messages(bot, callback.message.chat.id,
                            record.get('cleanup_messages', []), keep=keep + [callback.message.message_id])
                try:
                    await callback.answer('Отменено' if cancelled else 'Подтверждение уже недоступно')
                except Exception as exc:
                    # An expired callback acknowledgement must not prevent the
                    # now-cancelled message from being closed.
                    logger.debug('Не удалось подтвердить отмену кнопки: %s', type(exc).__name__)
                try:
                    await callback.message.delete()
                except Exception as exc:
                    logger.debug('Не удалось удалить отменённое подтверждение: %s', type(exc).__name__)
                    # If Telegram refuses deletion, replace the buttons with a
                    # neutral status; an absent record may have been processed.
                    text = ('Отменено. Действие не запущено.' if cancelled else
                            'Подтверждение недоступно. Если действие уже запускалось, проверь его результат.')
                    try:
                        await callback.message.edit_text(text, reply_markup=None, parse_mode=None)
                    except Exception as edit_exc:
                        # It may already have been deleted by a duplicate click.
                        logger.debug('Не удалось закрыть подтверждение: %s', type(edit_exc).__name__)
                return
            from pymongo import ReturnDocument
            record = await db.db.owner_panel_confirmations.find_one_and_update(
                query, {'$set': {'stage': 'running'}}, return_document=ReturnDocument.AFTER)
            if not record:
                await callback.answer('Уже выполнено или подтверждение устарело.', show_alert=True)
                return
            await callback.answer('Выполняю')
            await callback.message.edit_text('Выполняю действие. Повторное нажатие не запустит его снова.', parse_mode=None)
            message = proxy(callback.message, callback.from_user)
            name, data = record['action'], record['data']
            if name == 'points':
                if not data.get('allow_new') and not await db.db.economy.find_one({'chat_id': data['chat_id'], 'user_id': data['player_id']}):
                    await message.answer('Игрок больше не найден в выбранной группе.', parse_mode=None)
                else:
                    # One-use confirmation ID also makes the ledger insertion idempotent.
                    await db.db.economy.insert_one({'_id': 'owner-panel:' + token, 'game_type': 'promo',
                        'chat_id': data['chat_id'], 'user_id': data['player_id'], 'user_name': data['player_name'],
                        'score': data['amount'], 'date': get_msk_now()})
                    await message.answer(f'Очки изменены на {data["amount"]:+d} для игрока {data["player_id"]} в группе {data["chat_id"]}.', parse_mode=None)
            elif name == 'draw':
                from handlers.image_gen import process_image_request
                await process_image_request(message, data['query'])
            elif name == 'image_probe':
                from handlers.image_gen import cmd_image_probe
                await cmd_image_probe(message)
            elif name == 'search_probe':
                from handlers.web_search import cmd_search_image_probe
                await cmd_search_image_probe(message, SimpleNamespace(args=data.get('query')))
            elif name == 'legacy_news':
                from handlers import owner_legacy_news, news_intake
                if not owner_legacy_news.enabled() or owner_legacy_news.flag_snapshot() != data['mode_flags']:
                    await message.answer('Настройки старого режима изменились. Материал не сохранён; открой раздел и проверь настройки заново.', parse_mode=None)
                else:
                    message.message_id = data['original_message_id']
                    message.text = data['command_text']
                    message.reply_to_message = (SimpleNamespace(text=data['reply_text'], caption=None)
                                                if data['reply_text'] is not None else None)
                    await news_intake.add_news(message)
            elif name == 'legacy_digest':
                from handlers import owner_legacy_news, news_intake
                if not owner_legacy_news.enabled() or not owner_legacy_news.queue_enabled():
                    await message.answer('Дополнительный режим или его очередь выключены. Дайджест не поставлен в очередь.', parse_mode=None)
                else:
                    message.text = '/news_digest ' + ' '.join(data['ids'])
                    await news_intake.create_digest(message)
            elif name == 'remove_news_video':
                from handlers import news_owner_drafts
                if not await owner_trial.drafts_enabled(db.db):
                    await message.answer('Подготовка сценариев выключена.', parse_mode=None)
                else:
                    result = await owner_drafts.remove_video(db.db, callback.from_user.id,
                                                             data['number'], data['revision'])
                    if result == 'stale':
                        await message.answer('Версия изменилась. Открой черновик заново.', parse_mode=None)
                    else:
                        await message.answer('Видеофрагмент убран.' if result == 'saved'
                                             else 'Видеофрагмента нет.', parse_mode=None)
                        await news_owner_drafts.show(proxy(message, callback.from_user),
                                                     data['number'], panel_mode=True)
            elif name in ('noimage', 'nofocus'):
                from handlers import news_owner_drafts
                message.for_program = data.get('for_program', False)
                message.text = f'/news_{name} {data["number"]} {data["revision"]}'
                fn = news_owner_drafts.remove_image if name == 'noimage' else news_owner_drafts.remove_focus
                await fn(message)
                # The result is already shown in a fresh card (or an error message).
                # Do not leave a permanent 'Выполняю' message in the chat.
                try:
                    await callback.message.delete()
                except Exception:
                    pass  # Deletion is best-effort and must not repeat the mutation.
            elif name in ('approve_draft', 'approve_program'):
                from handlers import news_owner_drafts
                command = '/news_approve' if name == 'approve_draft' else '/news_program_approve'
                message.text = f'{command} {data["number"]} {data["revision"]}'
                fn = news_owner_drafts.approve_draft if name == 'approve_draft' else news_owner_drafts.approve_program
                await fn(message)
            elif name == 'trial':
                from handlers.news_owner_trial import submit_trial
                message.text = data['content']
                await submit_trial(message)
            elif name == 'trial_next':
                from handlers.news_owner_trial import next_trial
                message.text = '/news_trial_next ' + data['finished_id']
                await next_trial(message)
            elif name == 'collect_bulletin_sources':
                from handlers import owner_bulletin_panel
                await owner_bulletin_panel.collect_selected(message, callback.from_user.id, data)
            elif name == 'run_bulletin_editor':
                from handlers import owner_bulletin_panel
                await owner_bulletin_panel.run_editor(message, callback.from_user.id, data)
            elif name == 'use_news_image':
                from handlers import news_owner_drafts
                if not await owner_trial.drafts_enabled(db.db):
                    await message.answer('Подготовка сценариев выключена.', parse_mode=None)
                else:
                    result = await owner_drafts.set_image(db.db, callback.from_user.id,
                        data['number'], data['revision'], data['payload'])
                    if result == 'saved':
                        await message.answer('Фото добавлено в черновик. Проверь кадрирование и отдельно '
                                             'подтверди рендер.', parse_mode=None)
                        await news_owner_drafts.show(proxy(message, callback.from_user),
                                                     data['number'], panel_mode=True)
                    elif result == 'not_ready':
                        await message.answer('Черновик не готов принять фото. Открой его заново.', parse_mode=None)
                    else:
                        await message.answer('Версия изменилась; фото не добавлено. Открой черновик заново.',
                                             parse_mode=None)
            elif name == 'use_news_video':
                from handlers import news_owner_drafts
                if not await owner_trial.drafts_enabled(db.db):
                    await message.answer('Подготовка сценариев выключена.', parse_mode=None)
                else:
                    result = await owner_drafts.set_video(db.db, callback.from_user.id,
                        data['number'], data['revision'], data['digest'])
                    if result == 'saved':
                        await message.answer('Фрагмент добавлен в черновик: он прозвучит в паузе между '
                                             'репликами. Отдельно подтверди рендер сюжета.', parse_mode=None)
                        await news_owner_drafts.show(proxy(message, callback.from_user),
                                                     data['number'], panel_mode=True)
                    elif result == 'not_ready':
                        await message.answer('Черновик не готов принять фрагмент. Открой его заново.', parse_mode=None)
                    else:
                        await message.answer('Версия изменилась; фрагмент не добавлен. Открой черновик заново.',
                                             parse_mode=None)
            elif name == 'use_manual_bulletin_video':
                from news_prototype import owner_bulletin, owner_bulletin_manual_video
                from handlers import owner_bulletin_panel
                if not await owner_trial.drafts_enabled(db.db):
                    await message.answer('Подготовка сценариев выключена.', parse_mode=None)
                else:
                    result = await owner_bulletin_manual_video.attach(db.db, callback.from_user.id,
                        data['number'], data['revision'], data['section_id'], data['digest'])
                    if result == 'selected':
                        await message.answer('Фрагмент добавлен. Проверь сценарий и отдельно подтверди рендер.', parse_mode=None)
                        await owner_bulletin_panel.show_review(message, callback.from_user.id,
                            await owner_bulletin.get(db.db, callback.from_user.id, data['number']))
                    else:
                        await message.answer('Версия изменилась; фрагмент не добавлен. Открой вестник заново.', parse_mode=None)
            elif name == 'review_bulletin_video':
                from handlers import owner_bulletin_panel
                await owner_bulletin_panel.video_review_confirmed(message, callback.from_user.id, data, bot)
            elif name == 'use_bulletin_video':
                from handlers import owner_bulletin_panel
                await owner_bulletin_panel.use_video_confirmed(message, callback.from_user.id, data)
            elif name in ('render_bulletin', 'shorten_bulletin'):
                from handlers import owner_bulletin_panel
                fn = owner_bulletin_panel.render_confirmed if name == 'render_bulletin' else owner_bulletin_panel.shorten_confirmed
                await fn(message, callback.from_user.id, data)
            elif name == 'general_auto_on':
                from news_prototype import general_auto
                from handlers import general_news_panel
                try:
                    changed = await general_auto.set_enabled(db.db, True, expected_version=data['version'])
                except ValueError:
                    await message.answer('Автоотбор не включён: нужны работающий режим сценариев и настроенные ключи Gemini и Groq.', parse_mode=None)
                else:
                    await message.answer(
                        'Автоотбор включён. Рендер и публикация по-прежнему требуют отдельного решения.'
                        if changed else 'Подтверждение устарело. Открой настройки автоотбора заново.',
                        parse_mode=None, reply_markup=general_news_panel.home_markup())
            elif name == 'general_run_once':
                from handlers import general_news_panel
                await general_news_panel.run_once_confirmed(callback.message, callback.from_user.id)
            elif name == 'general_prepare':
                from handlers import general_news_panel
                await general_news_panel.prepare_confirmed(message, callback.from_user.id, data['key'])
            elif name == 'prepare_bulletin':
                from handlers import owner_bulletin_panel
                await owner_bulletin_panel.prepare_selected(message, callback.from_user.id, data)
            elif name == 'build_program':
                from news_prototype import owner_program
                from handlers import news_owner_drafts
                if not await owner_trial.drafts_enabled(db.db):
                    await message.answer('Подготовка сценариев выключена.', parse_mode=None)
                else:
                    for number in data['draft_ids']:
                        draft = await owner_drafts.get(db.db, callback.from_user.id, number)
                        if not await owner_program.eligible_draft(db.db, callback.from_user.id, draft) or draft.get('revision') != data['revisions'].get(str(number)):
                            await message.answer('Один из выбранных черновиков изменился. Проверь его и выбери заново.', parse_mode=None)
                            break
                    else:
                        # A confirmation message ID is unique in this Telegram chat.
                        program_id = callback.message.message_id
                        await owner_program.create(db.db, callback.from_user.id, program_id, data['draft_ids'])
                        program = await owner_program.get(db.db, callback.from_user.id, program_id)
                        await news_owner_drafts.show_program(message, program_id, program=program, panel_mode=True)
            elif name == 'snowball_purge':
                from handlers import snowball_owner_panel
                report = await snowball_owner_panel.run_purge(db)
                await message.answer(
                    '🧹 Сезоны старше текущего удалены:\n'
                    f'· профилей: {report.get("profiles", 0)}\n'
                    f'· участников: {report.get("participants", 0)}\n'
                    f'· журнала: {report.get("journal", 0)}', parse_mode=None)
            elif name in ('snowball_chat_on', 'snowball_chat_off'):
                from handlers import snowball_owner_panel
                changed = await snowball_owner_panel.run_chat_toggle(db, name == 'snowball_chat_on')
                await message.answer(
                    f'💬 Бесед переключено: {changed}. Обнови экран «Беседы» в пульте.',
                    parse_mode=None)
            elif name == 'snowball_chat_one':
                from handlers import snowball_owner_panel
                changed = await snowball_owner_panel.run_chat_toggle_one(
                    db, int(data['chat_id']), bool(data['enabled']))
                title = data.get('title') or data['chat_id']
                await message.answer(
                    f'💬 Беседа «{title}»: '
                    + ('переключено. Обнови экран «Беседы» в пульте.'
                       if changed else 'уже была в нужном состоянии.'),
                    parse_mode=None)
            elif name == 'snowball_grant':
                from handlers import snowball_owner_panel
                try:
                    result = await snowball_owner_panel.run_grant(
                        db, data['target_tg_id'], data['kind'], data['amount'])
                except ValueError as exc:
                    await message.answer(str(exc), parse_mode=None)
                else:
                    symbol = snowball_owner_panel.GRANT_SYMBOLS[result['kind']]
                    name_of = data.get('target_name') or str(result['tg_id'])
                    await message.answer(
                        f'➕ Выдано {result["amount"]} {symbol} игроку {name_of} — '
                        f'сейчас {result["value"]} {symbol}.', parse_mode=None)
            else:
                raise ValueError('Неизвестное действие')
            await db.db.owner_panel_confirmations.update_one({'_id': token, 'stage': 'running'}, {'$set': {'stage': 'done'}})
            if name in ('collect_bulletin_sources', 'prepare_bulletin', 'run_bulletin_editor'):
                # Results have been sent; remove only this flow's obsolete bot
                # messages. Failure to delete must never repeat the operation.
                await _cleanup_bulletin_messages(bot, callback.message.chat.id,
                    record.get('cleanup_messages', []), keep=[callback.message.message_id])
                try:
                    await callback.message.delete()
                except Exception as exc:
                    logger.debug('Не удалось убрать подтверждение вестника: %s', type(exc).__name__)
                    try:
                        await callback.message.edit_text('Действие завершено. Результат ниже.', reply_markup=None, parse_mode=None)
                    except Exception as edit_error:
                        logger.debug('Не удалось обновить экран инструмента: %s', type(edit_error).__name__)
            return
        await callback.answer('Неизвестное действие.', show_alert=True)
    except Exception as exc:
        logger.warning('Не удалось выполнить действие владельца: %s', type(exc).__name__)
        try:
            await callback.answer('Не удалось выполнить действие. Проверь состояние в панели.', show_alert=True)
        except Exception:
            try:
                await callback.message.answer('Не удалось подтвердить результат. Проверь состояние в панели; не повторяй действие вслепую.', parse_mode=None)
            except Exception as answer_error:
                logger.debug('Не удалось сообщить о неподтверждённом результате: %s',
                             type(answer_error).__name__)
