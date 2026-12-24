"""«Снежки» — админ-панель игры в пульте владельца (ЛС, только ADMIN_ID).

Раздел открывается кнопкой из `owner_control_panel.home_content` и живёт по
тем же правилам, что и остальные экраны пульта: `authorized` только на
`ADMIN_ID` в личке, хлебные крошки `Пульт › Снежки › …`, стандартный блок
навигации `add_nav` (обновить / назад / закрыть), рендер через `edit_panel`.

Экраны (все read-only, кроме подтверждаемых действий):

- `status` — env-флаг `SNOWBALL_ENABLED`, сборка и URL Mini App, сезон,
  утверждённые числа конфига, счётчики хранилища, команды и cron-очистка;
- `tops` — активные беседы (события журнала) и топ игроков сезона;
- `seasons` — окно сезона, следующий старт и ручная очистка старых сезонов;
- `journal` — последние события журнала с именами игроков;
- `chats` — известные беседы: каждая строка-кнопка ✅/❌ — пер-чатовый
  тумблер (`snowball_owner:chat:<id>` → подтверждение `snowball_chat_one`),
  ниже глобальные «во всех беседах» и настройка автоочистки
  (`snowball_clean_interval`, 0–47 ч, без подтверждения: настройка
  обратима); порядок экрана — счётчик → тумблеры → глобальные → автоочистка →
  навигация (правка владельца 2026-12-17);
- `web` — ссылка/сборка Mini App и кнопка запуска.

Автоочистка (решение владельца 2026-12-16): все игровые ответы бота в группах
удаляются по интервалу из `snowball.cleanup` (default 60 мин; 0 — выключить;
личка не чистится). Правка владельца 2026-12-20: в ту же очередь кладётся
и команда игрока — через час в чате не остаётся ни ответа, ни следа команды
(для чужих сообщений нужен бот-админ с правом удаления). Интервал показан в статусе и на кнопке «⏱ Автоочистка» на
экране «Беседы»; меняет его ввод в `owner_tools_panel.receive_input`
(`snowball_clean_interval`), очередь `snowball_pending_deletes` чистит job
раз в минуту (`app_setup.cleanup_snowball_messages`).

Изменяющие действия идут через подтверждения `owner_tools_panel`
(`snowball_purge`, `snowball_chat_on`, `snowball_chat_off`, `snowball_chat_one`,
`snowball_grant`) — свой механизм подтверждений здесь не изобретается.
Исключение — настройка
автоочистки: применяется сразу (как и `snowball_chat_*`), потому что
обратима и не трогает данные. Начисление энергии/опыта
(`parse_grant` → `resolve_grant_target` → `run_grant`) пишет `$inc` в профиль
текущего сезона с подъёмом `revision` (параллельные CAS-записи игрока
перечитают документ и не затрут начисление). Игровые числа не читаются и не
меняются: экраны только показывают `snowball.DEFAULT_CONFIG` и env.
"""
from __future__ import annotations

import logging
import time
from datetime import datetime, timezone

from aiogram import F, Router, types
from aiogram.exceptions import TelegramBadRequest
from aiogram.fsm.context import FSMContext
from aiogram.utils.keyboard import InlineKeyboardBuilder

from pymongo import ReturnDocument

from config import ADMIN_ID, get_msk_now
from database import db
from handlers import owner_tools_panel
from handlers.owner_nav import add_nav, section_title
from snowball import DEFAULT_CONFIG, Outcome, season_bounds, season_id_for
from snowball.cleanup import get_interval, interval_label
from snowball.core import next_season_start
from snowball.settings import (build_service, get_loud_mode, loud_mode_label,
                                set_loud_mode, snowball_enabled)
from snowball.store import SnowballStore
from snowball.web import snowball_current_build_id, snowball_public_launch_url

router = Router()
logger = logging.getLogger(__name__)

