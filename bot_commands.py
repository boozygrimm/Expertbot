from aiogram.types import BotCommand


USER_PRIVATE_COMMAND_SPECS = [
    ("help", "Справка по боту"),
    ("raid", "⚔️ Играть в RAID: Магия стали (бета)"),
    ("raid_top", "🏆 Общий топ игроков RAID"),
    ("support", "Связаться с владельцем"),
]

ADMIN_PRIVATE_COMMAND_SPECS = [
    ("help", "Справка"),
    ("raid", "⚔️ Играть в RAID: Магия стали (бета)"),
    ("raid_top", "🏆 Общий топ игроков RAID"),
    ("img", "Генерация ИИ"),
    ("cron", "⏱ Настройка отчетов"),
    ("chats", "🔐 Управление чатами"),
    ("support", "Связаться с владельцем"),
    ("panel", "Панель управления"),
    ("raid_test", "Рейд · тест Mini App"),
]

GROUP_COMMAND_SPECS = [
    ("help", "Справка"),
    ("raid", "⚔️ Играть в RAID: Магия стали (бета)"),
    ("raid_top", "🏆 Общий топ игроков RAID"),
    ("img", "Нарисовать картинку (2 беспл/день, далее 250 очков)"),
    ("gossip", "Сплетни чата"),
    ("song", "Найти музыку"),
    ("bender", "Ответ Бендера кружком (если включён)"),
    ("anachronism", "Игра Анахронизм"),
    ("vis", "Виселица"),
    ("pole", "Поле чудес"),
    ("topgame", "Топ игроков"),
    ("stop", "Остановить игру"),
    ("voice", "Настройка голосовых"),
    ("panel", "Панель модулей чата"),
]


def build_bot_commands(specs: list[tuple[str, str]]) -> list[BotCommand]:
    return [BotCommand(command=command, description=description) for command, description in specs]
