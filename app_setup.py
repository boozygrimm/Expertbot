import asyncio
import logging
import os
import time

from aiohttp import web
from aiogram import Dispatcher, F, types
from aiogram.filters import Command
from aiogram.types import BotCommandScopeAllPrivateChats, BotCommandScopeAllGroupChats, BotCommandScopeChat
from datetime import timezone
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.schedulers.base import SchedulerNotRunningError

from bot_commands import ADMIN_PRIVATE_COMMAND_SPECS, GROUP_COMMAND_SPECS, USER_PRIVATE_COMMAND_SPECS, build_bot_commands
from bot_instance import bot
from config import ADMIN_ID, MSK, get_msk_now
from handlers import (
    reports, pole_chudes, ex_logic, music, web_search,
    admin_cron, admin_panel, bender_clip, response_choice, viselitsa, game_stats, anachronism, image_gen, auth, social_rp
)
from handlers import voice_rec
from handlers.admin_panel import FeatureAccessMiddleware
from handlers.auth import AuthMiddleware
from handlers.ex_logic import help_for
from handlers.logger import ChatLoggerMiddleware


async def set_commands(target_bot):
    user_private_commands = build_bot_commands(USER_PRIVATE_COMMAND_SPECS)
    admin_private_commands = build_bot_commands(ADMIN_PRIVATE_COMMAND_SPECS)
    group_commands = build_bot_commands(GROUP_COMMAND_SPECS)

    try:
        await target_bot.set_my_commands(user_private_commands, scope=BotCommandScopeAllPrivateChats())
        await target_bot.set_my_commands(admin_private_commands, scope=BotCommandScopeChat(chat_id=ADMIN_ID))
        await target_bot.set_my_commands(group_commands, scope=BotCommandScopeAllGroupChats())
    except Exception as e:
        logging.error(f"Ошибка установки меню: {e}")


async def check_cron_time():
    now = get_msk_now()
    try:
        await admin_cron.check_all_chats(bot, now)
    except Exception as e:
        logging.error(f"Ошибка в cron-задаче: {e}")


def configure_dispatcher() -> Dispatcher:
    dp = Dispatcher()

    dp.message.middleware(AuthMiddleware())
    dp.message.middleware(ChatLoggerMiddleware())
    dp.message.middleware(FeatureAccessMiddleware())
    dp.callback_query.middleware(FeatureAccessMiddleware())

    @dp.message(Command("help", "хелп", "хэлп", "справка", ignore_case=True))
    @dp.message(Command("start", ignore_case=True), F.chat.type != "private", F.text.regexp(r"(?i)^/start(?:@[a-z0-9_]+)?\s*$"))
    @dp.message(Command("экс", ignore_case=True), F.text.regexp(r"(?i)^/экс(?:@[a-z0-9_]+)?\s+помощь\s*$"))
    async def cmd_help(message: types.Message):
        await message.answer(help_for(message), parse_mode="Markdown")

    @dp.message(Command("support"))
    async def cmd_support(message: types.Message):
        await message.answer("👨‍💻 **Связь с владельцем:**\nПо всем вопросам пишите: @boozygrimm", parse_mode="Markdown")

    dp.include_router(admin_panel.router)
    dp.include_router(auth.router)
    dp.include_router(admin_cron.router)
    dp.include_router(pole_chudes.router)
    dp.include_router(reports.router)
    dp.include_router(music.router)
    dp.include_router(web_search.router)
    dp.include_router(viselitsa.router)
    dp.include_router(game_stats.router)
    dp.include_router(anachronism.router)
    dp.include_router(image_gen.router)
    # Owner media input must be handled before general video-note transcription.
    from handlers import owner_tools_panel
    dp.include_router(owner_tools_panel.router)
    dp.include_router(voice_rec.router)
    dp.include_router(social_rp.router)

    # Явный запрос кружка должен перехватываться до общего обработчика Экса.
    # Owner-only handlers are always registered; persistent settings gate their
    # actions so the owner can change modes without restarting the bot.
    from handlers import news_owner_trial, news_owner_drafts, news_owner_panel, owner_control_panel, owner_news_actions, owner_bulletin_panel, owner_legacy_news, owner_video_sender, owner_post_sender, general_news_panel, raid_public, user_menu, feedback, snowball_owner_panel
    dp.include_router(news_owner_trial.router)
    dp.include_router(news_owner_drafts.router)
    dp.include_router(news_owner_panel.router)
    dp.include_router(general_news_panel.router)
    dp.include_router(raid_public.router)
    dp.include_router(user_menu.router)
    dp.include_router(feedback.router)
    dp.include_router(owner_control_panel.router)
    dp.include_router(snowball_owner_panel.router)
    dp.include_router(owner_post_sender.router)
    dp.include_router(owner_video_sender.router)
    dp.include_router(owner_news_actions.router)
    dp.include_router(owner_bulletin_panel.router)
    dp.include_router(owner_legacy_news.router)
    if os.getenv("NEWS_INTAKE_ENABLED", "").strip() == "1":
        # Candidate intake only; no automatic rendering or publishing.
        from handlers import news_intake
        dp.include_router(news_intake.router)

    from snowball.settings import snowball_enabled
    if snowball_enabled():
        # «Снежки» (Этап D): тонкий Telegram-слой над SnowballService.
        # При SNOWBALL_ENABLED=0 роутер не регистрируется вообще.
        from handlers import snowball as snowball_handlers
        dp.include_router(snowball_handlers.router)

    dp.include_router(bender_clip.router)
    dp.include_router(response_choice.router)

    # всегда последний
    dp.include_router(ex_logic.router)
    return dp