HOME = 'snowball_owner:home'
PANEL_HOME = 'owner_panel:home'
SECTIONS = ('status', 'tops', 'seasons', 'journal', 'chats', 'web')
#: Фича «Снежки» в панели фич беседы (`handlers/admin_panel.py`).
FEATURE_PANEL_SETTING = 'feature_panel'
#: Сколько бесед/событий показывать списком (полный список — только в тумблере).
MAX_LIST = 8
#: Типы событий журнала (`snowball/service.py`): single / salvo / mass_chat.
KIND_LABELS = {'single': 'бросок', 'salvo': 'серия', 'mass_chat': 'массовый'}
#: Слова для ввода начисления: слово → поле профиля (`energy` / `seasonal_xp`).
GRANT_KINDS = {
    'энергия': 'energy', 'энергию': 'energy', 'энерг': 'energy',
    '⚡': 'energy', 'energy': 'energy',
    'опыт': 'xp', 'xp': 'xp', 'experience': 'xp',
}
GRANT_FIELDS = {'energy': 'energy', 'xp': 'seasonal_xp'}
GRANT_SYMBOLS = {'energy': '⚡', 'xp': 'XP'}
#: Супергруппы Telegram: id `-100XXXXXXXXXX`, внутренний id — последние 10 цифр.
SUPERGROUP_PREFIX = 10 ** 12


def authorized(callback) -> bool:
    return bool(callback.from_user and callback.from_user.id == ADMIN_ID and callback.message
                and callback.message.chat.type == 'private' and callback.message.chat.id == ADMIN_ID)


def _fmt_date(ts) -> str:
    try:
        return datetime.fromtimestamp(float(ts), tz=timezone.utc).strftime('%d.%m.%Y')
    except (TypeError, ValueError, OSError, OverflowError):
        return '—'


def _fmt_when(ts) -> str:
    try:
        return datetime.fromtimestamp(float(ts), tz=timezone.utc).strftime('%d.%m %H:%M')
    except (TypeError, ValueError, OSError, OverflowError):
        return '—'


def season_label(season_id: int | None) -> str:
    if season_id is None:
        return 'межсезонье (1 мая — 30 сентября)'
    start, end = season_bounds(season_id)
    return f'сезон {season_id} · {_fmt_date(start)} — {_fmt_date(end)}'


def _weights_line(cfg=DEFAULT_CONFIG) -> str:
    weights = cfg.outcome_weights

    def pct(key) -> int:
        try:
            # Веса хранятся в процентах (65.0 / 25.0 / 5.0 / 5.0).
            return int(round(float(weights.get(key, 0))))
        except (TypeError, ValueError):
            return 0

    return f'{pct(Outcome.FREEZE)}/{pct(Outcome.MISS)}/{pct(Outcome.DODGE)}/{pct(Outcome.COUNTER)}'


async def _counts() -> dict[str, int]:
    return {
        'profiles': await db.db.snowball_profiles.count_documents({}),
        'participants': await db.db.snowball_chat_participants.count_documents({}),
        'journal': await db.db.snowball_journal.count_documents({}),
        'keys': await db.db.snowball_command_keys.count_documents({}),
    }


async def _season_counts(season_id: int | None) -> dict[str, int] | None:
    if season_id is None:
        return None
    return {
        'profiles': await db.db.snowball_profiles.count_documents({'season_id': season_id}),
        'participants': await db.db.snowball_chat_participants.count_documents({'season_id': season_id}),
        'journal': await db.db.snowball_journal.count_documents({'season_id': season_id}),
    }


async def _name_map(tg_ids) -> dict[int, str]:
    ids = sorted({int(tg_id) for tg_id in tg_ids if tg_id})
    if not ids:
        return {}
    docs = await db.db.snowball_profiles.find(
        {'tg_id': {'$in': ids}},
        {'tg_id': 1, 'display_name': 1, 'username': 1}).to_list(None)
    names: dict[int, str] = {}
    for doc in docs:
        name = (doc.get('display_name') or
                (f"@{doc['username']}" if doc.get('username') else None) or
                str(doc.get('tg_id')))
        names[int(doc['tg_id'])] = name
    return names


def _chat_link(chat_id: int) -> str | None:
    """Ссылка `t.me/c/…` для супергрупп; обычным группам Telegram её не даёт."""
    abs_id = abs(int(chat_id))
    if abs_id >= SUPERGROUP_PREFIX:
        return f'https://t.me/c/{abs_id - SUPERGROUP_PREFIX}'
    return None


