"""«Снежки» — автоочистка ответов бота и команд игроков в группах.

Решение владельца (2026-12-16): не мусорить в чатах — удалять ВСЕ игровые
ответы в группах с интервалом по умолчанию час, а сам интервал менять из
пульта (экран «Беседы», кнопка «⏱ Автоочистка»). Личку не чистим.
Правка владельца (2026-12-20): в ту же очередь кладётся и сама команда
игрока — иначе через час в чате остаются одинокие `/снежок …`. Чужое
сообщение бот удалит только будучи админом с правом удаления сообщений;
без прав job повторит и отбросит документ.

Механика:
* `schedule_auto_delete` — при каждом игровом ответе в группе (chat_id < 0)
  кладёт в `snowball_pending_deletes` документы ответа и команды с
  `delete_at = now + интервал`; переживает рестарты (коллекция в Mongo,
  не в памяти).
* `run_due` — job планировщика раз в минуту: удалить просроченные, при ошибке
  (нет прав, сообщение уже удалено, бот кикнут) повторять до 5 раз, потом
  отбросить документ; TTL-индекс по `expires_at` — страховка от мусора.
* Интервал читается из `db.settings` (`snowball_auto_clean`, глобально для
  ADMIN_ID). 0 минут — автоочистка выключена (ответы остаются).
"""

from __future__ import annotations

import re
import time
from datetime import datetime, timezone
from typing import Any

from config import ADMIN_ID

DEFAULT_INTERVAL_MINUTES = 60
MAX_INTERVAL_MINUTES = 47 * 60  # запас в час до ограничения Telegram в 48 часов
SETTING = 'snowball_auto_clean'
MAX_ATTEMPTS = 5
TTL_SECONDS = 7 * 24 * 3600  # страховочный срок жизни документа


def interval_label(minutes: Any) -> str:
    """Человекочитаемая метка интервала для кнопок/отчётов пульта."""
    try:
        value = int(minutes)
    except (TypeError, ValueError):
        return f'раз в {DEFAULT_INTERVAL_MINUTES // 60} ч'
    if value <= 0:
        return 'выключена'
    if value % 60 == 0:
        return f'раз в {value // 60} ч'
    return f'раз в {value} мин'


async def get_interval(database: Any) -> int:
    """Интервал автоочистки в минутах (default 60; 0 — выключена)."""
    doc = await database.settings.find_one(
        {'setting': SETTING, 'chat_id': ADMIN_ID})
    if not doc:
        return DEFAULT_INTERVAL_MINUTES
    value = doc.get('minutes')
    if not isinstance(value, int) or isinstance(value, bool) or value < 0:
        return DEFAULT_INTERVAL_MINUTES
    return min(value, MAX_INTERVAL_MINUTES)


async def set_interval(database: Any, minutes: int) -> int:
    """Сохранить интервал (в пульте подтверждение не нужно: настройка обратима)."""
    value = int(minutes)
    if value < 0 or value > MAX_INTERVAL_MINUTES:
        raise ValueError('Интервал вне диапазона 0…47 часов.')
    await database.settings.update_one(
        {'setting': SETTING, 'chat_id': ADMIN_ID},
        {'$set': {'minutes': value, 'updated_at': datetime.now(timezone.utc)}},
        upsert=True)
    return value


_INTERVAL_RE = re.compile(
    r'(?:(\d+)\s*(?:часов|часа|час|ч|hours?|hrs?|h))?'
    r'(?:(\d+)\s*(?:минут|минуты|минута|мин|м|minutes?|mins?|m))?'
)


def parse_interval(text: Any) -> int:
    """Ввод из пульта: длительность → минуты (0 — выключить).

    Голое число по-прежнему означает часы (`1` → 60 минут), а явные
    единицы задают минуты и комбинации: `30м`, `30мин`, `2ч`, `1ч30м`.
    """
    raw = str(text or '').strip().lower()
    if raw.isdigit():
        minutes = int(raw) * 60
    else:
        match = _INTERVAL_RE.fullmatch(re.sub(r'\s+', '', raw))
        if match is None or match.groups() == (None, None):
            raise ValueError(
                'Нужна длительность вида «30м», «1ч30м» или одно целое число '
                'часов: 0 — выключить, 1 — час, 24 — сутки.')
        hours_text, minutes_text = match.groups()
        minutes = int(hours_text or 0) * 60 + int(minutes_text or 0)
    if minutes > MAX_INTERVAL_MINUTES:
        raise ValueError('Не больше 47 часов: Telegram ограничивает удаление 48 часами.')
    return minutes


def parse_interval_hours(text: Any) -> int:
    """Совместимость со старым именем: теперь принимает и минуты."""
    return parse_interval(text)


async def schedule_auto_delete(database: Any, chat_id: Any,
                               message_id: Any) -> bool:
    """Запланировать удаление сообщения в группе по текущему интервалу.

    Сообщением может быть ответ бота или команда игрока — семантика очереди
    одна. Возвращает True, если документ создан. Тихо пропускает личку,
    нечисловые id (тестовые заглушки) и выключенную автоочистку.
    """
    if not isinstance(chat_id, int) or isinstance(chat_id, bool) or chat_id >= 0:
        return False  # только группы; личку владельца не чистим
    if not isinstance(message_id, int) or isinstance(message_id, bool) \
            or message_id <= 0:
        return False
    interval = await get_interval(database)
    if interval <= 0:
        return False
    moment = float(time.time())
    delete_at = moment + interval * 60
    pending = database.snowball_pending_deletes
    await pending.update_one(
        {'_id': f'{chat_id}:{message_id}'},
        {'$set': {
            'chat_id': chat_id,
            'message_id': message_id,
            'delete_at': delete_at,
            'attempts': 0,
            'created_at': moment,
            'expires_at': datetime.fromtimestamp(delete_at + TTL_SECONDS,
                                                 tz=timezone.utc),
        }},
        upsert=True)
    return True


async def run_due(database: Any, *, bot: Any) -> dict[str, int]:
    """Удалить просроченные запланированные сообщения. Статистика для логов."""
    moment = float(time.time())
    pending = database.snowball_pending_deletes
    stats = {'deleted': 0, 'retry': 0, 'dropped': 0}
    # Старые записи могли быть запланированы на срок до недели. Не ждём их
    # прежнего delete_at: пытаемся удалить их не позднее нового максимума.
    due = await pending.find({'$or': [
        {'delete_at': {'$lte': moment}},
        {'created_at': {'$lte': moment - MAX_INTERVAL_MINUTES * 60}},
    ]}).to_list(None)
    for doc in due:
        try:
            await bot.delete_message(chat_id=int(doc['chat_id']),
                                     message_id=int(doc['message_id']))
        except Exception:  # noqa: BLE001 — права/удалено/бот кикнут: повтор, потом сдаёмся
            attempts = int(doc.get('attempts') or 0) + 1
            if attempts >= MAX_ATTEMPTS:
                await pending.delete_one({'_id': doc['_id']})
                stats['dropped'] += 1
            else:
                await pending.update_one(
                    {'_id': doc['_id']}, {'$set': {'attempts': attempts}})
                stats['retry'] += 1
        else:
            await pending.delete_one({'_id': doc['_id']})
            stats['deleted'] += 1
    return stats
