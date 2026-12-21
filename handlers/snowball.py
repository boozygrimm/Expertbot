"""«Снежки» — Telegram-команды (Этап D) и вход в снежную Mini App (Этап E).

Парсит команду (`/снежок`, `/снежки`, `снежок`, `снежки`, `/snowball`), вызывает доменный сервис
и рендерит ответ. Игровых правил здесь нет: исходы, награды, запас, кулдауны,
профили и идемпотентность — в `snowball/service.py` и ядре `snowball/core.py`.

Язык ответа выбирает алиас команды: `/снежок`/`/снежки` → RU, `/snowball` → EN
(концепт §2). `+креп` / `-креп` и `+форт` / `-форт` — переключатель видимости крепости; язык ответа
берётся из сохранённого языка профиля. `/бойкот` (админ беседы или владелец)
исключает игрока из игры целиком — он не бросает и не становится целью.

Этап E: `/крепость` (и диплинк `/start snowball`) в личке показывает карточку
с Web App-кнопкой «Снежки» (кнопка та же, что в `/menu`), в группе — подсказку
открыть крепость в личке бота. Нижнее меню Telegram не меняется.
"""
from __future__ import annotations

from types import SimpleNamespace

import logging
import math
import random
import re
from dataclasses import dataclass
from typing import Any

from aiogram import F, Router, types
from aiogram.enums import MessageEntityType
from aiogram.filters import Command
from aiogram.filters.command import CommandObject

from config import ADMIN_ID
from database import db
from handlers.admin_panel import is_chat_admin
from handlers.raid_public import replace_private_card_message
from snowball import core
from snowball.achievements import format_unlocked_lines
from snowball.messages import phrase
from snowball.languages import available_ui_languages
from snowball.effect_messages import effect_phrase
from snowball.models import (
    BoycottedPlayer,
    CooldownActive,
    InsufficientStock,
    InvalidCommand,
    NoTargetsAvailable,
    RELATION_TOKENS,
    SeasonClosed,
    SnowballError,
    relation_from_token,
)
from snowball.service import SnowballService, tg_update_key
from snowball.cleanup import schedule_auto_delete
from snowball.settings import build_service, get_loud_mode
from snowball.web import snowball_public_launch_url

router = Router()
logger = logging.getLogger(__name__)

#: Кириллические алиасы команды (концепт §2, §3): `/snowball` регистрируется
#: в меню Telegram, `/снежок` и `/снежки` — распознаваемые текстовые алиасы.
RU_COMMANDS = {'снежок', 'снежки'}

#: Приватность крепости (концепт §3): один MVP-флаг `fortress_visible`.
FORTRESS_TOGGLES = {'+креп': True, '-креп': False, '+форт': True, '-форт': False}

#: Карточка входа в «крепость» в личке (`/крепость`, `/start snowball`).
#: Хранится тот же ключ, что у меню: новая карточка заменяет старую.
SNOWBALL_LAUNCHER_MSG_KEY = 'user_menu_msg_id'

LAUNCHER_TEXTS: dict[str, dict[str, str]] = {
    'ru': {
        'private': (
            '❄️ <b>Снежки · Крепость</b>\n\n'
            'Здесь крепость управляется по-настоящему: запас снежков и склад, '
            'ручная лепка, заморозка и смешной эффект, сезонный опыт и Энергия, '
            'журнал сезона и топ твоей последней беседы.\n\n'
            'В чатах бросай снежки командой <code>/снежок</code> (ответом на '
            'сообщение или <code>@username</code>). Видимость крепости для '
            'других — <code>+креп</code> и <code>-креп</code> в боте.\n\n'
            'Открой крепость кнопкой ниже 👇'
        ),
        'button': '❄️ Открыть крепость',
        'group': (
            '❄️ <b>Снежки</b>\n\n'
            'Крепость открывается в личке бота — нажми кнопку ниже или напиши '
            'боту <code>/крепость</code>. Бросать снежки можно прямо здесь: '
            '<code>/снежок</code> ответом на сообщение или '
            '<code>/снежок @username</code>.'
        ),
        'group_button': '❄️ Открыть крепость в личке бота',
    },
    'uk': {
        'private': (
            '❄️ <b>Сніжки · Фортеця</b>\n\n'
            'Тут можна керувати фортецею: запасом сніжок і складом, ручним ліпленням, '
            'спорудами, сезонним досвідом та Енергією.\n\n'
            'Кидай сніжки в чатах командою <code>/снежок</code> у відповідь '
            'на повідомлення або з <code>@username</code>. '
            'Видимість фортеці: <code>+форт</code> і <code>-форт</code>.\n\n'
            'Відкрий фортецю кнопкою нижче 👇'
        ),
        'button': '❄️ Відкрити фортецю',
        'group': (
            '❄️ <b>Сніжки</b>\n\nФортеця відкривається в особистому чаті бота. '
            'У цьому чаті кидай сніжки командою <code>/снежок</code> у відповідь '
            'на повідомлення або з <code>@username</code>.'
        ),
        'group_button': '❄️ Відкрити фортецю в особистому чаті бота',
    },
    'en': {
        'private': (
            '❄️ <b>Snowballs · Fortress</b>\n\n'
            'Manage the fortress here: snowball stock and warehouse, manual '
            'crafting, freeze and silly effect, seasonal XP and Energy, season '
            'journal and the top of your latest chat.\n\n'
            'Throw snowballs in chats with <code>/snowball</code> (as a reply '
            'or <code>@username</code>). Fortress visibility for others: '
            '<code>+креп</code> and <code>-креп</code> in the bot.\n\n'
            'Open the fortress with the button below 👇'
        ),
        'button': '❄️ Open the fortress',
        'group': (
            '❄️ <b>Snowballs</b>\n\n'
            'The fortress opens in the bot’s private chat — press the button '
            'below or send the bot <code>/крепость</code>. Throw snowballs '
            'right here: <code>/snowball</code> as a reply or '
            '<code>/snowball @username</code>.'
        ),
        'group_button': '❄️ Open the fortress in the bot’s DM',
    },
    'fa': {
        'private': (
            '❄️ <b>گلوله‌برفی · قلعه</b>\n\n'
            'اینجا قلعه را واقعی مدیریت کن: ذخیره گلوله‌برفی و انبار، '
            'ساخت دستی، یخ‌زدگی و اثر خنده‌دار، تجربه فصلی و انرژی، '
            'ژورنال فصل و برترین‌های آخرین گفتگو.\n\n'
            'در چت‌ها با دستور <code>снежок</code> پرتاب کن (پاسخ به '
            'پیام یا <code>@username</code>). نمایانی قلعه: '
            '<code>+форт</code> و <code>-форт</code>.\n\n'
            'قلعه را با دکمه پایین باز کن 👇'
        ),
        'button': '❄️ باز کردن قلعه',
        'group': (
            '❄️ <b>گلوله‌برفی</b>\n\n'
            'قلعه در چت خصوصی ربات باز می‌شود — دکمه پایین را بزن یا به '
            'ربات <code>/крепость</code> را بفرست. پرتاب در همین چت: '
            '<code>снежок</code> پاسخ به پیام یا '
            '<code>снежок @username</code>.'
        ),
        'group_button': '❄️ باز کردن قلعه در چت خصوصی ربات',
    },
    'it': {
        'private': (
            '❄️ <b>Palle di neve · Fortezza</b>\n\n'
            'Qui la fortezza si gestisce davvero: scorte di palle e '
            'magazzino, creazione manuale, congelamento e effetto buffo, '
            'esperienza stagionale ed Energia, diario della stagione e top '
            'della tua ultima chat.\n\n'
            'In chat lancia con <code>снежок</code> (rispondi a un '
            'messaggio o usa <code>@username</code>). Visibilità della '
            'fortezza: <code>+форт</code> e <code>-форт</code>.\n\n'
            'Apri la fortezza con il pulsante qui sotto 👇'
        ),
        'button': '❄️ Apri la fortezza',
        'group': (
            '❄️ <b>Palle di neve</b>\n\n'
            'La fortezza si apre nel chat privato del bot: tocca il '
            'pulsante qui sotto o invia <code>/крепость</code>. Lancia qui: '
            '<code>снежок</code> come risposta o '
            '<code>снежок @username</code>.'
        ),
        'group_button': '❄️ Apri la fortezza nel chat privato del bot',
    },
    'es': {
        'private': (
            '❄️ <b>Bolas de nieve · Fortaleza</b>\n\n'
            'Aquí la fortaleza se gestiona de verdad: reserva de bolas y '
            'almacén, fabricación manual, congelación y efecto gracioso, '
            'experiencia de temporada y Energía, diario de la temporada y '
            'top de tu último chat.\n\n'
            'En los chats lanza con <code>снежок</code> (responde a un '
            'mensaje o usa <code>@username</code>). Visibilidad: '
            '<code>+форт</code> y <code>-форт</code>.\n\n'
            'Abre la fortaleza con el botón de abajo 👇'
        ),
        'button': '❄️ Abrir la fortaleza',
        'group': (
            '❄️ <b>Bolas de nieve</b>\n\n'
            'La fortaleza se abre en el chat privado del bot: pulsa el '
            'botón de abajo o envía <code>/крепость</code>. Lanza aquí: '
            '<code>снежок</code> como respuesta o '
            '<code>снежок @username</code>.'
        ),
        'group_button': '❄️ Abrir la fortaleza en el chat privado del bot',
    },
    'pt': {
        'private': (
            '❄️ <b>Bolas de neve · Fortaleza</b>\n\n'
            'Aqui a fortaleza é gerida a sério: estoque de bolas e armazém, '
            'fabricação manual, congelamento e efeito engraçado, XP de '
            'temporada e Energia, diário da temporada e o top do teu último '
            'chat.\n\n'
            'Lança bolas nos chats com <code>снежок</code> (em resposta a '
            'uma mensagem ou com <code>@username</code>). Visibilidade da '
            'fortaleza: <code>+форт</code> e <code>-форт</code>.\n\n'
            'Abre a fortaleza com o botão abaixo 👇'
        ),
        'button': '❄️ Abrir a fortaleza',
        'group': (
            '❄️ <b>Bolas de neve</b>\n\n'
            'A fortaleza abre no chat privado do bot — carrega no botão '
            'abaixo ou manda <code>/крепость</code>. Lança aqui mesmo: '
            '<code>снежок</code> em resposta a uma mensagem ou '
            '<code>снежок @username</code>.'
        ),
        'group_button': '❄️ Abrir a fortaleza no privado do bot',
    },
    'fr': {
        'private': (
            '❄️ <b>Boules de neige · Forteresse</b>\n\n'
            "Ici la forteresse se gère vraiment : stock de boules et "
            'entrepôt, fabrication manuelle, gel et effet rigolo, XP de '
            'saison et Énergie, journal de saison et le top de ton dernier '
            'chat.\n\n'
            'Lance des boules dans les chats avec <code>снежок</code> (en '
            'réponse à un message ou avec <code>@username</code>). '
            'Visibilité de la forteresse : <code>+форт</code> et '
            '<code>-форт</code>.\n\n'
            'Ouvre la forteresse avec le bouton ci-dessous 👇'
        ),
        'button': '❄️ Ouvrir la forteresse',
        'group': (
            '❄️ <b>Boules de neige</b>\n\n'
            'La forteresse s’ouvre dans le chat privé du bot — appuie sur '
            'le bouton ci-dessous ou envoie <code>/крепость</code>. Lance '
            'ici même : <code>снежок</code> en réponse à un message ou '
            '<code>снежок @username</code>.'
        ),
        'group_button': '❄️ Ouvrir la forteresse dans le DM du bot',
    },
    'de': {
        'private': (
            '❄️ <b>Schneebälle · Festung</b>\n\n'
            'Hier wird die Festung echt verwaltet: Schneebälle-Lager und '
            'Warehouse, Handwerk, Frost und lustiger Effekt, saisonale XP '
            'und Energie, Saison-Journal und die Top deines letzten Chats.\n\n'
            'Wirf Schneebälle in Chats mit <code>снежок</code> (als Antwort '
            'auf eine Nachricht oder mit <code>@username</code>). '
            'Sichtbarkeit der Festung: <code>+форт</code> und '
            '<code>-форт</code>.\n\n'
            'Öffne die Festung mit dem Knopf unten 👇'
        ),
        'button': '❄️ Festung öffnen',
        'group': (
            '❄️ <b>Schneebälle</b>\n\n'
            'Die Festung öffnet sich im Privatchat des Bots — drücke den '
            'Knopf unten oder schick <code>/крепость</code>. Wirf direkt '
            'hier: <code>снежок</code> als Antwort auf eine Nachricht oder '
            '<code>снежок @username</code>.'
        ),
        'group_button': '❄️ Festung im DM des Bots öffnen',
    },
}

