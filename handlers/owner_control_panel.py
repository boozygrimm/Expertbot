"""Owner's private control panel, separate from per-group /panel settings."""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from types import SimpleNamespace
from aiogram import F, Router, types
from aiogram.filters import Command
from aiogram.exceptions import TelegramBadRequest
from aiogram.fsm.context import FSMContext
from aiogram.utils.keyboard import InlineKeyboardBuilder

from config import ADMIN_ID
from database import db
import owner_preferences
import raid_player_stats
from handlers.owner_nav import add_nav, HOME_CALLBACK
from news_prototype import owner_daily, owner_trial

router = Router()
logger = logging.getLogger(__name__)
_input_state_lock = asyncio.Lock()

def authorized(callback) -> bool:
    return bool(callback.from_user and callback.from_user.id == ADMIN_ID and callback.message
                and callback.message.chat.type == 'private' and callback.message.chat.id == ADMIN_ID)


@router.message(Command('health_owner', ignore_case=True), F.chat.type == 'private')
async def owner_health_command(message: types.Message) -> None:
    if not message.from_user or message.from_user.id != ADMIN_ID or message.chat.id != ADMIN_ID:
        return
    from health_monitor import monitor
    await message.answer(monitor.owner_text(), parse_mode=None)


async def home_content():
    # Migrate old defaults only when opening the panel, preserving current modes.
    await owner_trial.migrate_panel_defaults(db.db)
    await owner_preferences.migrate(db.settings)
    prefs = await owner_preferences.get(db.settings)
    daily = await owner_daily.enabled(db.db)
    drafts = await owner_trial.drafts_enabled(db.db)
    ready = await db.db.news_owner_drafts.count_documents({'owner_id': ADMIN_ID, 'stage': 'draft_ready'})
    unread_fb = await db.db.user_feedback.count_documents({'reviewed': {'$ne': True}})
    image = 'Cloudflare + OVHcloud' if prefs['image_provider'] == 'cloudflare' else 'Pollinations'
    search = 'включены' if prefs['search_images'] else 'выключены'
    text = ('🎛 Пульт владельца\nПульт › Главная\n\n'
            '📌 Сейчас\n'
            f'· Сбор новостей: {"включён" if daily else "выключен"}\n'
            f'· Сценарии: {"включены" if drafts else "выключены"} · готово к проверке: {ready}\n'
            f'· Новых отзывов: {unread_fb}\n'
            f'· Рисование: {image} · картинки в поиске: {search}\n\n'
            'Разделы: новости и выпуски, игры («Статистика RAID» и «Снежки»), группы, настройки и «Сообщение в чат».\n'
            'Картинки и поиск настраиваются во всех чатах; модули группы — через /panel в её чате.')
    builder = InlineKeyboardBuilder()
    # В каждой строке — связанные разделы; прежние callback-адреса сохранены.
    builder.row(types.InlineKeyboardButton(text='📰 Новости', callback_data='owner_panel:news'))
    builder.row(
        types.InlineKeyboardButton(text='🌍 Общая подборка', callback_data='gnews:home'),
        types.InlineKeyboardButton(text='📝 Сценарии', callback_data='news_panel:scripts'))
    builder.row(
        types.InlineKeyboardButton(text='🎞 Выпуски', callback_data='news_panel:editions'),
        types.InlineKeyboardButton(text='✉️ Сообщение в чат', callback_data='ovideo:open'))
    builder.row(
        types.InlineKeyboardButton(text='🎮 RAID · статистика', callback_data='owner_panel:raid_stats'),
        types.InlineKeyboardButton(text='❄️ Снежки', callback_data='snowball_owner:home'))
    builder.row(
        types.InlineKeyboardButton(text='👥 Группы', callback_data='owner_panel:group_menu'),
        types.InlineKeyboardButton(text='🎨 Картинки и поиск', callback_data='owner_panel:media'))
    fb_label = f'💬 Отзывы и тестеры ({unread_fb})' if unread_fb else '💬 Отзывы и тестеры'
    builder.row(types.InlineKeyboardButton(text=fb_label, callback_data='fb_owner:home'))
    builder.row(
        types.InlineKeyboardButton(text='📊 Статус', callback_data='owner_panel:status'),
        types.InlineKeyboardButton(text='❓ Справка', callback_data='owner_panel:help'))
    add_nav(builder, refresh='owner_panel:home')
    return text, builder.as_markup()


