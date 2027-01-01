import re
import html
import random
import asyncio
import logging
import urllib.parse

import aiohttp
from aiogram import Router, types, F

from database import db
from ai_summaries import SummaryUnavailable
from ai_logic import generate_with_retry, get_daily_summary, try_groq
from bender_style import apply_bender_tone
from config import ADMIN_ID, get_msk_now

from handlers.viselitsa import start_hangman
from handlers.anachronism import start_anachronism
from handlers.pole_chudes import start_game
from handlers.reports import parse_gossip_count, send_persona_selection
from handlers.music import handle_music_request
from handlers.web_search import smart_web_search, smart_web_search_with_image, deliver_search_result
from handlers.image_gen import process_image_request
from handlers.admin_panel import is_feature_enabled, get_chat_feature_flags
from handlers.response_choice import offer_response_choice
from handlers.photo_context import has_request_photo, add_photo_context
from handlers.recent_context import add_recent_context
from handlers.voice_context import add_voice_reply_context
from owner_preferences import current as get_owner_preferences
from background import spawn

router = Router()
logger = logging.getLogger(__name__)
EX_ADDRESS_RE = re.compile(r'(?i)^экс(?:перт)?(?=$|[\s,!.?:;])')
CHAT_MUSIC_FALSE_POSITIVES = (
    "подпевай",
    "подпой",
    "спой",
    "спойка",
    "напой",
    "напевай",
)

from snowball.settings import snowball_enabled

HELP_TEXT = (
    "🤖 **Экс: краткая справка**\n\n"
    "**Как обратиться:** начни текст, голосовое или кружок со слова «Экс» или «Эксперт». "
    "Можно также ответить текстом, голосовым или кружком на сообщение самого бота без «Экс».\n"
    "Спроси о фото в подписи *«Экс, что на фото?»* или ответь на фото вопросом с «Экс».\n\n"
    "**Ответ Бендера:** в группе могут быть доступны кнопки «Кружок», «Голос» и «Текст». "
    "Выбирает автор; меню действует 3 минуты. Автоответ голосом включается отдельно: "
    "для обычного голосового он убирает меню, для кружка выбор остаётся. "
    "Доступность форматов настраивается в `/panel`.\n\n"
    "**Что умею:**\n"
    "• Поиск: *«Экс, найди инфу про Пифагора»*; погода: *«Экс, погода Питер»*\n"
    "• Музыка: `/song название` или *«Экс, найди песню Rammstein»*\n"
    "• Картинки: `/img кот самурай` или *«Экс, нарисуй кота»*\n"
    "• Кружок напрямую: `/bender вопрос` или *«Экс, кружок вопрос»*\n"
    "• Сплетни: `/gossip 50`; игры: `/pole`, `/vis`, `/anachronism`, `/topgame`\n"
    "• Меню: `/menu` · RAID: `/raid`, рейтинг: `/raid_top`"
    + (" · Снежки: `/snowball`" if snowball_enabled() else "") + "\n"
    "• Социальные действия и настройки профиля: `/соцсправка`\n\n"
    "`/voice on` и `/voice off` управляют публикацией расшифровки в чат; в группе переключать её могут администраторы и владелец бота. "
    "Если модуль «Голосовые» включён, новые голосовые и кружки могут распознаваться "
    "и сохраняться в историю и при `/voice off`. Музыка и аудиофайлы не расшифровываются.\n\n"
    "`/panel` — настройки группы для администраторов; `/support` — связь с владельцем; "
    "`/help` — эта справка. Доступ в группу должен быть разрешён владельцем, "
    "а нужные модули — включены."
)


OWNER_GUIDE = (
    '🎛 Пульт владельца · /panel\n\n'
    '🟢 Включено или доступно   ⚪ Выключено\n'
    '🟠 Требует внимания   🔴 Ошибка   ◻️ Нет свежей проверки\n\n'
    '🦈 Новости → Расписание и пауза\n'
    '3/3 — запас готовых статей, не план выпуска. Время по Новосибирску. '
    'Пауза останавливает следующие отправки, но не отменяет уже начатую. '
    'При запросе сверки проверь канал до повтора.\n\n'
    'Настроить газету → ⏳ ждём студию, ✓ применено. Готовые посты не меняются.\n'
    '🎬 Новости → Подборки и видео — сбор материалов, сценарии и вестники. Это не газета.\n'
    '🎮 RAID → играть, рейтинг, статистика, Android и язык.\n'
    '❄️ Снежки → беседы, сезоны, топы и награды.\n'
    '🎨 Медиа → рисование и картинки в поиске для всех чатов.\n'
    '👥 Группы → доступ, отчёты и очки. Модули — в /panel самой группы.\n'
    '📊 Статус → подробности. Обновить перечитывает данные без запуска задач.'
)


