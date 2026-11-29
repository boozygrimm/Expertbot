"""Owner-only, explicitly confirmed text & photo posting to an approved group from /panel."""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import io
import logging
import re
import secrets
from urllib.parse import urlsplit

from aiogram import F, Router, types
from aiogram.exceptions import TelegramBadRequest, TelegramForbiddenError, TelegramRetryAfter
from aiogram.fsm.context import FSMContext
from aiogram.utils.keyboard import InlineKeyboardBuilder
from pymongo import ReturnDocument

from database import db
from handlers import owner_tools_panel as tools
from handlers.owner_nav import add_nav

router = Router()
logger = logging.getLogger(__name__)

PAGE_SIZE = 8
MAX_TEXT_LEN = 4096
MAX_CAPTION_LEN = 1024
MAX_IMAGE_DOC_BYTES = 10 * 1024 * 1024
MAX_VIDEO_DOC_BYTES = 20 * 1024 * 1024
IMAGE_MIME_TYPES = frozenset({'image/jpeg', 'image/png', 'image/webp', 'image/jpg'})
VIDEO_MIME_TYPES = frozenset({'video/mp4'})


class _LimitedPostBuffer(io.BytesIO):
    def __init__(self, max_bytes: int):
        super().__init__()
        self._max_bytes = max_bytes

    def write(self, data):
        if self.tell() + len(data) > self._max_bytes:
            raise ValueError('Файл слишком большой')
        return super().write(data)


def _owner(user, chat) -> bool:
    return tools.authorized(user, chat)


def _buttons(builder: InlineKeyboardBuilder) -> types.InlineKeyboardMarkup:
    builder.adjust(1)
    return builder.as_markup()


def _chat_id(value: object) -> int:
    if not isinstance(value, int) or isinstance(value, bool) or not -(2**63) <= value < 0:
        raise ValueError('Группа недоступна')
    return int(value)


async def _group_info(bot, chat_id: int) -> tuple[str, str | None]:
    """Verify approved group status in DB and the bot's current membership."""
    chat_id = _chat_id(chat_id)
    if not await db.auth_chats.find_one({'chat_id': chat_id, 'status': 'approved'}):
        raise ValueError('Группа больше не разрешена')
    chat = await bot.get_chat(chat_id)
    if chat.id != chat_id or chat.type not in ('group', 'supergroup'):
        raise ValueError('Это не разрешённая группа')
    me = await bot.get_me()
    member = await bot.get_chat_member(chat_id, me.id)
    status = getattr(member, 'status', None)
    if status not in ('creator', 'administrator', 'member', 'restricted') or (
            status == 'restricted' and not getattr(member, 'is_member', False)):
        raise ValueError('Бот больше не состоит в группе')
    title = str(chat.title or 'Без названия')[:100]
    username = getattr(chat, 'username', None)
    return title, (str(username).strip().lstrip('@') if username else None)


async def _group(bot, chat_id: int) -> str:
    title, _ = await _group_info(bot, chat_id)
    return title


_PRIVATE_LINK_RE = re.compile(r'^/c/(\d+)/(?:(\d+)/)?(\d+)/?$')
_PUBLIC_LINK_RE = re.compile(r'^/([A-Za-z][A-Za-z0-9_]{3,31})/(?:(\d+)/)?(\d+)/?$')


def parse_reply_target(raw_text: str, target_chat_id: int, target_username: str | None = None) -> tuple[int | None, str | None]:
    """Parse a Telegram message link (or plain message ID) for the selected group.

    Returns (message_id, error_text).
    """
    raw = (raw_text or '').strip()
    if not raw:
        return None, 'Пришли ссылку на сообщение из этой группы или его числовой ID.'

    if raw.isascii() and raw.isdigit():
        msg_id = int(raw)
        if 1 <= msg_id <= 2**31 - 1:
            return msg_id, None
        return None, 'Некорректный ID сообщения.'

    # Extract URL if user pasted extra text around the link
    candidate = raw
    url_match = re.search(r'(?:https?://)?(?:t\.me|telegram\.me)/\S+', raw, re.IGNORECASE)
    if url_match:
        candidate = url_match.group(0)
    if not candidate.lower().startswith(('http://', 'https://')):
        candidate = 'https://' + candidate

    parts = urlsplit(candidate)
    host = (parts.hostname or '').lower()
    if host not in ('t.me', 'telegram.me', 'www.t.me', 'www.telegram.me'):
        return None, (
            'Не похоже на ссылку Telegram. Скопируй ссылку прямо на сообщение в группе '
            '(вида https://t.me/c/.../123 или https://t.me/chat_name/123) либо пришли числовой ID.'
        )

    path = parts.path or ''
    m_priv = _PRIVATE_LINK_RE.match(path)
    if m_priv:
        link_chat_id = int(f'-100{m_priv.group(1)}')
        msg_id = int(m_priv.group(3))
        if link_chat_id != target_chat_id:
            return None, (
                f'Эта ссылка ведёт в другую группу (ID {link_chat_id}), '
                f'а выбрана группа ID {target_chat_id}. Пришли ссылку из нужного чата.'
            )
        if not 1 <= msg_id <= 2**31 - 1:
            return None, 'Некорректный номер сообщения в ссылке.'
        return msg_id, None

    m_pub = _PUBLIC_LINK_RE.match(path)
    if m_pub:
        link_user = m_pub.group(1)
        msg_id = int(m_pub.group(3))
        if target_username and link_user.lower() != target_username.lower():
            return None, (
                f'Эта ссылка ведёт в другой чат (@{link_user}), '
                f'а выбрана группа @{target_username}. Пришли ссылку из нужного чата.'
            )
        if not 1 <= msg_id <= 2**31 - 1:
            return None, 'Некорректный номер сообщения в ссылке.'
        return msg_id, None

    return None, (
        'Не удалось распознать номер сообщения в ссылке. '
        'Нужна ссылка на конкретное сообщение (например, https://t.me/c/123456/789).'
    )