def section_content(section):
    """Navigation only; existing action callbacks and confirmations stay intact."""
    menus = {
        'group_menu': ('👥 Группы\nПульт › Группы', 'Доступ к группам, расписания отчётов и очки участников.', [
            ('🔐 Доступ к группам', 'owner_panel:groups'),
            ('⏱ Расписания отчётов', 'owner_tools:reports'),
            ('🏅 Очки игрока в группе', 'owner_tools:points'),
        ], 'owner_panel:home'),
        'media': ('🎨 Картинки и поиск\nПульт › Картинки и поиск', 'Настройки действуют во всех чатах.', [
            ('🖌 Рисование', 'owner_panel:images'),
            ('🌐 Картинки в поиске', 'owner_panel:search'),
        ], 'owner_panel:home'),
        'help': ('❓ Справка\nПульт › Справка', 'Всё, что можно сделать, доступно кнопками. '
                          'Команды ниже — резерв, если экран не отвечает.', [
            ('📖 Справка по боту', 'owner_tools:help'),
            ('⌨️ Все команды', 'owner_panel:commands'),
        ], 'owner_panel:home'),
        # Keep the old route usable from already-sent keyboards and video flow.
        'tools': ('🧰 Инструменты\nПульт › Инструменты', 'Выбери раздел.', [
            ('✉️ Сообщение в чат', 'ovideo:open'),
            ('👥 Группы', 'owner_panel:group_menu'),
        ], 'owner_panel:home'),
    }
    head, lead, actions, back = menus[section]
    text = head + (f'\n\n{lead}' if lead else '')
    b = InlineKeyboardBuilder()
    for label, callback in actions:
        b.button(text=label, callback_data=callback)
    if section == 'help':
        b.button(text='💬 Связь с владельцем', url='https://t.me/boozygrimm')
    b.adjust(1)
    add_nav(b, back=back, refresh='owner_panel:' + section)
    return text, b.as_markup()


# One screen with every reserved text command, grouped the same way as the
# panels. Buttons stay the primary way; this is the printable map for them.
COMMAND_GROUPS = (
    ('Игры и меню', [
        ('/menu', 'интерактивное меню пользователя'),
        ('/raid', 'открыть RAID: Магия стали'),
        ('/raid_top', 'общий рейтинг RAID'),
        ('/snowball', 'открыть «Снежки»: Mini App в личке, в чатах — /снежок'),
        ('/feedback', 'оставить отзыв, баг или идею'),
        ('/feedback_summary', 'сводка отзывов и статистика тестеров (только ЛС владельца)'),
    ]),
    ('Новости и сценарии', [
        ('/news_prepare ССЫЛКА', 'подготовить сценарий по ссылке, акцент — следующей строкой'),
        ('/news_prepare_many', 'то же для двух-четырёх ссылок'),
        ('/news_discover', 'найти новые публикации в настроенных источниках'),
        ('/news_pick', 'выбрать сюжет из найденного'),
        ('/news_drafts', 'список последних черновиков'),
        ('/news_draft НОМЕР', 'карточка одного черновика'),
        ('/news_source НОМЕР', 'прислать текст источника вместо недоступной статьи'),
        ('/news_retry НОМЕР', 'один повтор подготовки после ошибки редактора'),
        ('/news_edit', 'исправить текст сценария по версии'),
        ('/news_nofocus', 'убрать автоматические области увеличения'),
        ('/news_noimage', 'убрать картинку из черновика'),
        ('/news_novideo', 'убрать присланный видеофрагмент'),
        ('/news_approve НОМЕР ВЕРСИЯ', 'подтвердить рендер конкретной версии'),
        ('/news_daily_status', 'состояние ежедневного сбора'),
        ('/news_collected', 'что уже собрано за день'),
    ]),
    ('Выпуски и вестники', [
        ('/news_program', 'собрать выпуск из готовых черновиков'),
        ('/news_programs', 'список выпусков'),
        ('/news_program_status', 'состояние выпуска'),
        ('/news_program_approve', 'подтвердить рендер выпуска'),
    ]),
    ('Проба и доставка', [
        ('/news_trial', 'поставить свой сценарий в пробу'),
        ('/news_trial_next', 'перейти к следующей пробе'),
        ('/news_trial_status', 'состояние рендера и доставки'),
    ]),
    ('Прежний ручной режим', [
        ('/news, /news_list', 'старый ручной приём новостей'),
        ('/news_ready', 'готовые материалы прежнего режима'),
        ('/news_digest', 'собрать дайджест в старом режиме'),
        ('/news_digest_status', 'состояние старого дайджеста'),
    ]),
)