async def poll_news_sources():
    try:
        from database import db
        from news_prototype.news_scheduler import poll
        await poll(db.db)
    except Exception as exc:
        logging.warning('Не удалось собрать новости: %s', type(exc).__name__)


async def prepare_news_scripts():
    try:
        from database import db
        from ai_providers import fire_gemini_key
        from models import GEMINI_CHAT_MODEL
        from news_prototype.news_scheduler import edit
        await edit(db.db, fire_gemini_key(), GEMINI_CHAT_MODEL)
    except Exception as exc:
        logging.warning('Не удалось обработать новости: %s', type(exc).__name__)


async def deliver_news_review():
    try:
        from database import db
        from news_prototype.news_scheduler import _locked
        from news_prototype.news_worker_client import NewsWorkerClient
        from news_prototype.review_delivery import run_once
        client = NewsWorkerClient(os.getenv('BENDER_WORKER_URL', ''), os.getenv('BENDER_WORKER_KEY', ''))
        async def deliver():
            await run_once(db.db.news_render_jobs, db.db.news_candidates, client, bot, ADMIN_ID)
        await _locked(db.db.news_locks, 'review', deliver)
    except Exception as exc:
        logging.warning('Не удалось передать новостной сюжет на просмотр: %s', type(exc).__name__)


async def collect_owner_daily_news(*, cycle=None):
    try:
        from database import db
        from news_prototype import owner_daily, news_scheduler
        if await owner_daily.enabled(db.db):
            async def work():
                if await owner_daily.enabled(db.db):
                    from functools import partial
                    from news_prototype import owner_discovery
                    await owner_daily.poll(db.db, fetch=partial(owner_discovery.collect, cycle=cycle))
            await news_scheduler._locked(db.db.news_owner_daily_locks, 'collector', work)
    except Exception as exc:
        logging.warning('Не удалось собрать новости владельца: %s', type(exc).__name__)


async def deliver_owner_daily_news():
    try:
        from database import db
        from ai_providers import fire_gemini_key
        from models import GEMINI_CHAT_MODEL
        from news_prototype import owner_daily, news_scheduler
        from handlers.news_owner_panel import daily_button
        if await owner_daily.enabled(db.db):
            async def work():
                if await owner_daily.enabled(db.db):
                    await owner_daily.send_due(db.db, bot, ADMIN_ID, fire_gemini_key(), GEMINI_CHAT_MODEL,
                                               check_enabled=True, reply_markup=daily_button())
            await news_scheduler._locked(db.db.news_owner_daily_locks, 'delivery', work)
    except Exception as exc:
        logging.warning('Не удалось подготовить ежедневную подборку: %s', type(exc).__name__)


async def collect_general_news():
    cycle = {}
    await collect_owner_daily_news(cycle=cycle)
    try:
        from database import db
        from news_prototype import general_collection
        await general_collection.collect(db.db, cycle=cycle)
    except Exception as exc:
        logging.warning('Не удалось собрать общие новости: %s', type(exc).__name__)