def _serialize_entities(entities) -> list[dict]:
    result: list[dict] = []
    for item in entities or []:
        if hasattr(item, 'model_dump'):
            result.append(item.model_dump(exclude_none=True))
        elif isinstance(item, dict):
            result.append(dict(item))
    return result


def _deserialize_entities(raw) -> list[types.MessageEntity] | None:
    if not raw:
        return None
    result: list[types.MessageEntity] = []
    for item in raw:
        if isinstance(item, types.MessageEntity):
            result.append(item)
        elif isinstance(item, dict):
            try:
                result.append(types.MessageEntity.model_validate(item))
            except Exception:
                continue
    return result or None


async def cleanup_bot_messages(bot, chat_id: int, message_ids, *, keep=()) -> None:
    """Best-effort deletion of service messages created by this bot during the flow."""
    if bot is None:
        return
    kept = set(keep)
    for message_id in dict.fromkeys(message_ids or []):
        if type(message_id) is not int or message_id <= 0 or message_id in kept:
            continue
        try:
            await bot.delete_message(chat_id=chat_id, message_id=message_id)
        except Exception as exc:
            logger.debug('Не удалось удалить служебное сообщение поста: %s', type(exc).__name__)


async def track_bot_message(state: FSMContext, token: str | None, sent, bot, chat_id: int) -> None:
    """Track bot-created service messages for the current post-input session."""
    message_id = getattr(sent, 'message_id', None)
    if type(message_id) is not int or message_id <= 0:
        return
    async with tools._input_lock:
        current = await state.get_data()
        active = (
            isinstance(current, dict)
            and current.get('action') in ('owner_send_post', 'owner_send_post_reply_link')
            and current.get('input_token') == token
        )
        if active:
            ids = list(current.get('post_bot_messages') or [])
            if message_id not in ids:
                ids.append(message_id)
                await state.update_data(post_bot_messages=ids)
    if not active:
        await cleanup_bot_messages(bot, chat_id, [message_id])


async def input_notice(message: types.Message, state: FSMContext, data: dict, text: str):
    sent = await message.answer(text, parse_mode=None)
    await track_bot_message(state, data.get('input_token'), sent, message.bot, message.chat.id)
    return sent


async def _list(callback: types.CallbackQuery, page: int, *, bot=None, replace: bool = False, answered: bool = False) -> None:
    if page < 0 or page > 10000:
        raise ValueError('Неверная страница')
    rows = await db.auth_chats.find(
        {'status': 'approved', 'chat_id': {'$lt': 0}},
        {'chat_id': 1, 'title': 1},
    ).sort('chat_id', 1).skip(page * PAGE_SIZE).limit(PAGE_SIZE + 1).to_list(length=PAGE_SIZE + 1)
    if page and not rows:
        return await callback.answer('Страница пуста. Открой список заново.', show_alert=True)
    b = InlineKeyboardBuilder()
    displayed = 0
    for row in rows[:PAGE_SIZE]:
        try:
            cid = _chat_id(row.get('chat_id'))
        except ValueError:
            continue
        title = str(row.get('title') or 'Группа')[:55]
        b.button(text=f'{title} · {cid}', callback_data=f'opost:chat:{cid}')
        displayed += 1
    if page:
        b.button(text='⬅️ Предыдущая страница', callback_data=f'opost:page:{page - 1}')
    if len(rows) > PAGE_SIZE:
        b.button(text='➡️ Следующая страница', callback_data=f'opost:page:{page + 1}')
    if displayed:
        b.button(text='🧹 Почистить старые группы', callback_data='opost:cleanup')
    b.adjust(1)
    add_nav(b, back='owner_panel:home', back_label='‹ Пульт', refresh=f'opost:page:{page}')
    if not answered:
        await callback.answer()
    text = (
        '✉️ Пост в чат\nПульт › Пост в чат\n\n'
        'Выбери разрешённую группу. После выбора сможешь прислать текст или картинку '
        '(с подписью или без) — отправка произойдёт только после подтверждения.'
        if displayed else
        'На этой странице нет доступных групп. Проверь другие страницы или доступ к группам в пульте.'
        if rows else
        'Разрешённых групп не найдено. Проверь доступ к группам в пульте. '
        'Публикация всегда требует отдельного подтверждения.'
    )
    await callback.message.answer(text, reply_markup=_buttons(b), parse_mode=None)
    if replace:
        await cleanup_bot_messages(bot, callback.message.chat.id, [callback.message.message_id])