#: Подписи кнопок карточки входа (правила, возврат, закрыть).
LAUNCHER_BUTTON_TEXTS: dict[str, dict[str, str]] = {
    'ru': {'rules': '📖 Как играть', 'back': '‹ Главное меню', 'close': '❌ Закрыть'},
    'en': {'rules': '📖 How to play', 'back': '‹ Main menu', 'close': '❌ Close'},
    'uk': {'rules': '📖 Як грати', 'back': '‹ Головне меню', 'close': '❌ Закрити'},
    'fa': {'rules': '📖 راهنمای بازی', 'back': '‹ منوی اصلی', 'close': '❌ بستن'},
    'it': {'rules': '📖 Come si gioca', 'back': '‹ Menu principale', 'close': '❌ Chiudi'},
    'es': {'rules': '📖 Cómo jugar', 'back': '‹ Menú principal', 'close': '❌ Cerrar'},
    'pt': {'rules': '📖 Como jogar', 'back': '‹ Menu principal', 'close': '❌ Fechar'},
    'fr': {'rules': '📖 Comment jouer', 'back': '‹ Menu principal', 'close': '❌ Fermer'},
    'de': {'rules': '📖 So spielst du', 'back': '‹ Hauptmenü', 'close': '❌ Schließen'},
}

USERNAME_TOKEN_RE = re.compile(r'^@([A-Za-z0-9_]{2,32})$')