def commands_content():
    """Show the reserved text commands without dumping them into the chat."""
    lines = ['⌨️ Все команды', 'Пульт › Справка › Все команды', '',
             'Обычно ничего вводить не нужно: каждое действие есть кнопкой в разделе. '
             'Команды ниже остаются резервом — например, если экран не отвечает.', '']
    for title, entries in COMMAND_GROUPS:
        lines.append(f'— {title}')
        for command, purpose in entries:
            lines.append(f'{command} · {purpose}')
        lines.append('')
    lines.append('Команды работают только в личке владельца. В группе действует только /panel.')
    b = InlineKeyboardBuilder()
    b.button(text='📖 Справка по боту', callback_data='owner_tools:help')
    b.button(text='📝 К черновикам', callback_data='news_panel:scripts')
    b.adjust(1)
    add_nav(b, back='owner_panel:help', refresh='owner_panel:commands')
    # Telegram caps one message at 4096 characters; split only if a future
    # entry grows the list past that.
    return '\n'.join(lines), b.as_markup()


async def image_content():
    prefs = await owner_preferences.get(db.settings)
    active = prefs['image_provider']
    text = ('🖌 Рисование\nПульт › Картинки и поиск › Рисование\n\n'
            f'Сейчас: {"Cloudflare + резерв OVHcloud" if active == "cloudflare" else "Pollinations"}.\n'
            'Выбор действует во всех чатах и сам не запускает проверку. Cloudflare требует настроенный доступ. '
            'Проверка сервисов потребует подтверждения и может расходовать квоту.\n\n'
            'Выбери сервис:')
    builder = InlineKeyboardBuilder()
    builder.button(text=('✅ ' if active == 'legacy' else '') + 'Pollinations', callback_data='owner_panel:image_legacy')
    builder.button(text=('✅ ' if active == 'cloudflare' else '') + 'Cloudflare + OVHcloud', callback_data='owner_panel:image_cloudflare')
    builder.button(text='🖼 Нарисовать картинку', callback_data='owner_tools:draw')
    builder.button(text='🩺 Проверить сервисы', callback_data='owner_tools:image_probe')
    builder.adjust(1)
    add_nav(builder, back='owner_panel:media', back_label='‹ Картинки и поиск', refresh='owner_panel:images')
    return text, builder.as_markup()