def help_for(message):
    if (message.chat.type == 'private' and message.chat.id == ADMIN_ID
            and message.from_user and message.from_user.id == ADMIN_ID):
        return OWNER_GUIDE + '\n\n' + HELP_TEXT
    return HELP_TEXT


async def delete_after(msg: types.Message, delay: int = 120):
    await asyncio.sleep(delay)
    try:
        await msg.delete()
    except Exception as e:
        logger.debug("Failed to delete delayed message: chat_id=%s message_id=%s error=%s", msg.chat.id, msg.message_id, e)


async def analyze_intent(query: str, context: str = "") -> tuple[str, str]:
    text_lower = query.lower().strip()

    if any(text_lower.startswith(trigger) for trigger in CHAT_MUSIC_FALSE_POSITIVES):
        return "CHAT", query

    if match := re.match(r"^(?:нарисуй|сгенерируй|изобрази)\s+(.+)", text_lower):
        return "IMAGE", match.group(1).strip()

    if match := re.match(r"^(?:погода|прогноз)\s+(.+)", text_lower):
        return "WEATHER", match.group(1).strip()

    if match := re.match(r"^(?:найди песню|включи|песня)\s+(.+)", text_lower):
        return "MUSIC", match.group(1).strip()

    if match := re.match(r"^(?:найди|загугли|поиск)\s+(.+)", text_lower):
        if not text_lower.startswith(("найди песню", "найди трек")):
            return "SEARCH", match.group(1).strip()

    if match := re.match(r"^(?:сплетни|вещай|выбор)(?:\s+(\d+))?$", text_lower):
        count = match.group(1) or "50"
        return "GOSSIP", count

    if "крути барабан" in text_lower:
        return "POLE", query
    if "палач" in text_lower or "виселица" in text_lower:
        return "VIS", query
    if text_lower.startswith("ставка"):
        match = re.search(r"\d+", text_lower)
        return "ANACH", match.group() if match else "1000"

    prompt = (
        "Ты — строгий классификатор намерений бота.\n"
        "Определи намерение пользователя. Ответь СТРОГО в формате: INTENT|CLEAN_QUERY\n"
        "Доступные INTENT: SEARCH, MUSIC, WEATHER, IMAGE, GOSSIP, CHAT.\n\n"
        "ПРАВИЛА:\n"
        "1. Если запрос — это шутка, реакция, ругательство или обычный диалог "
        "(например: 'Не хами', 'Ути пути', 'Привет') — ВСЕГДА выбирай CHAT.\n"
        "1.1. Команды вроде 'подпевай', 'спой', 'напой', если в них нет явного названия песни, — это CHAT, а не MUSIC.\n"
        "2. Выбирай SEARCH, MUSIC, WEATHER, IMAGE и GOSSIP ТОЛЬКО если пользователь "
        "прямо просит выполнить это действие.\n"
        "3. Если сомневаешься — выбирай CHAT.\n\n"
    )

    if context:
        prompt += f"Контекст (на что отвечает пользователь): «{context}»\n"

    prompt += f"Запрос пользователя: «{query}»"

    try:
        res_text, status = await asyncio.wait_for(
            try_groq(prompt, use_fast_model=True),
            timeout=2.0,
        )
        if status == 200 and res_text and "|" in res_text:
            intent, clean_query = res_text.split("|", 1)
            intent = intent.strip().upper()
            clean_query = clean_query.strip()
            if intent in ["MUSIC", "SEARCH", "WEATHER", "IMAGE", "GOSSIP"]:
                return intent, clean_query
    except Exception as e:
        logger.debug("Intent analysis fallback to CHAT: query=%s error=%s", query, e)

    return "CHAT", query


