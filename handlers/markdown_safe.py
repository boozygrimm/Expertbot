"""Минимальная защита legacy-Markdown Telegram.

Telegram отклоняет сообщение с parse_mode="Markdown", если спецсимволы
(`_`, `*`, `` ` ``, `[`) в интерполированном тексте не образуют пары.
Статичный текст проекта менять не нужно — helper применяется только к
подстановке пользовательского/модельного текста.

Правила:
- escape_md() — экранирует спецсимволы для вставки в Markdown-строку;
- необработанный LLM-текст со своим форматированием шлём через try/except
  с фолбэком на PLAIN-текст (см. handlers/reports.py).
"""
import re

_MD_SPECIALS = re.compile(r'([\\_*`\[])')


def escape_md(text) -> str:
    """Экранирует спецсимволы legacy-Markdown в произвольном тексте."""
    return _MD_SPECIALS.sub(r'\\\1', str(text))