async def search_content():
    prefs = await owner_preferences.get(db.settings)
    active = prefs['search_images']
    text = ('🌐 Картинки в поиске\nПульт › Картинки и поиск › Поиск\n\n'
            f'Сейчас: {"включены" if active else "выключены"} во всех чатах.\n'
            'При включении бот может добавлять найденную картинку к ответу; '
            'это может расходовать квоту поиска. Картинка не подтверждает достоверность ответа.')
    builder = InlineKeyboardBuilder()
    builder.button(text='⏸ Выключить' if active else '▶️ Включить',
                   callback_data='owner_panel:search_off' if active else 'owner_panel:search_on')
    builder.button(text='🩺 Проверить поиск', callback_data='owner_tools:search_probe')
    builder.button(text='🔎 Проверить по своему запросу', callback_data='owner_tools:search_query')
    builder.adjust(1)
    add_nav(builder, back='owner_panel:media', back_label='‹ Картинки и поиск', refresh='owner_panel:search')
    return text, builder.as_markup()


def _msk_time(value):
    if not isinstance(value, datetime):
        return 'ещё не было'
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)  # Mongo stores UTC.
    return value.astimezone(owner_daily.MSK).strftime('%d.%m.%Y %H:%M МСК')


VIDEO_FRAGMENT = 'news-story-manual-video-v1'
VIDEO_FRAGMENT_NEEDS = ('news-bulletin-v1', 'news-bulletin-video-v1', 'news-bulletin-manual-video-v1')


def video_fragment_status(worker: dict) -> str:
    """Say what the worker lacks instead of only "not supported".

    The order matters, and getting it wrong sent the owner to install ffmpeg
    that was already installed. `news-bulletin-manual-video-v1` is advertised
    only when ffmpeg *and* ffprobe exist, so this capability already proves the
    binaries are there: if it is present and only the story capability is
    missing, the worker runs old code. ffmpeg can only be the culprit when no
    video capability at all is advertised.
    """
    if not worker.get('reachable'):
        return ('воркер не ответил на проверку. Это не значит, что версия старая: '
                'проверь адрес и ключ воркера и что сервис запущен.')
    capabilities = worker.get('capabilities') or set()
    if VIDEO_FRAGMENT in capabilities:
        return 'воркер поддерживает видеофрагмент в одиночном сюжете.'
    missing = [name for name in VIDEO_FRAGMENT_NEEDS if name not in capabilities]
    if missing:
        return ('воркер без протокола видеофрагмента: не хватает ' + ', '.join(missing)
                + '. Нужен обновлённый воркер.')
    # Every bulletin video capability is present, so both binaries exist.
    return ('ffmpeg и ffprobe на месте (иначе не было бы news-bulletin-manual-video-v1), '
            'но запущен старый код воркера: возможность news-story-manual-video-v1 объявляет '
            'только worker.py из свежего main. Нужно обновить код воркера и перезапустить '
            'службу — устанавливать ffmpeg не нужно.')


async def worker_content():
    """Read-only worker check, opened explicitly by the owner."""
    from news_prototype.news_worker_client import NewsWorkerClient
    import os
    lines = ['🎬 Воркер видео\nПульт › Статус › Воркер', '']
    try:
        client = NewsWorkerClient(os.getenv('BENDER_WORKER_URL', 'https://worker.invalid').strip()
                                  or 'https://worker.invalid', os.getenv('BENDER_WORKER_KEY', ''))
    except (ValueError, TypeError):
        lines.append('Воркер не настроен: не заданы адрес или ключ.')
        worker = {'reachable': False, 'configured': False}
    else:
        worker = await client.media_capabilities()
    if worker.get('configured') is False:
        pass
    elif worker.get('reachable'):
        capabilities = sorted(worker.get('capabilities') or set())
        lines.append('Видеофрагмент в сюжете')
        lines.append(video_fragment_status(worker))
        lines.append('')
        lines.append('Объявленные возможности')
        if capabilities:
            lines.extend('· ' + name for name in capabilities)
        else:
            lines.append('· список пуст')
    else:
        lines.append(video_fragment_status(worker))
    lines.append('')
    lines.append('Эта проверка читает только /health воркера и ничего не запускает.')
    b = InlineKeyboardBuilder()
    b.button(text='🔄 Проверить снова', callback_data='owner_panel:worker')
    b.adjust(1)
    add_nav(b, back='owner_panel:status', back_label='‹ Статус', refresh='owner_panel:worker')
    return '\n'.join(lines), b.as_markup()


