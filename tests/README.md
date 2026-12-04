# Тесты ExpertBot

Запускайте команды из корня репозитория в отдельном виртуальном окружении:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt -r requirements-test.txt
# Быстрый прогон без тяжёлого FFmpeg-рендера видео (~25–30 с):
python -m pytest -m "not video_slow" -n auto -q
# Полный прогон вместе с покадровым рендером студии:
python -m pytest -n auto -q
```

В Windows PowerShell активация: `.venv\Scripts\Activate.ps1`. Запуск
`python -m pytest -v` показывает имена тестов; отдельный модуль, например,
`python -m pytest -q tests/test_social_rp.py`, а только тяжёлые тесты рендера
студии — `python -m pytest -m video_slow -n auto -q`. Разбиение файлов между
`core`, `studio_fast` и `studio_video` (и автоматическая разметка маркером
`video_slow`) описаны в `tests/_suite_split.py` и `tests/conftest.py`.

Также можно выполнить `python -m unittest discover -s tests -v`, но этот режим
не собирает свободные pytest-функции и pytest-классы, не являющиеся
`unittest.TestCase`. Для полного набора используйте pytest. Для проверки покрытия
нужен дополнительно установленный `pytest-cov`, он не входит в зависимости:
`python -m pytest --cov=handlers/social_rp tests/test_social_rp.py`.

## Что проверяется

- **RAID: Магия стали:**
  - клиентские правила, сборка, i18n и инварианты рендера в `miniapp_preview/test.mjs` и браузерные jsdom-сценарии в `miniapp_preview/integration.test.cjs` (запускаются отдельно через `npm test --prefix miniapp_preview`, нужен Node.js 20+ и `npm install --prefix miniapp_preview`, плюс `python3 miniapp_preview/check_build.py`);
  - серверное облачное API RAID, авторизация, синхронизация, лидерборд и сбор отзывов проверяются в Python-тестах (`tests/test_raid_api.py`, `tests/test_feedback.py` и `tests/test_user_menu.py`).
- Соответствие документации, команд и `.env.example` коду (`tests/test_documentation.py`).
- Social RP, профиль, склонение и ограничения частоты.
- Права, настройки панели, меню и выбор формата, включая истечение и очистку.
- Поиск, изображения, контекст фото, история и расшифровка голосовых/кружков.
- Очередь студии, клиент и воркер, TTS-фолбэки, отправка и восстановление
  при неоднозначных сбоях; также логика безопасного развёртывания.
- Некоторые интеграционные тесты запускают настоящий FFmpeg и локальный HTTP
  сервер и записывают временные файлы. Кодеки нужны стандартные (`libopus`,
  `libx264`, AAC). Сам бинарник приходит из `imageio-ffmpeg`; если в системе нет
  отдельного `ffprobe`, несколько тестов пропускаются, а не падают.
  `mongomock-motor` из `requirements-test.txt` имитирует MongoDB.

`requirements-test.txt` обязателен: без него pytest не соберёт 21 модуль,
которые импортируют `imageio_ffmpeg` на уровне модуля.

Тесты не требуют реальных ключей, Telegram, AI-провайдеров или работающей
MongoDB. Они используют моки и тестовые данные; локальный успех не доказывает
работу конкретного Render, InstaBox, Telegram, квот или базы production.
Не используйте production-токен для тестов и не выводите секреты в журналы.

## При добавлении тестов

Держите тесты независимыми от порядка и реальных внешних сервисов. Новые
проверки маршрутизации должны учитывать авторизацию чата, флаги панели и
поведение при ошибках; интеграции, создающие файлы, — использовать временные
каталоги. Указывайте причины возможных `skip`, а не фиксированное число якобы
проходящих тестов в документации.