async def generate_persona_opinion(
    message: types.Message,
    target_persona: dict,
    user_query: str,
    source_text: str,
):
    loading_data = target_persona.get("loading", ["Беру интервью..."])
    loading_text = random.choice(loading_data) if isinstance(loading_data, list) else loading_data
    status_msg = await message.reply(loading_text)

    prompt = (
        f"ТЫ: {target_persona['name']}. "
        f"{apply_bender_tone(target_persona.get('prompt', '')) if target_persona.get('p_id') == 'bender' else target_persona.get('prompt', '')}\n\n"
        f"КОНТЕКСТ (СООБЩЕНИЕ ДЛЯ ОТВЕТА И, ВОЗМОЖНО, НЕДАВНЯЯ ПЕРЕПИСКА):\n«{source_text}»\n\n"
        f"ВОПРОС ПОЛЬЗОВАТЕЛЯ: {user_query}\n\n"
        "ЗАДАНИЕ: Внимательно проанализируй контекст и выдай подробный, развернутый "
        "комментарий от своего лица. Лимит: 1500 знаков."
    )

    response = await generate_with_retry(prompt)
    if not response:
        try:
            res_text, status = await asyncio.wait_for(
                try_groq(prompt, use_fast_model=False),
                timeout=10.0,
            )
            if status == 200 and res_text:
                response = res_text
        except Exception as e:
            logger.warning(
                "Persona opinion fallback failed: chat_id=%s user_id=%s persona=%s error=%s",
                message.chat.id,
                message.from_user.id if message.from_user else "unknown",
                target_persona.get("p_id"),
                e,
            )

    try:
        await status_msg.delete()
    except Exception as e:
        logger.debug("Failed to delete persona status message: chat_id=%s message_id=%s error=%s", message.chat.id, status_msg.message_id, e)

    if response:
        try:
            sent = await message.reply(
                f"{target_persona['emoji']} **{target_persona['name']}**: {response}",
                parse_mode="Markdown",
            )
        except Exception:
            sent = await message.reply(f"{target_persona['emoji']} {target_persona['name']}: {response}")

        try:
            await db.messages.insert_one({
                "message_id": sent.message_id,
                "chat_id": message.chat.id,
                "message_thread_id": getattr(message, 'message_thread_id', None),
                "user_name": f"🤖 {target_persona['name']}",
                "text": response,
                "reactions": [],
                "createdAt": get_msk_now(),
            })
        except Exception as e:
            logger.error(
                "DB log error in persona opinion: chat_id=%s user_id=%s persona=%s error=%s",
                message.chat.id,
                message.from_user.id if message.from_user else "unknown",
                target_persona.get("p_id"),
                e,
            )
    else:
        await message.reply(
            "⚠️ Не смог собрать мнение персонажа: модель сейчас не ответила. "
            "Попробуй повторить через минуту."
        )


def extract_persona_from_text(personas: list[dict], text: str | None):
    if not text:
        return None

    text_lower = text.lower()
    for persona in personas:
        if persona["name"].lower() in text_lower or persona["p_id"].lower() in text_lower:
            return persona
    return None


def get_reply_source_text(message: types.Message) -> str:
    if not message.reply_to_message:
        return ""
    return (message.reply_to_message.text or message.reply_to_message.caption or "").strip()


@router.message(F.text.lower() == "/vest")
async def hidden_daily_summary_command(message: types.Message):
    if message.chat.type not in ["group", "supergroup"]:
        return

    member = await message.bot.get_chat_member(message.chat.id, message.from_user.id)
    if "creator" not in str(member.status) and "administrator" not in str(member.status):
        return

    status_msg = await message.reply("⏳ <i>Изучаю архивы...</i>", parse_mode="HTML")
    try:
        report = await get_daily_summary(message.chat.id)
    except SummaryUnavailable:
        return await status_msg.edit_text("Не удалось собрать полный Вестник. Попробуйте позже.")
    try:
        if report:
            await status_msg.edit_text(report, parse_mode="Markdown")
        else:
            await status_msg.edit_text("❌ Нет данных для отчета.")
    except Exception:
        await status_msg.edit_text(str(report))


def is_reply_to_bot(message):
    """Only a direct reply to this bot is an implicit address."""
    source = getattr(message, 'reply_to_message', None)
    author = getattr(source, 'from_user', None)
    bot = getattr(message, 'bot', None)
    author_id = getattr(author, 'id', None)
    bot_id = getattr(bot, 'id', None)
    return isinstance(author_id, int) and not isinstance(author_id, bool) and author_id > 0 and author_id == bot_id


