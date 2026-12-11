"""Минимальные проверки экранирования legacy-Markdown."""
import os
os.environ.setdefault('MONGO_URI', 'mongodb://localhost:27017')
os.environ.setdefault('TELEGRAM_TOKEN', '123456:TESTTOKEN')

from handlers.markdown_safe import escape_md


def test_escape_md_escapes_legacy_specials():
    assert escape_md('a_b*c`d[e') == 'a\\_b\\*c\\`d\\[e'


def test_escape_md_plain_text_unchanged():
    assert escape_md('привет, мир 123!') == 'привет, мир 123!'


def test_escape_md_handles_none_and_numbers():
    assert escape_md(None) == 'None'
    assert escape_md(42) == '42'


def test_escape_md_backslash_first_to_avoid_double_escaping():
    assert escape_md('a\\b') == 'a\\\\b'
