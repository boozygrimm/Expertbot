"""Черновик UI можно проверить, не открывая язык для игроков."""
import os
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest

os.environ.setdefault('MONGO_URI', 'mongodb://localhost:27017')
os.environ.setdefault('TELEGRAM_TOKEN', '123456:TESTTOKEN')
os.environ.setdefault('ADMIN_ID', '12345')

from handlers import snowball, user_menu
from snowball.onboarding import welcome_content


def _buttons(markup):
    return [button for row in markup.inline_keyboard for button in row]


def test_draft_hub_matches_paths_and_is_not_an_enabled_language():
    text, keyboard = user_menu.private_hub_content(lang='uk', snowball=True)
    assert 'Головне меню' in text and 'Сніжки' in text
    callbacks = {button.callback_data for button in _buttons(keyboard)}
    assert {'umenu:language', 'umenu:snowball', 'umenu:help'} <= callbacks
    assert 'uk' not in user_menu.MENU_LANGUAGES
    text, keyboard = user_menu.language_menu_content('uk')
    assert 'Мова меню' in text
    assert 'umenu:language:uk' not in {button.callback_data for button in _buttons(keyboard)}
    assert snowball._launcher_lang({'language': 'uk'}) == 'ru'


def test_uk_rules_and_welcome_keep_existing_commands():
    throws, nav = user_menu._snowball_rules_content('uk', 'throws')
    fortress, _ = user_menu._snowball_rules_content('uk', 'fortress')
    assert 'снежок рандом' in throws and 'снежок в чат 3' in throws
    assert '12 годин' in throws
    assert 'незамороженої цілі' in fortress and 'не діє' in fortress
    assert '+форт' in fortress and '-форт' in fortress
    assert 'umenu:snowball_rules:fortress' in {b.callback_data for b in _buttons(nav)}
    text, keyboard = welcome_content('uk')
    assert 'снежок' in text
    assert 'Пропустити' in [button.text for button in _buttons(keyboard)]
    assert any(button.web_app for button in _buttons(keyboard))
    buttons = _buttons(snowball.snowball_launcher_keyboard('uk'))
    assert '📖 Як грати' in [b.text for b in buttons]
    assert '‹ Головне меню' in [b.text for b in buttons]


@pytest.mark.asyncio
async def test_uk_voice_screen_and_help_use_original_callbacks():
    fake = SimpleNamespace(settings=SimpleNamespace(find_one=AsyncMock(return_value={'value': True})))
    with patch.object(user_menu, 'db', fake):
        text, keyboard = await user_menu._voice_screen_content(1, 'uk')
    assert 'УВІМКНЕНО' in text
    assert '🔴 Вимкнути' in [b.text for b in _buttons(keyboard)]
    assert 'umenu:voice_toggle:off' in {b.callback_data for b in _buttons(keyboard)}
    text, keyboard = user_menu._help_screen_content('uk')
    assert 'Коротка довідка' in text and '/snowball' in text
    assert 'umenu:home' in {b.callback_data for b in _buttons(keyboard)}


@pytest.mark.asyncio
async def test_uk_draft_input_prompt_and_disabled_game_callback():
    message = SimpleNamespace(chat=SimpleNamespace(type='private', id=1), edit_text=AsyncMock())
    callback = SimpleNamespace(message=message, from_user=SimpleNamespace(id=1),
                               data='umenu:ask:img', answer=AsyncMock())
    state = SimpleNamespace(set_state=AsyncMock(), update_data=AsyncMock(), clear=AsyncMock())
    with patch.object(user_menu, 'get_menu_lang', AsyncMock(return_value='uk')):
        await user_menu.user_menu_callback(callback, state)
        assert 'Створення зображення' in message.edit_text.await_args.args[0]
        keyboard = message.edit_text.await_args.kwargs['reply_markup']
        assert '❌ Скасувати' in [b.text for b in _buttons(keyboard)]
        callback.data = 'umenu:snowball'
        with patch.object(user_menu, 'snowball_enabled', return_value=False):
            await user_menu.user_menu_callback(callback, state)
        assert 'зараз вимкнено' in callback.answer.await_args.args[0]


@pytest.mark.asyncio
async def test_closed_preview_selects_uk_menu_only_by_explicit_choice():
    from mongomock_motor import AsyncMongoMockClient
    client = AsyncMongoMockClient()
    fake_db = SimpleNamespace(settings=client.uk_menu.settings)
    user = SimpleNamespace(id=17, language_code='uk')
    message = SimpleNamespace(chat=SimpleNamespace(type='private', id=17), edit_text=AsyncMock())
    callback = SimpleNamespace(message=message, from_user=user,
                               data='umenu:language:uk', answer=AsyncMock())
    state = SimpleNamespace(clear=AsyncMock())
    with patch.dict(os.environ, {'SNOWBALL_UK_PREVIEW': '1'}), patch.object(user_menu, 'db', fake_db):
        assert await user_menu.get_menu_lang(user) == 'ru'
        with patch.object(user_menu, 'get_user_raid_lang', AsyncMock(return_value='en')):
            await user_menu.user_menu_callback(callback, state)
        assert await user_menu.get_menu_lang(user) == 'uk'
        assert 'Головне меню' in message.edit_text.await_args.args[0]
        keyboard = message.edit_text.await_args.kwargs['reply_markup']
        label = next(b.text for b in _buttons(keyboard) if b.callback_data == 'umenu:language')
        assert 'RU · EN · UK' in label
        assert snowball._launcher_lang({'language': 'uk'}) == 'uk'