async def _try_auto_voice(message, query, context, requested):
    if not requested or message.chat.type not in ('group', 'supergroup'):
        return False
    flags = await get_chat_feature_flags(message.chat.id)
    if not all(flags.get(key, False) for key in ('auto_voice_replies', 'voice', 'assistant')):
        return False
    from handlers.bender_clip import enqueue_voice_reply
    await enqueue_voice_reply(message, query, context[:4000])
    return True


@router.message()
async def handle_ex_request(message: types.Message, *, prefer_voice=False):
    text = message.text or (message.caption if message.photo else None)
    if not text:
        return

    is_ex_triggered = False
    query = ""

    match = EX_ADDRESS_RE.match(text)
    is_bot_reply = is_reply_to_bot(message)
    if match:
        is_ex_triggered = True
        query = re.sub(r'^[\s,]*', '', text[match.end():]).strip()
    elif is_bot_reply:
        is_ex_triggered = True
        query = text.strip()

    if not is_ex_triggered:
        return

    if not query:
        query = "Прокомментируй фото." if has_request_photo(message) else "Продолжи диалог."

    if message.reply_to_message and (message.reply_to_message.voice or message.reply_to_message.video_note):
        # A voice reply to the bot without «Экс» is a conversation, not an
        # automatic request to print its transcript merely because it mentions
        # a voice. An explicit transcription request still takes precedence.
        implicit_spoken_reply = is_bot_reply and not match and bool(
            getattr(message, 'voice', None) or getattr(message, 'video_note', None))
        if implicit_spoken_reply:
            wants_transcription = bool(re.search(r'(?i)\b(?:расшифруй|транскрибируй)\b', query))
        else:
            triggers = ["что там", "че там", "расшифруй", "голос", "гс", "слушай"]
            wants_transcription = any(tr in query.lower() for tr in triggers) or query == "Продолжи диалог."
        if wants_transcription:
            if not await is_feature_enabled(message.chat.id, "voice"):
                return

            from handlers.audio_transcription import get_transcription, short_transcript

            status_msg = await message.reply("⏳ <i>Расшифровываю...</i>", parse_mode="HTML")
            try:
                audio_text = await get_transcription(message.reply_to_message)
                if audio_text:
                    shown = short_transcript(audio_text)
                    await status_msg.edit_text(
                        f"🎙 <b>Текст записи (может отличаться от аудио):</b>\n{html.escape(shown)}", parse_mode="HTML")
                else:
                    await status_msg.edit_text(
                        "⚠️ Расшифровка не удалась. Возможно, запись слишком шумная, короткая "
                        "или сервис распознавания временно недоступен.")
            except Exception as exc:
                logger.warning("Voice manual transcription error: %s", type(exc).__name__)
                await status_msg.edit_text("❌ Не смог расшифровать голосовое. Попробуй ещё раз позже.")
            return

    if query.lower() in ["хелп", "хэлп", "help", "помоги", "справка"]:
        return await message.reply(help_for(message), parse_mode="Markdown")

    all_personas = await db.personas.find().to_list(length=100)

    reply_source_text = get_reply_source_text(message)

    if reply_source_text:
        opinion_triggers = ["думает", "считает", "мнение", "скажет", "мысли"]
        if any(trigger in query.lower() for trigger in opinion_triggers):
            target_persona = extract_persona_from_text(all_personas, query)

            if not target_persona and message.reply_to_message and message.reply_to_message.from_user:
                if message.reply_to_message.from_user.id == message.bot.id:
                    target_persona = extract_persona_from_text(all_personas, reply_source_text)

            if not target_persona and len(all_personas) == 1:
                target_persona = all_personas[0]

            if target_persona:
                if has_request_photo(message):
                    if not await is_feature_enabled(message.chat.id, "assistant"):
                        return
                    reply_source_text = await add_photo_context(message, query, reply_source_text)
                    if reply_source_text is None:
                        return
                reply_source_text = await add_voice_reply_context(message, reply_source_text)
                if reply_source_text is None:
                    return
                reply_source_text = await add_recent_context(message, reply_source_text, getattr(db, 'messages', None))
                if target_persona.get('p_id') == 'bender' and await _try_auto_voice(
                        message, query, reply_source_text, prefer_voice):
                    return
                if target_persona.get('p_id') == 'bender' and await offer_response_choice(
                        message, query, reply_source_text, kind='opinion', persona_id='bender'):
                    return
                await generate_persona_opinion(
                    message,
                    target_persona,
                    query,
                    reply_source_text,
                )
                return
            logger.info(
                "Persona opinion skipped: chat_id=%s user_id=%s query=%s reason=no_persona_match",
                message.chat.id,
                message.from_user.id if message.from_user else "unknown",
                query,
            )

    reply_context = ""
    if reply_source_text:
        reply_context = reply_source_text

    intent, clean_query = await analyze_intent(query, context=reply_context)
    logger.info("LLM Router -> chat_id=%s intent=%s query=%s", message.chat.id, intent, clean_query)

    if intent == "IMAGE":
        if not await is_feature_enabled(message.chat.id, "images"):
            return
        if not clean_query:
            return await message.reply("Что рисуем? Напиши запрос чуть точнее.")
        await process_image_request(message, clean_query)
        return

    if intent == "WEATHER":
        if not await is_feature_enabled(message.chat.id, "assistant"):
            return
        if not clean_query or clean_query.lower() in ["погода", "прогноз"]:
            return await message.reply("Напиши город, например: `Экс, погода Новосибирск`.", parse_mode="Markdown")

        status_msg = await message.reply(f"☁️ Запрашиваю погоду для: «{clean_query}»...")
        try:
            safe_city = urllib.parse.quote(clean_query)
            weather_url = f"https://wttr.in/{safe_city}?m&M&T&0&lang=ru"

            async with aiohttp.ClientSession() as session:
                async with session.get(weather_url, timeout=10) as w_resp:
                    if w_resp.status == 200:
                        forecast = await w_resp.text()
                        if "<html" in forecast.lower():
                            await status_msg.edit_text(
                                "⚠️ Сервис погоды ответил некорректно. Такое бывает при перегрузке. "
                                "Попробуй чуть позже."
                            )
                        else:
                            safe_forecast = forecast.replace("`", "'").strip()
                            await status_msg.edit_text(f"```text\n{safe_forecast}\n```", parse_mode="Markdown")
                    else:
                        logger.warning(
                            "Weather service bad status: chat_id=%s user_id=%s city=%s status=%s",
                            message.chat.id,
                            message.from_user.id if message.from_user else "unknown",
                            clean_query,
                            w_resp.status,
                        )
                        await status_msg.edit_text(
                            "❌ Сервис погоды не ответил как положено. Попробуй позже."
                        )
        except Exception as e:
            logger.error(
                "Weather error: chat_id=%s user_id=%s city=%s error=%s",
                message.chat.id,
                message.from_user.id if message.from_user else "unknown",
                clean_query,
                e,
            )
            await status_msg.edit_text(
                "❌ Не смог получить погоду. Возможно, проблема с сетью или внешний сервис "
                "временно недоступен."
            )
        return

    if intent == "POLE":
        if not await is_feature_enabled(message.chat.id, "games"):
            return
        await message.reply("🎡 Крутите барабан!")
        await start_game(message)
        return

    if intent == "VIS":
        if not await is_feature_enabled(message.chat.id, "games"):
            return
        await message.reply("⚖️ Готовьте мыло и веревку...")
        await start_hangman(message)
        return

    if intent == "ANACH":
        if not await is_feature_enabled(message.chat.id, "games"):
            return
        bet_val = clean_query if clean_query.isdigit() else "1000"
        modified_message = message.model_copy(update={"text": f"/anachronism {bet_val}"})
        await start_anachronism(modified_message)
        return

    if intent == "MUSIC":
        if not await is_feature_enabled(message.chat.id, "music"):
            return
        try:
            await handle_music_request(message, clean_query)
        except Exception as e:
            logger.error(
                "Music error: chat_id=%s user_id=%s query=%s error=%s",
                message.chat.id,
                message.from_user.id if message.from_user else "unknown",
                clean_query,
                e,
            )
            msg = await message.reply(
                "❌ Не смог подобрать или отправить трек. Возможно, источник временно недоступен."
            )
            spawn(delete_after(msg, 15))
        return

    if intent == "SEARCH":
        if not await is_feature_enabled(message.chat.id, "assistant"):
            return

        status_msg = await message.reply(f"🌐 Ищу информацию по запросу: «{clean_query}»...")
        try:
            image = None
            if (await get_owner_preferences())['search_images']:
                result, image = await smart_web_search_with_image(clean_query)
            else:
                result = await smart_web_search(clean_query)
            if image and '❌' not in result:
                await deliver_search_result(message, status_msg, result, image)
            else:
                msg = await status_msg.edit_text(result)
                if "❌" in result:
                    spawn(delete_after(msg, 15))
        except Exception as e:
            logger.error(
                "Search error: chat_id=%s user_id=%s query=%s error=%s",
                message.chat.id,
                message.from_user.id if message.from_user else "unknown",
                clean_query,
                e,
            )
            msg = await status_msg.edit_text(
                "🤖 Бендер: ❌ Поиск сейчас не сработал. Возможно, недоступен поисковик "
                "или ИИ-обработка ответа. Попробуй позже!"
            )
            spawn(delete_after(msg, 15))
        return

    if intent == "GOSSIP":
        await send_persona_selection(message, parse_gossip_count(clean_query))
        return

    if not await is_feature_enabled(message.chat.id, "assistant"):
        return

    if has_request_photo(message):
        reply_source_text = await add_photo_context(message, clean_query, reply_source_text)
        if reply_source_text is None:
            return
    reply_source_text = await add_voice_reply_context(message, reply_source_text)
    if reply_source_text is None:
        return
    reply_source_text = await add_recent_context(message, reply_source_text, getattr(db, 'messages', None))
    if await _try_auto_voice(message, clean_query, reply_source_text, prefer_voice):
        return
    if await offer_response_choice(message, clean_query, reply_source_text):
        return
    return await generate_chat_response(message, clean_query, reply_source_text, all_personas)


