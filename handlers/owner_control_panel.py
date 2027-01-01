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
from handlers.owner_nav import add_nav, HOME_CALLBACK, compact_menu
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
    from handlers.news_owner_panel import paper_summary
    from health_monitor import monitor
    from news_prototype import general_auto
    from snowball.settings import snowball_enabled
    from bender_queue import QUEUE_ID, QUEUE_LIMIT

    # Only saved state: opening the dashboard never wakes a worker or starts a poll.
    database = db.db
    summary, unread, prefs, general, rss, drafts, video, queue, groups, pending, profiles = await asyncio.gather(
        paper_summary(database), database.user_feedback.count_documents({'reviewed': {'$ne': True}}),
        owner_preferences.get(db.settings), general_auto.enabled(database), owner_daily.enabled(database),
        owner_trial.drafts_enabled(database), owner_trial.runtime_enabled(database),
        database.bender_video_queue.find_one({'_id': QUEUE_ID}, {'items.id': 1}),
        database.auth_chats.count_documents({'status': 'approved'}),
        database.auth_chats.count_documents({'status': {'$nin': ['approved', 'denied']}}),
        raid_player_stats.profile_count(database),
    )
    def lamp(value):
        return '🟢' if value else '⚪'

    def service(name):
        value = monitor.results.get(name) if monitor.fresh else None
        return {True: '🟢', False: '🔴', None: '◻️'}[value]

    provider = 'Cloudflare' if prefs['image_provider']=='cloudflare' else 'Pollinations'
    clips = len((queue or {}).get('items', []))
    text = ('🎛 Пульт владельца\n'
            f'{service("polling")} Бот   {service("telegram")} Telegram   {service("mongo")} База\n\n'
            f'🦈 Алкула пера · {summary}\n'
            f'{lamp(general)} Подборка   {lamp(rss)} Sensei и RSS\n'
            f'{lamp(drafts)} Сценарии   {lamp(video)} Видео\n\n'
            f'🎨 {provider}   {lamp(prefs["search_images"])} Фото в поиске\n'
            f'🎬 Кружки · {clips}/{QUEUE_LIMIT} в очереди\n'
            f'🎮 RAID · {profiles} проф.   {lamp(snowball_enabled())} Снежки\n'
            f'👥 Группы · {groups}   Заявки · {pending}\n'
            f'💬 Новые отзывы · {unread}')
    feedback = f'💬 Отзывы · {unread}' if unread else '💬 Отзывы'
    return text, compact_menu([
        [('📰 Новости', 'owner_panel:news'), ('✉️ Сообщение в чат', 'ovideo:open')],
        [('🎮 RAID', 'owner_panel:raid'), ('❄️ Снежки', 'snowball_owner:home')],
        [('👥 Группы', 'owner_panel:group_menu'), ('🎨 Медиа', 'owner_panel:media')],
        [(feedback, 'fb_owner:home'), ('📊 Статус', 'owner_panel:status')],
        [('❓ Справка', 'owner_panel:help')],
    ], 'owner_panel:home')


def section_content(section):
    """Navigation only; existing action callbacks and confirmations stay intact."""
    menus = {
        'group_menu': ('👥 Группы', [
            ('🔐 Доступ к группам', 'owner_panel:groups'),
            ('⏱ Расписания отчётов', 'owner_tools:reports'),
            ('🏅 Очки игрока', 'owner_tools:points'),
        ]),
        'media': ('🎨 Картинки и поиск\nНастройки для всех чатов', [
            ('🖌 Рисование', 'owner_panel:images'),
            ('🌐 Картинки в поиске', 'owner_panel:search'),
        ]),
        'help': ('❓ Справка', [
            ('📖 Справка по боту', 'owner_tools:help'),
            ('⌨️ Все команды', 'owner_panel:commands'),
        ]),
        'tools': ('🧰 Инструменты', [
            ('✉️ Сообщение в чат', 'ovideo:open'),
            ('👥 Группы', 'owner_panel:group_menu'),
        ]),
    }
    text, actions = menus[section]
    markup = compact_menu([[action] for action in actions], 'owner_panel:' + section, HOME_CALLBACK)
    if section == 'help':
        from handlers.ex_logic import OWNER_GUIDE
        text = OWNER_GUIDE
        markup.inline_keyboard.insert(-1, [types.InlineKeyboardButton(
            text='💬 Связь с владельцем', url='https://t.me/boozygrimm')])
    return text, markup


