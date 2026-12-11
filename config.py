import os
import datetime
from dotenv import load_dotenv

# Загружаем переменные из .env один раз здесь
load_dotenv()

# Основные токены
TELEGRAM_TOKEN = os.getenv("TELEGRAM_TOKEN", "")
MONGO_URI = os.getenv("MONGO_URI", "")
# Личный ID владельца в репозитории не хранится: задайте ADMIN_ID в окружении
# (Render -> Environment). Без него бот падает с понятной ошибкой.
_admin_id = os.getenv("ADMIN_ID", "").strip()
if not _admin_id:
    raise RuntimeError("ADMIN_ID не задан. Укажите Telegram user id владельца бота в .env или переменных окружения (см. .env.example).")
try:
    ADMIN_ID = int(_admin_id)
except ValueError:
    raise RuntimeError(f"ADMIN_ID должен быть числом (Telegram user id), получено: {_admin_id!r}") from None
if ADMIN_ID <= 0:
    raise RuntimeError(f"ADMIN_ID должен быть положительным Telegram user id, получено: {ADMIN_ID}")

# Ключи Gemini (теперь используем единое имя GEMINI_KEYS)
raw_keys = os.getenv("GEMINI_KEYS") or os.getenv("GEMINI_API_KEYS") or ""
GEMINI_KEYS = [k.strip() for k in raw_keys.split(",") if k.strip()]

# Ключи Groq (список)
raw_groq_keys = os.getenv("GROQ_KEYS") or os.getenv("GROQ_API_KEY") or ""
GROQ_KEYS = [k.strip() for k in raw_groq_keys.split(",") if k.strip()]

# Ключ специально для мини-игр
GEMINI_GAME_KEY = os.getenv("GEMINI_GAME_KEY", "").strip()

# Настройка часового пояса (МСК)
MSK = datetime.timezone(datetime.timedelta(hours=3))

def get_msk_now():
    return datetime.datetime.now(MSK)