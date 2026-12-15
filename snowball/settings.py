"""«Снежки» — настройки подключения модуля (env-флаг, коллекции, фабрика сервиса).

Этап C: одна точка правды для включения игры. `SNOWBALL_ENABLED=1` включает
модуль (по умолчанию выключен, план §3 «Включение/выключение модуля»); на
уровне чата дополнительно действует фича «snowball» в панели фич
(`handlers/admin_panel.py`).
"""
from __future__ import annotations

import os
from typing import Any

from .models import DEFAULT_CONFIG, Config
from .service import SnowballService
from .store import SnowballStore

SNOWBALL_ENABLED_ENV = 'SNOWBALL_ENABLED'


def snowball_enabled() -> bool:
    """Модуль включён, только если env-флаг явно `1` (по умолчанию выключен)."""
    return os.getenv(SNOWBALL_ENABLED_ENV, '').strip() == '1'


def build_service(db: Any, config: Config = DEFAULT_CONFIG) -> SnowballService:
    """Единый серверный сервис «Снежков» над базой бота (`database.db`)."""
    return SnowballService(SnowballStore(db), config)


async def ensure_snowball_storage(db: Any) -> None:
    """Создать коллекции и индексы «Снежков» при старте (только при включённом флаге)."""
    if not snowball_enabled():
        return
    await SnowballStore(db).ensure_indexes()