# One screen with every reserved text command, grouped the same way as the
# panels. Buttons stay the primary way; this is the printable map for them.
COMMAND_GROUPS = (
    ('Пульт и газета', [
        ('/panel', 'открыть пульт'),
        ('/help', 'справка'),
        ('/health_owner', 'последние проверки бота, Telegram и базы'),
        ('/story games ССЫЛКА', 'черновик без отправки, если подключена редакция'),
    ]),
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
    ('Видео: рендер и доставка', [
        ('/news_trial', 'поставить свой сценарий в очередь видео'),
        ('/news_trial_next', 'перейти к следующему сценарию'),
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
             'Управление доставкой: Новости → Расписание и пауза.', '']
    for title, entries in COMMAND_GROUPS:
        lines.append(f'— {title}')
        for command, purpose in entries:
            lines.append(f'{command} · {purpose}')
        lines.append('')
    lines.append('В группе /panel открывает настройки этой группы, а не личный пульт.')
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
    text = ('🖌 Рисование · все чаты\n'
            f'{"Cloudflare + резерв OVHcloud" if active == "cloudflare" else "Pollinations"}\n\n'
            'Проверка сервисов расходует квоту.')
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
    text = '🌐 Картинки в поиске · все чаты\n' + ('🟢 Включены' if active else '⚪ Выключены')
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
        'busy': 'редактор занят', 'off': 'отбор выключен'}
    image = 'Cloudflare + OVHcloud' if prefs['image_provider'] == 'cloudflare' else 'Pollinations'
    from health_monitor import monitor
    text = ('📊 Статус пульта\nПульт › Статус\n\n'
            + monitor.owner_text() + '\n\n'
            'Общая подборка\n'
            f'Автосбор · {"включён" if automatic else "выключен"}\n'
            f'Категории · {categories} из {len(general_editorial.LABELS)}\n'
            f'Источники · {len(sources)} активных\n'
            f'Сохранено видимых новостей · {collected}\n'
            f'Последний сбор · {_msk_time(poll.get("at"))}\n')
    if poll.get('at'):
        text += f'Ошибок источников при сборе · {len(poll.get("failed") or [])}\n'
    else:
        text += 'Источники сбором ещё не проверялись.\n'
    text += f'Попытки сегодня · {usage} из {general_auto.DAILY_ATTEMPTS} (пакетная подготовка)\n'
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


async def raid_menu(language=None):
    from handlers import raid_public as raid
    if language in ('ru', 'en'):
        await raid.set_user_raid_lang(ADMIN_ID, language)
    lang = await raid.get_user_raid_lang(ADMIN_ID) or 'ru'
    profiles = await raid_player_stats.profile_count(db.db)
    text = f'🎮 RAID · Магия стали\n\nОблачные профили · {profiles}'
    markup = compact_menu([
        [('🏆 Рейтинг', 'owner_panel:raid_top'), ('📊 Статистика', 'owner_panel:raid_stats')],
        [('📱 Скачать Android APK', raid.RAID_APK_DOWNLOAD_CB)],
        [(('✓ ' if lang==code else '') + label, 'owner_panel:raid_'+code)
         for code, label in raid.SUPPORTED_RAID_LANGS],
    ], 'owner_panel:raid', HOME_CALLBACK)
    markup.inline_keyboard.insert(0, [types.InlineKeyboardButton(
        text='⚔️ Играть', web_app=types.WebAppInfo(url=raid.raid_public_launch_url(lang=lang)))])
    return text, markup


async def raid_stats_content():
    """Private, read-only view of saved RAID profiles and completed results."""
    b = InlineKeyboardBuilder()
    add_nav(b, back='owner_panel:raid', back_label='‹ RAID', refresh='owner_panel:raid_stats')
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
            'Игровые ID, не онлайн. Без ботов и несинхронизированных забегов.\n'
            f'Обновлено: {measured}')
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
                            'commands', 'worker', 'status', 'raid_stats', 'raid', 'raid_top', 'raid_ru', 'raid_en'):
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
        if action in ('raid', 'raid_ru', 'raid_en'):
            await callback.answer()
            text, markup = await raid_menu(action.partition('_')[2])
            await edit(callback.message, text, markup)
            return
        if action == 'raid_top':
            from handlers import raid_public as raid
            await callback.answer()
            lang = await raid.get_user_raid_lang(ADMIN_ID) or 'ru'
            board = await raid.fetch_leaderboard_data(db, 1, limit=10, tg_id=ADMIN_ID)
            await callback.message.answer(raid.format_leaderboard_html(board, lang=lang), parse_mode='HTML',
                                          reply_markup=raid._leaderboard_keyboard(1, lang=lang))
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
        elif action == 'media':
            prefs = await owner_preferences.get(db.settings)
            provider = 'Cloudflare + OVHcloud' if prefs['image_provider']=='cloudflare' else 'Pollinations'
            search = '🟢 включены' if prefs['search_images'] else '⚪ выключены'
            text, markup = section_content(action)
            text += f'\n\n🖌 Рисование · {provider}\n🔎 Картинки в поиске · {search}'
        elif action in ('tools', 'group_menu', 'help'):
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
