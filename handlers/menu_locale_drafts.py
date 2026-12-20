"""Чернові переклади особистого меню та обратной связи (uk/fa/it/es/pt/fr/de).

Український текст лежить в `handlers/menu_locale_uk.py`, нові — у
`handlers/locale_drafts/*.json`. Файли сами не включают язык: `uk/fa/it/es/pt/fr/de`
доступны всегда (см. `available_ui_languages()` в `snowball.languages`), но их
перевод ещё проходит пользовательскую вычитку, поэтому показывается дисклеймер.
Тексты команд (`/menu`, `снежок`, `+форт`) остаются теми, что реально понимает бот.
"""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

from handlers.menu_locale_uk import TEXT as UK_TEXT

ROOT = Path(__file__).resolve().parent
DRAFT_DIR = ROOT / 'locale_drafts'

MENU_LANGUAGE_NAMES = {
    'ru': 'Русский',
    'en': 'English',
    'uk': 'Українська',
    'fa': 'فارسی',
    'it': 'Italiano',
    'es': 'Español',
    'pt': 'Português',
    'fr': 'Français',
    'de': 'Deutsch',
}

#: Языки, переведённые через `locale_drafts/*.json` (украинский — отдельно).
JSON_DRAFT_CODES = ('fa', 'it', 'es', 'pt', 'fr', 'de')

PREVIEW_NOTICES = {
    'ru': ('Украинский, персидский, итальянский, испанский, португальский, '
           'французский и немецкий переводы тестируются. Об ошибках можно '
           'написать через «💬 Обратная связь» в меню.'),
    'en': ('The Ukrainian, Persian, Italian, Spanish, Portuguese, French and '
           'German translations are being tested. Please report mistakes '
           'using «💬 Feedback» in the menu.'),
}