async def generate_chat_response(message, clean_query, reply_source_text, all_personas):
    """Existing text response path, reused after a format selection."""
    if not all_personas:
        return await message.reply("В редакции сейчас нет ни одной личности. Проверь инициализацию personas.")

    persona = random.choice(all_personas)
    loading_data = persona.get("loading", ["Мыслительный процесс..."])
    loading_text = random.choice(loading_data) if isinstance(loading_data, list) else loading_data
    status_msg = await message.reply(loading_text)

    context_block = ""
    if reply_source_text:
        context_block = (
            "КОНТЕКСТ ДИАЛОГА (НЕДАВНИЕ СООБЩЕНИЯ ИЛИ СООБЩЕНИЕ ДЛЯ ОТВЕТА):\n"
            f"«{reply_source_text}»\n\n"
        )

    full_prompt = (
        "Ты должен строго отыгрывать следующую роль. НИКОГДА не выходи из образа.\n"
        f"РОЛЬ: {apply_bender_tone(persona.get('prompt', 'Будь собой')) if persona.get('p_id') == 'bender' else persona.get('prompt', 'Будь собой')}\n\n"
        f"{context_block}"
        f"ВОПРОС ПОЛЬЗОВАТЕЛЯ: {clean_query}\n\n"
        "ЗАДАНИЕ: Отвечай развернуто, учитывая детали контекста диалога "
        "(если он предоставлен). Не отделывайся односложными фразами."
    )

    response = await generate_with_retry(full_prompt)

    if not response:
        try:
            res_text, status = await asyncio.wait_for(
                try_groq(full_prompt, use_fast_model=False),
                timeout=10.0,
            )
            if status == 200 and res_text:
                response = res_text
        except Exception as e:
            logger.warning(
                "Chat fallback failed: chat_id=%s user_id=%s persona=%s error=%s",
                message.chat.id,
                message.from_user.id if message.from_user else "unknown",
                persona.get("p_id"),
                e,
            )

    try:
        await status_msg.delete()
    except Exception as e:
        logger.debug("Failed to delete chat status message: chat_id=%s message_id=%s error=%s", message.chat.id, status_msg.message_id, e)

    if response:
        try:
            sent = await message.reply(
                f"{persona['emoji']} **{persona['name']}**: {response}",
                parse_mode="Markdown",
            )
        except Exception:
            sent = await message.reply(f"{persona['emoji']} {persona['name']}: {response}")

        try:
            await db.messages.insert_one({
                "message_id": sent.message_id,
                "chat_id": message.chat.id,
                "message_thread_id": getattr(message, 'message_thread_id', None),
                "user_name": f"🤖 {persona['name']}",
                "text": response,
                "reactions": [],
                "createdAt": get_msk_now(),
            })
        except Exception as e:
            logger.error(
                "DB log error: chat_id=%s user_id=%s persona=%s error=%s",
                message.chat.id,
                message.from_user.id if message.from_user else "unknown",
                persona.get("p_id"),
                e,
            )
    else:
        await message.reply(
            "🤖 Я сейчас не смог ответить: внешние модели перегружены или временно недоступны. "
            "Попробуй еще раз через пару минут."
        )