TEXTS: dict[str, dict[str, str]] = {
    'ru': {
        'no_target': ('❄️ Нужна цель: ответь на сообщение игрока или напиши '
                      '/снежок @username. Ещё есть /снежок рандом и /снежок в чат N.'),
        'bad_syntax': ('❄️ Не понял команду. Примеры: /снежок (ответом на сообщение), '
                       '/снежок @username 3, /снежок рандом меньше, /снежок в чат 3.'),
        'bad_target': ('❄️ Цель — это ответ на сообщение или @username. '
                       'Например: /снежок @username 3.'),
        'bad_relation': ('❄️ Фильтр — меньше, больше или = (или less, more, equal). '
                         'Например: /снежок рандом меньше.'),
        'bad_salvo': '❄️ Серия — от 1 до 10 снежков: /снежок @username 3.',
        'bad_mass_count': '❄️ В чат можно бросить от 1 до 5 снежков: /снежок в чат 3.',
        'mass_private': '❄️ «В чат» работает только в группе.',
        'self_throw': '❄️ В себя бросать нельзя.',
        'unknown_username': ('❄️ Не знаю такого @username: бот видел этих людей только '
                             'в чатах. Ответь на сообщение игрока или укажи ник того, '
                             'кто писал в беседе.'),
        'unknown_target': ('❄️ Этот игрок ещё не встречался боту в чатах — сначала '
                           'кинь в него снежок в общей беседе.'),
        'frozen': ('🧊 Лёд пока не отпускает — обычные броски недоступны. Можно лепить '
                   'снежки вручную в крепости в личке бота.'),
        'no_stock': '❄️ Не хватает снежков: нужно {needed}, в запасе {stock}.',
        'cooldown': ('⏳ {target} недавно получил от тебя снежок: повторный прицельный '
                     'бросок возможен через {left}.'),
        'no_targets': ('❄️ Подходящих целей нет: все либо заморожены, либо не '
                       'подходят по фильтру.'),
        'off_season': '❄️ Снег растаял — возвращайся в октябре.',
        'race': '❄️ Не получилось из-за одновременных команд — попробуй ещё раз.',
        'pending': '❄️ Эта команда уже выполняется — подожди секунду.',
        'error': '❄️ Что-то пошло не так — попробуй ещё раз.',
        'boycotted_caster': ('🚫 Ты в бойкоте «Снежков» — бросать снежки пока '
                             'нельзя. Бойкот снимает админ командой /бойкот снять.'),
        'boycotted_target': ('🚫 {target} в бойкоте — снежком не достать, и бот '
                             'его больше не тегает.'),
        'boycott_done': ('🚫 {target} исключён из «Снежков» (бойкот): снежки '
                         'его больше не тегают.'),
        'boycott_already': '🚫 {target} уже в бойкоте.',
        'boycott_removed': '✅ {target} убран из бойкота — снова в игре.',
        'boycott_not_active': 'ℹ️ {target} и так не в бойкоте.',
        'boycott_forbidden': '🚫 Бойкот могут ставить только админы этой беседы.',
        'boycott_not_found': ('❄️ Не знаю такого игрока: ответь на его сообщение '
                              'или укажи @username того, кто писал в беседе.'),
        'boycott_protected': '🚫 Ботов и владельца бота в бойкот ставить нельзя.',
        'boycott_usage': ('❄️ Бойкот: /бойкот ответом на сообщение игрока, '
                          '/бойкот @username или /бойкот без цели (сам). '
                          'Снятие: /бойкот снять …'),
        'fortress_visible': '🏰 Крепость открыта: её карточку могут смотреть другие игроки.',
        'fortress_hidden': '🏰 Крепость скрыта: другие игроки не могут смотреть её карточку.',
        'unknown_player': 'игрок #{id}',
        'miss_single': '💨 Промах! Снежок пролетел мимо {target}.',
        'miss_salvo': '💨 Промах! Все снежки ({n}) пролетели мимо {target}.',
        'salvo_prefix': 'Серия из {n}: сработал снежок №{k}.',
        'freeze': '🎯 {target} подо льдом! ❄️',
        'freeze_weak': ('❄️ {target} уже подо льдом — слабый снежок ничего не '
                        'изменил, опыт не начислен.'),
        'effect': '✨ {effect}',
        'dodge': '🙃 {target} уходит от снежка! Следующая цель — {dodge}.',
        'dodge_empty': 'Снежок растаял — рядом никого подходящего не оказалось.',
        'dodge_freeze': '{dodge} подо льдом! ❄️',
        'dodge_weak': '{dodge} уже подо льдом — слабый снежок ничего не изменил.',
        'dodge_dodge': '{dodge} тоже уходит от снежка — цепь не продолжается.',
        'counter': '🔄 {target} отвечает снежком!',
        'counter_freeze': '{victim} подо льдом! ❄️',
        'counter_weak': '{victim} уже подо льдом — слабый снежок ничего не изменил.',
        'counter_miss': 'Контр-снежок промахнулся.',
        'counter_dodge': '{victim} уходит от ответного снежка.',
        'xp_line': 'Опыт: {parts}.',
        'xp_you': '+{n} тебе',
        'energy_line': 'Энергия: +{n} ({who}).',
        'stock_line': 'Осталось снежков: {n}.',
        'ach_unlocked_line': '🏅 Достижение: {line}',
        'hint': '💡 Ответь на сообщение соперника командой /снежок или напиши /снежок @{username}.',
        'hint_no_username': '💡 Ответь на сообщение соперника командой /снежок.',
        'hours': '{h} ч {m} мин',
        'minutes': '{m} мин',
        'less_minute': 'меньше минуты',
    },
    'en': {
        'no_target': ('❄️ A target is required: reply to a player’s message or write '
                      '/snowball @username. Also try /snowball random and /snowball in chat N.'),
        'bad_syntax': ('❄️ I did not get that command. Examples: /snowball (as a reply), '
                       '/snowball @username 3, /snowball random less, /snowball in chat 3.'),
        'bad_target': ('❄️ A target is a reply to a message or @username. '
                       'For example: /snowball @username 3.'),
        'bad_relation': ('❄️ The filter is less, more or = (or меньше, больше, =). '
                         'For example: /snowball random less.'),
        'bad_salvo': '❄️ A salvo is 1 to 10 snowballs: /snowball @username 3.',
        'bad_mass_count': '❄️ You can throw at 1 to 5 players in chat: /snowball in chat 3.',
        'mass_private': '❄️ “In chat” works only in a group.',
        'self_throw': '❄️ You cannot throw a snowball at yourself.',
        'unknown_username': ('❄️ I do not know that @username: the bot has only seen '
                             'these people in chats. Reply to a player’s message or name '
                             'someone who wrote in the chat.'),
        'unknown_target': ('❄️ The bot has not met this player in any chat yet — first '
                           'throw a snowball at them in a group.'),
        'frozen': ('🧊 You are frozen — regular throws are unavailable for now. You '
                   'can craft snowballs by hand in your fortress in the bot’s DM.'),
        'no_stock': '❄️ Not enough snowballs: {needed} needed, {stock} in stock.',
        'cooldown': ('⏳ {target} recently got a snowball from you: the next aimed throw '
                     'will be possible in {left}.'),
        'no_targets': ('❄️ No suitable targets: everyone is either frozen or does not '
                       'match the filter.'),
        'off_season': '❄️ The snow has melted — come back in October.',
        'race': '❄️ Simultaneous commands got in the way — please try again.',
        'pending': '❄️ This command is already running — wait a second.',
        'error': '❄️ Something went wrong — please try again.',
        'boycotted_caster': ('🚫 You are boycotted from Snowballs — you cannot '
                             'throw snowballs for now. A chat admin can lift it '
                             'with /boycott remove.'),
        'boycotted_target': ('🚫 {target} is boycotted — you cannot reach them '
                             'with a snowball, and the bot will not tag them.'),
        'boycott_done': ('🚫 {target} is out of Snowballs (boycott): snowballs '
                         'will not tag them anymore.'),
        'boycott_already': '🚫 {target} is already boycotted.',
        'boycott_removed': '✅ {target} is out of the boycott — back in the game.',
        'boycott_not_active': 'ℹ️ {target} is not boycotted anyway.',
        'boycott_forbidden': '🚫 Only admins of this chat can boycott a player.',
        'boycott_not_found': ('❄️ I do not know that player: reply to their '
                              'message or give the @username of someone who '
                              'wrote in the chat.'),
        'boycott_protected': '🚫 Bots and the bot owner cannot be boycotted.',
        'boycott_usage': ('❄️ Boycott: /boycott as a reply to a player, '
                          '/boycott @username, or /boycott with no target (you). '
                          'Lift it with /boycott remove …'),
        'fortress_visible': '🏰 Fortress visible: other players can view its card.',
        'fortress_hidden': '🏰 Fortress hidden: other players cannot view its card.',
        'unknown_player': 'player #{id}',
        'miss_single': '💨 Miss! The snowball flew past {target}.',
        'miss_salvo': '💨 Miss! All snowballs ({n}) flew past {target}.',
        'salvo_prefix': 'Salvo of {n}: snowball #{k} landed.',
        'freeze': '🎯 {target} is frozen! ❄️',
        'freeze_weak': ('❄️ {target} was already frozen — the weak snowball changed '
                        'nothing and no XP was granted.'),
        'effect': 'Silly effect: “{effect}”.',
        'dodge': '🙃 {target} dodged! The snowball knocked out {dodge}.',
        'dodge_empty': 'The snowball melted — no suitable player was nearby.',
        'dodge_freeze': '{dodge} is frozen! ❄️',
        'dodge_weak': '{dodge} was already frozen — the weak snowball changed nothing.',
        'dodge_dodge': '{dodge} dodged too — the chain stops here.',
        'counter': '🔄 {target} counter-attacked!',
        'counter_freeze': '{victim} is frozen! ❄️',
        'counter_weak': '{victim} was already frozen — the weak snowball changed nothing.',
        'counter_miss': 'The counter-snowball missed.',
        'counter_dodge': '{victim} dodged.',
        'xp_line': 'XP: {parts}.',
        'xp_you': '+{n} for you',
        'energy_line': 'Energy: +{n} ({who}).',
        'stock_line': 'Snowballs left: {n}.',
        'ach_unlocked_line': '🏅 Achievement: {line}',
        'hint': '💡 Reply to a player with /snowball or write /snowball @{username}.',
        'hint_no_username': '💡 Reply to a player with /snowball.',
        'hours': '{h} h {m} min',
        'minutes': '{m} min',
        'less_minute': 'less than a minute',
    },
}

_service: SnowballService | None = None


def get_service() -> SnowballService:
    """Единый сервис «Снежков» над базой бота (ленивая сборка)."""
    global _service
    if _service is None:
        _service = build_service(db)
    return _service


# ---------------------------------------------------------------------------
# Разбор команды
# ---------------------------------------------------------------------------

@dataclass
class ParsedSnowball:
    mode: str = 'target'          # 'target' | 'random' | 'mass'
    count: int = 1
    relation: str | None = None
    target_tg_id: int | None = None
    username: str | None = None
    mentioned_user: Any = None    # aiogram User из text_mention
    error: str | None = None


def _utf16_len(text: str) -> int:
    return len(text.encode('utf-16-le')) // 2


def _args_utf16_span(message: types.Message, raw_args: str) -> tuple[int, int] | None:
    """Позиция `raw_args` в тексте сообщения (в единицах UTF-16 для entities)."""
    text = message.text or ''
    if not raw_args:
        return None
    tail = text.split(maxsplit=1)
    if len(tail) < 2 or tail[1] != raw_args:
        index = text.rfind(raw_args)
        if index < 0:
            return None
        start = _utf16_len(text[:index])
        return start, start + _utf16_len(raw_args)
    start = _utf16_len(text[:len(text) - len(raw_args)])
    return start, start + _utf16_len(raw_args)


def _mention_in_args(message: types.Message, raw_args: str):
    """`text_mention`-сущность внутри аргументов команды (пользователь без @ника)."""
    span = _args_utf16_span(message, raw_args)
    if span is None or not message.entities:
        return None
    start, end = span
    for entity in message.entities:
        if entity.type != MessageEntityType.TEXT_MENTION or entity.user is None:
            continue
        if start <= entity.offset and entity.offset + entity.length <= end:
            return entity
    return None


def _parse_count(token: str) -> int | None:
    if not token or not token.isdigit():
        return None
    return int(token)