async def _open_post_prompt(
    callback: types.CallbackQuery,
    state: FSMContext,
    chat_id: int,
    title: str,
    *,
    reply_to_message_id: int | None = None,
    replace_ids=None,
) -> None:
    reply_line = (
        f'↩️ Ответом на сообщение #{reply_to_message_id}\n\n'
        if reply_to_message_id else ''
    )
    prompt = (
        f'📝 Сообщение в группу «{title}» (ID {chat_id})\n'
        f'{reply_line}'
        'Пришли то, что нужно отправить от имени бота:\n'
        '• текст (жирный, курсив, ссылки, спойлеры и эмодзи сохранятся),\n'
        '• картинку (фото или файл PNG/JPG/WebP до 10 МБ) — с подписью или без,\n'
        '• видео (обычное видео или MP4-файл до 20 МБ) — с подписью или без,\n'
        '• кружок (видеосообщение),\n'
        '• GIF (анимацию) — с подписью или без,\n'
        '• стикер или голосовое сообщение.\n\n'
        'Публикация — только после отдельного подтверждения.'
    )
    await tools.ask(
        callback,
        state,
        'owner_send_post',
        prompt,
        chat_id=chat_id,
        title=title,
        reply_to_message_id=reply_to_message_id,
    )
    if replace_ids:
        await cleanup_bot_messages(callback.message.bot, callback.message.chat.id, replace_ids)


async def _open_reply_link_prompt(
    callback: types.CallbackQuery,
    state: FSMContext,
    chat_id: int,
    title: str,
    *,
    replace_ids=None,
) -> None:
    prompt = (
        f'↩️ Ответ на сообщение в группе «{title}» (ID {chat_id})\n\n'
        'Пришли ссылку на сообщение, на которое должен ответить бот '
        '(в группе нажми на сообщение → «Копировать ссылку»):\n'
        '• вида https://t.me/c/1234567890/456\n'
        '• или вида https://t.me/имя_чата/456\n'
        '• или просто числовой ID сообщения (например, 456).\n\n'
        'После этого пришлёшь сам ответ (текст, фото, видео, кружок, GIF, стикер или голосовое).'
    )
    await tools.ask(callback, state, 'owner_send_post_reply_link', prompt, chat_id=chat_id, title=title)
    if replace_ids:
        await cleanup_bot_messages(callback.message.bot, callback.message.chat.id, replace_ids)


async def receive_reply_link(message: types.Message, state: FSMContext, data: dict) -> None:
    if not _owner(message.from_user, message.chat):
        return
    try:
        title, username = await _group_info(message.bot, data['chat_id'])
    except Exception:
        return await input_notice(message, state, data, 'Группа больше недоступна или бот из неё вышел. В группу ничего не отправлено.')

    msg_id, err = parse_reply_target(message.text or '', data['chat_id'], target_username=username)
    if err or not msg_id:
        return await input_notice(message, state, data, err or 'Не удалось распознать ссылку.')

    new_token = secrets.token_hex(8)
    async with tools._input_lock:
        current = await state.get_data()
        if (current.get('action') != 'owner_send_post_reply_link'
                or current.get('input_token') != data.get('input_token')):
            return
        prev_bot_msgs = list(current.get('post_bot_messages') or [])
        await state.set_state(tools.OwnerInput.waiting)
        await state.update_data(
            action='owner_send_post',
            input_token=new_token,
            chat_id=data['chat_id'],
            title=title,
            reply_to_message_id=msg_id,
            post_bot_messages=prev_bot_msgs,
        )

    builder = InlineKeyboardBuilder()
    builder.button(text='⭕ Сделать кружок из видео', callback_data=f'ovideo:reply_note:{data["chat_id"]}:{msg_id}')
    builder.button(text='❌ Отменить ввод', callback_data=f'owner_tools:cancel_input:{new_token}')
    builder.adjust(1)
    sent = await message.answer(
        f'↩️ Выбран ответ на сообщение #{msg_id} в группе «{title}».\n\n'
        'Теперь пришли сам ответ от имени бота: текст (с форматированием), фото, видео (или MP4), кружок, GIF, стикер или голосовое.\n'
        'Если нужно превратить обычное видео в кружок — нажми кнопку ниже.\n'
        'Публикация — только после отдельного подтверждения.',
        reply_markup=builder.as_markup(),
        parse_mode=None,
        disable_web_page_preview=True,
    )
    await track_bot_message(state, new_token, sent, message.bot, message.chat.id)