#: Тексты обратной связи для новых черновиков. Украинский остался в
#: `handlers/feedback.py`, чтобы не менять уже проверенный путь.
FEEDBACK_TEXTS = {
    'fa': {
        'picker': ('💬 <b>بازخورد</b>\n\n'
                   'تجربه، ایده یا خطای پیدا‌شده را به اشتراک بگذار — '
                   'مالک همه بازخوردها را می‌خواند و گزارش‌های مفید برای پاداش '
                   'آزمایش‌کنندگان لحاظ می‌شوند 🏆\n\nدسته را انتخاب کن:'),
        'bug': '🐛 خطا',
        'idea': '💡 ایده',
        'review': '⭐ تجربه',
        'other': '💬 دیگر',
        'back': '‹ منوی اصلی',
        'cancel': '❌ لغو',
        'nudge_leave': '📝 ثبت بازخورد',
        'nudge_dismiss': '🙅 یادآوری نکن',
        'nudge_text': ('💬 <i>اگر چند دقیقه وقت داری، تجربه‌ات را به اشتراک '
                       'بگذار یا خطایی را گزارش کن. آزمایش‌کنندگان فعال پاداش '
                       'می‌گیرند!</i>'),
        'thanks': ('✅ <b>متشکریم! بازخورد #{id}</b> ذخیره شد.\n'
                   'مالک آن را دریافت می‌کند؛ گزارش‌ها و ایده‌های مفید برای '
                   'پاداش آزمایش‌کنندگان لحاظ می‌شوند 🏆'),
        'prompt': ('{emoji} <b>بازخورد · {label}</b>\n\n'
                   'بازخورد را در یک پیام بنویس (تا ۲۰۰۰ نویسه).'),
        'dismiss_ok': 'باشد، دیگر یادآوری نمی‌کنیم 👍',
        'unknown': 'دکمه ناشناخته است.',
    },
    'it': {
        'picker': ('💬 <b>Feedback</b>\n\n'
                   'Condividi esperienza, idea o bug: il proprietario legge '
                   'tutti i feedback e i report utili contano per i premi dei '
                   'tester 🏆\n\nScegli una categoria:'),
        'bug': '🐛 Bug',
        'idea': '💡 Idea',
        'review': '⭐ Esperienza',
        'other': '💬 Altro',
        'back': '‹ Menu principale',
        'cancel': '❌ Annulla',
        'nudge_leave': '📝 Lascia un feedback',
        'nudge_dismiss': '🙅 Non ricordarmelo',
        'nudge_text': ('💬 <i>Se hai un minuto, condividi la tua esperienza o '
                       'segnala un bug. I tester attivi ricevono ricompense!</i>'),
        'thanks': ('✅ <b>Grazie! Feedback #{id}</b> salvato.\n'
                   'Il proprietario lo riceverà; report e idee utili contano '
                   'per i premi dei tester 🏆'),
        'prompt': ('{emoji} <b>Feedback · {label}</b>\n\n'
                   'Scrivi il feedback in un messaggio (fino a 2000 caratteri).'),
        'dismiss_ok': 'Va bene, niente più promemoria 👍',
        'unknown': 'Pulsante sconosciuto.',
    },
    'es': {
        'picker': ('💬 <b>Comentarios</b>\n\n'
                   'Comparte tu experiencia, una idea o un error: el '
                   'propietario lee todos los comentarios y los reportes útiles '
                   'cuentan para las recompensas de testers 🏆\n\n'
                   'Elige una categoría:'),
        'bug': '🐛 Error',
        'idea': '💡 Idea',
        'review': '⭐ Experiencia',
        'other': '💬 Otro',
        'back': '‹ Menú principal',
        'cancel': '❌ Cancelar',
        'nudge_leave': '📝 Dejar comentarios',
        'nudge_dismiss': '🙅 No recordármelo',
        'nudge_text': ('💬 <i>Si tienes un minuto, comparte tu experiencia o '
                       'informa de un error. ¡Los testers activos recibirán '
                       'recompensas!</i>'),
        'thanks': ('✅ <b>¡Gracias! Comentario #{id}</b> guardado.\n'
                   'El propietario lo recibirá; los reportes y ideas útiles '
                   'cuentan para las recompensas de testers 🏆'),
        'prompt': ('{emoji} <b>Comentario · {label}</b>\n\n'
                   'Escribe tu comentario en un mensaje (hasta 2000 caracteres).'),
        'dismiss_ok': 'Bien, no volveré a recordarlo 👍',
        'unknown': 'Botón desconocido.',
    },
    'pt': {
        'picker': ('💬 <b>Feedback</b>\n\n'
                   'Compartilha a experiência, uma ideia ou um bug: o dono '
                   'lê todos os feedbacks e os relatos úteis contam para as '
                   'recompensas dos testadores 🏆\n\n'
                   'Escolhe uma categoria:'),
        'bug': '🐛 Bug',
        'idea': '💡 Ideia',
        'review': '⭐ Experiência',
        'other': '💬 Outro',
        'back': '‹ Menu principal',
        'cancel': '❌ Cancelar',
        'nudge_leave': '📝 Deixar feedback',
        'nudge_dismiss': '🙅 Não me lembrar',
        'nudge_text': ('💬 <i>Se tens um minuto, partilha a tua experiência '
                       'ou reporta um bug. Os testadores ativos recebem '
                       'recompensas!</i>'),
        'thanks': ('✅ <b>Obrigado! Feedback #{id}</b> guardado.\n'
                   'O dono vai recebê-lo; relatos e ideias úteis contam para '
                   'as recompensas dos testadores 🏆'),
        'prompt': ('{emoji} <b>Feedback · {label}</b>\n\n'
                   'Escreve o feedback numa mensagem (até 2000 caracteres).'),
        'dismiss_ok': 'Tudo bem, não volto a lembrar 👍',
        'unknown': 'Botão desconhecido.',
    },
    'fr': {
        'picker': ('💬 <b>Retour</b>\n\n'
                   'Partage ton expérience, une idée ou un bug : le '
                   'propriétaire lit tous les retours et les rapports utiles '
                   'comptent pour les récompenses des testeurs 🏆\n\n'
                   'Choisis une catégorie :'),
        'bug': '🐛 Bug',
        'idea': '💡 Idée',
        'review': '⭐ Expérience',
        'other': '💬 Autre',
        'back': '‹ Menu principal',
        'cancel': '❌ Annuler',
        'nudge_leave': '📝 Laisser un retour',
        'nudge_dismiss': '🙅 Ne plus me le rappeler',
        'nudge_text': ('💬 <i>Si tu as une minute, partage ton expérience ou '
                       'signale un bug. Les testeurs actifs reçoivent des '
                       'récompenses !</i>'),
        'thanks': ('✅ <b>Merci ! Retour #{id}</b> enregistré.\n'
                   'Le propriétaire le recevra ; les rapports et idées utiles '
                   'comptent pour les récompenses des testeurs 🏆'),
        'prompt': ('{emoji} <b>Retour · {label}</b>\n\n'
                   'Écris ton retour dans un message (2000 caractères max).'),
        'dismiss_ok': "D'accord, je ne te le rappellerai plus 👍",
        'unknown': 'Bouton inconnu.',
    },
    'de': {
        'picker': ('💬 <b>Feedback</b>\n\n'
                   'Teile deine Erfahrung, eine Idee oder einen Fehler: Der '
                   'Besitzer liest alles und hilfreiche Reports zählen für '
                   'die Tester-Belohnungen 🏆\n\n'
                   'Wähle eine Kategorie:'),
        'bug': '🐛 Fehler',
        'idea': '💡 Idee',
        'review': '⭐ Erfahrung',
        'other': '💬 Sonstiges',
        'back': '‹ Hauptmenü',
        'cancel': '❌ Abbrechen',
        'nudge_leave': '📝 Feedback geben',
        'nudge_dismiss': '🙅 Nicht mehr erinnern',
        'nudge_text': ('💬 <i>Falls du eine Minute hast, teile deine '
                       'Erfahrung oder melde einen Fehler. Aktive Tester '
                       'bekommen Belohnungen!</i>'),
        'thanks': ('✅ <b>Danke! Feedback #{id}</b> gespeichert.\n'
                   'Der Besitzer bekommt es; hilfreiche Reports und Ideen '
                   'zählen für die Tester-Belohnungen 🏆'),
        'prompt': ('{emoji} <b>Feedback · {label}</b>\n\n'
                   'Schreib dein Feedback in eine Nachricht (max. 2000 '
                   'Zeichen).'),
        'dismiss_ok': 'Passt, ich erinnere dich nicht mehr 👍',
        'unknown': 'Unbekannter Knopf.',
    },
}


