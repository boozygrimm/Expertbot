import asyncio
import logging
from types import SimpleNamespace
from aiogram import Router, types, F, Bot, BaseMiddleware
from aiogram.exceptions import TelegramBadRequest, TelegramForbiddenError
from aiogram.filters import Command, or_f
from aiogram.filters.chat_member_updated import ChatMemberUpdatedFilter, IS_NOT_MEMBER, MEMBER, ADMINISTRATOR
from aiogram.utils.keyboard import InlineKeyboardBuilder
from database import db
from config import ADMIN_ID

router = Router()
logger = logging.getLogger(__name__)

# --- MIDDLEWARE: ЗАЩИТА ---
class AuthMiddleware(BaseMiddleware):
    async def __call__(self, handler, event: types.Message, data: dict):
        # Пропускаем ЛС и системные события
        if not isinstance(event, types.Message) or not event.chat or event.chat.type == "private":
            return await handler(event, data)

        chat_id = event.chat.id
        doc = await db.auth_chats.find_one({"chat_id": chat_id})

        # Если чат одобрен
        if doc and doc.get("status") == "approved":
            return await handler(event, data)

        # Если не одобрен и введена команда
        if event.text and event.text.startswith('/'):
            builder = InlineKeyboardBuilder()
            builder.button(text="📩 Запросить доступ", callback_data=f"req_acc:{chat_id}")
            try:
                await event.bot.send_message(
                    chat_id,
                    "⛔ **Доступ ограничен**\n\nБот не авторизован для работы в этой группе. Напиши @BoozyGrimm.",
                    reply_markup=builder.as_markup(),
                    parse_mode="Markdown"
                )
            except Exception as e:
                logger.error(f"Ошибка отправки заглушки: {e}")
        return # Блокируем дальнейшее выполнение

# --- СОБЫТИЕ: ДОБАВЛЕНИЕ В ЧАТ ---
@router.my_chat_member(
    or_f(
        ChatMemberUpdatedFilter(member_status_changed=IS_NOT_MEMBER >> MEMBER),
        ChatMemberUpdatedFilter(member_status_changed=IS_NOT_MEMBER >> ADMINISTRATOR)
    )
)
async def bot_added_to_chat(event: types.ChatMemberUpdated):
    chat_id = event.chat.id
    chat_title = event.chat.title or "Неизвестный чат"
    
    # Сразу регистрируем чат в базе
    await db.auth_chats.update_one(
        {"chat_id": chat_id},
        {"$set": {"status": "pending", "title": chat_title}},
        upsert=True
    )

    builder = InlineKeyboardBuilder()
    builder.button(text="📩 Отправить запрос", callback_data=f"req_acc:{chat_id}")

    try:
        await event.bot.send_message(
            chat_id,
            f"👋 Привет! Я — Эксперт. Чтобы я начал работать в «{chat_title}», @BoozyGrimm должен подтвердить доступ, напиши ему.",
            reply_markup=builder.as_markup()
        )
    except Exception as e:
        logger.debug("Failed to send initial auth message to chat %s: %s", chat_id, e)

# --- СОБЫТИЕ: УДАЛЕНИЕ/ВЫХОД БОТА ИЗ ЧАТА ---
@router.my_chat_member(
    or_f(
        ChatMemberUpdatedFilter(member_status_changed=MEMBER >> IS_NOT_MEMBER),
        ChatMemberUpdatedFilter(member_status_changed=ADMINISTRATOR >> IS_NOT_MEMBER),
    )
)
async def bot_removed_from_chat(event: types.ChatMemberUpdated):
    chat_id = event.chat.id
    await db.auth_chats.delete_one({"chat_id": chat_id})
    logger.info("Удалён чат %s из auth_chats после выхода/кика бота", chat_id)