async def _chat_title(bot, chat_id: int) -> str:
    if bot is not None:
        try:
            chat = await bot.get_chat(chat_id)
            if getattr(chat, 'title', None):
                return str(chat.title)
        except Exception as exc:  # бот удалён из чата или нет доступа
            logger.debug('Не удалось получить название чата %s: %s', chat_id, type(exc).__name__)
    return f'Чат {chat_id}'


async def _known_chat_ids(database=None) -> list[int]:
    """Все беседы, о которых бот знает: история сообщений, «Снежки», тумблер.

    `database` — `database.db` по умолчанию; подтверждения передают базу
    `owner_tools_panel`, чтобы тумблер работал над той же обёрткой.
    """
    database = database if database is not None else db
    ids = set(await database.db.messages.distinct('chat_id'))
    ids |= set(await database.db.snowball_chat_participants.distinct('chat_id'))
    ids |= set(await database.db.snowball_journal.distinct('chat_id'))
    ids |= set(await database.settings.distinct(
        'chat_id', {'setting': FEATURE_PANEL_SETTING,
                    'features.snowball': {'$exists': True}}))
    return sorted(chat_id for chat_id in ids
                  if isinstance(chat_id, int) and not isinstance(chat_id, bool) and chat_id < 0)


async def _chat_flag(chat_id: int, database=None) -> bool:
    database = database if database is not None else db
    doc = await database.settings.find_one({'setting': FEATURE_PANEL_SETTING,
                                            'chat_id': chat_id})
    return bool((doc or {}).get('features', {}).get('snowball', False))


async def run_chat_toggle(database, enabled: bool) -> int:
    """Переключить фичу `snowball` во всех известных беседах; вернуть число изменений.

    `database` — `database.db` (или тестовая обёртка с `.settings`); вызывается
    из подтверждения `owner_tools_panel` после проверки владельца. Беседы, где
    фича уже в нужном состоянии, не переписываются.
    """
    enabled = bool(enabled)
    chat_ids = await _known_chat_ids(database)
    changed = 0
    now = get_msk_now()
    for chat_id in chat_ids:
        if await _chat_flag(chat_id, database) == enabled:
            continue
        if enabled:
            await database.settings.update_one(
                {'setting': FEATURE_PANEL_SETTING, 'chat_id': chat_id},
                {'$set': {'features.snowball': True, 'updated_at': now}},
                upsert=True)
        else:
            await database.settings.update_one(
                {'setting': FEATURE_PANEL_SETTING, 'chat_id': chat_id},
                {'$set': {'features.snowball': False, 'updated_at': now}})
        changed += 1
    return changed


async def run_chat_toggle_one(database, chat_id: int, enabled: bool) -> bool:
    """Переключить фичу `snowball` в одной беседе; True — если состояние изменилось.

    Тот же приём, что в `run_chat_toggle`: dot-path `$set` сохраняет чужие
    фичи беседы. Вызывается из подтверждения `owner_tools_panel`
    (`snowball_chat_one`), а не напрямую.
    """
    enabled = bool(enabled)
    chat_id = int(chat_id)
    if await _chat_flag(chat_id, database) == enabled:
        return False
    now = get_msk_now()
    if enabled:
        await database.settings.update_one(
            {'setting': FEATURE_PANEL_SETTING, 'chat_id': chat_id},
            {'$set': {'features.snowball': True, 'updated_at': now}},
            upsert=True)
    else:
        await database.settings.update_one(
            {'setting': FEATURE_PANEL_SETTING, 'chat_id': chat_id},
            {'$set': {'features.snowball': False, 'updated_at': now}})
    return True


async def run_purge(database) -> dict[str, int]:
    """Ручная очистка сезонов старше текущего (то же, что cron 1 мая)."""
    return await build_service(database).purge_old_seasons()


# ------------------------------------------------- Начисление энергии/опыта
# ------------------------------------------------------------------

