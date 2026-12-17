"""Изоляция языковых предпочтений интерфейса от языка ответов в чатах."""
from __future__ import annotations

import os

#: Готовые языки, доступные всегда.
BASE_UI_LANGUAGES = frozenset({'ru', 'en'})
#: Черновые языки: украинский, фарси, итальянский, испанский.
DRAFT_UI_LANGUAGES = frozenset({'uk', 'fa', 'it', 'es'})

# Известные сохранённые языки читаются даже при отключённом предпросмотре:
# отключение флага не должно стирать предпочтение из базы.
STORED_UI_LANGUAGES = BASE_UI_LANGUAGES | DRAFT_UI_LANGUAGES

#: Имена переменных закрытого предпросмотра. `SNOWBALL_UK_PREVIEW` сохранён
#: как прежний псевдоним, чтобы не ломать уже развёрнутые тестовые среды.
_PREVIEW_ENV_VARS = ('SNOWBALL_LOCALE_PREVIEW', 'SNOWBALL_UK_PREVIEW')


def preview_enabled() -> bool:
    """Закрытый предпросмотр черновых языков включён явно."""
    return any(os.getenv(name, '').strip() == '1' for name in _PREVIEW_ENV_VARS)


def available_ui_languages() -> frozenset[str]:
    """Языки интерфейса: черновики доступны только в закрытом предпросмотре."""
    return STORED_UI_LANGUAGES if preview_enabled() else BASE_UI_LANGUAGES


def draft_ui_languages() -> frozenset[str]:
    """Черновые языки, которые сейчас видны в выборе (пустое множество — скрыты)."""
    return DRAFT_UI_LANGUAGES if preview_enabled() else frozenset()
