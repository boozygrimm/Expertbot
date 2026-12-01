# SESSION_NOTES.md — контекст проекта для новой сессии

> Рабочие заметки о текущем состоянии репозитория, последних релизах, принятых решениях и технических нюансах.
> **Последнее обновление:** 2026-11-30 (ветка `main` после PR `#300`, релиз RAID `#81`, Android APK `apk-v1.0.2`).

---

## 1. Текущее состояние проекта

Обе платформы **RAID: Магия стали** (Telegram Mini App и Android APK) работают в production с общим облачным API на Render (`raid_api.py` + MongoDB). Идёт живое тестирование и точечная полировка по отзывам игроков.

### Ключевые вехи последних релизов (PR `#267`–`#300`)
- **PR `#267`–`#274`** — открытый бета-доступ RAID (`/raid`, `/raid_top`), сбор отзывов (`/feedback`, `feedback_store.py`), единая кнопка «✉️ Сообщение в чат» в `/panel` (включая ответы на сообщения и конвертацию видео в кружок), модульное разбиение `miniapp_preview/src/` (`esbuild`) и удаление старой классической копии RAID.
- **PR `#276`–`#293` (RAID `#67`–`#74`, Android APK `apk-v1.0.0`–`apk-v1.0.2`)**:
  - полноценная двуязычность **RU / EN** (`miniapp_preview/src/i18n.js` + `locale_en.js`);
  - нативное Android-приложение `android/` (`Kotlin` + `WebViewAssetLoader`, flavors `direct` и `store`) с офлайн-работой, локальной `Range`-отдачей аудио, Web-OTA обновлениями по `raid-manifest.json`, deep-link входом через Telegram (`/api/raid/auth/*`) с авто-мержем прогресса, аппаратной хаптикой, встроенным фидбеком и выходом по Back/кнопке гаража;
  - предупреждения в строке прогноза цепи о колючем отражении (`Spiky`, включая летальное) и поджоге (`Flaming`);
  - 5-шардовая матрица CI для интеграционных тестов RAID.
- **PR `#294`–`#297` (RAID `#75`–`#78`)**:
  - устранение лагов при ведении цепи (математический hit-test вместо `elementsFromPoint`, пропуск повторных ячеек и mid-drag save) и при массовых падениях (pure read-before-write `renderBoard`, кэш URL, асинхронное декодирование картинок, diff-обновление `renderCell`);
  - честное гравитационное падение фишек (`195 * Math.sqrt(rows)`, `cubic-bezier(.33,.07,.67,.40)`) и возвращённое 3D-вращение золотой монеты на Android.
- **PR `#298`–`#300` (RAID `#79`–`#81`, сборка `c0b59d42469c`)**:
  - ускоренный в 2 раза каскад взрыва цепочек (`58–36 мс` между фишками, `115 мс` хлопок) и многоцветные энергетические полосы/дуги детонации под каждый тип цепи на одном 60fps Canvas (`#board-fx-canvas`);
  - общий 60fps мобильный профиль `html.mobile-webview` + `isMobileWebView()` для Android APK **и** мобильного Telegram Mini App (снятие per-tile `drop-shadow` / фоновых циклов, `1.5×` Canvas DPR, WebAudio-буферы SFX, удаление старого CSS-перебивания `#chain-line`);
  - автовосстановление фоновой музыки при сетевых сбоях (`stalled`/`error`/`abort`), сбое `loop` (`ended`), внезапном системном/iOS `pause` и пропущенном событии `activated` в Telegram.

---

## 2. Текущая архитектура ключевых частей

### 2.1. RAID: Магия стали (релиз `#81`, сборка `c0b59d42469c`)
- **Исходники:** `miniapp_preview/raid_magitech.html`, `miniapp_preview/raid_magitech.css`, `miniapp_preview/src/` (**13 ES-модулей**):
  - `main.js` — точка входа и порядок инициализации (`initConfigState`, `initAchievementsCatalog`, `bootRaidApp`).
  - `i18n.js`, `locale_en.js` — локализация RU / EN (интерфейс, каталоги, релиз-ноты `LOCALE_EN.UPDATES`).
  - `profile_visuals.js`, `config_data.js`, `state_storage.js`, `cloud_api.js`, `board_combat.js`, `skills_flow.js`, `media_haptics.js`, `turn_resolution.js`, `modals_garage.js`, `init_onboarding.js`.
- **Сборка:** `python3 miniapp_preview/build_raid_magitech.py` (бандлит `src/main.js` через `esbuild`, собирает `lunapark-raid-magitech.html` и обновляет `raid-manifest.json` с SHA-256 всех 216 ассетов).
- **Проверка сборки и тесты:**
  - `python3 miniapp_preview/check_build.py`
  - `node --test miniapp_preview/test.mjs` (~25 сек, 511 unit-тестов)
  - `node --test miniapp_preview/integration.test.cjs` (~3–5 мин, jsdom-интеграция; в CI разбито на 5 шардов)
  - Суммарно **740+ JS-тестов** (в CI через `npm test --prefix miniapp_preview`).
- **Android-оболочка:** `android/` (см. [`android/README.md`](android/README.md)), последний тег-релиз `apk-v1.0.2`. Web-изменения доставляются в установленные APK автоматически через Web-OTA (`raid-manifest.json`), перевыпуск APK нужен только при правках нативного Kotlin/Android-кода.
- **Бэкенд RAID:** `raid_api.py` (9 эндпоинтов `/api/raid/*`: здоровье, auth-сессии Android, профиль/синк, забеги/лидерборд, фидбек), точки входа в боте — `handlers/raid_public.py` и `handlers/user_menu.py`.
- **Дорожная карта:** [`RAID_PLAN.md`](RAID_PLAN.md) (Этап 2: реликвии, уровни угрозы, события, дуэли по сиду, идеи режимов «Марафон» и «Эстафета»).