async def status_content():
    """Read-only snapshot of saved state; it does not probe external services."""
    from news_prototype import general_auto, general_editorial, general_sources
    from handlers.general_news_panel import run_summary
    prefs = await owner_preferences.get(db.settings)
    daily = await owner_daily.enabled(db.db)
    drafts = await owner_trial.drafts_enabled(db.db)
    video_enabled = await owner_trial.runtime_enabled(db.db)
    automatic = await general_auto.enabled(db.db)
    categories = len(general_editorial.LABELS) - len(await general_auto.disabled_categories(db.db))
    sources = await general_sources.list_sources(db.db)
    collected = await db.db.news_general_candidates.count_documents({'hidden': {'$ne': True}})
    ready = await db.db.news_owner_drafts.count_documents({'owner_id': ADMIN_ID, 'stage': 'draft_ready'})
    poll = await db.db.news_general_state.find_one({'_id': 'last_poll'}) or {}
    once = await db.db.news_general_state.find_one({'_id': 'one_shot_last'}) or {}
    last_auto = await db.db.news_general_state.find_one({'_id': 'auto_last'}) or {}
    usage = await general_auto.usage(db.db)
    stage, _ = await owner_trial.status_info(db.db)
    video_status = {
        'not_queued': 'слот свободен', 'admission_incomplete': 'сохранение не завершено',
        'queued': 'в очереди', 'submitting': 'проверяется приём', 'running': 'создаётся',
        'ready_for_review': 'готово к доставке', 'fetching_review': 'скачивается для просмотра',
        'sending_review': 'отправляется владельцу', 'review_sent': 'отправлено владельцу',
        'review_uncertain': 'отправка не подтверждена', 'review_too_large': 'слишком большое видео',
        'review_download_failed': 'ошибка получения видео', 'uncertain': 'приём не подтверждён',
        'interrupted': 'задача прервана', 'failed': 'ошибка', 'audio_too_long': 'слишком длинное аудио',
    }.get(stage, 'неизвестно, нужна проверка')
    statuses = {'no_candidates': 'нет подходящих новостей', 'draft_ready': 'сценарий подготовлен',
        'budget_exhausted': 'исчерпан лимит', 'keys_missing': 'не заданы ключи',
        'drafts_off': 'сценарии выключены', 'timeout_uncertain': 'время истекло, результат не подтверждён',
        'editor_failed': 'ошибка редактора', 'needs_source': 'нужен источник', 'skipped': 'пропущено редактором',
        'id_conflict': 'конфликт номера сценария',
        'uncertain': 'результат не подтверждён', 'already_claimed': 'новость уже обрабатывалась',
        'throttled': 'ожидание следующего интервала', 'busy': 'редактор занят', 'off': 'отбор выключен'}
    image = 'Cloudflare + OVHcloud' if prefs['image_provider'] == 'cloudflare' else 'Pollinations'
    from health_monitor import monitor
    text = ('📊 Статус пульта\nПульт › Статус\n\n'
            + monitor.owner_text() + '\n\n'
            'Общая подборка\n'
            f'Автоотбор · {"включён" if automatic else "выключен"}\n'
            f'Категории · {categories} из {len(general_editorial.LABELS)}\n'
            f'Источники · {len(sources)} активных\n'
            f'Сохранено видимых новостей · {collected}\n'
            f'Последний сбор · {_msk_time(poll.get("at"))}\n')
    if poll.get('at'):
        text += f'Ошибок источников при сборе · {len(poll.get("failed") or [])}\n'
    else:
        text += 'Источники сбором ещё не проверялись.\n'
    text += f'Попытки сегодня · {usage} из {general_auto.DAILY_ATTEMPTS} (авто и запуск кнопкой)\n'
    if once.get('at'):
        text += f'Последний запуск кнопкой · {_msk_time(once["at"])}\n{run_summary(once)}\n'
    if last_auto.get('at'):
        text += (f'Последняя проверка отбора · {_msk_time(last_auto["at"])} · '
                 + statuses.get(last_auto.get('status'), 'состояние неизвестно') + '\n')
    text += ('\nСценарии и видео\n'
             f'Подготовка сценариев · {"включена" if drafts else "выключена"}\n'
             f'Черновиков готово к просмотру · {ready}\n'
             f'Режим видео · {"включён" if video_enabled else "выключен"}\n'
             f'Слот видео · {video_status}\n'
             f'Ключи Gemini и Groq · {"оба указаны" if general_auto.keys_ready() else "один или оба не указаны"}\n'
             'Доступность и квоты сервисов этим экраном не проверяются.\n\n'
             'Остальное\n'
             f'Сбор Crypto Sensei и RSS · {"включён" if daily else "выключен"}\n'
             f'Рисование · {image}\n'
             f'Картинки в поиске · {"включены" if prefs["search_images"] else "выключены"}\n\n'
             'Статус — сохранённые данные, а не проверка работы сервера или источников в реальном времени.')
    b = InlineKeyboardBuilder()
    b.button(text='🌍 Общая подборка', callback_data='gnews:home')
    b.button(text='📝 Готовые сценарии', callback_data='news_panel:drafts')
    b.button(text='📡 Crypto Sensei и RSS', callback_data='news_panel:collection')
    b.button(text='🎬 Воркер видео', callback_data='owner_panel:worker')
    if poll.get('failed'):
        b.button(text='⚠️ Ошибки источников', callback_data='gnews:failed:0')
    b.adjust(1)
    add_nav(b, back=HOME_CALLBACK, back_label='‹ Пульт', refresh='owner_panel:status')
    return text, b.as_markup()