def parse_grant(text: str) -> tuple[str, str, int]:
    """Разобрать ввод начисления: `цель энергия|опыт сумма`.

    Цель — `@username` или числовой Telegram ID; сумма — положительное
    целое. `ValueError` с русским текстом — подсказка для владельца.
    """
    tokens = str(text or '').split()
    if len(tokens) != 3:
        raise ValueError('Формат: цель энергия|опыт сумма — одним сообщением.')
    target, kind_token, amount_token = (token.strip() for token in tokens)
    kind = GRANT_KINDS.get(kind_token.lower())
    if kind is None:
        raise ValueError('Второе слово — «энергия» или «опыт».')
    if not amount_token.isdigit() or int(amount_token) < 1:
        raise ValueError('Сумма — положительное целое число.')
    if not (target.isdigit() or (target.startswith('@') and len(target) > 1)):
        raise ValueError('Цель — @username или числовой Telegram ID.')
    return target, kind, int(amount_token)


async def resolve_grant_target(database, target: str) -> tuple[int, str]:
    """`@username`/ID → (tg_id, имя) по профилю текущего сезона."""
    season_id = season_id_for(time.time())
    if season_id is None:
        raise ValueError('В межсезонье профилей нет — начисление недоступно.')
    if target.isdigit():
        tg_id = int(target)
    else:
        tg_id = await SnowballStore(database).find_user_id_by_username(
            target, season_id=season_id)
        if tg_id is None:
            raise ValueError(f'Игрок {target} не найден: нет ни профиля, ни сообщений бота.')
    document = await database.db.snowball_profiles.find_one(
        {'tg_id': int(tg_id), 'season_id': season_id})
    if not document:
        raise ValueError('У игрока нет профиля в текущем сезоне — пусть сначала сыграет.')
    name = (document.get('display_name') or
            (f"@{document['username']}" if document.get('username') else None) or
            str(tg_id))
    return int(tg_id), name


async def run_grant(database, tg_id: int, kind: str, amount: int) -> dict:
    """Начислить энергию/опыт в профиль текущего сезона; вернуть итог.

    `$inc` по полю и по `revision` (приём `store.set_language`): конкурентная
    CAS-запись игрока увидит новую ревизию, перечитает профиль и не затрёт
    начисление. Лимита суммы нет (решение владельца 2026-12-16).
    """
    amount = int(amount)
    if amount < 1:
        raise ValueError('Сумма должна быть положительной.')
    if kind not in GRANT_FIELDS:
        raise ValueError('Неизвестный тип начисления.')
    season_id = season_id_for(time.time())
    if season_id is None:
        raise ValueError('В межсезонье профилей нет — начисление недоступно.')
    field = GRANT_FIELDS[kind]
    document = await database.db.snowball_profiles.find_one_and_update(
        {'tg_id': int(tg_id), 'season_id': season_id},
        {'$inc': {field: amount, 'revision': 1}},
        return_document=ReturnDocument.AFTER)
    if document is None:
        raise ValueError('Игрок не найден в текущем сезоне — начисление отменено.')
    return {'tg_id': int(tg_id), 'kind': kind, 'amount': amount,
            'value': int(document.get(field) or 0)}


# ------------------------------------------------------------------ Экраны
# ------------------------------------------------------------------

def _loud_button_label(enabled: bool) -> str:
    icon = '📢' if enabled else '🔇'
    return f'{icon} Режим ответов: {loud_mode_label(enabled)}'


async def panel_content():
    enabled = snowball_enabled()
    season_id = season_id_for(time.time())
    counts = await _counts()
    loud = await get_loud_mode(db)
    text = section_title(
        '❄️', 'Снежки', 'Пульт',
        note=(f'Игра: {"включена" if enabled else "выключена"} · '
              f'SNOWBALL_ENABLED={"1" if enabled else "0"}\n'
              f'{season_label(season_id)}\n'
              f'🗄 Профили {counts["profiles"]} · участники {counts["participants"]} · '
              f'журнал {counts["journal"]}'))
    builder = InlineKeyboardBuilder()
    builder.button(text='📊 Статус игры', callback_data='snowball_owner:status')
    builder.button(text='🏆 Топы бесед и игроков', callback_data='snowball_owner:tops')
    builder.button(text='📅 Сезоны и очистка', callback_data='snowball_owner:seasons')
    builder.button(text='❄️ Последние броски', callback_data='snowball_owner:journal')
    builder.button(text='💬 Беседы и тумблер', callback_data='snowball_owner:chats')
    builder.button(text=_loud_button_label(loud), callback_data='snowball_owner:loud')
    builder.button(text='➕ Выдать энергию/опыт', callback_data='snowball_owner:grant')
    builder.button(text='🚀 Mini App', callback_data='snowball_owner:web')
    builder.adjust(1)
    add_nav(builder, back=PANEL_HOME, back_label='‹ Пульт', refresh=HOME)
    return text, builder.as_markup()