async def _create_confirmation(
    message: types.Message,
    state: FSMContext,
    data: dict,
    *,
    title: str,
    kind: str,
    text: str | None = None,
    file_id: str | None = None,
    photo_source: str = 'photo',
    video_source: str = 'video',
    caption: str | None = None,
    entities: list[dict] | None = None,
) -> None:
    async with tools._input_lock:
        current = await state.get_data()
        if current.get('action') != 'owner_send_post' or current.get('input_token') != data.get('input_token'):
            return
        cleanup_ids = list(current.get('post_bot_messages') or [])
        await state.clear()

    token = secrets.token_hex(16)
    now = datetime.now(timezone.utc)
    await db.db.owner_post_confirmations.delete_many({'expires_at': {'$lt': now}})

    preview_msg = None
    try:
        if kind == 'photo' and photo_source == 'photo' and file_id:
            preview_msg = await message.bot.send_photo(
                chat_id=message.chat.id,
                photo=file_id,
                caption=caption or None,
                caption_entities=_deserialize_entities(entities),
                parse_mode=None,
            )
        elif kind == 'video' and video_source == 'video' and file_id:
            preview_msg = await message.bot.send_video(
                chat_id=message.chat.id,
                video=file_id,
                caption=caption or None,
                caption_entities=_deserialize_entities(entities),
                parse_mode=None,
            )
        elif kind == 'video_note' and file_id:
            preview_msg = await message.bot.send_video_note(
                chat_id=message.chat.id,
                video_note=file_id,
            )
        elif kind == 'animation' and file_id:
            preview_msg = await message.bot.send_animation(
                chat_id=message.chat.id,
                animation=file_id,
                caption=caption or None,
                caption_entities=_deserialize_entities(entities),
                parse_mode=None,
            )
        elif kind == 'sticker' and file_id:
            preview_msg = await message.bot.send_sticker(
                chat_id=message.chat.id,
                sticker=file_id,
            )
        elif kind == 'voice' and file_id:
            preview_msg = await message.bot.send_voice(
                chat_id=message.chat.id,
                voice=file_id,
                caption=caption or None,
                caption_entities=_deserialize_entities(entities),
                parse_mode=None,
            )
        if getattr(preview_msg, 'message_id', None):
            cleanup_ids.append(preview_msg.message_id)
    except Exception as exc:
        logger.debug('Не удалось отправить предпросмотр (%s): %s', kind, type(exc).__name__)

    reply_to_id = data.get('reply_to_message_id')
    if type(reply_to_id) is not int or reply_to_id <= 0:
        reply_to_id = None

    confirmation = {
        '_id': token,
        'owner_id': message.from_user.id,
        'chat_id': data['chat_id'],
        'title': title,
        'kind': kind,
        'text': text,
        'file_id': file_id,
        'photo_source': photo_source,
        'video_source': video_source,
        'caption': caption,
        'entities': entities or [],
        'reply_to_message_id': reply_to_id,
        'stage': 'ready',
        'expires_at': now + timedelta(minutes=15),
        'cleanup_ids': cleanup_ids,
    }
    await db.db.owner_post_confirmations.insert_one(confirmation)

    b = InlineKeyboardBuilder()
    b.button(text='✅ Отправить в этот чат', callback_data=f'opost:send:{token}')
    b.button(text='🔄 Изменить сообщение', callback_data=f'opost:retry:{token}')
    b.button(text='❌ Отмена', callback_data=f'opost:cancel:{token}')

    reply_note = f'\n↩️ Ответом на сообщение #{reply_to_id}' if reply_to_id else ''

    if kind == 'text':
        preview_excerpt = (text or '')[:3200]
        ellipsis = '…' if text and len(text) > 3200 else ''
        summary = (
            f'Отправить текстовое сообщение от имени бота в группу «{title}» (ID {data["chat_id"]})?{reply_note}\n\n'
            f'———\n{preview_excerpt}{ellipsis}\n———\n\n'
            'Проверь текст и чат. Это увидят участники группы.'
        )
    elif kind == 'photo':
        caption_note = f'\nПодпись: {caption}' if caption else '\nБез подписи.'
        file_note = '\nФайл будет отправлен как картинка.' if photo_source == 'document' else ''
        summary = (
            f'Отправить картинку от имени бота в группу «{title}» (ID {data["chat_id"]})?{reply_note}'
            f'{caption_note}{file_note}\n'
            'Проверь картинку и чат. Это увидят участники группы.'
        )
    elif kind == 'video':
        caption_note = f'\nПодпись: {caption}' if caption else '\nБез подписи.'
        file_note = '\nФайл будет отправлен как обычное видео.' if video_source == 'document' else ''
        summary = (
            f'Отправить видео от имени бота в группу «{title}» (ID {data["chat_id"]})?{reply_note}'
            f'{caption_note}{file_note}\n'
            'Проверь видео и чат. Это увидят участники группы.'
        )
    elif kind == 'video_note':
        summary = (
            f'Отправить кружок от имени бота в группу «{title}» (ID {data["chat_id"]})?{reply_note}\n'
            'Проверь кружок и чат. Это увидят участники группы.'
        )
    elif kind == 'animation':
        caption_note = f'\nПодпись: {caption}' if caption else '\nБез подписи.'
        summary = (
            f'Отправить GIF от имени бота в группу «{title}» (ID {data["chat_id"]})?{reply_note}'
            f'{caption_note}\n'
            'Проверь GIF и чат. Это увидят участники группы.'
        )
    elif kind == 'sticker':
        summary = (
            f'Отправить стикер от имени бота в группу «{title}» (ID {data["chat_id"]})?{reply_note}\n'
            'Проверь стикер и чат. Это увидят участники группы.'
        )
    else:
        caption_note = f'\nПодпись: {caption}' if caption else ''
        summary = (
            f'Отправить голосовое сообщение от имени бота в группу «{title}» (ID {data["chat_id"]})?{reply_note}'
            f'{caption_note}\n'
            'Проверь голосовое и чат. Это увидят участники группы.'
        )
    await message.answer(summary, reply_markup=_buttons(b), parse_mode=None, disable_web_page_preview=True)