async def prune_stale_groups(bot: Bot, *, approved_only: bool = False) -> dict[str, int]:
    """Check auth_chats against Telegram and remove deleted/kicked/invalid groups.

    Transient network or rate-limit errors leave the entry untouched.
    Live groups also get their stored title refreshed.
    """
    query = {"status": "approved"} if approved_only else {}
    rows = await db.auth_chats.find(query).to_list(length=500)
    checked = 0
    removed = 0
    updated = 0
    kept = 0

    if not rows:
        return {"checked": 0, "removed": 0, "updated": 0, "kept": 0}

    me = await bot.get_me()
    bot_id = me.id

    for doc in rows:
        checked += 1
        raw_cid = doc.get("chat_id")
        if not isinstance(raw_cid, int) or isinstance(raw_cid, bool) or not -(2**63) <= raw_cid < 0:
            await db.auth_chats.delete_one({"_id": doc["_id"]})
            removed += 1
            continue
        cid = int(raw_cid)
        try:
            chat = await bot.get_chat(cid)
            if getattr(chat, "type", None) not in ("group", "supergroup"):
                await db.auth_chats.delete_one({"_id": doc["_id"]})
                removed += 1
                continue
            member = await bot.get_chat_member(cid, bot_id)
            status = getattr(member, "status", None)
            in_chat = (
                status in ("creator", "administrator", "member")
                or (status == "restricted" and bool(getattr(member, "is_member", False)))
            )
            if not in_chat:
                await db.auth_chats.delete_one({"_id": doc["_id"]})
                removed += 1
                continue
            live_title = str(getattr(chat, "title", None) or "").strip()[:100]
            if live_title and live_title != doc.get("title"):
                await db.auth_chats.update_one({"_id": doc["_id"]}, {"$set": {"title": live_title}})
                updated += 1
            kept += 1
        except (TelegramForbiddenError, TelegramBadRequest):
            await db.auth_chats.delete_one({"_id": doc["_id"]})
            removed += 1
        except Exception as exc:
            logger.debug("Пропущен чат %s при проверке (временная ошибка %s)", cid, type(exc).__name__)
            kept += 1
        await asyncio.sleep(0)

    return {"checked": checked, "removed": removed, "updated": updated, "kept": kept}


# --- АДМИН-МЕНЮ /chats ---
@router.message(Command("chats"))
async def admin_chats_menu(message: types.Message):
    if message.from_user.id != ADMIN_ID: return

    chats = await db.auth_chats.find().sort("chat_id", 1).to_list(length=100)
    private_owner = (getattr(getattr(message, 'chat', None), 'type', None) == 'private'
                     and message.chat.id == ADMIN_ID)
    if not chats and not private_owner:
        return await message.answer("Список чатов пуст.")
    builder = InlineKeyboardBuilder()
    for c in chats:
        status = "🟢" if c.get("status") == "approved" else ("🔴" if c.get("status") == "denied" else "🟡")
        chat_name = c.get("title") or "Неизвестный чат"
        display_name = (chat_name[:25] + '..') if len(chat_name) > 25 else chat_name
        
        builder.button(text=f"{status} {display_name}", callback_data=f"manage_chat:{c['chat_id']}")
    
    builder.adjust(1)
    if chats:
        builder.row(types.InlineKeyboardButton(text="🧹 Почистить старые группы", callback_data="auth_cleanup_stale"))
    if private_owner:
        builder.row(types.InlineKeyboardButton(text='‹ Группы', callback_data='owner_panel:group_menu'),
                    types.InlineKeyboardButton(text='Закрыть', callback_data='owner_panel:close'))
    text = "📂 **Управление доступом чатов:**" if chats else "Список чатов пуст."
    await message.answer(text, reply_markup=builder.as_markup())

# --- ДЕЙСТВИЯ (ЗАПРОС / ПОДТВЕРДИТЬ / ОТКЛОНИТЬ) ---
@router.callback_query(F.data.startswith("req_acc:"))
async def request_access(callback: types.CallbackQuery, bot: Bot):
    chat_id = int(callback.data.split(":")[1])
    chat_title = callback.message.chat.title if callback.message.chat else "Неизвестный чат"
    
    builder = InlineKeyboardBuilder()
    builder.button(text="✅ Разрешить", callback_data=f"auth_allow:{chat_id}")
    builder.button(text="❌ Отказать", callback_data=f"auth_deny:{chat_id}")
    
    await bot.send_message(
        ADMIN_ID, 
        f"🚨 **Запрос доступа!**\nЧат: {chat_title}\nID: `{chat_id}`", 
        reply_markup=builder.as_markup()
    )
    await callback.answer("Запрос отправлен владельцу.")

@router.callback_query(F.data.startswith("manage_chat:"))
async def manage_chat_item(callback: types.CallbackQuery):
    if not callback.from_user or callback.from_user.id != ADMIN_ID:
        await callback.answer("Только для владельца.", show_alert=True)
        return
    chat_id = int(callback.data.split(":")[1])
    doc = await db.auth_chats.find_one({"chat_id": chat_id})

    if not doc:
        await callback.answer("Чат не найден в базе.", show_alert=True)
        return
    
    builder = InlineKeyboardBuilder()
    builder.button(text="✅ Разрешить", callback_data=f"auth_allow:{chat_id}")
    builder.button(text="❌ Отключить", callback_data=f"auth_deny:{chat_id}")
    builder.button(text="🗑 Удалить из списка", callback_data=f"auth_delete:{chat_id}")
    builder.button(text="🔙 Назад", callback_data="back_to_list")
    builder.adjust(2, 1, 1)
    if callback.message.chat.type == 'private' and callback.message.chat.id == ADMIN_ID:
        builder.row(types.InlineKeyboardButton(text='Закрыть', callback_data='owner_panel:close'))

    chat_title = doc.get('title') or "Неизвестный чат"
    await callback.message.edit_text(
        f"⚙️ **Чат:** {chat_title}\n**ID:** `{chat_id}`\n**Статус:** {doc.get('status')}",
        reply_markup=builder.as_markup()
    )