def parse_command(message: types.Message, command: CommandObject) -> ParsedSnowball:
    """Разобрать аргументы `/снежок` в намерение (без обращения к сервису)."""
    raw_args = (command.args or '').strip()
    parsed = ParsedSnowball()

    mention = _mention_in_args(message, raw_args) if raw_args else None
    rest_text = raw_args
    if mention is not None:
        mention_text = mention.extract_from(message.text or '')
        rest = raw_args.replace(mention_text, ' ', 1)
        parsed.target_tg_id = int(mention.user.id)
        parsed.mentioned_user = mention.user
        rest_text = rest

    tokens = rest_text.split()
    lower = [token.lower() for token in tokens]

    if mention is None and tokens:
        first = lower[0]
        if first == 'в' and len(lower) >= 2 and lower[1] == 'чат':
            return _parse_mass(parsed, tokens[2:])
        if first == 'in' and len(lower) >= 2 and lower[1] == 'chat':
            return _parse_mass(parsed, tokens[2:])
        if first in ('рандом', 'random'):
            return _parse_relation(parsed, tokens[1:], mode='random')
        if first in RELATION_TOKENS:
            return _parse_relation(parsed, tokens, mode='random')

    if mention is not None:
        # Цель уже задана text_mention: дальше допускается только число серии.
        if not tokens:
            return parsed
        if len(tokens) == 1:
            count = _parse_count(tokens[0])
            if count is None:
                parsed.error = 'bad_syntax'
                return parsed
            parsed.count = count
            return parsed
        parsed.error = 'bad_syntax'
        return parsed

    if not tokens:
        reply = message.reply_to_message
        sender = reply.from_user if reply is not None else None
        if sender is not None and not getattr(sender, 'is_bot', False):
            parsed.target_tg_id = int(sender.id)
            return parsed
        parsed.error = 'no_target'
        return parsed

    # Прицельная команда: [цель | число серии при ответе] [N].
    reply = message.reply_to_message
    reply_sender = reply.from_user if reply is not None else None
    reply_target = (int(reply_sender.id)
                    if reply_sender is not None and not getattr(reply_sender, 'is_bot', False)
                    else None)

    first_token = tokens[0]
    if first_token.isdigit():
        if reply_target is None:
            parsed.error = 'no_target'
            return parsed
        if len(tokens) > 1:
            parsed.error = 'bad_syntax'
            return parsed
        parsed.target_tg_id = reply_target
        parsed.count = int(first_token)
        return parsed

    match = USERNAME_TOKEN_RE.match(first_token)
    if not match:
        parsed.error = 'bad_target'
        return parsed
    parsed.username = match.group(1)
    if len(tokens) > 2:
        parsed.error = 'bad_syntax'
        return parsed
    if len(tokens) == 2:
        count = _parse_count(tokens[1])
        if count is None:
            parsed.error = 'bad_syntax'
            return parsed
        parsed.count = count
    return parsed


def _parse_mass(parsed: ParsedSnowball, rest: list[str]) -> ParsedSnowball:
    parsed.mode = 'mass'
    if not rest:
        parsed.error = 'bad_syntax'
        return parsed
    count = _parse_count(rest[0])
    if count is None:
        parsed.error = 'bad_mass_count'
        return parsed
    parsed.count = count
    if len(rest) > 1:
        if len(rest) > 2:
            parsed.error = 'bad_syntax'
            return parsed
        try:
            parsed.relation = relation_from_token(rest[1])
        except InvalidCommand:
            parsed.error = 'bad_relation'
    return parsed


def _parse_relation(parsed: ParsedSnowball, rest: list[str], *, mode: str) -> ParsedSnowball:
    parsed.mode = mode
    if not rest:
        return parsed
    if len(rest) > 1:
        parsed.error = 'bad_syntax'
        return parsed
    try:
        parsed.relation = relation_from_token(rest[0])
    except InvalidCommand:
        parsed.error = 'bad_relation'
    return parsed


# ---------------------------------------------------------------------------
# Имена и тексты
# ---------------------------------------------------------------------------

def _display_name(user: Any) -> str | None:
    if user is None:
        return None
    parts = [getattr(user, 'first_name', None), getattr(user, 'last_name', None)]
    name = ' '.join(part for part in parts if part)
    return name or getattr(user, 'username', None)


def _remember_user(names: dict[int, dict[str, Any]], user: Any) -> None:
    if user is None:
        return
    uid = getattr(user, 'id', None)
    if not isinstance(uid, int):
        return
    _remember_entry(names, uid, _display_name(user), getattr(user, 'username', None))


def _remember_entry(names: dict[int, dict[str, Any]], uid: int, display_name: str | None,
                    username: str | None) -> None:
    entry = names.get(int(uid))
    if entry is None:
        names[int(uid)] = {'display_name': display_name, 'username': username}
        return
    if not entry.get('display_name') and display_name:
        entry['display_name'] = display_name
    if not entry.get('username') and username:
        entry['username'] = username


def _name(names: dict[int, dict[str, Any]], tg_id: int | None, lang: str,
          loud: bool = False) -> str:
    """Имя игрока для текста ответа.

    Тихий режим (по умолчанию) — отображаемое имя; громкий (`loud=True`) —
    `@username`, чтобы человек в чате получил заметное упоминание. Если
    юзернейма нет (или имени в громком режиме), берётся то, что доступно.
    """
    if tg_id is None:
        return TEXTS[lang]['unknown_player'].format(id='?')
    entry = names.get(int(tg_id)) or {}
    username = entry.get('username')
    mention = '@' + str(username).lstrip('@') if username else None
    if loud and mention:
        return mention
    if entry.get('display_name'):
        return str(entry['display_name'])
    if mention:
        return mention
    return TEXTS[lang]['unknown_player'].format(id=int(tg_id))


def _username_of(names: dict[int, dict[str, Any]], tg_id: int | None) -> str | None:
    if tg_id is None:
        return None
    entry = names.get(int(tg_id)) or {}
    username = entry.get('username')
    return str(username).lstrip('@') if username else None


def _effect_title(config: Any, effect_id: str | None, lang: str) -> str | None:
    if not effect_id:
        return None
    effect = config.effect_by_id(effect_id) if hasattr(config, 'effect_by_id') else None
    if effect is None:
        return str(effect_id)
    return effect.title_ru if lang == 'ru' else effect.title_en


def _format_duration(seconds: float, lang: str) -> str:
    total = max(1, math.ceil(max(0.0, seconds)))
    hours, remainder = divmod(total, 3600)
    minutes, secs = divmod(remainder, 60)
    parts = []
    if hours:
        parts.append(f"{hours} {'ч' if lang == 'ru' else 'h'}")
    if minutes or hours:
        parts.append(f'{minutes} мин' if lang == 'ru' else f'{minutes} min')
    if secs:
        parts.append(f"{secs} {'с' if lang == 'ru' else 'sec'}")
    return ' '.join(parts)


def _freeze_lines(item: dict[str, Any], *, prefix: str, name: str,
                  lang: str, config: Any) -> list[str]:
    lines = [phrase(lang, 'freeze', target=name)]
    seconds = item.get(prefix + 'freeze_seconds')
    title = _effect_title(config, item.get(prefix + 'effect_id'), lang)
    duration = _format_duration(config.effect_duration_seconds, lang) if title else None
    if seconds is not None and title:
        # Лёд и эффект одной строкой: отчёт о броске короче (решение
        # владельца 2026-12-20, показывать в чате только свежее).
        label = '🧊 Заморозка' if lang == 'ru' else '🧊 Frozen'
        lines.append(f'{label}: {_format_duration(seconds, lang)} · ✨ {title} — {duration}')
    elif seconds is not None:
        label = '🧊 Заморозка' if lang == 'ru' else '🧊 Frozen'
        lines.append(f'{label}: {_format_duration(seconds, lang)}')
    elif title:
        lines.append(f'✨ {title} — {duration}')
    if title:
        comment = effect_phrase(lang, item.get(prefix + 'effect_id'))
        if comment:
            lines.append(comment)
    return lines


def _counter_lines(item: dict[str, Any], *, victim_name: str, lang: str, config: Any) -> list[str]:
    t = TEXTS[lang]
    sub = item.get('counter_outcome')
    lines: list[str] = []
    if sub == 'freeze':
        if item.get('counter_applied', True):
            lines.extend(_freeze_lines(item, prefix='counter_', name=victim_name,
                                       lang=lang, config=config))
        else:
            lines.append(t['counter_weak'].format(victim=victim_name))
    elif sub == 'dodge':
        lines.append(t['counter_dodge'].format(victim=victim_name))
    elif sub == 'miss':
        lines.append(t['counter_miss'])
    return lines


