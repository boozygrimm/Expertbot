"""Однократное приветствие новых игроков; не создаёт игровой профиль."""
from __future__ import annotations

import asyncio
import logging
from aiogram import types
from pymongo.errors import DuplicateKeyError

from snowball.web import snowball_public_launch_url

logger = logging.getLogger(__name__)


WELCOME_TEXTS: dict[str, dict[str, str]] = {
    'ru': {
        'text': ('❄️ <b>Добро пожаловать в «Снежки»!</b>\n\n'
                 '1. Открой крепость: снежки уже ждут на складе.\n'
                 '2. В беседе ответь игроку командой <code>снежок</code>.\n'
                 '3. Получай энергию и улучшай крепость.\n\n'
                 'Игра сезонная — подробности в правилах.'),
        'launch': '🏰 Открыть крепость', 'rules': '📖 Как играть', 'skip': 'Пропустить / Skip',
    },
    'en': {
        'text': ('❄️ <b>Welcome to Snowballs!</b>\n\n'
                 '1. Open your fortress: snowballs are already waiting.\n'
                 '2. In a group, reply to a player with <code>/snowball</code>.\n'
                 '3. Earn energy and upgrade your fortress.\n\n'
                 'The game is seasonal; see the rules for details.'),
        'launch': '🏰 Open fortress', 'rules': '📖 How to play', 'skip': 'Пропустить / Skip',
    },
    'uk': {
        'text': ('❄️ <b>Ласкаво просимо до «Сніжок»!</b>\n\n'
                 '1. Відкрий фортецю: сніжки вже чекають на складі.\n'
                 '2. У бесіді відповідай гравцю командою <code>снежок</code>.\n'
                 '3. Заробляй енергію та покращуй фортецю.\n\n'
                 'Гра сезонна — подробиці в правилах.'),
        'launch': '🏰 Відкрити фортецю', 'rules': '📖 Як грати', 'skip': 'Пропустити',
    },
    'fa': {
        'text': ('❄️ <b>به «گلوله‌برفی» خوش آمدی!</b>\n\n'
                 '۱. قلعه را باز کن: گلوله‌ها در انبار منتظرند.\n'
                 '۲. در گروه به بازیکن با دستور <code>снежок</code> پاسخ بده.\n'
                 '۳. انرژی جمع کن و قلعه را ارتقا بده.\n\n'
                 'بازی فصلی است — جزئیات در راهنما.'),
        'launch': '🏰 باز کردن قلعه', 'rules': '📖 راهنمای بازی', 'skip': 'رد کردن',
    },
    'it': {
        'text': ('❄️ <b>Benvenuto in «Palle di neve»!</b>\n\n'
                 '1. Apri la fortezza: le palle ti aspettano.\n'
                 '2. In gruppo rispondi a un giocatore con <code>снежок</code>.\n'
                 '3. Guadagna energia e migliora la fortezza.\n\n'
                 'Il gioco è stagionale: dettagli nelle regole.'),
        'launch': '🏰 Apri la fortezza', 'rules': '📖 Come si gioca', 'skip': 'Salta',
    },
    'es': {
        'text': ('❄️ <b>¡Bienvenido a «Bolas de nieve»!</b>\n\n'
                 '1. Abre la fortaleza: las bolas ya te esperan.\n'
                 '2. En el grupo responde a un jugador con <code>снежок</code>.\n'
                 '3. Gana energía y mejora la fortaleza.\n\n'
                 'El juego es de temporada: detalles en las reglas.'),
        'launch': '🏰 Abrir la fortaleza', 'rules': '📖 Cómo jugar', 'skip': 'Omitir',
    },
    'pt': {
        'text': ('❄️ <b>Bem-vindo às «Bolas de neve»!</b>\n\n'
                 '1. Abre a fortaleza: as bolas já estão no armazém.\n'
                 '2. No grupo, responde a um jogador com <code>снежок</code>.\n'
                 '3. Ganha energia e melhora a fortaleza.\n\n'
                 'O jogo é de temporada: detalhes nas regras.'),
        'launch': '🏰 Abrir a fortaleza', 'rules': '📖 Como jogar', 'skip': 'Pular',
    },
    'fr': {
        'text': ('❄️ <b>Bienvenue dans « Boules de neige » !</b>\n\n'
                 '1. Ouvre la forteresse : les boules t’attendent déjà.\n'
                 '2. Dans le groupe, réponds à un joueur avec '
                 '<code>снежок</code>.\n'
                 '3. Gagne de l’énergie et améliore la forteresse.\n\n'
                 'Le jeu est saisonnier : détails dans les règles.'),
        'launch': '🏰 Ouvrir la forteresse', 'rules': '📖 Comment jouer', 'skip': 'Passer',
    },
    'de': {
        'text': ('❄️ <b>Willkommen bei „Schneebälle“!</b>\n\n'
                 '1. Öffne die Festung: Die Bälle warten schon im Lager.\n'
                 '2. Antworte in der Gruppe einem Spieler mit '
                 '<code>снежок</code>.\n'
                 '3. Sammle Energie und verbessere die Festung.\n\n'
                 'Das Spiel ist saisonal: Details in den Regeln.'),
        'launch': '🏰 Festung öffnen', 'rules': '📖 So spielst du', 'skip': 'Überspringen',
    },
}


def welcome_content(lang: str) -> tuple[str, types.InlineKeyboardMarkup]:
    texts = WELCOME_TEXTS.get(lang, WELCOME_TEXTS['ru'])
    return texts['text'], types.InlineKeyboardMarkup(inline_keyboard=[
        [types.InlineKeyboardButton(text=texts['launch'], web_app=types.WebAppInfo(url=snowball_public_launch_url()))],
        [types.InlineKeyboardButton(text=texts['rules'], callback_data='umenu:snowball_rules')],
        [types.InlineKeyboardButton(text=texts['skip'], callback_data='umenu:snowball')],
    ])


async def claim_welcome(database, user_id: int) -> bool:
    """Атомарно показать один раз; существующим игрокам не навязывается.

    При недоступной БД обычный вход остаётся доступен. Запись настройки до
    отправки исключает дубли при параллельных открытиях.
    """
    try:
        async def claim() -> bool:
            old = await database.settings.find_one({'setting': 'snowball_welcome', 'chat_id': int(user_id)})
            if old:
                return False
            profile = await database.db.snowball_profiles.find_one({'tg_id': int(user_id)}, {'_id': 1})
            if profile:
                return False
            try:
                await database.settings.insert_one({'setting': 'snowball_welcome', 'chat_id': int(user_id), 'value': True})
                return True
            except DuplicateKeyError:
                return False
        return await asyncio.wait_for(claim(), timeout=1.5)
    except Exception:
        logger.warning('Не удалось проверить приветствие Снежков', exc_info=True)
        return False


async def release_welcome(database, user_id: int) -> None:
    """Разрешить повтор при заведомой ошибке отправки карточки."""
    try:
        await asyncio.wait_for(database.settings.delete_one(
            {'setting': 'snowball_welcome', 'chat_id': int(user_id)}), timeout=1.5)
    except Exception:
        logger.warning('Не удалось освободить приветствие Снежков', exc_info=True)
