import asyncio
import logging
import os

from app_setup import (configure_dispatcher, create_scheduler, set_commands, start_healthcheck_server,
                       stop_scheduler)
from bot_instance import bot 
from personas import init_personas
from database import db
from config import ADMIN_ID
from health_monitor import monitor
from handlers.bender_clip import process_queued_video, video_queue
from handlers.response_choice import run_choice_cleanup
from background import wait_background

async def run_news_idle(queue):
    """Share the existing media queue; runtime settings can change without restart."""
    from news_prototype import owner_trial
    from news_prototype.news_worker_client import NewsWorkerClient
    if await owner_trial.runtime_enabled(db.db):
        client = NewsWorkerClient(os.getenv('BENDER_WORKER_URL', ''), os.getenv('BENDER_WORKER_KEY', ''))
        await owner_trial.dispatch_once(queue, db.db, client)
    elif os.getenv('NEWS_RENDER_QUEUE_ENABLED', '').strip() == '1':
        from news_prototype.news_queue import run_idle_once
        client = NewsWorkerClient(os.getenv('BENDER_WORKER_URL', ''), os.getenv('BENDER_WORKER_KEY', ''))
        await run_idle_once(queue, db.db.news_render_jobs, client)


async def main():
    logging.getLogger('apscheduler').setLevel(logging.WARNING)
    logging.basicConfig(level=logging.INFO)
    
    await db.setup()
    # Apply the owner-requested political auto-filter before jobs can start.
    from news_prototype.general_auto import migrate_politics_preference, migrate_sport_preference
    await migrate_politics_preference(db.db)
    await migrate_sport_preference(db.db)
    await init_personas()
    await set_commands(bot)
    try:
        from handlers.auth import prune_stale_groups
        stats = await asyncio.wait_for(prune_stale_groups(bot), timeout=20)
        if stats["removed"] or stats["updated"]:
            logging.info(
                "Очистка списка групп при старте: удалено %s, обновлено %s, активных %s",
                stats["removed"], stats["updated"], stats["kept"],
            )
    except Exception as exc:
        logging.warning("Не удалось почистить старые группы при старте: %s", type(exc).__name__)

    dp = configure_dispatcher()
    scheduler = create_scheduler()
    scheduler.start()

    port = int(os.environ.get("PORT", 7860))
    runner = await start_healthcheck_server(port)
    
    logging.info(f"--- Бот запущен на порту {port} ---")
    
    # Ordinary user media stays first; the idle hook checks persistent settings.
    queue_task = asyncio.create_task(video_queue.run(
        lambda queue, item: process_queued_video(queue, bot, item), idle_process=run_news_idle))
    cleanup_task = asyncio.create_task(run_choice_cleanup(bot))
    monitor_task = asyncio.create_task(monitor.run(db, bot, ADMIN_ID))
    try:
        # Не выбрасываем сообщения, пришедшие за время простоя: боту они будут
        # обработаны обычным порядком, а не молча удалены.
        await bot.delete_webhook(drop_pending_updates=False)
        monitor.polling_active = True
        await dp.start_polling(bot)
    finally:
        monitor.polling_active = False
        # Порядок важен: сначала перестаём принимать новую работу, затем
        # отменяем текущую и дожидаемся фоновых задач, и только потом гасим
        # HTTP-сервер.
        try:
            await stop_scheduler(scheduler)
        except TimeoutError:
            logging.warning('Планировщик не остановился за 5 с; выходим')
        queue_task.cancel()
        cleanup_task.cancel()
        monitor_task.cancel()
        await asyncio.gather(queue_task, cleanup_task, monitor_task, return_exceptions=True)
        try:
            await wait_background(timeout=10)
        except TimeoutError:
            logging.warning('Фоновые задачи не завершились за 10 с; выходим')
        await runner.cleanup()
        try:
            await db.close()
        except Exception as exc:
            logging.warning('Не удалось закрыть соединение с MongoDB: %s', type(exc).__name__)

if __name__ == "__main__":
    asyncio.run(main())
    
