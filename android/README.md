# RAID: Магия стали — Android APK

Тонкая нативная Android-оболочка (`Kotlin` + `WebViewAssetLoader`) вокруг единой сборки игры (`lunapark-raid-magitech.html` + `raid-manifest.json`).

## Что умеет приложение

- **Полная работа офлайн:** игра и WebP/MP3 ассеты из актуального `raid-manifest.json` (включая `intro_music.mp3`) вшиваются в APK и хранятся локально. Число файлов меняется вместе со сборкой. В `MainActivity.kt` реализована поддержка HTTP `Range`-запросов поверх локальных файлов, поэтому музыка и звуки работают без интернета.
- **Web-OTA без переустановки APK:** `OtaUpdater.kt` в фоне сверяет `raid-manifest.json` по SHA-256 с GitHub Pages, докачивает только изменившиеся файлы и атомарно переключает активную сборку при перезапуске или по баннеру внутри игры. Перевыпуск APK нужен только при правках нативного Kotlin-кода.
- **Облако и вход через Telegram:** по умолчанию работает гостевой режим (локальный прогресс + чтение общего топа). Кнопка «Войти через Telegram» в настройках запускает deep-link авторизацию через бота (`/api/raid/auth/*`), сохраняет сессию в `SessionStore.kt` и объединяет локальный прогресс с облаком.
- **Нативная интеграция (`RaidJsBridge.kt`):** аппаратная хаптика (`performWebViewHaptic`), кнопка «Назад» / выход из гаража, встроенная отправка отзывов с вложением (`POST /api/raid/feedback`).

## Два варианта сборки (flavors)

| Flavor | Назначение | Web-OTA (автоапдейт игры) | Self-update APK | `REQUEST_INSTALL_PACKAGES` |
|---|---|---|---|---|
| `direct` | Прямая раздача (GitHub Releases, 4PDA, друзьям) | Да (SHA-256) | Да (GitHub Releases) | Да |
| `store` | RuStore | Да (SHA-256) | Нет | Нет |

## Структура модулей (`android/app/src/`)

- `MainActivity.kt` — `WebView` + `WebViewAssetLoader` (с поддержкой `Range`), системный Back, жизненный цикл (`onResume` / `onPause`) и фоновый запуск проверок обновлений.
- `OtaUpdater.kt` — загрузка и SHA-256 верификация инкрементальных Web-OTA обновлений из `raid-manifest.json`.
- `SessionStore.kt` — локальное хранение Telegram-сессии и профиля пользователя.
- `RaidJsBridge.kt` — JS-мост `window.RaidAndroid` (авторизация, хаптика, статус OTA, выход).
- `direct/.../ApkSelfUpdater.kt` и `store/.../ApkSelfUpdater.kt` — проверка релизов APK на GitHub для `direct` и заглушка для `store`.
- `android/sync_web_assets.py` — копирует актуальную сборку и ассеты из `raid-manifest.json` в `android/app/src/main/assets/web/`.

## Выпуск подписанного релизного APK

Релизный ключ подписи настроен в секретах GitHub Actions (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`). Подписанные релизы публикуются в **GitHub Releases**. Версия APK задаётся в `android/app/build.gradle.kts` (на текущем checkout значения по умолчанию — `versionCode 122`, `versionName 1.2.2`; переопределяются `-PraidVersionCode`/`-PraidVersionName` или env `RAID_VERSION_CODE`/`RAID_VERSION_NAME`); актуальную опубликованную версию сверяйте с GitHub Releases.

Чтобы выпустить новую версию APK (после изменений в `android/` и поднятия `versionCode`/`versionName` в `android/app/build.gradle.kts`):
- либо запусти workflow вручную: **Actions → Сборка Android APK (RAID) → Run workflow** (с флагом `publish_release`),
- либо запушь тег в принятом формате `apk-v<версия>` после проверки workflow и версии.

Если секреты подписи не заданы (например, в форке), workflow соберёт оба тестовых `debug` APK и приложит их в артефакты запуска.
