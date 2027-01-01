"""Private owner news panel; the group /panel remains separate.

Browsing and selection never start Gemini editing or rendering. Preparing
selected stories requires a separate confirmation, and rendering remains a
separate review-and-approve step in the existing workflow.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
import logging
import secrets
from types import SimpleNamespace

from aiogram import F, Router, types
from aiogram.exceptions import TelegramBadRequest
from aiogram.fsm.context import FSMContext
from aiogram.filters import Command
from aiogram.utils.keyboard import InlineKeyboardBuilder

from config import ADMIN_ID
from database import db
from handlers.owner_nav import add_nav, section_title, compact_menu
from news_prototype import owner_daily, owner_discovery, owner_trial, editorial_scout

router = Router()
logger = logging.getLogger(__name__)
PAGE_SIZE = 4


def authorized(callback) -> bool:
    return bool(callback.from_user and callback.from_user.id == ADMIN_ID and callback.message
                and callback.message.chat.type == 'private' and callback.message.chat.id == ADMIN_ID)


def daily_button():
    builder = InlineKeyboardBuilder()
    builder.button(text='📰 Открыть панель новостей', callback_data='news_panel:new')
    return builder.as_markup()


def stock_lines(doc, now, detail=False):
    if not doc.get('trial') and not doc.get('batch'):
        return 'студия' if doc else 'Нет данных о доставке'
    items = doc.get('items', [])
    ready = sorted((i for i in items if i['state']=='ready' and i['expires']>now), key=lambda i:i['due'])
    def local(timestamp):
        return datetime.fromtimestamp(timestamp, timezone(timedelta(hours=7))).strftime('%H:%M')
    mode = 'На складе' if doc.get('batch') else 'Студия'
    lines = [f'{mode} · {len(ready)}/3']
    uncertain = any(i['state']=='unknown' for i in items)
    if uncertain:
        lines.append('🔴 Нужна сверка отправки')
    if doc.get('paused'):
        lines[0] = '⏸ Пауза · ' + str(len(ready)) + '/3'
    if not ready and doc.get('batch') and not doc.get('paused'):
        lines.append('🟠 Нет готовых статей')
    if ready:
        times = [local(i['due']) for i in ready]
        if doc.get('paused') or uncertain:
            if detail:
                lines.append('План до остановки · ' + ' · '.join(times) + ' НСК')
        else:
            earliest = max(ready[0]['due'], doc.get('next_slot', 0))
            if earliest >= ready[0]['expires']:
                lines.append('🟠 Первая статья не успеет выйти до истечения срока')
            elif earliest <= now:
                lines.append('🕒 Ожидает отправки')
            else:
                lines.append('Следующий пост · не раньше ' + local(earliest) + ' НСК')
            if detail:
                lines.append('План · ' + ' · '.join(times) + ' НСК')
    if detail:
        sent = [i for i in items if i['state']=='sent' and i.get('receipt')]
        if sent:
            last = max(sent, key=lambda i:i['at'])
            lines.append(f"✅ В канале · №{last['receipt']} в {local(last['at'])} НСК")
        expired = sum(i['state']=='expired' or i['state']=='ready' and i['expires']<=now for i in items)
        if expired:
            lines.append(f'🟠 Просрочено · {expired}')
    return '\n'.join(lines)


async def paper_summary(database):
    from news_prototype.paper_shadow import KEY
    doc = await database.paper_shadow.find_one({'_id':KEY}) or {}
    return stock_lines(doc, datetime.now(timezone.utc).timestamp())


async def panel_content():
    await owner_trial.migrate_panel_defaults(db.db)
    text = '📰 Новости · Алкула пера\n\n' + await paper_summary(db.db)
    return text, compact_menu([
        [('🗓 Расписание и пауза', 'news_panel:delivery')],
        [('🦈 Настроить газету', 'news_panel:paper')],
        [('📊 Отчёт редакции', 'news_panel:diagnostics')],
        [('🎬 Подборки и видео', 'news_panel:production')],
    ], 'news_panel:home', 'owner_panel:home')


async def production_content():
    from news_prototype import general_auto
    general = await general_auto.enabled(db.db)
    daily = await owner_daily.enabled(db.db)
    drafts = await owner_trial.drafts_enabled(db.db)
    def mark(enabled):
        return '🟢' if enabled else '⚪'
    text = ('🎬 Подборки и видео\n\n'
            'Отдельно от газеты. Индикаторы показывают автосбор и подготовку сценариев.')
    return text, compact_menu([
        [(mark(general) + ' Общая подборка', 'gnews:home')],
        [(mark(daily) + ' Новости из Sensei и RSS', 'news_panel:collection')],
        [(mark(drafts) + ' Сценарии для видео', 'news_panel:scripts')],
        [('🎞 Вестники и выпуски', 'news_panel:editions')],
        [('⚙ Видео и архив', 'news_panel:settings')],
    ], 'news_panel:production', 'news_panel:home')


async def collection_status():
    """Details for the separate Crypto Sensei/RSS collector, not the general feed."""
    now = datetime.now(timezone.utc)
    active = await owner_daily.enabled(db.db)
    state = await db.db.news_owner_daily_state.find_one({'_id': 'last_poll'}) or {}
    count = await db.db.news_owner_daily_items.count_documents({
        'published_at': {'$gte': (now - timedelta(hours=24)).isoformat(), '$lte': now.isoformat()}})
    lines = [section_title('📡', 'Crypto Sensei и RSS', 'Пульт', 'Новости'), '',
             f'Сбор · {"включён" if active else "выключен"} · каждые 30 минут',
             f'Собрано за сутки · {count}', 'Плановая подборка в личку · 03:00 МСК']
    at = state.get('at')
    if at:
        if at.tzinfo is None:
            at = at.replace(tzinfo=timezone.utc)
        lines.append('Последняя проверка · ' + at.astimezone(owner_daily.MSK).strftime('%d.%m %H:%M МСК'))
    elif active:
        lines.append('Первая проверка ещё не завершена.')
    if state.get('failed'):
        lines.append('Недоступны при проверке · ' + ', '.join(state['failed']))
    last = await db.db.news_owner_daily_deliveries.find_one({'owner_id': ADMIN_ID}, sort=[('day', -1)])
    if last:
        labels = {'preparing': 'готовится', 'ready': 'ожидает отправки', 'sending': 'отправка не подтверждена',
                  'uncertain': 'отправка не подтверждена', 'sent': 'доставлена'}
        lines.append(f'Последняя подборка ({last["day"]}) · {labels.get(last.get("stage"), "неизвестно")}')
    lines += ['', 'Здесь — кандидаты из Crypto Sensei и четырёх RSS. Общая подборка работает отдельно.']
    return '\n'.join(lines), active


async def section_content(section):
    """Group existing actions without starting a workflow on entry."""
    if section == 'collection':
        text, active = await collection_status()
        buttons = [
            ('📰 Собранные новости', 'news_panel:list'),
            ('🔎 Найти свежие новости сейчас', 'news_panel:discover'),
            ('⏸ Выключить сбор' if active else '▶️ Включить сбор', 'news_panel:off' if active else 'news_panel:on'),
        ]
    elif section == 'scripts':
        ready = await db.db.news_owner_drafts.count_documents({'owner_id':ADMIN_ID, 'stage':'draft_ready'})
        text = f'Пульт › Новости › Сценарии\n\nК проверке · {ready}'
        buttons = [
            ('📄 Черновики', 'news_panel:drafts'),
            ('🔗 Подготовить по ссылкам', 'owner_tools:prepare'),
            ('✍️ Свой сценарий', 'owner_tools:trial'),
        ]
    elif section == 'editions':
        text = (section_title('🎞', 'Вестники и выпуски', 'Пульт', 'Новости') + '\n\n'
                'Видеоновости, не сводка беседы /vest. Публикация — по подтверждению.')
        buttons = [
            ('📡 Вестник из Crypto Sensei и RSS', 'nb:daily'),
            ('🗂 Вестник из черновиков', 'nb:choose'),
            ('📋 Все вестники', 'nb:list'),
            ('📺 Собрать выпуск из сюжетов', 'newsact:choose'),
            ('🎬 Выпуски', 'news_panel:programs'),
        ]
    elif section == 'settings':
        video, drafts = await owner_trial.runtime_settings(db.db)
        active = video and drafts
        conflicts = owner_trial.active_legacy_modes()
        text = (section_title('⚙️', 'Видео и архив', 'Пульт', 'Новости', 'Подборки и видео')
                + ('\n\nСценарии · включены' if active else '\n\nСценарии · выключены')
                + ('\nВидео новостей · включено' if video else '\nВидео новостей · выключено'))
        buttons = []
        if conflicts:
            text += '\n\nРежим заблокирован. Активны этапы старого режима: ' + ', '.join(conflicts) + '.'
        else:
            text += '\n\nПереключатель меняет оба режима. Газета, сбор подборок и кружки Бендера работают отдельно.'
            buttons.append(('⏸ Выключить сценарии и видео' if active else '▶ Включить сценарии и видео',
                            'news_panel:modeoff' if active else 'news_panel:modeon'))
        buttons.extend([
            ('🎬 Статус видео', 'owner_tools:trial_status'),
            ('🗃 Архив и ручные новости', 'legacynews:home'),
        ])
    else:
        raise ValueError('Неизвестный раздел новостей')
    builder = InlineKeyboardBuilder()
    for label, callback in buttons:
        builder.button(text=label, callback_data=callback)
    builder.adjust(1)
    add_nav(builder, back='news_panel:production', back_label='‹ Подборки и видео', refresh='news_panel:' + section)
    return text, builder.as_markup()


async def render_diagnostics(message, download):
    from news_prototype import editorial_diagnostics, editorial_worker
    builder = InlineKeyboardBuilder()
    try:
        from news_prototype.paper_settings import KEY
        cached = await db.db.paper_shadow.find_one({'_id':KEY}) or {}
        brief = bool(cached.get('report'))
        report = cached['report'] if brief else await editorial_worker.panel_diagnostics()
        text = editorial_diagnostics.summary(report)
        if brief:
            stamp = datetime.fromtimestamp(cached['seen'], timezone(timedelta(hours=7)))
            text += f'\n\nКраткая сводка · получена {stamp:%d.%m %H:%M} НСК'
        else:
            text += '\n\nОтчёт напрямую из редакции'
    except Exception as exc:
        logger.warning('Отчёт редакции недоступен: %s', type(exc).__name__)
        text = '📊 Диагностика газеты\nНет доступного отчёта. Обнови экран позже.'
    else:
        if download:
            data = json.dumps(report, ensure_ascii=False, indent=2).encode()
            await message.answer_document(types.BufferedInputFile(data, filename='news-brief.json' if brief else 'news-diagnostics.json'))
            return
        builder.button(text='📎 Скачать сводку' if brief else '📎 Скачать отчёт', callback_data='news_panel:diagnostics:file')
    builder.adjust(1)
    add_nav(builder, back='news_panel:home', refresh='news_panel:diagnostics')
    await edit_panel(message, text, builder.as_markup())


PAPER_FIELDS = {
    **{key: (name, (0, 1)) for key, name in editorial_scout.OPTIONS.items()},
    'comments': ('💬 Комментариев', (0, 1, 3, 5)),
    'spacing': ('🕰 Интервал', (45, 50, 60, 75, 90, 120)),
    'jitter': ('🎲 Разброс', (0, 5, 10, 15, 20)),
    'start': ('🌤 Начало дня', (0, 300, 360, 420, 450, 480, 540)),
    'morning': ('☕ Утренняя отсечка', (420, 480, 540, 600, 660, 720)),
    'evening': ('🌙 Конец дня', (1080, 1140, 1200, 1230, 1260, 1320, 1380, 1440)),
    'images': ('🎨 Иллюстрации', ('auto', 'original', 'art', 'off')),
    'editor': ('🔎 Редактор', (0, 1)),
    'writer': ('✍️ Журналист', (1, 0)),
    'pack': ('📦 Размер пакета', (5, 10, 15)),
    'batches': ('🗂 Пакеты отбора', (2, 4, 6, 8, 12, 16)),
    'reviews': ('✍️ Материалы на разбор', (3, 5, 8, 10, 12, 15, 20)),
    'threshold': ('⭐ Порог', (6, 7, 8, 9)),
    'shelf': ('🗃 Срок хранения', (1, 2, 3, 5, 7)),
    'spread': ('🕊 Разнести редкие посты', (0, 1)),
}


def paper_label(field, value):
    if field in ('editor', 'writer'):
        return ('Lite → Preview', 'Preview → Lite')[value]
    if field == 'shelf':
        return f'{value} дн.'
    if field in editorial_scout.OPTIONS or field == 'spread':
        return 'Вкл' if value else 'Выкл'
    if field in ('start', 'morning', 'evening'):
        return f'{value//60:02}:{value%60:02}'
    if field == 'images':
        return {'auto': 'Оригинал или FLUX', 'original': 'Оригиналы', 'art': 'FLUX', 'off': 'Без фото'}[value]
    if field == 'jitter':
        return f'±{value} мин' if value else 'Точно'
    return f'{value} мин' if field == 'spacing' else str(value)


async def studio_preferences(field=None, value=None):
    from news_prototype.paper_settings import KEY, request_change
    collection = db.db.paper_shadow
    doc = await collection.find_one({'_id':KEY})
    if not doc:
        return None, ''
    pending = await request_change(collection, doc, field, value) if field else doc.get('change')
    seen = datetime.fromtimestamp(doc['seen'], timezone(timedelta(hours=7))).strftime('%d.%m %H:%M')
    note = f'\nСтудия · {seen} НСК'
    if pending:
        key = pending['field']
        name = 'Характер' if key=='tone' else PAPER_FIELDS.get(key, (key,))[0]
        note += f"\n⏳ {name} → {paper_label(key,pending['value'])}. Другие правки не приняты. Обновите после связи."
    return doc['values'], note


async def render_paper(message, args):
    from news_prototype.editorial_worker import panel_paper
    from news_prototype.editorial_channel import validated
    browse = args == ['scout']
    field = args[0] if args and not browse else None
    if len(args) > 2 or (not browse and args and field not in PAPER_FIELDS):
        return
    if len(args) == 2 and args[1] not in map(str, PAPER_FIELDS[field][1]):
        return
    builder = InlineKeyboardBuilder()
    text = section_title('🦈', 'Алкула пера', 'Пульт', 'Новости')
    try:
        cfg, note = await studio_preferences(*(args if len(args)==2 else []))
        if cfg is None:
            cfg = await panel_paper(*args) if len(args)==2 else await panel_paper()
        else:
            cfg = {k:v for k,v in cfg.items() if k!='tone'}
    except Exception as exc:
        logger.warning('Настройки редакции: %s', type(exc).__name__)
        text += '\n\nНастройки редакции недоступны. Расписание и пауза работают отдельно.'
    else:
        def label(key):
            return paper_label(key, cfg[key])
        spread = min(cfg['jitter'], cfg['spacing']//3)
        text += (f"\n\n🗓 День редакции · Новосибирск\n{label('start')} → {label('evening')}   ·   Утро {label('morning')}"
                 f"\nБазовые паузы: {max(30,cfg['spacing']-spread)}–{cfg['spacing']+spread} мин"
                 f"\n\n🎨 {label('images')}\nОтбор: до {cfg['batches']*cfg['pack']} новостей · Разбор: до {cfg['reviews']}"
                 '\n\nДля следующих выпусков. Подтверждённая очередь не изменится.')
        if browse or field in editorial_scout.DEFAULTS:
            text = section_title('📡', 'Разведка', 'Новости', 'Газета')
            text += (f"\n\nАктивных сообществ Reddit: {sum(cfg[k] for k in editorial_scout.COMMUNITIES)}"
                     f"\nКомментариев на материал: {cfg['comments']}"
                     "\n\nИзменения действуют со следующего сбора. Обсуждения не заменяют источники.")
        text += note
        if field:
            text += '\n\n' + PAPER_FIELDS[field][0] + ' · ' + label(field)
            for value in PAPER_FIELDS[field][1]:
                try:
                    validated(cfg | {field: value})
                except ValueError:
                    continue
                builder.button(text=('✓ ' if cfg[field] == value else '') + paper_label(field, value),
                               callback_data=f'news_panel:paper:{field}:{value}')
            builder.adjust(2 if field == 'images' else 3)
        elif browse:
            for key in editorial_scout.DEFAULTS:
                name = PAPER_FIELDS[key][0]
                mark = ('✓ ' if cfg[key] else '○ ') if key != 'comments' else ''
                builder.button(text=mark + name, callback_data='news_panel:paper:' + key)
            builder.adjust(2, 1, 1, 2, 2, 2, 1)
        else:
            for key, (name, _) in PAPER_FIELDS.items():
                if key in editorial_scout.DEFAULTS:
                    continue
                builder.button(text=f'{name} · {label(key)}', callback_data='news_panel:paper:' + key)
            builder.button(text='🕒 Расписание и пауза', callback_data='news_panel:delivery')
            import os
            if os.getenv('NEWS_EDITORIAL_URL') and os.getenv('NEWS_STORY_KEY'):
                builder.button(text='✍️ Новость по ссылке', callback_data='news_panel:story')
            builder.button(text='🌶 Характер автора', callback_data='news_panel:tone')
            builder.button(text='📊 Диагностика', callback_data='news_panel:diagnostics')
            builder.button(text='📡 Разведка · источники и обсуждения', callback_data='news_panel:paper:scout')
            builder.adjust(2, 2, 1, 1, 1, 1, 2, 1, 2, 1)
    back = 'news_panel:paper' if field or browse else 'news_panel:home'
    if field in editorial_scout.DEFAULTS:
        back += ':scout'
    add_nav(builder, back=back, refresh='news_panel:paper:scout' if browse else 'news_panel:paper')
    await edit_panel(message, text, builder.as_markup())


async def render_tone(message, level):
    from news_prototype.editorial_preview import TONES
    from news_prototype.editorial_worker import panel_tone
    try:
        values, note = await studio_preferences('tone' if level else None, level)
        current = values['tone'] if values else await panel_tone(level)
    except Exception as exc:
        logger.warning('Настройка газеты недоступна: %s', type(exc).__name__)
        current = None
    status = ('Выбрано: ' + TONES[current][0] + note if current else
              'Нет связи с редакцией. Обнови экран, чтобы проверить настройку.')
    text = ('Пульт › Новости › Алкула пера › 🌶 Характер автора\n' + status +
            '\n\nВ Mindustry исправили поджог зданий лечебным лазером. Как об этом написать?'
            '\n\n1 · Ирония — В Mindustry починили здравоохранение. Нет здания — нет и повреждений.'
            '\n\n2 · Ехидство — Лечебный лазер больше не поджигает здания. А ведь как удобно было: один луч — и пациенту уже ничего не нужно.'
            '\n\n3 · Сатира — У медицины отобрали огнемёт. Теперь, чтобы выписать здание, придётся его вылечить.'
            '\n\nДля следующих заметок. Проверка фактов и видеосценарии не меняются.')
    builder = InlineKeyboardBuilder()
    if current:
        for key, (label, _) in TONES.items():
            builder.button(text=('✓ ' if key == current else '') + key + ' · ' + label,
                           callback_data='news_panel:tone:' + key)
    builder.adjust(1)
    add_nav(builder, back='news_panel:paper', refresh='news_panel:tone')
    await edit_panel(message, text, builder.as_markup())


async def render_section(message, section):
    text, markup = await section_content(section)
    await edit_panel(message, text, markup)


async def open_owner_panel(message):
    try:
        text, markup = await panel_content()
        await message.answer(text, reply_markup=markup, parse_mode=None)
    except Exception as exc:
        logger.warning('Не удалось открыть панель новостей: %s', type(exc).__name__)
        await message.answer('Не удалось открыть панель. Попробуй позже.', parse_mode=None)


async def edit_panel(message, text, markup):
    try:
        await message.edit_text(text, reply_markup=markup, parse_mode=None, disable_web_page_preview=True)
    except TelegramBadRequest as exc:
        if 'message is not modified' not in str(exc).lower():
            raise


async def delivery_panel(message, args):
    from news_prototype.paper_bridge import configuration
    from news_prototype.paper_shadow import KEY, control
    collection = db.db.paper_shadow
    available = bool(configuration())
    if args and args[0] == 'stock':
        return await stock_panel(message, collection, args[1:])
    if len(args)==1 and args[0] in ('stop','resume'):
        await control(collection, args[0])
    doc = await collection.find_one({'_id':KEY}) or {}
    summary = stock_lines(doc, datetime.now(timezone.utc).timestamp(), detail=True)
    text = '📦 Доставка · ' + summary
    if doc and not doc.get('batch'):
        text += '\n\nПубликует студия.'
    rows = []
    if doc.get('batch'):
        from news_prototype.paper_settings import KEY as settings_key
        settings = await collection.find_one({'_id':settings_key}) or {}
        seen = settings.get('seen')
        if seen:
            age = max(0, int((datetime.now(timezone.utc).timestamp()-seen)//60))
            summary += f'\nПоследняя связь с редакцией · {age} мин назад'
            if age >= 10:
                summary += '\n🟠 Пополнение не подтверждено'
        else:
            summary += '\nСвязь с редакцией ещё не подтверждена'
        paused = doc.get('paused')
        if settings.get('values'):
            cfg = settings['values']
            summary += f"\nДля новых статей · {cfg['spacing']} мин, разброс до ±{min(cfg['jitter'],cfg['spacing']//3)} мин"
        text = '📦 Доставка · ' + summary + '\n\nОтправитель · Эксперт'
        if any(item['state']=='unknown' for item in doc.get('items', [])):
            text += '\nДо сверки с каналом отправки заблокированы. Снятие паузы не заменяет сверку.'
        rows.append([('📦 Склад', 'news_panel:delivery:stock')])
        rows.append([('▶ Возобновить' if paused else '⏸ Приостановить',
                      'news_panel:delivery:' + ('resume' if paused else 'stop'))])
    rows.append([('🕰 Настроить интервалы и часы', 'news_panel:paper')])
    if not available:
        text += '\n🟠 Не настроена связь со складом.'
    await edit_panel(message, text, compact_menu(rows, 'news_panel:delivery', 'news_panel:home'))


async def render_home(message):
    text, markup = await panel_content()
    await edit_panel(message, text, markup)


async def new_session(owner_id: int, message_id: int, *, items=None):
    now = datetime.now(timezone.utc)
    if items is None:
        items = await owner_daily.recent_items(db.db, now)
    token = secrets.token_hex(8)
    session = {'_id': token, 'owner_id': owner_id, 'message_id': message_id,
               'created_at': now, 'items': items, 'selected': [], 'stage': 'open', 'translations': {}}
    await db.db.news_owner_panel_sessions.delete_many({'created_at': {'$lt': now - timedelta(days=2)}})
    await db.db.news_owner_panel_sessions.insert_one(session)
    return session


async def get_session(callback, token):
    if not authorized(callback) or len(token) != 16 or any(c not in '0123456789abcdef' for c in token):
        return None
    return await db.db.news_owner_panel_sessions.find_one({'_id': token, 'owner_id': callback.from_user.id})


async def page_content(session, page):
    items = session['items']
    pages = max(1, (len(items) + PAGE_SIZE - 1) // PAGE_SIZE)
    page = max(0, min(page, pages - 1))
    start = page * PAGE_SIZE
    visible = items[start:start + PAGE_SIZE]
    cached = session.get('translations', {}).get(str(page))
    if cached is None and visible:
        # Only one small translation request per page in a panel session.
        from ai_providers import fire_gemini_key
        from models import GEMINI_CHAT_MODEL
        cached = await owner_discovery.translate_titles(visible, fire_gemini_key(), GEMINI_CHAT_MODEL)
        if not cached or len(cached) != len(visible):
            cached = [item['title'] for item in visible]
        await db.db.news_owner_panel_sessions.update_one({'_id': session['_id']},
                                                          {'$set': {f'translations.{page}': cached}})
    selected = session.get('selected', [])
    lines = [f'📚 Новости за сутки · {len(items)} · страница {page + 1}/{pages}',
             'Выбери 2–4 новости нажатием на номера. Перевод страницы может расходовать квоту Gemini.', '']
    for offset, item in enumerate(visible):
        index = start + offset + 1
        title = ' '.join(cached[offset].split())[:150]
        mark = '✅' if index in selected else '▫️'
        lines.append(f'{mark} {index}. {title}\n{item["source"]} · {item["published_at"][:16].replace("T", " ")} UTC\n')
    if not visible:
        lines.append('Пока нет новостей за последние сутки.')
    lines.append(f'Выбрано: {len(selected)} из 4. Без подтверждения сценарии не создаются.')
    builder = InlineKeyboardBuilder()
    for offset in range(len(visible)):
        index = start + offset + 1
        builder.button(text=f'{"✅" if index in selected else "▫️"} {index}',
                       callback_data=f'news_panel:sel:{session["_id"]}:{index}')
    if visible:
        builder.adjust(len(visible))
        links = InlineKeyboardBuilder()
        for offset, item in enumerate(visible):
            links.button(text=f'🔗 Источник {start + offset + 1}', url=item['url'])
        links.adjust(2)
        builder.attach(links)
    nav = InlineKeyboardBuilder()
    if page > 0:
        nav.button(text='⬅️ Назад', callback_data=f'news_panel:page:{session["_id"]}:{page - 1}')
    if page + 1 < pages:
        nav.button(text='Дальше ➡️', callback_data=f'news_panel:page:{session["_id"]}:{page + 1}')
    if page > 0 or page + 1 < pages:
        nav.adjust(2)
        builder.attach(nav)
    actions = InlineKeyboardBuilder()
    if len(selected) >= 2:
        actions.button(text='📝 Подготовить выбранные', callback_data=f'news_panel:prepare:{session["_id"]}')
    actions.adjust(1)
    actions.row(types.InlineKeyboardButton(text='‹ Новости', callback_data='news_panel:collection'),
                types.InlineKeyboardButton(text='Закрыть', callback_data='owner_panel:close'))
    builder.attach(actions)
    return '\n'.join(lines), builder.as_markup()


async def render_page(message, session, page):
    text, markup = await page_content(session, page)
    await edit_panel(message, text, markup)


@router.callback_query(F.data.startswith('news_panel:'))
async def news_panel_action(callback: types.CallbackQuery, state: FSMContext = None):
    if not authorized(callback):
        await callback.answer('Панель доступна только владельцу в личке.', show_alert=True)
        return
    parts = (callback.data or '').split(':')
    action = parts[1] if len(parts) > 1 else ''
    if state and action in ('home', 'new', 'close', 'list', 'drafts', 'programs', 'discover', 'collection', 'scripts', 'editions', 'settings'):
        await state.clear()
    try:
        if action == 'production':
            await callback.answer()
            if state:
                await state.clear()
            await edit_panel(callback.message, *await production_content())
            return
        if action == 'delivery':
            await callback.answer()
            if state:
                await state.clear()
            await delivery_panel(callback.message, parts[2:])
            return
        if action == 'diagnostics':
            await callback.answer()
            if state:
                await state.clear()
            if parts[2:] in ([], ['file']):
                await render_diagnostics(callback.message, len(parts) == 3)
            return
        if action == 'paperqueue':
            from news_prototype.editorial_bridge import panel_queue
            await callback.answer()
            try:
                text = await panel_queue()
            except Exception:
                text = 'Не удалось прочитать очередь. Проверьте соединение с редакцией.'
            await callback.message.answer(text, parse_mode=None)
            return
        if action == 'story':
            await callback.answer()
            await callback.message.answer('Пришлите в личку /story games https://…\n'
                'Рубрики: games — игры, science — наука, technology — технологии, github — проекты, ai — ИИ.\n'
                'Только публичная ссылка. Получите черновик, без публикации.')
            return
        if action == 'paper':
            await callback.answer()
            if state:
                await state.clear()
            await render_paper(callback.message, parts[2:])
            return
        if action == 'tone':
            await callback.answer()
            if state:
                await state.clear()
            if len(parts) in (2, 3):
                await render_tone(callback.message, parts[2] if len(parts) == 3 else None)
            return
        if action == 'new':
            await callback.answer()
            await open_owner_panel(callback.message)
            return
        if action == 'close':
            await callback.answer()
            await callback.message.delete()
            return
        if action == 'home':
            await callback.answer()
            await render_home(callback.message)
            return
        if action in ('collection', 'scripts', 'editions', 'settings'):
            await callback.answer()
            await render_section(callback.message, action)
            return
        if action in ('on', 'off'):
            await owner_daily.set_enabled(db.db, action == 'on')
            await callback.answer('Сбор включён' if action == 'on' else 'Сбор выключен')
            await render_section(callback.message, 'collection')
            if action == 'on':
                from app_setup import collect_owner_daily_news
                await collect_owner_daily_news()
                await render_section(callback.message, 'collection')
            return
        if action in ('modeon', 'modeoff'):
            if owner_trial.conflicting_news_mode():
                await callback.answer('Другой новостной режим включён. Нужна проверка настроек.', show_alert=True)
                return
            await owner_trial.set_owner_mode(db.db, action == 'modeon')
            await callback.answer('Сценарии и видео включены' if action == 'modeon' else 'Сценарии и видео выключены')
            await render_section(callback.message, 'settings')
            return
        if action == 'discover':
            if not await owner_trial.drafts_enabled(db.db):
                return await callback.answer('Включи подготовку сценариев в панели новостей.', show_alert=True)
            await callback.answer('Проверяю источники')
            await edit_panel(callback.message, 'Проверяю источники. Сценарии и видео не создаются.', None)
            items, failed = await owner_discovery.collect()
            if failed:
                await callback.message.answer('Не удалось проверить: ' + ', '.join(failed) + '.', parse_mode=None)
            session = await new_session(callback.from_user.id, callback.message.message_id, items=items)
            await render_page(callback.message, session, 0)
            return
        if action == 'list':
            await callback.answer('Открываю новости')
            session = await new_session(callback.from_user.id, callback.message.message_id)
            await render_page(callback.message, session, 0)
            return
        if action in ('drafts', 'programs'):
            collection = db.db.news_owner_drafts if action == 'drafts' else db.db.news_owner_programs
            id_field = 'draft_id' if action == 'drafts' else 'program_id'
            if len(parts) > 3 or (len(parts) == 3 and (not parts[2].isdigit() or len(parts[2]) > 5)):
                raise ValueError('Неверная страница')
            page = int(parts[2]) if len(parts) == 3 else 0
            entries = await collection.find({'owner_id': callback.from_user.id}).sort(
                [('created_at', -1), ('_id', -1)]).skip(page * 5).limit(6).to_list(length=6)
            has_next = len(entries) > 5
            entries = entries[:5]
            label = 'Черновики' if action == 'drafts' else 'Выпуски'
            builder = InlineKeyboardBuilder()
            stage_labels = {'draft_ready': 'готов к проверке', 'ready_for_review': 'готов к проверке',
                            'queued': 'в очереди', 'editing': 'готовится', 'fetching': 'читаю источник',
                            'editor_failed': 'ошибка подготовки', 'needs_source': 'нужен текст',
                            'approving': 'подтверждается', 'approval_uncertain': 'не подтверждено'}
            for entry in entries:
                number = entry[id_field]
                state = stage_labels.get(entry.get('stage'), entry.get('stage', 'неизвестно'))
                builder.button(text=f'№{number} · {state}', callback_data=f'news_panel:view_{action}:{number}')
            if page:
                builder.button(text='⬅️ Назад', callback_data=f'news_panel:{action}:{page - 1}')
            if has_next:
                builder.button(text='Дальше ➡️', callback_data=f'news_panel:{action}:{page + 1}')
            builder.adjust(1)
            back = 'news_panel:scripts' if action == 'drafts' else 'news_panel:editions'
            add_nav(builder, back=back, refresh=f'news_panel:{action}:{page}')
            await callback.answer()
            await edit_panel(callback.message, (f'{label}: страница {page + 1}.' if entries
                                                else f'{label}: на этой странице пусто.') +
                             '\nОткрой нужный номер, чтобы увидеть сценарий и кнопки действий.',
                             builder.as_markup())
            return
        if action in ('view_drafts', 'view_programs'):
            if len(parts) != 3 or not parts[2].isdigit() or len(parts[2]) > 15 or int(parts[2]) <= 0:
                raise ValueError('Неверный номер')
            from handlers import news_owner_drafts
            owner_message = SimpleNamespace(from_user=callback.from_user, chat=callback.message.chat, message_id=callback.message.message_id,
                                            answer=callback.message.answer, answer_photo=callback.message.answer_photo)
            await callback.answer('Открываю')
            if action == 'view_drafts':
                from news_prototype import owner_drafts
                item = await owner_drafts.get(db.db, callback.from_user.id, int(parts[2]))
                await news_owner_drafts.show(owner_message, int(parts[2]), item=item, panel_mode=True)
            else:
                from news_prototype import owner_program
                item = await owner_program.get(db.db, callback.from_user.id, int(parts[2]))
                await news_owner_drafts.show_program(owner_message, int(parts[2]), program=item, panel_mode=True)
            return
        if len(parts) < 3:
            raise ValueError('Неверная кнопка')
        session = await get_session(callback, parts[2])
        if not session:
            await callback.answer('Подборка устарела. Открой новости заново в панели.', show_alert=True)
            return
        if action in ('page', 'sel'):
            if session.get('stage') != 'open' or callback.message.message_id != session['message_id']:
                await callback.answer('Открой новости заново в панели.', show_alert=True)
                return
            if len(parts) != 4 or not parts[3].isdigit():
                raise ValueError('Неверный номер')
            value = int(parts[3])
            if action == 'page':
                if value >= max(1, (len(session['items']) + PAGE_SIZE - 1) // PAGE_SIZE):
                    raise ValueError('Неверная страница')
                await callback.answer()
                await render_page(callback.message, session, value)
                return
            if not 1 <= value <= len(session['items']):
                raise ValueError('Неверная новость')
            selected = list(session.get('selected', []))
            if value in selected:
                changed = [index for index in selected if index != value]
            elif len(selected) < 4:
                changed = selected + [value]
            else:
                await callback.answer('Можно выбрать не больше четырёх новостей.', show_alert=True)
                return
            result = await db.db.news_owner_panel_sessions.update_one(
                {'_id': session['_id'], 'stage': 'open', 'selected': selected}, {'$set': {'selected': changed}})
            await callback.answer()
            if not result.modified_count:
                session = await get_session(callback, session['_id'])
            else:
                session['selected'] = changed
            await render_page(callback.message, session, (value - 1) // PAGE_SIZE)
            return
        if action == 'prepare':
            from handlers import news_owner_drafts
            if not await owner_trial.drafts_enabled(db.db):
                await callback.answer('Подготовка сценариев сейчас выключена; сбор новостей работает отдельно.', show_alert=True)
                return
            selected = session.get('selected', [])
            urls = owner_discovery.choose({'items': session['items']}, selected)
            if callback.message.message_id != session['message_id']:
                raise ValueError('Неверная подборка')
            result = await db.db.news_owner_panel_sessions.update_one(
                {'_id': session['_id'], 'stage': 'open', 'selected': selected}, {'$set': {'stage': 'confirming'}})
            if not result.modified_count:
                await callback.answer('Эта подборка уже обрабатывается.', show_alert=True)
                return
            await callback.answer()
            builder = InlineKeyboardBuilder()
            builder.button(text='✅ Да, подготовить сценарии', callback_data=f'news_panel:confirm:{session["_id"]}')
            builder.button(text='❌ Отмена', callback_data=f'news_panel:cancel:{session["_id"]}')
            builder.adjust(1)
            msg = await callback.message.answer(f'Подготовить {len(urls)} сценария? Используется квота Gemini. '
                'Рендер и публикация не запускаются — сначала проверишь сценарии.',
                reply_markup=builder.as_markup(), parse_mode=None)
            await db.db.news_owner_panel_sessions.update_one({'_id': session['_id'], 'stage': 'confirming'},
                                                             {'$set': {'confirmation_id': msg.message_id}})
            return
        if action in ('confirm', 'cancel'):
            if session.get('stage') != 'confirming' or callback.message.message_id != session.get('confirmation_id'):
                await callback.answer('Подтверждение устарело.', show_alert=True)
                return
            if action == 'cancel':
                result = await db.db.news_owner_panel_sessions.update_one(
                    {'_id': session['_id'], 'stage': 'confirming', 'confirmation_id': callback.message.message_id},
                    {'$set': {'stage': 'cancelled'}})
                await callback.answer()
                if result.modified_count:
                    await edit_panel(callback.message, 'Подготовка отменена. Для нового выбора открой /panel.', None)
                return
            from handlers import news_owner_drafts
            if not await owner_trial.drafts_enabled(db.db):
                await callback.answer('Подготовка сценариев выключена.', show_alert=True)
                return
            urls = owner_discovery.choose({'items': session['items']}, session['selected'])
            result = await db.db.news_owner_panel_sessions.update_one(
                {'_id': session['_id'], 'stage': 'confirming', 'confirmation_id': callback.message.message_id},
                {'$set': {'stage': 'preparing'}})
            if not result.modified_count:
                await callback.answer('Эта подборка уже обрабатывается.', show_alert=True)
                return
            await callback.answer('Готовлю сценарии')
            await edit_panel(callback.message, 'Готовлю сценарии. Рендер ещё не запущен.', None)
            from handlers.owner_tools_panel import proxy
            owner_message = proxy(callback.message, callback.from_user)
            await news_owner_drafts.prepare_urls(owner_message, urls)
            await db.db.news_owner_panel_sessions.update_one({'_id': session['_id'], 'stage': 'preparing'},
                                                             {'$set': {'stage': 'prepared'}})
            return
        raise ValueError('Неизвестное действие')
    except Exception as exc:
        logger.warning('Не удалось выполнить действие панели новостей: %s', type(exc).__name__)
        try:
            await callback.answer('Не удалось выполнить действие. Открой панель заново.', show_alert=True)
        except Exception as answer_error:
            logger.debug('Не удалось показать предупреждение: %s', type(answer_error).__name__)


@router.message(Command('story'), F.chat.type == 'private', F.from_user.id == ADMIN_ID)
async def owner_story(message: types.Message):
    from news_prototype.editorial_bridge import panel_story
    from news_prototype.editorial_preview import SECTIONS
    if message.chat.id != ADMIN_ID or not message.from_user or message.from_user.id != ADMIN_ID:
        return
    fields = (message.text or '').split()
    if len(fields) != 3 or fields[1] not in SECTIONS or not fields[2].startswith('https://'):
        await message.answer('Пример: /story games https://… · science, technology, github, ai или games')
        return
    await message.answer('Читаю источник. В канал ничего не отправляю.')
    try:
        story = await panel_story(*fields[1:])
    except Exception:
        await message.answer('Черновик не получен. Проверьте ссылку и подключение редакции или повторите позже.')
        return
    for i in range(0, len(story), 2000):
        await message.answer(story[i:i+2000], parse_mode=None, disable_web_page_preview=True)


async def stock_panel(message, collection, args):
    from news_prototype.paper_dispatch import withdraw
    from news_prototype.paper_shadow import KEY
    base = 'news_panel:delivery:stock'
    now = int(datetime.now(timezone.utc).timestamp())
    notice = ''
    target = None
    if len(args) == 3 and args[0] in ('ask', 'drop') and all(v.isdecimal() for v in args[1:]):
        target = (-int(args[1]), int(args[2]))
        if args[0] == 'drop':
            ok = await withdraw(collection, *target, now)
            notice = f'Снято с публикации: №{target[1]}.' if ok else 'Не снято: запись уже изменилась.'
            target = None
    doc = await collection.find_one({'_id': KEY}) or {}
    ready = sorted((i for i in doc.get('items', []) if doc.get('batch') and i['state'] == 'ready'
                    and i['channel'] == doc.get('storage')), key=lambda i: i['due'])
    lines = ['📦 Склад' + (' · ⏸ Пауза' if doc.get('paused') else '')]
    buttons = InlineKeyboardBuilder()
    for item in ready:
        channel, mid = item['channel'], item['message']
        if target and target != (channel, mid):
            continue
        due = datetime.fromtimestamp(item['due'], timezone(timedelta(hours=7)))
        when = 'срок истёк' if item['expires'] <= now else due.strftime('%H:%M НСК')
        lines.append(f'№{mid} · {when}')
        row = []
        if str(channel).startswith('-100'):
            row.append(types.InlineKeyboardButton(text=f'Открыть №{mid}', url=f'https://t.me/c/{str(channel)[4:]}/{mid}'))
        action = 'drop' if target else 'ask'
        row.append(types.InlineKeyboardButton(text=f'Снять №{mid}' if not target else 'Да, снять',
                   callback_data=f'{base}:{action}:{-channel}:{mid}'))
        buttons.row(*row)
    if target:
        lines.append('Снять с публикации? Сообщение останется на складе.' if len(lines)>1 else 'Запись уже изменилась.')
    elif not ready:
        lines.append('Нет материалов в очереди.')
    if notice:
        lines.append(notice)
    buttons.row(types.InlineKeyboardButton(text='Отмена' if target else '‹ К доставке',
                callback_data=base if target else 'news_panel:delivery'))
    await edit_panel(message, '\n'.join(lines), buttons.as_markup())
