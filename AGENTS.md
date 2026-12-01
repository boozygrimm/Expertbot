# AGENTS.md — как работать с репозиторием ExpertBot

## Как оформляется результат

Обычный коммит с внятным сообщением и PR в `main`. Если изменение меняет
поведение бота для пользователя — обнови `README.md` или `COMMANDS.md`, смотря
что задето. Если изменение заметно игрокам в RAID — добавь запись в окно
**«Что нового в RAID»** (`#updates-modal` в `miniapp_preview/raid_magitech.html`,
перенеся прошлый `data-release` в историю) **и** её английский перевод в
`LOCALE_EN.UPDATES` (`miniapp_preview/src/locale_en.js`) в том же живом,
дружеском вайбе для игроков (без сухого канцелярита и внутренних имён функций),
а затем пересобери `lunapark-raid-magitech.html` и `raid-manifest.json` командой
`python3 miniapp_preview/build_raid_magitech.py`. Проект целиком описан в
[`README.md`](README.md), команды и ограничения — в [`COMMANDS.md`](COMMANDS.md).

## Что это за проект

Telegram-бот на `aiogram` (см. `README.md`) с несколькими режимами работы:
ассистент «Экс», картинки, поиск и сводки, музыка и голосовые, мини-игры,
новостная студия и игра **«RAID: Магия стали»** — единая сборка для Telegram
Mini App (`/raid`, `/raid_top`) и нативного Android APK (`android/`, Web-OTA
через `raid-manifest.json`), исходники в `miniapp_preview/src/*.js` →
`lunapark-raid-magitech.html`, серверное API — `raid_api.py`. Алхимия,
«Луна-парк», `/raid_test` и старая классическая копия RAID из проекта удалены.

- Актуальный контекст и пометки между сессиями: [`SESSION_NOTES.md`](SESSION_NOTES.md).
- План развития RAID (реликвии, уровни угрозы, события, дуэли, новые режимы): [`RAID_PLAN.md`](RAID_PLAN.md).
- Сборка и выпуск Android APK: [`android/README.md`](android/README.md).