def _render_item_lines(item: dict[str, Any], *, lang: str, names: dict[int, dict[str, Any]],
                       caster_id: int, config: Any, include_hit_invite: bool = True,
                       loud: bool = False, stats: list[str] | None = None) -> list[str]:
    """Строки исхода одной цели (общие для одиночного броска и «в чат»).

    `stats` — аккумулятор строк-цифров (опыт/энергия/запас): вызывающий
    склеивает их в одну итоговую строку отчёта.
    """
    t = TEXTS[lang]
    target_id = item.get('target_tg_id')
    target_name = _name(names, target_id, lang, loud)
    caster_name = _name(names, caster_id, lang, loud)
    outcome = item.get('outcome')
    lines: list[str] = []

    if outcome == 'miss':
        lines.append(phrase(lang, 'miss_single', target=target_name))
    elif outcome == 'freeze':
        if item.get('applied', True):
            lines.extend(_freeze_lines(item, prefix='', name=target_name,
                                       lang=lang, config=config))
        else:
            lines.append(t['freeze_weak'].format(target=target_name))
    elif outcome == 'dodge':
        dodge_id = item.get('dodge_target_tg_id')
        dodge_name = _name(names, dodge_id, lang, loud)
        if dodge_id is None:
            lines.append(('🙃 ' + target_name + ' уходит от снежка!' if lang == 'ru'
                          else '🙃 ' + target_name + ' dodges the snowball!'))
            lines.append(phrase(lang, 'dodge_empty'))
        else:
            lines.append(phrase(lang, 'dodge', target=target_name, dodge=dodge_name))
            sub = item.get('dodge_outcome')
            if sub == 'freeze':
                if item.get('dodge_applied', True):
                    lines.extend(_freeze_lines(item, prefix='dodge_', name=dodge_name,
                                               lang=lang, config=config))
                else:
                    lines.append(t['dodge_weak'].format(dodge=dodge_name))
            elif sub == 'miss':
                lines.append(phrase(lang, 'miss_single', target=dodge_name))
            elif sub == 'dodge':
                lines.append(t['dodge_dodge'].format(dodge=dodge_name))
            elif sub == 'counter':
                lines.append(phrase(lang, 'counter', target=dodge_name))
                lines.extend(_counter_lines(item, victim_name=caster_name, lang=lang,
                                            config=config))
    elif outcome == 'counter':
        lines.append(phrase(lang, 'counter', target=target_name))
        lines.extend(_counter_lines(item, victim_name=caster_name, lang=lang, config=config))

    # Комбо «тройная упаковка»: редкая реплика сразу после исхода —
    # в чате только свежее (решение владельца 2026-12-20).
    combo_ids = item.get('combo_effect_ids') or []
    if len(combo_ids) >= 3:
        titles = [title for title in
                  (_effect_title(config, combo_id, lang) for combo_id in combo_ids)
                  if title]
        if titles:
            lines.append(phrase(lang, 'combo', list=', '.join(titles)))

    xp_parts: list[str] = []
    if item.get('xp_caster'):
        xp_parts.append(t['xp_you'].format(n=int(item['xp_caster'])))
    if item.get('xp_target'):
        xp_parts.append(f"+{int(item['xp_target'])} {target_name}")
    for other_id, value in (item.get('xp_others') or {}).items():
        if value:
            try:
                other = int(other_id)
            except (TypeError, ValueError):
                other = None
            xp_parts.append(f"+{int(value)} {_name(names, other, lang, loud)}")
    if xp_parts:
        xp_text = t['xp_line'].format(parts=', '.join(xp_parts))
        if stats is None:
            lines.append(xp_text)
        else:
            stats.append(xp_text.rstrip('.'))

    hint_username = _hint_username(item, names, caster_id)
    if item.get('show_hint'):
        lines.append(t['hint'].format(username=hint_username) if hint_username
                     else t['hint_no_username'])
        if include_hit_invite:
            lines.append(phrase(lang, 'hit_invite'))
    return lines


def _hint_username(item: dict[str, Any], names: dict[int, dict[str, Any]],
                   caster_id: int) -> str | None:
    """Кого подсказать «ответить и кинуть в ответ» по итогу броска."""
    outcome = item.get('outcome')
    if outcome == 'dodge' and item.get('dodge_outcome') == 'counter':
        return _username_of(names, item.get('dodge_target_tg_id'))
    if outcome == 'counter':
        # Получил caster → подсказываем ник цели, которая контратаковала.
        return _username_of(names, item.get('target_tg_id'))
    if outcome in ('freeze', 'dodge'):
        # Получила цель (или случайный игрок) → подсказываем ник бросавшего.
        return _username_of(names, caster_id)
    return None


def _item_from_report(report: Any) -> dict[str, Any]:
    return {
        'target_tg_id': report.target_tg_id,
        'outcome': report.outcome,
        'applied': report.applied,
        'dodge_target_tg_id': report.dodge_target_tg_id,
        'dodge_outcome': report.dodge_outcome,
        'dodge_applied': report.dodge_applied,
        'dodge_effect_id': report.dodge_effect_id,
        'counter_outcome': report.counter_outcome,
        'counter_applied': report.counter_applied,
        'counter_effect_id': report.counter_effect_id,
        'effect_id': report.effect_id,
        'freeze_seconds': getattr(report, 'freeze_seconds', None),
        'dodge_freeze_seconds': getattr(report, 'dodge_freeze_seconds', None),
        'counter_freeze_seconds': getattr(report, 'counter_freeze_seconds', None),
        'show_hint': getattr(report, 'show_hint', False),
        'xp_caster': report.xp_caster,
        'xp_target': report.xp_target,
        'xp_others': report.xp_others,
        'combo_effect_ids': getattr(report, 'combo_effect_ids', None) or [],
    }


def _energy_recipient_name(report: Any, item: dict[str, Any], *, lang: str,
                           names: dict[int, dict[str, Any]], caster_id: int,
                           loud: bool = False) -> str:
    if report.outcome == 'counter' and report.counter_outcome in ('freeze', 'dodge'):
        return _name(names, report.target_tg_id, lang, loud)
    if report.outcome == 'dodge' and item.get('dodge_outcome') == 'counter':
        return _name(names, item.get('dodge_target_tg_id'), lang, loud)
    return _name(names, caster_id, lang, loud)


def render_single_report(report: Any, *, lang: str, names: dict[int, dict[str, Any]],
                         caster_id: int, config: Any, loud: bool = False) -> str:
    """Текст ответа на одиночный/серийный/«рандом» бросок (одно сообщение)."""
    t = TEXTS[lang]
    item = _item_from_report(report)
    target_name = _name(names, report.target_tg_id, lang, loud)
    lines: list[str] = []
    stats: list[str] = []

    if report.outcome == 'miss':
        if report.kind == 'salvo':
            lines.append(phrase(lang, 'miss_salvo', n=report.salvo_size, target=target_name))
        else:
            lines.append(phrase(lang, 'miss_single', target=target_name))
    else:
        if report.kind == 'salvo':
            position = next((index + 1 for index, outcome in enumerate(report.outcomes)
                             if outcome != 'miss'), 1)
            lines.append(t['salvo_prefix'].format(n=report.salvo_size, k=position))
        lines.extend(_render_item_lines(item, lang=lang, names=names, caster_id=caster_id,
                                        config=config, include_hit_invite=report.stock_left != 0,
                                        loud=loud, stats=stats))

    # Опыт, энергия и запас — одной строкой цифр (отчёт короче).
    if report.energy_granted:
        who = _energy_recipient_name(report, item, lang=lang, names=names, caster_id=caster_id,
                                     loud=loud)
        stats.append(t['energy_line'].format(n=int(report.energy_granted), who=who).rstrip('.'))
    if report.stock_left is not None:
        stats.append(t['stock_line'].format(n=int(report.stock_left)).rstrip('.'))
    if stats:
        lines.append(' · '.join(stats))
    if report.stock_left == 0:
        lines.append(phrase(lang, 'empty_invite'))
    # Строка о новых достижениях — последней (решение владельца 2026-12-20).
    unlocked_line = format_unlocked_lines(getattr(report, 'unlocked', None) or [],
                                          lang)
    if unlocked_line:
        lines.append(t['ach_unlocked_line'].format(line=unlocked_line))
    return '\n'.join(lines)


def render_mass_report(report: Any, *, lang: str, names: dict[int, dict[str, Any]],
                       caster_id: int, config: Any, loud: bool = False) -> list[str]:
    """Отдельное сообщение на каждую цель массового броска (концепт §3)."""
    t = TEXTS[lang]
    texts: list[str] = []
    items = list(report.per_target or [])
    for index, item in enumerate(items):
        is_last = index == len(items) - 1
        stats: list[str] = []
        lines = _render_item_lines(item, lang=lang, names=names, caster_id=caster_id,
                                   config=config,
                                   include_hit_invite=not (is_last and report.stock_left == 0),
                                   loud=loud, stats=stats)
        if item.get('energy_granted'):
            who = _energy_recipient_name(
                SimpleNamespace(outcome=item['outcome'],
                                counter_outcome=item.get('counter_outcome'),
                                target_tg_id=item['target_tg_id']),
                item, lang=lang, names=names, caster_id=caster_id, loud=loud)
            stats.append(t['energy_line'].format(n=int(item['energy_granted']), who=who).rstrip('.'))
        if is_last and report.stock_left is not None:
            stats.append(t['stock_line'].format(n=int(report.stock_left)).rstrip('.'))
        # Цифры одной строкой в конце сообщения по цели.
        if stats:
            lines.append(' · '.join(stats))
        if is_last and report.stock_left == 0:
            lines.append(phrase(lang, 'empty_invite'))
        texts.append('\n'.join(lines))
    # Новые достижения — в первое сообщение, чтобы игрок увидел их сразу.
    unlocked_line = format_unlocked_lines(getattr(report, 'unlocked', None) or [],
                                          lang)
    if unlocked_line and texts:
        texts[0] = texts[0] + '\n' + t['ach_unlocked_line'].format(line=unlocked_line)
    return texts