def test_feedback_uk_preview_keeps_callbacks():
    from handlers.feedback import _category_picker_content
    text, keyboard = _category_picker_content(lang='uk')
    assert 'Зворотний зв’язок' in text
    assert '🐛 Помилка' in [b.text for b in _buttons(keyboard)]
    assert 'fb:cat:bug' in {b.callback_data for b in _buttons(keyboard)}


def test_uk_disclaimer_and_feedback_are_shown_only_when_available():
    with patch.dict(os.environ, {'SNOWBALL_UK_PREVIEW': '0'}):
        assert 'тестируется' not in user_menu.language_menu_content('ru')[0]
    with patch.dict(os.environ, {'SNOWBALL_UK_PREVIEW': '1'}):
        ru, _ = user_menu.language_menu_content('ru')
        en, _ = user_menu.language_menu_content('en')
        uk, _ = user_menu.language_menu_content('uk')
        assert 'переводы тестируются' in ru and 'Обратная связь' in ru
        assert 'translations are being tested' in en and 'Feedback' in en
        assert 'переклади тестуються' in uk and 'Зворотний зв’язок' in uk
        hub, keyboard = user_menu.private_hub_content(lang='uk')
        assert 'переклади тестуються' in hub and 'Зворотний зв’язок' in hub
        assert 'fb:open' in {button.callback_data for button in _buttons(keyboard)}


@pytest.mark.parametrize('code,menu_title,lang_title,rules_title,launch_label,skip_label,feedback_title', [
    ('fa', 'منوی اصلی', 'زبان منو', 'پرتاب', '🏰 باز کردن قلعه', 'رد کردن', 'بازخورد'),
    ('it', 'Menu principale', 'Lingua del menu', 'Lanci', '🏰 Apri la fortezza', 'Salta', 'Feedback'),
    ('es', 'Menú principal', 'Idioma del menú', 'Lanzamientos', '🏰 Abrir la fortaleza', 'Omitir', 'Comentarios'),
])
def test_new_draft_languages_render_menu_rules_welcome_and_feedback(
        code, menu_title, lang_title, rules_title, launch_label, skip_label, feedback_title):
    hub, keyboard = user_menu.private_hub_content(lang=code, snowball=True)
    assert menu_title in hub and 'Снежки' not in hub
    assert {'umenu:language', 'umenu:snowball', 'umenu:help', 'fb:open'} <= {
        button.callback_data for button in _buttons(keyboard)}
    with patch.dict(os.environ, {'SNOWBALL_LOCALE_PREVIEW': '1'}):
        screen, keyboard = user_menu.language_menu_content(code)
    assert lang_title in screen and 'umenu:language:' + code in {
        button.callback_data for button in _buttons(keyboard)}
    throws, nav = user_menu._snowball_rules_content(code, 'throws')
    fortress, _ = user_menu._snowball_rules_content(code, 'fortress')
    assert rules_title in throws and '+форт' in fortress and '-форт' in fortress
    assert 'umenu:snowball_rules:fortress' in {
        button.callback_data for button in _buttons(nav)}
    text, keyboard = welcome_content(code)
    assert any(button.web_app for button in _buttons(keyboard))
    assert launch_label in [button.text for button in _buttons(keyboard)]
    assert skip_label in [button.text for button in _buttons(keyboard)]
    launcher = _buttons(snowball.snowball_launcher_keyboard(code))
    assert any(button.text.endswith(launch_label.split(' ', 1)[1]) for button in launcher)
    rules_label = {'fa': '📖 راهنمای بازی', 'it': '📖 Come si gioca',
                   'es': '📖 Cómo jugar'}[code]
    assert rules_label in [button.text for button in launcher]
    feedback_text, feedback_keyboard = __import__(
        'handlers.feedback', fromlist=['_category_picker_content'])._category_picker_content(lang=code)
    assert feedback_title in feedback_text
    assert 'fb:cat:bug' in {button.callback_data for button in _buttons(feedback_keyboard)}


@pytest.mark.asyncio
@pytest.mark.parametrize('code', ['fa', 'it', 'es'])
async def test_new_draft_language_is_selected_only_explicitly(code):
    from mongomock_motor import AsyncMongoMockClient
    client = AsyncMongoMockClient()
    fake_db = SimpleNamespace(settings=client.uk_menu.settings)
    user = SimpleNamespace(id=18, language_code=code)
    message = SimpleNamespace(chat=SimpleNamespace(type='private', id=18), edit_text=AsyncMock())
    callback = SimpleNamespace(message=message, from_user=user,
                               data='umenu:language:' + code, answer=AsyncMock())
    state = SimpleNamespace(clear=AsyncMock())
    with patch.dict(os.environ, {'SNOWBALL_LOCALE_PREVIEW': '0'}), \
            patch.object(user_menu, 'db', fake_db):
        assert await user_menu.get_menu_lang(user) == 'ru'
        assert snowball._launcher_lang({'language': code}) == 'ru'
    with patch.dict(os.environ, {'SNOWBALL_LOCALE_PREVIEW': '1'}), \
            patch.object(user_menu, 'db', fake_db):
        with patch.object(user_menu, 'get_user_raid_lang', AsyncMock(return_value='en')):
            await user_menu.user_menu_callback(callback, state)
        assert await user_menu.get_menu_lang(user) == code
        assert snowball._launcher_lang({'language': code}) == code
        label = next(button.text for button in _buttons(
            message.edit_text.await_args.kwargs['reply_markup'])
            if button.callback_data == 'umenu:language')
        assert 'UK · FA · IT · ES' in label
