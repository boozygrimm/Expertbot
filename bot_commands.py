from aiogram.types import BotCommand


USER_PRIVATE_COMMAND_SPECS = [
    ("menu", "📱 Главное меню"),
    ("raid", "⚔️ Играть в RAID: Магия стали"),
    ("snowball", "❄️ Снежки: меню игры"),
    ("achievements", "🏅 Достижения Снежков"),
]

ADMIN_PRIVATE_COMMAND_SPECS = [
    ("panel", "🎛 Пульт владельца"),
    ("menu", "📱 Меню пользователя"),
    ("raid", "⚔️ Играть в RAID: Магия стали"),
    ("snowball", "❄️ Снежки: меню игры"),
    ("achievements", "🏅 Достижения Снежков"),
]

GROUP_COMMAND_SPECS = [
    ("menu", "📱 Меню чата"),
    ("raid", "⚔️ Играть в RAID: Магия стали"),
    ("raid_top", "🏆 Общий топ игроков RAID"),
    ("snowball", "❄️ Снежки"),
    ("help", "Справка"),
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