def error_text(exc: Exception, *, lang: str, names: dict[int, dict[str, Any]],
               target_tg_id: int | None = None, loud: bool = False) -> str:
    t = TEXTS[lang]
    if isinstance(exc, SeasonClosed):
        return t['off_season']
    if isinstance(exc, CooldownActive):
        return t['cooldown'].format(target=_name(names, target_tg_id, lang, loud),
                                    left=_format_duration(exc.remaining, lang))
    if isinstance(exc, InsufficientStock):
        text = t['no_stock'].format(stock=exc.stock, needed=exc.needed)
        return text + ('\n' + phrase(lang, 'empty_invite') if exc.stock == 0 else '')
    if isinstance(exc, NoTargetsAvailable):
        return t['no_targets']
    if isinstance(exc, BoycottedPlayer):
        # Намеренно без громкого режима: отказ тоже не должен тегать игрока.
        if exc.is_target:
            return t['boycotted_target'].format(
                target=_name(names, exc.tg_id, lang, loud=False))
        return t['boycotted_caster']
    if isinstance(exc, InvalidCommand):
        key = _ERROR_CODES.get(exc.code)
        if key == 'frozen' and hasattr(exc, 'remaining'):
            return phrase(lang, 'frozen_error', left=_format_duration(exc.remaining, lang))
        if key:
            return t[key]
    return t['error']


_ERROR_CODES = {
    'self_throw': 'self_throw',
    'bad_salvo': 'bad_salvo',
    'bad_mass_count': 'bad_mass_count',
    'bad_relation': 'bad_relation',
    'unknown_target': 'unknown_target',
    'frozen': 'frozen',
    'no_stock': 'no_stock',
    'command_pending': 'pending',
}


def _report_ids(report: Any) -> set[int]:
    ids: set[int] = set()
    if report.target_tg_id:
        ids.add(int(report.target_tg_id))
    if report.dodge_target_tg_id:
        ids.add(int(report.dodge_target_tg_id))
    for item in report.per_target or []:
        for key in ('target_tg_id', 'dodge_target_tg_id'):
            if item.get(key):
                ids.add(int(item[key]))
        for other_id in (item.get('xp_others') or {}):
            try:
                ids.add(int(other_id))
            except (TypeError, ValueError):
                continue
    for other_id in (report.xp_others or {}):
        try:
            ids.add(int(other_id))
        except (TypeError, ValueError):
            continue
    return ids


def _hit_recipient(item: dict[str, Any], caster_id: int) -> int | None:
    outcome = item.get('outcome')
    if outcome == 'freeze' and item.get('applied', True):
        return item.get('target_tg_id')
    if outcome == 'dodge' and item.get('dodge_outcome') == 'freeze' and item.get('dodge_applied', True):
        return item.get('dodge_target_tg_id')
    if (outcome == 'counter' or (outcome == 'dodge' and item.get('dodge_outcome') == 'counter')):
        if item.get('counter_outcome') == 'freeze' and item.get('counter_applied', True):
            return caster_id
    return None


async def _show_hit_hint(service: SnowballService, item: dict[str, Any],
                         names: dict[int, dict[str, Any]], caster_id: int) -> bool:
    """Первое попадание в игрока за сезон, потом примерно 1 из 20."""
    recipient = _hit_recipient(item, caster_id)
    if not recipient:
        return False
    try:
        season_id = core.season_id_for(service.now())
        if season_id is None:
            return False
        result = await service.store.hint_seen.update_one(
            {'_id': f'{season_id}:{int(recipient)}'},
            {'$setOnInsert': {'season_id': season_id}}, upsert=True)
        return result.upserted_id is not None or random.randrange(20) == 0
    except Exception:
        logger.warning('Снежки: не удалось проверить подсказку', exc_info=True)
        return False


async def _fill_names(service: SnowballService, names: dict[int, dict[str, Any]],
                      ids: set[int]) -> None:
    missing = [tg_id for tg_id in ids
               if not (names.get(tg_id, {}).get('display_name')
                       and names.get(tg_id, {}).get('username'))]
    if not missing:
        return
    try:
        extra = await service.profile_names(missing)
    except Exception:  # noqa: BLE001 - подписи не должны ломать ответ
        logger.warning('Снежки: не удалось прочитать имена профилей')
        return
    for tg_id, entry in (extra or {}).items():
        _remember_entry(names, int(tg_id), entry.get('display_name'), entry.get('username'))


# ---------------------------------------------------------------------------
# Ответы в чат и автоочистка (решение владельца 2026-12-16)
# ---------------------------------------------------------------------------

async def _loud_mode(service: SnowballService) -> bool:
    """Громкий режим из пульта: вместо имён — @username.

    Читается из той же базы, что и сервис (в тестах это mongomock), поэтому
    ошибка БД не должна ломать ответ игрока — тогда остаётся тихий режим.
    """
    database = getattr(getattr(service, 'store', None), 'db', None)
    if database is None:
        return False
    try:
        return bool(await get_loud_mode(database))
    except Exception:  # noqa: BLE001 — подписи не должны ронять бросок
        logger.debug('Снежки: не удалось прочитать громкий режим', exc_info=True)
        return False


async def _schedule_auto_clean(message: types.Message, sent: Any) -> None:
    """Запланировать удаление ответа и самой команды в группе по настройке пульта.

    Правка владельца 2026-12-20 («почему не удалять команды тоже»): через час
    в чате не остаётся ни ответа бота, ни следа команды игрока. Ошибка
    планирования не должна ломать ответ игрока: автоочистка — косметика.
    Личка, выключенный интервал и тестовые заглушки отфильтровываются
    внутри `snowball.cleanup`; чужое сообщение бот удалит только при правах
    админа на удаление — иначе job повторит и отбросит документ.
    """
    chat_id = getattr(getattr(message, 'chat', None), 'id', None)
    for message_id in (getattr(sent, 'message_id', None),
                       getattr(message, 'message_id', None)):
        try:
            await schedule_auto_delete(db, chat_id, message_id)
        except Exception:  # noqa: BLE001
            logger.debug('Снежки: автоочистка не запланирована', exc_info=True)


async def _reply_game(message: types.Message, *args: Any, **kwargs: Any) -> Any:
    """`message.reply` + автоочистка в группах (отчёты, ошибки, toggle)."""
    sent = await message.reply(*args, **kwargs)
    await _schedule_auto_clean(message, sent)
    return sent


async def _answer_game(message: types.Message, *args: Any, **kwargs: Any) -> Any:
    """`message.answer` + автоочистка в группах (подсказка крепости)."""
    sent = await message.answer(*args, **kwargs)
    await _schedule_auto_clean(message, sent)
    return sent


# ---------------------------------------------------------------------------
# Обработчики
# ---------------------------------------------------------------------------

@router.message(Command("снежок", "снежки", "snowball", ignore_case=True))
async def cmd_snowball(message: types.Message, command: CommandObject,
                       event_update: types.Update | None = None) -> None:
    sender = message.from_user
    if sender is None or getattr(sender, 'is_bot', False):
        return
    # Вкладка меню (правка владельца 2026-12-17): в ЛС `/snowball` открывает
    # карточку крепости с крупной кнопкой — как `/raid`, а не отвечает игровым
    # «нужна цель». Броски в группах и RU-алиасы `/снежок` в ЛС не меняются.
    if ((command.command or '').lower() == 'snowball'
            and message.chat.type == 'private'
            and not (command.args or '').strip()
            and not message.reply_to_message):
        await _send_snowball_launcher(message)
        return
    lang = 'ru' if (command.command or '').lower() in RU_COMMANDS else 'en'
    t = TEXTS[lang]
    parsed = parse_command(message, command)
    if parsed.error:
        await _reply_game(message, t.get(parsed.error, t['bad_syntax']))
        return

    is_private = message.chat.type == 'private'
    chat_id = None if is_private else int(message.chat.id)
    caster_id = int(sender.id)
    caster_username = getattr(sender, 'username', None)

    names: dict[int, dict[str, Any]] = {}
    _remember_user(names, sender)
    if message.reply_to_message is not None:
        _remember_user(names, message.reply_to_message.from_user)
    if parsed.mentioned_user is not None:
        _remember_user(names, parsed.mentioned_user)

    service = get_service()
    participants: list[int] = []
    if chat_id is not None:
        try:
            history = await service.store.chat_message_users(chat_id)
        except Exception:  # noqa: BLE001 - история беседы не должна ломать бросок
            logger.warning('Снежки: не удалось прочитать историю беседы')
            history = []
        for entry in history or []:
            uid = entry.get('user_id')
            if not isinstance(uid, int):
                continue
            participants.append(uid)
            _remember_entry(names, uid, entry.get('display_name'), entry.get('username'))

    target_id = parsed.target_tg_id
    if target_id is None and parsed.username:
        season_id = core.season_id_for(service.now())
        target_id = await service.store.find_user_id_by_username(
            parsed.username, chat_id=chat_id, season_id=season_id)
        if target_id is None:
            await _reply_game(message, t['unknown_username'])
            return

    if parsed.mode == 'mass' and chat_id is None:
        await _reply_game(message, t['mass_private'])
        return

    key = tg_update_key(int(event_update.update_id)) if event_update else None
    try:
        if parsed.mode == 'mass':
            report = await service.throw_mass_chat(
                caster_id, parsed.count, chat_id=chat_id,
                participant_ids=participants, relation=parsed.relation,
                command_key=key, language=lang)
        elif parsed.mode == 'random':
            report = await service.throw_random(
                caster_id, relation=parsed.relation, chat_id=chat_id,
                chat_participant_ids=participants or None,
                command_key=key, language=lang)
        else:
            report = await service.throw(
                caster_id, int(target_id), count=parsed.count, chat_id=chat_id,
                chat_participant_ids=participants or None,
                command_key=key, language=lang,
                caster_name=(caster_username, _display_name(sender)))
    except SnowballError as exc:
        loud = await _loud_mode(service)
        await _reply_game(message, error_text(exc, lang=lang, names=names,
                                              target_tg_id=target_id, loud=loud))
        return
    except Exception:  # noqa: BLE001 - чужая ошибка не должна оставлять чат без ответа
        logger.exception('Снежки: команда не выполнена')
        await _reply_game(message, t['error'])
        return

    if getattr(report, 'replayed', False):
        # Повторная доставка того же update: no-op без второго сообщения.
        return

    await _fill_names(service, names, _report_ids(report))
    config = service.config
    loud = await _loud_mode(service)
    if report.kind == 'mass_chat':
        for item in report.per_target or []:
            item['show_hint'] = await _show_hit_hint(service, item, names, caster_id)
    else:
        report.show_hint = await _show_hit_hint(service, _item_from_report(report), names, caster_id)
    if report.kind == 'mass_chat':
        for text in render_mass_report(report, lang=lang, names=names,
                                       caster_id=caster_id, config=config, loud=loud):
            await _reply_game(message, text)
    else:
        await _reply_game(message, render_single_report(report, lang=lang, names=names,
                                                        caster_id=caster_id, config=config,
                                                        loud=loud))