async def _status_text() -> str:
    now = time.time()
    enabled = snowball_enabled()
    season_id = season_id_for(now)
    counts = await _counts()
    cfg = DEFAULT_CONFIG
    build = snowball_current_build_id()
    lines = [
        section_title('📊', 'Статус', 'Пульт', 'Снежки'),
        '',
        f'🎮 Игра: {"включена" if enabled else "выключена"} '
        f'(env SNOWBALL_ENABLED={"1" if enabled else "0"}; отдельного тумблера в БД нет)',
        f'💬 Фича в беседах: per-chat «snowball» в панели /panel (см. «Беседы»)',
        f'📦 Сборка Mini App: {build or "нет собранной страницы"}',
        f'🌐 {snowball_public_launch_url()}',
        f'📅 {season_label(season_id)}',
        f'⏭ Следующий сезон: {_fmt_date(next_season_start(now))}',
        '',
        f'⚙️ Кулдаун {cfg.cooldown_seconds // 3600:.0f} ч · '
        f'заморозка {cfg.base_freeze_seconds:.0f} с · лепка {cfg.manual_craft_seconds // 60:.0f} мин',
        f'⚙️ Салво до {cfg.salvo_max} · чат до {cfg.chat_max} · '
        f'опыт {cfg.xp_attacker}/{cfg.xp_target} · эффект {cfg.effect_duration_seconds // 3600:.0f} ч · '
        f'ник {cfg.name_ttl_seconds // 3600:.0f} ч',
        f'⚙️ Склад {cfg.start_stock}/{cfg.start_capacity} · '
        f'производство {cfg.production_rate * 3600:.0f}/ч · исходы {_weights_line()}',
        '',
        f'🗄 Профили {counts["profiles"]} · участники {counts["participants"]} · '
        f'журнал {counts["journal"]} · ключи {counts["keys"]}',
        '⌨️ Команды: в чатах /снежок, /снежки, +креп, -креп · в ЛС /snowball (Mini App)',
        '🧹 Очистка старых сезонов: cron 1 мая 00:05 UTC и ручная кнопка в «Сезонах».',
        f'🧹 Автоочистка (ответы и команды) в чатах: '
        f'{interval_label(await get_interval(db))} (job раз в минуту; '
        'интервал — кнопка «Беседы»).',
        f'📢 Режим ответов в чатах: {loud_mode_label(await get_loud_mode(db))} '
        '(переключается тумблером на главном экране «Снежков»).',
    ]
    return '\n'.join(lines)


async def _tops_text(bot) -> str:
    now = time.time()
    season_id = season_id_for(now)
    lines = [section_title('🏆', 'Топы', 'Пульт', 'Снежки', note=season_label(season_id)), '']
    if season_id is None:
        lines.append('Межсезонье: активности нет, таблицы пустуют. Сезон откроется 1 октября.')
        return '\n'.join(lines)

    journal_docs = await db.db.snowball_journal.find(
        {'season_id': season_id}, {'chat_id': 1}).to_list(None)
    participant_docs = await db.db.snowball_chat_participants.find(
        {'season_id': season_id}, {'chat_id': 1}).to_list(None)
    events: dict[int, int] = {}
    for doc in journal_docs:
        chat_id = doc.get('chat_id')
        if isinstance(chat_id, int) and not isinstance(chat_id, bool):
            events[chat_id] = events.get(chat_id, 0) + 1
    players: dict[int, int] = {}
    for doc in participant_docs:
        chat_id = doc.get('chat_id')
        if isinstance(chat_id, int) and not isinstance(chat_id, bool):
            players[chat_id] = players.get(chat_id, 0) + 1

    lines.append('💬 Беседы по событиям журнала:')
    top_chats = sorted(events.items(), key=lambda item: (-item[1], item[0]))[:5]
    if not top_chats:
        lines.append('Событий пока нет.')
    for index, (chat_id, count) in enumerate(top_chats, 1):
        title = await _chat_title(bot, chat_id)
        link = _chat_link(chat_id)
        suffix = f' · {link}' if link else ''
        lines.append(f'{index}. {title} · событий {count} · '
                     f'игроков {players.get(chat_id, 0)}{suffix}')

    profiles = await db.db.snowball_profiles.find(
        {'season_id': season_id},
        {'tg_id': 1, 'display_name': 1, 'username': 1, 'seasonal_xp': 1}
    ).sort('seasonal_xp', -1).limit(10).to_list(None)
    lines.append('')
    lines.append('🏆 Игроки сезона:')
    if not profiles:
        lines.append('Опыта пока нет.')
    for index, doc in enumerate(profiles, 1):
        name = (doc.get('display_name') or
                (f"@{doc['username']}" if doc.get('username') else None) or
                str(doc.get('tg_id')))
        lines.append(f'{index}. {name} · {int(doc.get("seasonal_xp") or 0)} XP')
    return '\n'.join(lines)