### 2.2. Отправка сообщений в чаты от владельца
- **Единая точка входа в `/panel`:** кнопка «✉️ Сообщение в чат» (`ovideo:open`) → выбор группы (плюс ручная чистка «🧹 Почистить старые группы») → текст/фото/видео/кружок/GIF/стикер/голос, в том числе ответом на конкретное сообщение (`reply_to_message_id`) и с `ffmpeg`-конвертацией видео в кружок (`handlers/owner_video_sender.py`).
- `handlers/logger.py` (`ChatLoggerMiddleware`) пропускает `video_note` и `voice` владельца в личке во время `owner_send_video` и `owner_send_post`.

### 2.3. Фидбек и статистика тестеров
- `feedback_store.py`, `handlers/feedback.py`, `raid_api.py` (`POST /api/raid/feedback`), `tests/test_feedback.py` + раздел в `handlers/owner_control_panel.py`.

### 2.4. Что не трогать без запроса
- Новостной и видео-комбайн (`news_prototype/`, `video_prototype/`, `handlers/news_*`, `handlers/owner_bulletin_*`, `handlers/general_news_panel.py`).

---

## 3. Технические грабли и рабочие правила (чтобы не наступить повторно)

1. **Запись в «Что нового в RAID» на каждый заметный релиз игры:**
   - RU: `miniapp_preview/raid_magitech.html` (`#updates-current` ← новый `<li data-release="N+1">`, старый переносится в `<ul class="updates-archive-previous">`).
   - EN: `miniapp_preview/src/locale_en.js` → `LOCALE_EN.UPDATES[N+1]` (без кириллицы — проверяется тестом `i18n release #67`).
   - Обновить ожидаемый текст текущего релиза в `miniapp_preview/test.mjs` (`release notice shows one short current item...`), пересобрать `lunapark-raid-magitech.html` и `raid-manifest.json`, проверить `check_build.py`.
2. **Запуск Python-тестов локально:**
   ```bash
   TELEGRAM_TOKEN=123456:TESTTOKEN ADMIN_ID=12345 MONGO_URI=mongodb://localhost:27017/test \
     .venv/bin/pytest -q -k "not test_env_example" tests/
   ```
   (`test_env_example_lists_every_variable_the_code_reads` сканирует `ROOT.rglob('*.py')` и локально цепляет `.venv/`; в CI без `.venv/` в корне он проходит.)
3. **Чистая секция material SFX в `media_haptics.js`:**
   - Тест `magitech material SFX source` вырезает блок между `// --- audio` и `export function isChainUppercut` и запрещает внутри `fetch(`, `setTimeout(`, `setInterval(`, `.loop =`. Все сетевые/таймерные хелперы MP3-потоков и WebAudio-предзагрузки должны жить **ниже** `isChainUppercut` и вызываться с защитой `typeof fn === 'function'` (потому что vm-тесты material SFX исполняют секцию изолированно).
4. **Инварианты анимаций и мобильного WebView (`board_combat.js`, `raid_magitech.css`):**
   - Сохранять шаги хода `420ms` (`match-chain`) / `550ms` (`enemy`) и финальный кадр `burstOrb` `transform: 'scale(.08)'`.
   - Мобильный 60fps-профиль применяется через `html.android-app` и `html.mobile-webview` (детектор `isMobileWebView()` в `profile_visuals.js`, игнорирует `jsdom`). Не отключать `.coin-3d` / `.coin-face::after` / `.coin-axial-turn` (монеты автоматически ставятся на паузу во время падений через `#board.board-animating`).
   - Правило `[hidden] { display: none !important; }` обязано оставаться **в самом конце** `miniapp_preview/raid_magitech.css` (иначе `cssstyle` в `jsdom` перебивает его).
5. **`esbuild` в RAID:**
   - Переписывает одинарные кавычки в двойные — `build_raid_magitech.py` заменяет оба варианта URL, `test.mjs` использует `RAID_RAW_SOURCES`.
   - Из-за циклических ESM-импортов между модулями `miniapp_preview/src/` нельзя инициализировать top-level `const` значением импортированного `const` из другого модуля.
6. **Telegram GIF / группа / aiogram-роутеры:**
   - Проверять `F.animation` раньше `F.document`; не делать авто-чистку мёртвых групп внутри `ovideo:open`; в `pytest` отцеплять синглтон-роутеры `configure_dispatcher()` в `finally`.
7. **CI-логи в GitHub Actions:** смотреть ошибки при необходимости через `gh api repos/boozygrimm/Expertbot/check-runs/<job_id>/annotations`.

---

## 4. Следующие шаги

1. **Приоритет №1 — разбор живого фидбека игроков** (из `/feedback`, формы внутри APK и личных сообщений).
2. **Развитие RAID (Этап 2 в [`RAID_PLAN.md`](RAID_PLAN.md)):** реликвии после боссов, уровни угрозы (Ascension), события «риск/награда», дуэли по сиду, режимы «Марафон» и «Эстафета».
3. **Точечное снижение техдолга** (по мере касания экранов): разбить крупные `raid_magitech.css` и `modals_garage.js`, постепенно заменить разбросанные `export let` на общий `store`.