def is_draft(code: str) -> bool:
    """Это дополнительный язык с черновым переводом (дисклеймер в меню)."""
    return code in MENU_LANGUAGE_NAMES and code not in ('ru', 'en')


@lru_cache(maxsize=None)
def draft_texts(code: str) -> dict[str, str]:
    """Словарь меню для чернового языка; для uk — прежний Python-словарь."""
    if code == 'uk':
        return dict(UK_TEXT)
    path = DRAFT_DIR / f'{code}.json'
    data = json.loads(path.read_text(encoding='utf-8'))
    if not isinstance(data, dict):
        raise ValueError(f'invalid locale draft: {path}')
    return data


def text(lang: str, key: str, fallback: str = '') -> str:
    """Строка меню черновика; для RU/EN и отсутствующих ключей — fallback."""
    if not is_draft(lang):
        return fallback
    return draft_texts(lang).get(key, fallback)


def preview_notice(lang: str) -> str:
    """Дисклеймер о тестовом переводе на языке экрана (RU/EN — встроенные)."""
    if is_draft(lang):
        value = draft_texts(lang).get('preview_notice')
        if value:
            return value
    return PREVIEW_NOTICES.get(lang, PREVIEW_NOTICES['ru'])


def feedback_texts(lang: str) -> dict[str, str] | None:
    """Тексты обратной связи нового черновика или `None` для RU/EN/UK."""
    return FEEDBACK_TEXTS.get(lang)