async def receive_text(message: types.Message, state: FSMContext, data: dict) -> None:
    if not _owner(message.from_user, message.chat):
        return
    raw_text = message.text or ''
    if not raw_text.strip():
        return await input_notice(message, state, data, 'Сообщение пустое. Пришли текст или картинку, либо отмени ввод.')
    if len(raw_text) > MAX_TEXT_LEN:
        return await input_notice(
            message, state, data,
            f'Текст слишком длинный ({len(raw_text)} симв., максимум {MAX_TEXT_LEN}). Сократи и пришли снова.',
        )
    try:
        title = await _group(message.bot, data['chat_id'])
    except Exception:
        return await input_notice(message, state, data, 'Группа больше недоступна или бот из неё вышел. В группу ничего не отправлено.')

    entities = _serialize_entities(getattr(message, 'entities', None))
    await _create_confirmation(
        message, state, data,
        title=title,
        kind='text',
        text=raw_text,
        entities=entities,
    )


async def receive_photo(message: types.Message, state: FSMContext, data: dict) -> None:
    if not _owner(message.from_user, message.chat):
        return
    if not message.photo:
        return await input_notice(message, state, data, 'Не удалось распознать фото. Пришли картинку ещё раз или отмени ввод.')
    caption = message.caption or ''
    if len(caption) > MAX_CAPTION_LEN:
        return await input_notice(
            message, state, data,
            f'Подпись к картинке слишком длинная ({len(caption)} симв., максимум {MAX_CAPTION_LEN}). Сократи и пришли снова.',
        )
    try:
        title = await _group(message.bot, data['chat_id'])
    except Exception:
        return await input_notice(message, state, data, 'Группа больше недоступна или бот из неё вышел. В группу ничего не отправлено.')

    best = message.photo[-1]
    entities = _serialize_entities(getattr(message, 'caption_entities', None))
    await _create_confirmation(
        message, state, data,
        title=title,
        kind='photo',
        file_id=best.file_id,
        photo_source='photo',
        caption=caption or None,
        entities=entities,
    )


async def receive_extra_media(message: types.Message, state: FSMContext, data: dict) -> None:
    if not _owner(message.from_user, message.chat):
        return
    anim = getattr(message, 'animation', None)
    sticker = getattr(message, 'sticker', None)
    voice = getattr(message, 'voice', None)
    if anim is not None:
        kind, file_id = 'animation', anim.file_id
        caption = message.caption or ''
        entities = _serialize_entities(getattr(message, 'caption_entities', None))
    elif sticker is not None:
        kind, file_id = 'sticker', sticker.file_id
        caption, entities = '', []
    elif voice is not None:
        kind, file_id = 'voice', voice.file_id
        caption = message.caption or ''
        entities = _serialize_entities(getattr(message, 'caption_entities', None))
    else:
        return await input_notice(message, state, data, 'Не удалось распознать вложение. Пришли текст, фото, GIF, стикер или голосовое.')

    if len(caption) > MAX_CAPTION_LEN:
        return await input_notice(
            message, state, data,
            f'Подпись слишком длинная ({len(caption)} симв., максимум {MAX_CAPTION_LEN}). Сократи и пришли снова.',
        )
    try:
        title = await _group(message.bot, data['chat_id'])
    except Exception:
        return await input_notice(message, state, data, 'Группа больше недоступна или бот из неё вышел. В группу ничего не отправлено.')

    await _create_confirmation(
        message, state, data,
        title=title,
        kind=kind,
        file_id=file_id,
        caption=caption or None,
        entities=entities,
    )


