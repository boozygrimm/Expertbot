"""«Снежки» — настройки подключения модуля (env-флаг, коллекции, фабрика сервиса).

Этап C: одна точка правды для включения игры. `SNOWBALL_ENABLED=1` включает
модуль (по умолчанию выключен, план §3 «Включение/выключение модуля»); на
уровне чата дополнительно действует фича «snowball» в панели фич
(`handlers/admin_panel.py`).
"""
from __future__ import annotations

import os
from datetime import datetime, timezone
from typing import Any

from config import ADMIN_ID
from .models import DEFAULT_CONFIG, Config
from .service import SnowballService
from .store import SnowballStore

SNOWBALL_ENABLED_ENV = 'SNOWBALL_ENABLED'
#: Громкий режим ответов в чатах: вместо имён игроков — их `@username`
#: (решение владельца 2026-12-18). Хранится в `db.settings` глобально для
#: ADMIN_ID; по умолчанию выключен — «тихий» режим с именами.
LOUD_MODE_SETTING = 'snowball_loud_mode'


def snowball_enabled() -> bool:
    """Модуль включён, только если env-флаг явно `1` (по умолчанию выключен)."""
    return os.getenv(SNOWBALL_ENABLED_ENV, '').strip() == '1'


async def get_loud_mode(database: Any) -> bool:
    """Громкий режим ответов (True — `@username`, False — имена; default False)."""
    doc = await database.settings.find_one(
        {'setting': LOUD_MODE_SETTING, 'chat_id': ADMIN_ID})
    if not doc:
        return False
    return bool(doc.get('enabled'))


async def set_loud_mode(database: Any, enabled: bool) -> bool:
    """Сохранить громкий режим (обратимая настройка пульта, без подтверждения)."""
    value = bool(enabled)
    await database.settings.update_one(
        {'setting': LOUD_MODE_SETTING, 'chat_id': ADMIN_ID},
        {'$set': {'enabled': value, 'updated_at': datetime.now(timezone.utc)}},
        upsert=True)
    return value


def loud_mode_label(enabled: Any) -> str:
    """Человекочитаемая метка режима для кнопок и строк пульта."""
    return 'громкий (@username)' if enabled else 'тихий (имена)'


def build_service(db: Any, config: Config = DEFAULT_CONFIG) -> SnowballService:
    """Единый серверный сервис «Снежков» над базой бота (`database.db`)."""
    return SnowballService(SnowballStore(db), config)


async def ensure_snowball_storage(db: Any) -> None:
    """Создать коллекции и индексы «Снежков» при старте (только при включённом флаге)."""
    if not snowball_enabled():
        return
    await SnowballStore(db).ensure_indexes()