async def deliver_owner_news_trial():
    try:
        from database import db
        from news_prototype.owner_trial import runtime_enabled
        from news_prototype.news_scheduler import _locked
        from news_prototype.news_worker_client import NewsWorkerClient
        from news_prototype.review_delivery import run_once
        if not await runtime_enabled(db.db):
            return
        client = NewsWorkerClient(os.getenv('BENDER_WORKER_URL', ''), os.getenv('BENDER_WORKER_KEY', ''))
        async def deliver():
            if await runtime_enabled(db.db):
                await run_once(db.db.news_owner_trial_jobs, db.db.news_owner_trial_candidates, client, bot, ADMIN_ID)
        await _locked(db.db.news_locks, 'owner-trial-review', deliver)
    except Exception as exc:
        logging.warning('Не удалось передать пробный сюжет: %s', type(exc).__name__)


async def update_raid_leaderboard():
    """Keep all six RAID categories current even when nobody opens the top."""
    try:
        from database import db
        from raid_leaderboard_rivals import ensure_all_categories
        await ensure_all_categories(db)
    except Exception:
        logging.exception('Не удалось обновить общий рейтинг RAID')


async def update_raid_daily_leaderboard():
    """Keep the Daily Contract current without running gameplay on HTTP requests."""
    try:
        from database import db
        from raid_daily_rivals import ensure_daily_schedule
        await ensure_daily_schedule(db)
    except Exception:
        logging.exception('Не удалось обновить дневной рейтинг RAID')


async def purge_snowball_old_seasons():
    """Снежки: очистка сезонов старше текущего (1 мая 00:05 UTC + ленивая).

    Задача только запускает сервисную очистку (`SnowballService.purge_old_seasons`)
    и не работает, если модуль выключен (`SNOWBALL_ENABLED != 1`). Та же
    очистка выполняется лениво при первом обращении к игре в новом сезоне.
    """
    try:
        from snowball.settings import snowball_enabled
        if not snowball_enabled():
            return
        from database import db
        from snowball.settings import build_service
        result = await build_service(db).purge_old_seasons()
        logging.info('Снежки: очистка прошлых сезонов — %s', result)
    except Exception:
        logging.exception('Не удалось очистить прошлые сезоны «Снежков»')


async def cleanup_snowball_messages():
    """«Снежки»: автоочистка ответов бота в группах (раз в минуту).

    Удаляет запланированные документы `snowball_pending_deletes` по интервалу
    из настройки пульта (`snowball_auto_clean`, default 60 мин; 0 — выключить).
    Инертна без `SNOWBALL_ENABLED=1`, как и остальные задачи «Снежков».
    """
    try:
        from snowball.settings import snowball_enabled
        if not snowball_enabled():
            return
        from database import db
        from snowball.cleanup import run_due
        stats = await run_due(db, bot=bot)
        if stats.get('deleted') or stats.get('dropped') or stats.get('retry'):
            logging.info('Снежки: автоочистка — %s', stats)
    except Exception:
        logging.exception('Не удалось выполнить автоочистку «Снежков»')


async def stop_scheduler(scheduler: AsyncIOScheduler, timeout: float = 5.0) -> None:
    """Остановить планировщик по-настоящему, а не «поставить в очередь».

    `AsyncIOScheduler.shutdown()` — это `@run_in_event_loop`: он лишь кладёт
    остановку в `call_soon_threadsafe` и сразу возвращается. Один вызов в
    корутине ничего не гасит, поэтому уступаем цикл (обычный `sleep` заблокировал
    бы и саму остановку) и ждём, пока состояние действительно станет
    «остановлен» — иначе джобы успевают сработать поверх закрытия.
    """
    if not scheduler.running:
        return
    try:
        scheduler.shutdown(wait=False)
    except SchedulerNotRunningError:
        # Остановку уже поставили раньше — просто дожидаемся её.
        pass
    deadline = time.monotonic() + timeout
    while scheduler.running and time.monotonic() < deadline:
        await asyncio.sleep(0.01)
    if scheduler.running:
        raise TimeoutError('Планировщик не остановился за отведённое время')