async def receive_media_or_doc(message: types.Message, state: FSMContext, data: dict) -> None:
    if not _owner(message.from_user, message.chat):
        return
    if getattr(message, 'animation', None) is not None:
        return await receive_extra_media(message, state, data)

    video = getattr(message, 'video', None)
    if video is not None:
        caption = message.caption or ''
        if len(caption) > MAX_CAPTION_LEN:
            return await input_notice(
                message, state, data,
                f'Подпись к видео слишком длинная ({len(caption)} симв., максимум {MAX_CAPTION_LEN}). Сократи и пришли снова.',
            )
        try:
            title = await _group(message.bot, data['chat_id'])
        except Exception:
            return await input_notice(message, state, data, 'Группа больше недоступна или бот из неё вышел. В группу ничего не отправлено.')
        entities = _serialize_entities(getattr(message, 'caption_entities', None))
        return await _create_confirmation(
            message, state, data,
            title=title,
            kind='video',
            file_id=video.file_id,
            video_source='video',
            caption=caption or None,
            entities=entities,
        )

    video_note = getattr(message, 'video_note', None)
    if video_note is not None:
        try:
            title = await _group(message.bot, data['chat_id'])
        except Exception:
            return await input_notice(message, state, data, 'Группа больше недоступна или бот из неё вышел. В группу ничего не отправлено.')
        return await _create_confirmation(
            message, state, data,
            title=title,
            kind='video_note',
            file_id=video_note.file_id,
        )

    doc = getattr(message, 'document', None)
    if doc is None:
        return await input_notice(
            message, state, data,
            'Не удалось распознать вложение. Пришли текст, фото, картинку PNG/JPG/WebP, '
            'видео (или MP4-файл), кружок, GIF, стикер или голосовое.',
        )
    mime = (getattr(doc, 'mime_type', '') or '').lower()
    file_name = (getattr(doc, 'file_name', '') or '').lower()
    size = getattr(doc, 'file_size', None)
    is_image_doc = mime in IMAGE_MIME_TYPES
    is_video_doc = mime in VIDEO_MIME_TYPES or (mime == 'application/octet-stream' and file_name.endswith('.mp4'))
    if not is_image_doc and not is_video_doc:
        return await input_notice(
            message, state, data,
            'Этот тип файла не поддерживается здесь. Пришли текст, фото, картинку PNG/JPG/WebP до 10 МБ, '
            'видео/MP4 до 20 МБ, кружок, GIF, стикер или голосовое.',
        )
    if is_image_doc:
        if type(size) is int and size > MAX_IMAGE_DOC_BYTES:
            return await input_notice(
                message, state, data,
                'Картинка слишком большая (максимум 10 МБ). Сожми её или пришли как обычное фото.',
            )
    else:
        if type(size) is int and size > MAX_VIDEO_DOC_BYTES:
            return await input_notice(
                message, state, data,
                'Видеофайл слишком большой (максимум 20 МБ для документа). Пришли его как обычное видео в Telegram.',
            )
    caption = message.caption or ''
    if len(caption) > MAX_CAPTION_LEN:
        return await input_notice(
            message, state, data,
            f'Подпись слишком длинная ({len(caption)} симв., максимум {MAX_CAPTION_LEN}). Сократи и пришли снова.',
        )
    try:
        title = await _group(message.bot, data['chat_id'])
    except Exception:
        return await input_notice(message, state, data, 'Группа больше недоступна или бот из неё вышел. В группу ничего не отправлено.')

    entities = _serialize_entities(getattr(message, 'caption_entities', None))
    if is_image_doc:
        return await _create_confirmation(
            message, state, data,
            title=title,
            kind='photo',
            file_id=doc.file_id,
            photo_source='document',
            caption=caption or None,
            entities=entities,
        )
    await _create_confirmation(
        message, state, data,
        title=title,
        kind='video',
        file_id=doc.file_id,
        video_source='document',
        caption=caption or None,
        entities=entities,
    )