async def _seasons_content():
    now = time.time()
    season_id = season_id_for(now)
    counts = await _season_counts(season_id)
    lines = [
        section_title('📅', 'Сезоны', 'Пульт', 'Снежки'),
        '',
        f'📅 {season_label(season_id)}',
        f'⏭ Следующий старт: {_fmt_date(next_season_start(now))}',
        '🧹 Очистка: cron 1 мая 00:05 UTC удаляет сезоны старше текущего — архива нет.',
    ]
    if counts is not None:
        lines.append(f'🗄 В этом сезоне: профили {counts["profiles"]} · '
                     f'участники {counts["participants"]} · журнал {counts["journal"]}')
    else:
        lines.append('В межсезонье данных нового сезона ещё нет; ручная очистка доступна.')
    builder = InlineKeyboardBuilder()
    builder.button(text='🧹 Очистить старые сезоны', callback_data='snowball_owner:purge')
    builder.adjust(1)
    add_nav(builder, back=HOME, refresh='snowball_owner:seasons')
    return '\n'.join(lines), builder.as_markup()


async def _journal_text() -> str:
    season_id = season_id_for(time.time())
    query = {'season_id': season_id} if season_id is not None else {}
    events = await db.db.snowball_journal.find(query).sort('created_at', -1).limit(MAX_LIST).to_list(None)
    names = await _name_map([event.get('caster_tg_id') for event in events] +
                            [event.get('target_tg_id') for event in events])
    lines = [section_title('❄️', 'Журнал', 'Пульт', 'Снежки', note=season_label(season_id)), '']
    if not events:
        lines.append('Записей пока нет.')
        return '\n'.join(lines)
    for event in events:
        kind = KIND_LABELS.get(event.get('kind'), event.get('kind') or 'бросок')
        caster = names.get(event.get('caster_tg_id'), str(event.get('caster_tg_id') or '—'))
        target = names.get(event.get('target_tg_id'), str(event.get('target_tg_id') or '—'))
        mark = ' ❄️' if event.get('strongest_outcome') == 'freeze' else ''
        lines.append(f'{_fmt_when(event.get("created_at"))} UTC · чат {event.get("chat_id")} · '
                     f'{caster} → {target} · {kind}{mark}')
    return '\n'.join(lines)


