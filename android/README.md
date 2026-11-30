# RAID: Магия стали — Android APK

Тонкая нативная Android-оболочка (`Kotlin` + `WebViewAssetLoader`) вокруг единой сборки игры (`lunapark-raid-magitech.html` + `raid-manifest.json`).

## Два варианта сборки (flavors)

| Flavor | Назначение | Web-OTA (автоапдейт игры) | Self-update APK | `REQUEST_INSTALL_PACKAGES` |
|---|---|---|---|---|
| `direct` | Прямая раздача (4PDA, друзьям) | Да (SHA-256) | Да (GitHub Releases) | Да |
| `store` | RuStore | Да (SHA-256) | Нет | Нет |

## Как выпустить подписанный релизный APK (один раз настроить ключ)

1. На любом компьютере с Java (`keytool`) сгенерируй постоянный релизный ключ (и сохрани резервную копию `.jks` файла — без него Android не разрешит обновлять APK поверх старой версии):

```bash
keytool -genkeypair -v -keystore raid-release.jks -alias raid \
  -keyalg RSA -keysize 2048 -validity 10000
base64 -w 0 raid-release.jks > raid-release.jks.b64
```

2. Добавь 4 секрета в **GitHub → Settings → Secrets and variables → Actions**:
   - `ANDROID_KEYSTORE_BASE64` — содержимое `raid-release.jks.b64`
   - `ANDROID_KEYSTORE_PASSWORD` — пароль хранилища
   - `ANDROID_KEY_ALIAS` — `raid`
   - `ANDROID_KEY_PASSWORD` — пароль ключа (обычно тот же)

3. Запусти сборку в GitHub Actions:
   - либо вручную через **Actions → Сборка Android APK (RAID) → Run workflow** (с галочкой `publish_release`),
   - либо пушем тега `git tag apk-v1.0.0 && git push origin apk-v1.0.0`.

Если секреты ещё не заданы, workflow всё равно соберёт оба тестовых `debug` APK и приложит их в артефакты запуска (можно скачать и проверить на телефоне сразу!).
