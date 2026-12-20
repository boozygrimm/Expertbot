"""Изоляция языковых предпочтений интерфейса от языка ответов в чатах."""
from __future__ import annotations

#: Основные языки интерфейса.
BASE_UI_LANGUAGES = frozenset({'ru', 'en'})
#: Дополнительные языки: доступны всегда, но их перевод ещё проходит
#: пользовательскую вычитку, поэтому в меню и Mini App показывается дисклеймер.
EXTRA_UI_LANGUAGES = frozenset({'uk', 'fa', 'it', 'es', 'pt', 'fr', 'de'})

#: Все языки, которые можно выбрать в интерфейсе.
AVAILABLE_UI_LANGUAGES = BASE_UI_LANGUAGES | EXTRA_UI_LANGUAGES
#: Известные сохранённые языки читаются из профиля в любом случае.
STORED_UI_LANGUAGES = AVAILABLE_UI_LANGUAGES


def available_ui_languages() -> frozenset[str]:
    """Языки интерфейса, доступные для явного выбора игроком."""
    return AVAILABLE_UI_LANGUAGES