async def raid_stats_content():
    """Private, read-only view of saved RAID profiles and completed results."""
    b = InlineKeyboardBuilder()
    add_nav(b, back=HOME_CALLBACK, back_label='‹ Пульт', refresh='owner_panel:raid_stats')
    try:
        stats = await raid_player_stats.get_raid_player_stats(db.db)
    except Exception as exc:
        logger.warning('Не удалось загрузить статистику RAID: %s', type(exc).__name__)
        return ('🎮 Статистика RAID\nПульт › Статистика RAID\n\n'
                'Не удалось загрузить данные из базы. Попробуй обновить позже.'), b.as_markup()
    measured = datetime.fromtimestamp(stats.measured_at_ms / 1000, timezone.utc).strftime('%d.%m.%Y %H:%M UTC')

    def active_line(label, counts):
        return f'· {label} · {counts.total} (Telegram {counts.telegram}, гости {counts.guests})'

    text = ('🎮 Статистика RAID\nПульт › Статистика RAID\n\n'
            f'Облачные профили · {stats.profiles.total}\n'
            f'· Telegram, включая привязанный Android · {stats.profiles.telegram}\n'
            f'· Гостевые (Android и браузер) · {stats.profiles.guests}\n\n'
            'Завершённые забеги · уникальные игровые ID\n'
            + active_line('За 24 часа', stats.active_24h) + '\n'
            + active_line('За 7 дней', stats.active_7d) + '\n'
            + active_line('За 30 дней', stats.active_30d) + '\n\n'
            'Считаются обычные забеги (победы и поражения), лучший результат Контракта дня '
            'и первый успешный вызов «Подержи моё пиво» против каждого рекорда. '
            'Нерекордные попытки Контракта, повторные и проигранные вызовы могут отсутствовать.\n\n'
            'Это игровые ID, а не число людей или онлайн: один человек может иметь несколько '
            'профилей, а результат — существовать без облачного профиля. Искусственные '
            'соперники RAID исключены; несинхронизированные офлайн-забеги не видны.\n\n'
            'Время обычных и дневных забегов обычно берётся с устройства, вызовов — с сервера. '
            f'Поздняя синхронизация и неверные часы влияют на цифры.\nОбновлено: {measured}')
    return text, b.as_markup()