@router.message(F.text.regexp(r'(?i)^\s*(?:снежок|снежки)(?:\s|$)'))
async def cmd_snowball_without_slash(message: types.Message,
                                     event_update: types.Update | None = None) -> None:
    """Те же игровые команды, если слово «снежок» написано без / в начале."""
    parts = (message.text or '').strip().split(maxsplit=1)
    if not parts:
        return
    command = CommandObject(prefix='', command=parts[0],
                            args=parts[1] if len(parts) > 1 else None)
    await cmd_snowball(message, command, event_update)


def _fortress_card(view: dict[str, Any], fallback_name: str) -> str:
    """Текстовая карточка; parse_mode=None при отправке защищает имена игроков."""
    name = view.get('display_name') or (
        '@' + view['username'] if view.get('username') else fallback_name)
    lines = [f'🏰 Крепость: {name}', '',
             f'⭐ Опыт сезона: {view["seasonal_xp"]}']
    achievements_total = int(view.get('achievements_total') or 0)
    if achievements_total:
        lines.append(f'🏅 Достижений: '
                     f'{int(view.get("achievements_unlocked") or 0)}/'
                     f'{achievements_total}')
    if view['freeze_seconds']:
        lines.append(f'🧊 Заморозка: ещё {_format_duration(view["freeze_seconds"], "ru")}')
    else:
        lines.append('🧊 Заморозки нет')
    if view.get('effect_title'):
        lines.append(f'✨ {view["effect_title"]} · ещё '
                     f'{_format_duration(view["effect_seconds"], "ru")}')
    if view['own']:
        lines.append(f'❄️ Запас: {view["stock"]}/{view["capacity"]} · ⚡ Энергия: {view["energy"]}')
    lines.extend(['', '🏗 Постройки:'])
    roman = ('—', 'I', 'II', 'III', 'IV', 'V')
    for branch in view['branches']:
        level = max(0, min(5, int(branch['level'])))
        note = ' · строится' if branch['building'] else ''
        lines.append(f'• {branch["title"]} · {roman[level]} · шаг {branch["steps"]}/25{note}')
    return '\n'.join(lines)


async def _show_fortress_card(message: types.Message, args: str = '') -> None:
    sender = message.from_user
    if sender is None or getattr(sender, 'is_bot', False):
        return
    service = get_service()
    moment = service.now()
    season_id = core.season_id_for(moment)
    if season_id is None:
        await _reply_game(message, TEXTS['ru']['off_season'], parse_mode=None)
        return
    args = (args or '').strip()
    reply = message.reply_to_message
    target = sender
    target_id = int(sender.id)
    if args:
        entity = _mention_in_args(message, args)
        if entity is not None and entity.extract_from(message.text or '').strip() == args:
            target = entity.user
            target_id = int(target.id)
        elif USERNAME_TOKEN_RE.fullmatch(args):
            chat_id = int(message.chat.id) if message.chat.type != 'private' else None
            try:
                target_id = await service.store.find_user_id_by_username(
                    args, chat_id=chat_id, season_id=season_id)
            except Exception:  # noqa: BLE001
                logger.exception('Снежки: не удалось найти игрока по нику')
                await _reply_game(message, TEXTS['ru']['error'], parse_mode=None)
                return
            target = None
            if target_id is None:
                await _reply_game(message, '🏰 Не удалось найти игрока по нику. Попробуй ответить на сообщение.', parse_mode=None)
                return
        else:
            await _reply_game(message, '🏰 Напиши «форт», ответь им на сообщение или укажи @username.', parse_mode=None)
            return
    elif reply is not None:
        target = reply.from_user
        if target is None or getattr(target, 'is_bot', False):
            await _reply_game(message, '🏰 Ответь на сообщение игрока, а не бота.', parse_mode=None)
            return
        target_id = int(target.id)
    if target is not None and getattr(target, 'is_bot', False):
        await _reply_game(message, '🏰 У ботов нет крепости.', parse_mode=None)
        return
    try:
        view = await service.fortress_overview(int(sender.id), int(target_id), now=moment)
    except Exception:  # noqa: BLE001 — чужие ошибки БД не ломают чат
        logger.exception('Снежки: не удалось получить карточку крепости')
        await _reply_game(message, TEXTS['ru']['error'], parse_mode=None)
        return
    if view['status'] == 'hidden':
        text = '🔒 Крепость скрыта владельцем.'
    elif view['status'] == 'not_found':
        text = '🏰 У этого игрока пока нет крепости в текущем сезоне.'
    else:
        fallback = _display_name(target) if target is not None else f'игрок #{target_id}'
        text = _fortress_card(view, fallback)
    await _reply_game(message, text, parse_mode=None)


@router.message(Command('креп', 'форт', ignore_case=True))
async def cmd_fortress_card(message: types.Message, command: CommandObject) -> None:
    await _show_fortress_card(message, command.args or '')


@router.message(F.text.regexp(r'(?i)^\s*(?:креп|форт)(?:\s|$)'))
async def cmd_fortress_card_without_slash(message: types.Message) -> None:
    parts = (message.text or '').strip().split(maxsplit=1)
    await _show_fortress_card(message, parts[1] if len(parts) > 1 else '')


def _is_fortress_toggle(message: types.Message) -> bool:
    return (message.text or '').strip().lower() in FORTRESS_TOGGLES


@router.message(_is_fortress_toggle)
async def cmd_fortress_toggle(message: types.Message,
                              event_update: types.Update | None = None) -> None:
    sender = message.from_user
    if sender is None or getattr(sender, 'is_bot', False):
        return
    visible = FORTRESS_TOGGLES[(message.text or '').strip().lower()]
    caster_id = int(sender.id)
    service = get_service()
    key = tg_update_key(int(event_update.update_id)) if event_update else None
    try:
        state = await service.set_fortress_visibility(
            caster_id, visible, command_key=key,
            username=getattr(sender, 'username', None),
            display_name=_display_name(sender))
    except SnowballError as exc:
        await _reply_game(message, error_text(exc, lang='ru', names={}))
        return
    except Exception:  # noqa: BLE001
        logger.exception('Снежки: не удалось переключить видимость крепости')
        await _reply_game(message, TEXTS['ru']['error'])
        return
    if state.get('replayed'):
        return
    lang = state.get('language') if state.get('language') in TEXTS else 'ru'
    text_key = 'fortress_visible' if state.get('fortress_visible') else 'fortress_hidden'
    await _reply_game(message, TEXTS[lang][text_key])


# ---------------------------------------------------------------------------
# Бойкот: исключение игрока из «Снежков» (решение владельца 2026-12-21)
# ---------------------------------------------------------------------------

#: Кириллический алиас команды бойкота (правило языка §2).
RU_BOYCOTT_COMMANDS = {'бойкот'}

_BOYCOTT_REMOVE_TOKENS = {'снять', 'убрать', 'стоп', 'off', 'remove'}


async def _sender_can_boycott(message: types.Message) -> bool:
    """Бойкот ставят админы этой беседы (Telegram) и владелец бота."""
    sender = message.from_user
    if sender is None:
        return False
    if int(sender.id) == ADMIN_ID:
        return True
    bot = getattr(message, 'bot', None)
    if bot is None:
        return False
    try:
        return bool(await is_chat_admin(bot, int(message.chat.id), int(sender.id)))
    except Exception:  # noqa: BLE001 - сбой проверки прав не даёт поставить бойкот
        logger.debug('Снежки: не удалось проверить права админа для /бойкот',
                     exc_info=True)
        return False


def _boycott_label(lang: str, tg_id: int, user: Any = None,
                   display_name: str | None = None) -> str:
    """Имя для ответа без упоминания: сырой `@username` в текст не попадает."""
    label = display_name or _display_name(user)
    if label and not str(label).strip().startswith('@'):
        return str(label).strip()
    return TEXTS[lang]['unknown_player'].format(id=int(tg_id))