async def _chats_content(bot):
    """Экран «Беседы» — порядок: счётчик → пер-чатовые тумблеры → глобальные
    действия → автоочистка → навигация (правка владельца 2026-12-17:
    «где тумблер? понапихано без нормального порядка»).

    Строка списка — это сама кнопка: ✅/❌ показывает состояние, тап
    переключает беседу (через подтверждение `snowball_chat_one`). Ссылки и
    простыни объяснений убраны — работают кнопки, а не текст.
    """
    chat_ids = await _known_chat_ids()
    clean_label = interval_label(await get_interval(db))
    lines = [
        section_title('💬', 'Беседы', 'Пульт', 'Снежки'),
        '',
    ]
    states: dict[int, bool] = {}
    if not chat_ids:
        lines.append('Пока нет известных бесед: бот ещё не видел групп и не играл в «Снежки».')
    else:
        for chat_id in chat_ids:
            states[chat_id] = await _chat_flag(chat_id)
        enabled_count = sum(states.values())
        lines.append(f'Включено: {enabled_count} из {len(chat_ids)} — '
                     'нажми беседу, чтобы переключить.')
        if len(chat_ids) > MAX_LIST:
            lines.append(f'… и ещё {len(chat_ids) - MAX_LIST} бесед — '
                         'переключаются в панели /panel своих чатов.')
    builder = InlineKeyboardBuilder()
    for chat_id in chat_ids[:MAX_LIST]:
        title = await _chat_title(bot, chat_id)
        icon = '✅' if states[chat_id] else '❌'
        builder.button(text=f'{icon} {title}',
                       callback_data=f'snowball_owner:chat:{chat_id}')
    if states and any(not state for state in states.values()):
        builder.button(text='🟢 Включить во всех беседах', callback_data='snowball_owner:chat_on')
    if states and any(states.values()):
        builder.button(text='🔴 Выключить во всех беседах', callback_data='snowball_owner:chat_off')
    builder.button(text=f'⏱ Автоочистка: {clean_label}',
                   callback_data='snowball_owner:clean')
    builder.adjust(1)
    add_nav(builder, back=HOME, refresh='snowball_owner:chats')
    return '\n'.join(lines), builder.as_markup()


async def _web_content():
    url = snowball_public_launch_url()
    build = snowball_current_build_id()
    text = section_title(
        '🚀', 'Mini App', 'Пульт', 'Снежки',
        note=(f'🌐 {url}\n'
              f'📦 Сборка: {build or "—"}\n\n'
              'Кнопка ниже открывает игру прямо из пульта; в меню игры — та же страница.'))
    builder = InlineKeyboardBuilder()
    builder.button(text='🎮 Открыть «Снежки»', web_app=types.WebAppInfo(url=url))
    builder.adjust(1)
    add_nav(builder, back=HOME, refresh='snowball_owner:web')
    return text, builder.as_markup()


async def section_content(section: str, bot=None):
    """`(text, markup)` для подэкрана; `bot` — для названий бесед (можно None)."""
    if section == 'status':
        text = await _status_text()
        builder = InlineKeyboardBuilder()
        builder.adjust(1)
        add_nav(builder, back=HOME, refresh='snowball_owner:status')
        return text, builder.as_markup()
    if section == 'tops':
        text = await _tops_text(bot)
        builder = InlineKeyboardBuilder()
        builder.adjust(1)
        add_nav(builder, back=HOME, refresh='snowball_owner:tops')
        return text, builder.as_markup()
    if section == 'seasons':
        return await _seasons_content()
    if section == 'journal':
        text = await _journal_text()
        builder = InlineKeyboardBuilder()
        builder.adjust(1)
        add_nav(builder, back=HOME, refresh='snowball_owner:journal')
        return text, builder.as_markup()
    if section == 'chats':
        return await _chats_content(bot)
    if section == 'web':
        return await _web_content()
    raise ValueError(f'Неизвестный экран «Снежков»: {section}')


async def edit_panel(message, text, markup):
    try:
        await message.edit_text(text, reply_markup=markup, parse_mode=None,
                                disable_web_page_preview=True)
    except TelegramBadRequest as exc:
        if 'message is not modified' not in str(exc).lower():
            raise


# ------------------------------------------------------------------ Роутер
# ------------------------------------------------------------------