@router.callback_query(F.data == "back_to_list")
async def back_to_list(callback: types.CallbackQuery):
    if not callback.from_user or callback.from_user.id != ADMIN_ID:
        await callback.answer("Только для владельца.", show_alert=True)
        return
    message = SimpleNamespace(from_user=callback.from_user, chat=callback.message.chat,
                              answer=callback.message.answer)
    await admin_chats_menu(message)
    await callback.answer()
    await callback.message.delete()

def _parse_chat_id(data: str | None) -> int | None:
    """Достать chat_id из callback вида `prefix:-100…`; иначе None."""
    parts = (data or "").split(":")
    if len(parts) != 2:
        return None
    try:
        return int(parts[1])
    except ValueError:
        return None


@router.callback_query(F.data.startswith("auth_allow:"))
async def approve_access(callback: types.CallbackQuery, bot: Bot):
    if not callback.from_user or callback.from_user.id != ADMIN_ID:
        await callback.answer("Только для владельца.", show_alert=True)
        return

    chat_id = _parse_chat_id(callback.data)
    if chat_id is None:
        await callback.answer("Ошибка в данных кнопки.", show_alert=True)
        return
    await db.auth_chats.update_one({"chat_id": chat_id}, {"$set": {"status": "approved"}})
    await callback.answer("Готово!")
    try:
        await callback.message.edit_text(f"✅ Чат `{chat_id}` теперь авторизован.")
    except Exception as e:
        logger.debug("Failed to update approval message for chat %s: %s", chat_id, e)
    try:
        await bot.send_message(chat_id, "🎉 Доступ разрешен! Бот готов к работе.")
    except Exception as e:
        logger.debug("Failed to notify approved chat %s: %s", chat_id, e)

@router.callback_query(F.data.startswith("auth_deny:"))
async def deny_access(callback: types.CallbackQuery, bot: Bot):
    if not callback.from_user or callback.from_user.id != ADMIN_ID:
        await callback.answer("Только для владельца.", show_alert=True)
        return

    chat_id = _parse_chat_id(callback.data)
    if chat_id is None:
        await callback.answer("Ошибка в данных кнопки.", show_alert=True)
        return
    await db.auth_chats.update_one({"chat_id": chat_id}, {"$set": {"status": "denied"}})
    await callback.answer("Заблокировано.")
    try:
        await callback.message.edit_text(f"🔴 Чат `{chat_id}` заблокирован. Бот выйдет из него.")
    except Exception as e:
        logger.debug("Failed to update deny message for chat %s: %s", chat_id, e)
    try:
        await bot.send_message(chat_id, "❌ Владелец отклонил доступ. Прощайте!")
        await bot.leave_chat(chat_id)
    except Exception as e:
        logger.debug("Failed to deny and leave chat %s: %s", chat_id, e)


@router.callback_query(F.data.startswith("auth_delete:"))
async def delete_chat_from_list(callback: types.CallbackQuery):
    if not callback.from_user or callback.from_user.id != ADMIN_ID:
        await callback.answer("Только для владельца.", show_alert=True)
        return
    chat_id = int(callback.data.split(":")[1])
    await db.auth_chats.delete_one({"chat_id": chat_id})
    await callback.answer("Группа удалена из списка.")
    message = SimpleNamespace(from_user=callback.from_user, chat=callback.message.chat,
                              answer=callback.message.answer)
    await admin_chats_menu(message)
    try:
        await callback.message.delete()
    except Exception:
        pass


@router.callback_query(F.data == "auth_cleanup_stale")
async def cleanup_stale_chats_cb(callback: types.CallbackQuery, bot: Bot):
    if not callback.from_user or callback.from_user.id != ADMIN_ID:
        await callback.answer("Только для владельца.", show_alert=True)
        return
    try:
        stats = await prune_stale_groups(bot)
    except Exception as exc:
        logger.warning("Не удалось почистить старые группы: %s", type(exc).__name__)
        await callback.answer("Не удалось проверить группы. Попробуй позже.", show_alert=True)
        return
    await callback.answer(
        f"Удалено старых: {stats['removed']}, осталось: {stats['kept']}",
        show_alert=True,
    )
    message = SimpleNamespace(from_user=callback.from_user, chat=callback.message.chat,
                              answer=callback.message.answer)
    await admin_chats_menu(message)
    try:
        await callback.message.delete()
    except Exception:
        pass