@router.message(Command('бойкот', 'boycott', ignore_case=True))
async def cmd_boycott(message: types.Message, command: CommandObject) -> None:
    """`/бойкот [снять] [@username]` — исключить игрока из «Снежков».

    Цель: явный `@username`/text_mention, иначе автор сообщения, на которое
    дан ответ, иначе сам отправитель. Только для админов беседы (и владельца
    бота). Бойкотированный не бросает снежки сам и не может стать целью ни
    одним способом — бот его больше не тегает. Снятие: `/бойкот снять …`.
    """
    sender = message.from_user
    if sender is None or getattr(sender, 'is_bot', False):
        return
    lang = 'ru' if (command.command or '').lower() in RU_BOYCOTT_COMMANDS else 'en'
    t = TEXTS[lang]
    if not await _sender_can_boycott(message):
        await _reply_game(message, t['boycott_forbidden'], parse_mode=None)
        return

    raw_args = (command.args or '').strip()
    tokens = raw_args.split()
    remove = False
    if tokens and tokens[0].lower() in _BOYCOTT_REMOVE_TOKENS:
        remove = True
        tokens = tokens[1:]
    if len(tokens) > 1:
        await _reply_game(message, t['boycott_usage'], parse_mode=None)
        return

    service = get_service()
    store = service.store
    target_user: Any = None
    target_id: int | None = None
    target_username: str | None = None

    mention = _mention_in_args(message, raw_args) if tokens else None
    if mention is not None and mention.user is not None:
        target_user = mention.user
        target_id = int(mention.user.id)
        target_username = getattr(mention.user, 'username', None)
    elif tokens:
        token = tokens[0]
        if not USERNAME_TOKEN_RE.fullmatch(token):
            await _reply_game(message, t['boycott_usage'], parse_mode=None)
            return
        target_username = token[1:]
        try:
            season_id = core.season_id_for(service.now())
            target_id = await store.find_user_id_by_username(
                token, chat_id=int(message.chat.id)
                if message.chat.type != 'private' else None,
                season_id=season_id)
        except Exception:  # noqa: BLE001 — чужая ошибка БД не ломает чат
            logger.exception('Снежки: не удалось найти игрока для бойкота по нику')
            await _reply_game(message, t['error'], parse_mode=None)
            return
        if target_id is None:
            await _reply_game(message, t['boycott_not_found'], parse_mode=None)
            return
    elif message.reply_to_message is not None and message.reply_to_message.from_user is not None:
        target_user = message.reply_to_message.from_user
        target_id = int(target_user.id)
        target_username = getattr(target_user, 'username', None)
    else:
        target_user = sender
        target_id = int(sender.id)
        target_username = getattr(sender, 'username', None)

    if target_id == ADMIN_ID or getattr(target_user, 'is_bot', False):
        await _reply_game(message, t['boycott_protected'], parse_mode=None)
        return

    display_name = None
    if target_user is None:
        try:
            entry = (await service.profile_names([target_id])).get(int(target_id)) or {}
            display_name = entry.get('display_name')
            target_username = target_username or entry.get('username')
        except Exception:  # noqa: BLE001 - подпись не должна ломать команду
            logger.debug('Снежки: не удалось прочитать имя для /бойкот', exc_info=True)
    label = _boycott_label(lang, int(target_id), target_user, display_name)

    try:
        if remove:
            existed = await store.remove_boycott(int(target_id))
            key = 'boycott_removed' if existed else 'boycott_not_active'
        else:
            created = await store.add_boycott(
                int(target_id), added_by=int(sender.id),
                chat_id=int(message.chat.id)
                if message.chat.type != 'private' else None,
                username=target_username,
                display_name=(display_name
                              or (label if label != t['unknown_player'].format(id=int(target_id)) else None)),
                now=service.now())
            key = 'boycott_done' if created else 'boycott_already'
    except Exception:  # noqa: BLE001 — чужая ошибка БД не ломает чат
        logger.exception('Снежки: не удалось изменить бойкот')
        await _reply_game(message, t['error'], parse_mode=None)
        return
    await _reply_game(message, t[key].format(target=label), parse_mode=None)


# ---------------------------------------------------------------------------
# Вход в крепость: /крепость и диплинк /start snowball (Этап E)
# ---------------------------------------------------------------------------

def _launcher_lang(state: dict[str, Any] | None) -> str:
    """Язык карточки — сохранённый в профиле (по умолчанию русский)."""
    language = (state or {}).get('language')
    # Незавершённые переводы не активируются настройкой профиля.
    return language if language in available_ui_languages() else 'ru'


def snowball_launcher_keyboard(lang: str = 'ru') -> types.InlineKeyboardMarkup:
    """Меню игры в личке: запуск крепости, правила и возврат к меню."""
    code = lang if lang in LAUNCHER_TEXTS else 'ru'
    texts = LAUNCHER_TEXTS[code]
    buttons = LAUNCHER_BUTTON_TEXTS.get(code, LAUNCHER_BUTTON_TEXTS['ru'])
    return types.InlineKeyboardMarkup(inline_keyboard=[[
        types.InlineKeyboardButton(
            text=texts['button'],
            web_app=types.WebAppInfo(url=snowball_public_launch_url()),
        ),
    ], [
        types.InlineKeyboardButton(
            text=buttons['rules'],
            callback_data='umenu:snowball_rules'),
    ], [
        types.InlineKeyboardButton(
            text=buttons['back'],
            callback_data='umenu:home'),
        types.InlineKeyboardButton(
            text=buttons['close'],
            callback_data='umenu:close'),
    ]])


async def snowball_launcher_lang(sender: Any) -> str:
    """Язык из профиля «Снежков», независимо от настроек RAID."""
    if sender is None or not getattr(sender, 'id', None):
        return 'ru'
    try:
        state = await get_service().get_state(
            int(sender.id), language='ru', username=getattr(sender, 'username', None),
            display_name=_display_name(sender))
        return _launcher_lang(state)
    except Exception:  # noqa: BLE001 — меню доступно и при ошибке чтения профиля
        logger.warning('Снежки: не удалось прочитать язык карточки входа')
        return 'ru'


async def _send_snowball_launcher(message: types.Message) -> None:
    """Личка: карточка с Web App-кнопкой; группа: подсказка открыть в личке."""
    chat_type = getattr(getattr(message, 'chat', None), 'type', None)
    sender = getattr(message, 'from_user', None)
    claimed = False
    if chat_type == 'private' and sender:
        from snowball.onboarding import claim_welcome, release_welcome, welcome_content
        claimed = await claim_welcome(db, sender.id)
        if claimed:
            from handlers.user_menu import get_menu_lang
            lang = await get_menu_lang(sender)
            text, markup = welcome_content(lang)
        else:
            lang = await snowball_launcher_lang(sender)
            text, markup = LAUNCHER_TEXTS[lang]['private'], snowball_launcher_keyboard(lang)
    else:
        lang = await snowball_launcher_lang(sender)
        # Групповые ответы остаются RU/EN независимо от языка Mini App.
        if lang not in ('ru', 'en'):
            lang = 'ru'
    texts = LAUNCHER_TEXTS[lang]

    if chat_type == 'private':
        if not sender:
            text, markup = texts['private'], snowball_launcher_keyboard(lang)
        try:
            sent = await message.answer(
                text, parse_mode='HTML', reply_markup=markup)
        except Exception:
            if claimed:
                await release_welcome(db, sender.id)
            raise
        await replace_private_card_message(
            getattr(message, 'bot', None),
            getattr(message.chat, 'id', None),
            SNOWBALL_LAUNCHER_MSG_KEY,
            getattr(sent, 'message_id', None),
            db_inst=db,
        )
        return

    bot_username = None
    bot = getattr(message, 'bot', None)
    if bot is not None:
        try:
            me = await bot.get_me()
            bot_username = getattr(me, 'username', None)
        except Exception:  # noqa: BLE001
            bot_username = None
    rows: list[list[types.InlineKeyboardButton]] = []
    if bot_username:
        rows.append([types.InlineKeyboardButton(
            text=texts['group_button'],
            url=f'https://t.me/{bot_username}?start=snowball',
        )])
    await _answer_game(
        message, texts['group'], parse_mode='HTML',
        reply_markup=types.InlineKeyboardMarkup(inline_keyboard=rows) if rows else None)


@router.message(Command('крепость', 'fortress', ignore_case=True))
async def cmd_fortress(message: types.Message) -> None:
    """`/крепость`: личка — карточка с Web App-кнопкой; группа — подсказка."""
    sender = message.from_user
    if sender is None or getattr(sender, 'is_bot', False):
        return
    await _send_snowball_launcher(message)


@router.message(
    Command('start', ignore_case=True),
    F.chat.type == 'private',
    F.text.regexp(r'(?i)^/start(?:@[a-z0-9_]+)?\s+snowball\b'),
)
async def cmd_start_snowball_deeplink(message: types.Message) -> None:
    """`/start snowball` из группы (ссылка-переход) — та же карточка входа."""
    sender = message.from_user
    if sender is None or getattr(sender, 'is_bot', False):
        return
    await _send_snowball_launcher(message)