def create_scheduler() -> AsyncIOScheduler:
    scheduler = AsyncIOScheduler()
    scheduler.add_job(check_cron_time, "cron", minute="*")
    scheduler.add_job(update_raid_leaderboard, 'interval', minutes=15, max_instances=1,
                      coalesce=True, next_run_time=get_msk_now())
    scheduler.add_job(update_raid_daily_leaderboard, 'interval', minutes=15, max_instances=1,
                      coalesce=True, next_run_time=get_msk_now())
    # Each stage is opt-in; no news publication or group forwarding is added.
    from news_prototype.paper_shadow import scheduled
    scheduler.add_job(scheduled, "interval", minutes=1, max_instances=1, coalesce=True)
    scheduler.add_job(deliver_owner_news_trial, 'interval', minutes=1, max_instances=1, coalesce=True)
    # Jobs stay registered so the owner can switch collection on without a restart.
    scheduler.add_job(collect_general_news, 'interval', minutes=30, max_instances=1,
                      coalesce=True, next_run_time=get_msk_now())
    scheduler.add_job(deliver_owner_daily_news, 'cron', minute='*', timezone=MSK, max_instances=1,
                      coalesce=True, next_run_time=get_msk_now())
    if os.getenv('NEWS_COLLECTION_ENABLED', '').strip() == '1':
        scheduler.add_job(poll_news_sources, 'interval', minutes=30, max_instances=1, coalesce=True)
    if os.getenv('NEWS_EDITOR_ENABLED', '').strip() == '1':
        scheduler.add_job(prepare_news_scripts, 'interval', minutes=5, max_instances=1, coalesce=True)
    if os.getenv('NEWS_REVIEW_ENABLED', '').strip() == '1':
        scheduler.add_job(deliver_news_review, 'interval', minutes=1, max_instances=1, coalesce=True)
    # «Снежки»: очистка сезонов старше текущего — 1 мая 00:05 UTC (решение
    # владельца 2026-12-16). Задача инертна без SNOWBALL_ENABLED=1.
    scheduler.add_job(purge_snowball_old_seasons, 'cron', month=5, day=1, hour=0, minute=5,
                      timezone=timezone.utc, max_instances=1, coalesce=True)
    # «Снежки»: автоочистка ответов бота в группах — раз в минуту проверяет
    # очередь `snowball_pending_deletes` (интервал — настройка пульта,
    # решение владельца 2026-12-16). Инертна без SNOWBALL_ENABLED=1.
    scheduler.add_job(cleanup_snowball_messages, 'interval', minutes=1,
                      max_instances=1, coalesce=True)
    return scheduler


async def handle_healthcheck(request):
    return web.Response(text="Бот онлайн. Меню настроено.", status=200)


async def handle_readiness(request):
    from health_monitor import monitor
    return web.Response(text='ready' if monitor.ready else 'not ready',
                        status=200 if monitor.ready else 503)


async def start_healthcheck_server(port: int) -> web.AppRunner:
    from bot_instance import bot
    from database import db
    from handlers.feedback import _notify_owner_new_feedback
    from raid_api import register_raid_routes
    from snowball_api import register_snowball_routes

    async def _resolve_bot_username() -> str | None:
        try:
            me = await bot.get_me()
            return getattr(me, 'username', None)
        except Exception:
            return None

    async def _notify_feedback(doc: dict, attachment: dict | None = None) -> None:
        await _notify_owner_new_feedback(bot, doc, attachment=attachment)

    app = web.Application(client_max_size=25 * 1024 * 1024)
    app.router.add_get("/", handle_healthcheck)
    app.router.add_get("/ready", handle_readiness)
    register_raid_routes(
        app,
        db,
        bot_username_resolver=_resolve_bot_username,
        feedback_notifier=_notify_feedback,
    )
    # «Снежки»: отдельные маршруты /api/snowball/*; при SNOWBALL_ENABLED=0
    # сервис не создаётся (маршруты отвечают 503 и ничего не читают).
    from news_prototype.paper_bridge import configuration, receiver
    credentials = configuration()
    if credentials:
        app.router.add_post('/paper-shadow', receiver(db.db.paper_shadow, *credentials, get_chat=bot.get_chat))
        from news_prototype.paper_dispatch import endpoint
        app.router.add_post("/paper-delivery", endpoint(db.db.paper_shadow, os.environ["BENDER_WORKER_KEY"]))
    register_snowball_routes(app, db)
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "0.0.0.0", port)
    await site.start()
    return runner