async def edit(message, text, markup):
    try:
        await message.edit_text(text, reply_markup=markup, parse_mode=None)
    except TelegramBadRequest as exc:
        if 'message is not modified' not in str(exc).lower():
            raise


async def open_owner_panel(message):
    try:
        text, markup = await home_content()
        await message.answer(text, reply_markup=markup, parse_mode=None)
    except Exception as exc:
        logger.warning('Не удалось открыть пульт владельца: %s', type(exc).__name__)
        await message.answer('Не удалось открыть пульт. Попробуй позже.', parse_mode=None)


@router.callback_query(F.data.startswith('owner_panel:'))
async def control_action(callback: types.CallbackQuery, state: FSMContext = None):
    if not authorized(callback):
        await callback.answer('Пульт доступен только владельцу в личке.', show_alert=True)
        return
    action = (callback.data or '').partition(':')[2]
    if state and action in ('home', 'news', 'close', 'tools', 'images', 'search', 'groups',
                            'group_menu', 'media', 'help',
                            'commands', 'worker', 'status', 'raid_stats'):
        # Leaving a section must also release an unfinished text input, or the
        # next non-command message would be swallowed by that old form.
        get_data = getattr(state, 'get_data', None)
        async with _input_state_lock:
            if get_data:
                try:
                    await get_data()
                except Exception as refresh_error:
                    logger.debug('Не удалось обновить данные экрана: %s', type(refresh_error).__name__)
            await state.clear()
    try:
        if action == 'close':
            await callback.answer()
            await callback.message.delete()
            return
        if action == 'groups':
            # Reuse the existing owner-only access control menu, without commands.
            from handlers import auth
            message = SimpleNamespace(from_user=callback.from_user, chat=callback.message.chat, answer=callback.message.answer)
            await callback.answer()
            await auth.admin_chats_menu(message)
            return
        if action == 'raid_stats':
            # A large results collection can outlive Telegram's callback timer.
            await callback.answer('Считаю статистику…')
            text, markup = await raid_stats_content()
            await edit(callback.message, text, markup)
            return
        if action == 'news':
            from handlers.news_owner_panel import panel_content
            text, markup = await panel_content()
        elif action == 'home':
            text, markup = await home_content()
        elif action == 'status':
            text, markup = await status_content()
        elif action == 'worker':
            text, markup = await worker_content()
        elif action in ('tools', 'group_menu', 'media', 'help'):
            text, markup = section_content(action)
        elif action == 'commands':
            text, markup = commands_content()
        elif action == 'images':
            text, markup = await image_content()
        elif action == 'search':
            text, markup = await search_content()
        elif action in ('image_legacy', 'image_cloudflare'):
            await owner_preferences.set_image_provider(db.settings, action.removeprefix('image_'))
            text, markup = await image_content()
        elif action in ('search_on', 'search_off'):
            await owner_preferences.set_search_images(db.settings, action == 'search_on')
            text, markup = await search_content()
        else:
            await callback.answer('Неизвестная кнопка.', show_alert=True)
            return
        await callback.answer()
        await edit(callback.message, text, markup)
    except Exception as exc:
        logger.warning('Не удалось выполнить действие пульта: %s', type(exc).__name__)
        try:
            await callback.answer('Не удалось выполнить действие. Открой пульт заново.', show_alert=True)
        except Exception as answer_error:
            logger.debug('Не удалось показать предупреждение: %s', type(answer_error).__name__)
