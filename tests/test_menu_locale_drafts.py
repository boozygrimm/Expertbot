"""Пока недоступные переводы: структура, команды и подстановки."""
import json
from pathlib import Path
from string import Formatter

import pytest

from handlers.menu_locale_uk import TEXT

ROOT = Path(__file__).resolve().parents[1]


def fields(value):
    return {name for _, name, _, _ in Formatter().parse(value) if name}


@pytest.mark.parametrize('code', ['fa', 'it', 'es', 'pt', 'fr', 'de'])
def test_menu_draft_covers_keys_placeholders_and_existing_commands(code):
    values = json.loads((ROOT / 'handlers' / 'locale_drafts' / f'{code}.json').read_text(encoding='utf-8'))
    assert set(values) == set(TEXT)
    for key, source in TEXT.items():
        assert isinstance(values[key], str) and values[key].strip(), key
        assert fields(values[key]) == fields(source), key
    for command in ('снежок', 'снежок рандом', 'снежок в чат 3', '@username'):
        assert command in values['rules_throws']
    for command in ('форт', '+форт', '-форт'):
        assert command in values['rules_fortress']


def test_all_ui_languages_are_always_available(monkeypatch):
    from snowball.languages import AVAILABLE_UI_LANGUAGES, available_ui_languages
    monkeypatch.delenv('SNOWBALL_LOCALE_PREVIEW', raising=False)
    monkeypatch.delenv('SNOWBALL_UK_PREVIEW', raising=False)
    assert available_ui_languages() == frozenset(
        {'ru', 'en', 'uk', 'fa', 'it', 'es', 'pt', 'fr', 'de'})
    assert AVAILABLE_UI_LANGUAGES == available_ui_languages()