@router.callback_query(F.data.startswith('snowball_owner:'))
async def control_action(callback: types.CallbackQuery, state: FSMContext = None):
    if not authorized(callback):
        await callback.answer('Доступно только владельцу в личке.', show_alert=True)
        return
    parts = (callback.data or '').split(':')
    name = parts[1] if len(parts) > 1 else ''
    if state is not None:
        await state.clear()
    bot = getattr(callback.message, 'bot', None)
    try:
        if name == 'home':
            text, markup = await panel_content()
        elif name in SECTIONS:
            text, markup = await section_content(name, bot=bot)
        elif name == 'purge':
            await callback.answer()
            await owner_tools_panel.new_confirmation(
                callback.message, callback.from_user.id, 'snowball_purge',
                f'🧹 Удалить данные «Снежков» сезонов старше текущего '
                f'({season_label(season_id_for(time.time()))})? Архива нет: старые профили, '
                'участники и журнал исчезнут навсегда. Текущий сезон не пострадает.')
            return
        elif name in ('chat_on', 'chat_off'):
            chat_ids = await _known_chat_ids()
            if not chat_ids:
                await callback.answer('Нет известных бесед — тумблер нечего переключать.',
                                      show_alert=True)
                return
            await callback.answer()
            verb = '🟢 Включить' if name == 'chat_on' else '🔴 Выключить'
            await owner_tools_panel.new_confirmation(
                callback.message, callback.from_user.id,
                'snowball_chat_on' if name == 'chat_on' else 'snowball_chat_off',
                f'{verb} «Снежки» во всех известных беседах ({len(chat_ids)})? '
                'Фича переключится в панели /panel каждой беседы; команды игры '
                'перестанут обрабатываться там, где игра выключена.')
            return
        elif name == 'chat':
            # Пер-чатовый тумблер: строка списка на экране «Беседы».
            try:
                chat_id = int(parts[2])
            except (IndexError, ValueError):
                await callback.answer('Некорректная беседа.', show_alert=True)
                return
            if chat_id not in await _known_chat_ids():
                await callback.answer('Неизвестная беседа.', show_alert=True)
                return
            current = await _chat_flag(chat_id)
            title = await _chat_title(bot, chat_id)
            await callback.answer()
            verb = 'Выключить' if current else 'Включить'
            await owner_tools_panel.new_confirmation(
                callback.message, callback.from_user.id, 'snowball_chat_one',
                f'{verb} «Снежки» в беседе «{title}» (ID {chat_id})? '
                'Фича переключится только здесь: команды игры в этой беседе '
                'перестанут обрабатываться (или снова заработают); чужие беседы '
                'не меняются.',
                chat_id=chat_id, enabled=not current, title=title)
            return
        elif name == 'loud':
            # Тумблер «тихий ↔ громкий»: обратимая настройка, применяется
            # сразу, без подтверждения (как и интервал автоочистки).
            loud = not await get_loud_mode(db)
            await set_loud_mode(db, loud)
            text, markup = await panel_content()
            await edit_panel(callback.message, text, markup)
            await callback.answer(
                f'Режим ответов: {loud_mode_label(loud)}')
            return
        elif name == 'clean':
            await owner_tools_panel.ask(
                callback, state, 'snowball_clean_interval',
                '⏱ Автоочистка ответов бота и команд игроков в группах.\n\n'
                'Пришли длительность жизни сообщений: 30м — 30 минут, '
                '1ч30м — полтора часа, 2ч — два часа; голое число — часы, '
                'как раньше (1 — час, 24 — сутки). 0 — выключить, '
                'максимум 47 часов (лимит Telegram — 48 часов).\n'
                'Применяется сразу к новым сообщениям (настройка обратима, '
                'подтверждение не нужно); уже запланированные удалятся по '
                'старому интервалу, но не позже 47 часов. Личка не чистится. '
                'Команды игроков удаляются, только если бот — админ с правом '
                'удаления сообщений.')
            return
        elif name == 'grant':
            await owner_tools_panel.ask(
                callback, state, 'snowball_grant',
                '➕ Выдать энергию или опыт игроку.\n\n'
                'Пришли одним сообщением: цель, «энергия» или «опыт», сумму.\n'
                'Примеры: @vasya энергия 25 · 123456789 опыт 100.\n'
                'Начисление только в текущем сезоне; после ввода будет подтверждение.')
            return
        else:
            await callback.answer('Неизвестная кнопка.', show_alert=True)
            return
        await edit_panel(callback.message, text, markup)
        await callback.answer()
    except Exception as exc:
        logger.warning('Не удалось открыть экран «Снежков» (%s): %s', name, type(exc).__name__)
        try:
            await callback.answer('Не удалось открыть экран. Попробуй позже.', show_alert=True)
        except Exception:
            # Ответ на устаревший callback не должен маскировать причину.
            logger.debug('Не удалось ответить на кнопку «Снежков»', exc_info=True)