@router.callback_query(F.data.startswith('opost:'))
async def action(callback: types.CallbackQuery, state: FSMContext, bot) -> None:
    if not _owner(callback.from_user, callback.message.chat if callback.message else None):
        return await callback.answer('Доступно только владельцу в личке.', show_alert=True)
    parts = (callback.data or '').split(':')
    op = parts[1] if len(parts) > 1 else ''
    try:
        if op in ('open', 'back') and len(parts) == 2:
            async with tools._input_lock:
                previous = await state.get_data()
                await state.clear()
            if isinstance(previous, dict) and previous.get('action') == 'owner_send_post':
                await cleanup_bot_messages(bot, callback.message.chat.id, previous.get('post_bot_messages'))
            return await _list(callback, 0, bot=bot, replace=(op == 'back'))

        if op == 'page' and len(parts) == 3 and parts[2].isascii() and parts[2].isdigit():
            return await _list(callback, int(parts[2]), bot=bot, replace=True)

        if op == 'cleanup' and len(parts) == 2:
            from handlers.auth import prune_stale_groups
            stats = await prune_stale_groups(bot, approved_only=False)
            await callback.answer(
                f"Удалено старых: {stats['removed']}, осталось: {stats['kept']}",
                show_alert=True,
            )
            return await _list(callback, 0, bot=bot, replace=True, answered=True)

        if op in ('chat', 'compose') and len(parts) == 3:
            chat_id = int(parts[2])
            title = await _group(bot, chat_id)
            return await _open_post_prompt(
                callback, state, chat_id, title,
                replace_ids=[callback.message.message_id],
            )

        if op == 'reply' and len(parts) == 3:
            chat_id = int(parts[2])
            title = await _group(bot, chat_id)
            return await _open_reply_link_prompt(
                callback, state, chat_id, title,
                replace_ids=[callback.message.message_id],
            )

        if op not in ('send', 'cancel', 'retry') or len(parts) != 3 or len(parts[2]) != 32 or any(c not in '0123456789abcdef' for c in parts[2]):
            raise ValueError('Неверная кнопка')

        token = parts[2]
        query: dict = {'_id': token, 'owner_id': callback.from_user.id, 'stage': 'ready'}
        if op == 'send':
            query['expires_at'] = {'$gt': datetime.now(timezone.utc)}

        record = await db.db.owner_post_confirmations.find_one(query)
        if not record:
            return await callback.answer('Подтверждение уже использовано или устарело. Открой отправку заново.', show_alert=True)

        if op == 'cancel':
            res = await db.db.owner_post_confirmations.update_one(
                query,
                {'$set': {'stage': 'cancelled'}, '$unset': {'text': '', 'file_id': '', 'caption': '', 'entities': ''}},
            )
            if not res.modified_count:
                return await callback.answer('Действие уже обрабатывается. Проверь чат.', show_alert=True)
            await callback.answer('Отменено')
            await cleanup_bot_messages(bot, callback.message.chat.id, record.get('cleanup_ids'),
                                       keep=[callback.message.message_id])
            back_home = InlineKeyboardBuilder()
            add_nav(back_home, back=f"ovideo:chat:{record['chat_id']}", back_label='‹ К форматам чата')
            return await callback.message.edit_text('Отменено. В группу ничего не отправлено.',
                                                    reply_markup=back_home.as_markup(), parse_mode=None)

        if op == 'retry':
            chat_id = _chat_id(record['chat_id'])
            title = await _group(bot, chat_id)
            res = await db.db.owner_post_confirmations.update_one(
                query,
                {'$set': {'stage': 'cancelled'}, '$unset': {'text': '', 'file_id': '', 'caption': '', 'entities': ''}},
            )
            if not res.modified_count:
                return await callback.answer('Действие уже обрабатывается. Проверь чат.', show_alert=True)
            replace_ids = list(record.get('cleanup_ids') or []) + [callback.message.message_id]
            return await _open_post_prompt(
                callback,
                state,
                chat_id,
                title,
                reply_to_message_id=record.get('reply_to_message_id'),
                replace_ids=replace_ids,
            )

        # op == 'send'
        chat_id = _chat_id(record['chat_id'])
        title = await _group(bot, chat_id)
        if title != record['title']:
            return await callback.answer('Название группы изменилось. Открой отправку заново.', show_alert=True)

        claimed = await db.db.owner_post_confirmations.find_one_and_update(
            query,
            {'$set': {'stage': 'sending'}},
            return_document=ReturnDocument.AFTER,
        )
        if not claimed:
            return await callback.answer('Действие уже обрабатывается. Проверь чат.', show_alert=True)

        try:
            await callback.answer('Отправляю')
        except Exception as exc:
            logger.debug('Не удалось подтвердить нажатие: %s', type(exc).__name__)

        entities = _deserialize_entities(claimed.get('entities'))
        reply_to_id = claimed.get('reply_to_message_id')
        reply_kwargs = {'reply_to_message_id': int(reply_to_id)} if isinstance(reply_to_id, int) and not isinstance(reply_to_id, bool) and reply_to_id > 0 else {}
        try:
            if claimed['kind'] == 'text':
                sent = await bot.send_message(
                    chat_id=chat_id,
                    text=claimed['text'],
                    entities=entities,
                    parse_mode=None,
                    **reply_kwargs,
                )
            elif claimed['kind'] == 'video':
                if claimed.get('video_source') == 'document':
                    buf = _LimitedPostBuffer(MAX_VIDEO_DOC_BYTES)
                    await asyncio.wait_for(bot.download(claimed['file_id'], destination=buf), timeout=120)
                    payload = buf.getvalue()
                    if not payload or len(payload) > MAX_VIDEO_DOC_BYTES or payload[4:8] != b'ftyp':
                        raise ValueError('Некорректный MP4-файл')
                    sent = await bot.send_video(
                        chat_id=chat_id,
                        video=types.BufferedInputFile(payload, filename='video.mp4'),
                        caption=claimed.get('caption') or None,
                        caption_entities=entities,
                        parse_mode=None,
                        **reply_kwargs,
                    )
                else:
                    sent = await bot.send_video(
                        chat_id=chat_id,
                        video=claimed['file_id'],
                        caption=claimed.get('caption') or None,
                        caption_entities=entities,
                        parse_mode=None,
                        **reply_kwargs,
                    )
            elif claimed['kind'] == 'video_note':
                sent = await bot.send_video_note(
                    chat_id=chat_id,
                    video_note=claimed['file_id'],
                    **reply_kwargs,
                )
            elif claimed['kind'] == 'animation':
                sent = await bot.send_animation(
                    chat_id=chat_id,
                    animation=claimed['file_id'],
                    caption=claimed.get('caption') or None,
                    caption_entities=entities,
                    parse_mode=None,
                    **reply_kwargs,
                )
            elif claimed['kind'] == 'sticker':
                sent = await bot.send_sticker(
                    chat_id=chat_id,
                    sticker=claimed['file_id'],
                    **reply_kwargs,
                )
            elif claimed['kind'] == 'voice':
                sent = await bot.send_voice(
                    chat_id=chat_id,
                    voice=claimed['file_id'],
                    caption=claimed.get('caption') or None,
                    caption_entities=entities,
                    parse_mode=None,
                    **reply_kwargs,
                )
            elif claimed.get('photo_source') == 'document':
                buf = _LimitedPostBuffer(MAX_IMAGE_DOC_BYTES)
                await asyncio.wait_for(bot.download(claimed['file_id'], destination=buf), timeout=120)
                payload = buf.getvalue()
                if not payload or len(payload) > MAX_IMAGE_DOC_BYTES:
                    raise ValueError('Некорректный файл картинки')
                sent = await bot.send_photo(
                    chat_id=chat_id,
                    photo=types.BufferedInputFile(payload, filename='image.jpg'),
                    caption=claimed.get('caption') or None,
                    caption_entities=entities,
                    parse_mode=None,
                    **reply_kwargs,
                )
            else:
                sent = await bot.send_photo(
                    chat_id=chat_id,
                    photo=claimed['file_id'],
                    caption=claimed.get('caption') or None,
                    caption_entities=entities,
                    parse_mode=None,
                    **reply_kwargs,
                )
        except (TelegramBadRequest, TelegramForbiddenError, TelegramRetryAfter, ValueError):
            await db.db.owner_post_confirmations.update_one(
                {'_id': token, 'stage': 'sending'},
                {'$set': {'stage': 'failed'}, '$unset': {'text': '', 'file_id': '', 'caption': '', 'entities': ''}},
            )
            await cleanup_bot_messages(bot, callback.message.chat.id,
                                       list(claimed.get('cleanup_ids') or []) + [callback.message.message_id])
            hint = ' (возможно, исходное сообщение удалено или не хватает прав бота)' if reply_kwargs else ''
            return await callback.message.answer(
                f'Telegram не принял сообщение{hint}. Проверь права бота в группе и попробуй снова через «Сообщение в чат».',
                parse_mode=None,
            )
        except Exception as exc:
            logger.warning('Результат отправки поста неизвестен: %s', type(exc).__name__)
            await db.db.owner_post_confirmations.update_one(
                {'_id': token, 'stage': 'sending'},
                {'$set': {'stage': 'uncertain'}, '$unset': {'text': '', 'file_id': '', 'caption': '', 'entities': ''}},
            )
            await cleanup_bot_messages(bot, callback.message.chat.id,
                                       list(claimed.get('cleanup_ids') or []) + [callback.message.message_id])
            return await callback.message.answer(
                'Не удалось подтвердить результат. Проверь группу: сообщение могло быть отправлено. Автоматического повтора нет.',
                parse_mode=None,
            )

        try:
            await db.db.owner_post_confirmations.update_one(
                {'_id': token, 'stage': 'sending'},
                {
                    '$set': {'stage': 'sent', 'message_id': getattr(sent, 'message_id', None)},
                    '$unset': {'text': '', 'file_id': '', 'caption': '', 'entities': ''},
                },
            )
        except Exception as exc:
            logger.warning('Не удалось сохранить результат отправки поста: %s', type(exc).__name__)

        await cleanup_bot_messages(bot, callback.message.chat.id,
                                   list(claimed.get('cleanup_ids') or []) + [callback.message.message_id])
        done_labels = {
            'text': 'Сообщение отправлено',
            'photo': 'Картинка отправлена',
            'video': 'Видео отправлено',
            'video_note': 'Кружок отправлен',
            'animation': 'GIF отправлен',
            'sticker': 'Стикер отправлен',
            'voice': 'Голосовое отправлено',
        }
        done_kind = done_labels.get(claimed['kind'], 'Сообщение отправлено')
        again = InlineKeyboardBuilder()
        again.button(text='✉️ Отправить ещё в этот чат', callback_data=f'ovideo:chat:{chat_id}')
        again.adjust(1)
        add_nav(again, back='owner_panel:home', back_label='‹ Пульт')
        await callback.message.answer(
            f'✅ {done_kind} в группу «{title}» (ID {chat_id}).',
            reply_markup=again.as_markup(),
            parse_mode=None,
        )
    except ValueError:
        await callback.answer('Группа недоступна или кнопка устарела. Открой отправку заново.', show_alert=True)
    except Exception as exc:
        logger.warning('Не удалось открыть отправку поста: %s', type(exc).__name__)
        try:
            await callback.answer('Не удалось проверить группу или выполнить действие. Проверь состояние.', show_alert=True)
        except Exception as answer_error:
            logger.debug('Не удалось показать предупреждение: %s', type(answer_error).__name__)
