# Актуальность тестов до изменения CI

Решение Boozy после #738: сначала пройти **весь набор по частям**, затем проектировать выбор по задачам, зависимостям и необходимым общим гарантиям. Все 52 файла ядра не обязательный минимум. Анализ тоже входит во время проверки. [Предыдущий аудит](TEST_AUDIT_PLAN.md) был точечным; прежние кандидаты на удаление не решение для этого обхода.

## Как продолжать

Реестр ниже — начальная выборка из Git, не счётчик тестовых случаев. Перед завершением сверить с актуальным деревом, обнаружением pytest, командами workflows, отдельными скриптами и вложенными наборами. По каждому файлу проверить назначение групп и отдельных утверждений, живой потребитель или совместимость, подмены, дубли и пробелы. Различать «прошёл», «пропущен», «ловит поломку», «привязан к реализации», «требует решения владельца». Ставить отметку только за разбор всего файла, не за импорт или зелёный запуск. Не запускать живые отправители. Не менять тесты и фильтр на этапе оценки.

Очередь крупных блоков: общение, меню, ИИ и медиа → права, хранение, игры → производство и студия → RAID, Android и Снежки → лаборатория, инструменты, документация и сам CI. Смешанные файлы учитывать один раз, связи отмечать у обеих задач.

## Первая контрольная задача: музыка (07)

[Обработчик](../handlers/music.py) и `tests/test_music.py`: все 17 тестов прошли. 2 проверяют длительность; 3 — разбор поиска и сбои; 2 — параметры и сбой загрузки; 4 — пустой запрос, представление результатов, резерв исходного текста и отсутствие выдачи; 6 — чужой выбор, отсутствующую сессию, успех, отсутствие файла, отказ Telegram и команду без аргументов. Группы относятся к действующей функции. Отсутствующая сессия не проверяет истечение по времени. Команда без аргументов проверяет передачу пустой строки, не сам ответ. Строгое равенство всего словаря настроек поиска может мешать безвредному добавлению опций.

Проверка чувствительности: в отдельном процессе заменяли по одной строке функции в памяти, запускали все 17 через unittest и возвращали оригинал. `yt-dlp`, сеть и Telegram подменены. Исходники не менялись.

| Искусственная поломка | Сколько тестов упало | Что следует |
|---|---:|---|
| Всегда брать первый трек вместо выбранного индекса | 0 | Нужен выбор второго трека с проверкой URL и метаданных. |
| `extract_info(download=False)` вместо загрузки | 0 | Проверять факт запроса скачивания, а не только путь из заглушки. |
| Подставить `/not-temp` вместо временного каталога | 0 | Шаблон сравнивают с его собственной директорией. Нужен независимый эталон. |
| Убрать удаление после отправки | 2 | Защищены успех и отказ Telegram. |
| Убрать HTML-экранирование названия | 1 | Проверка оформления чувствительна. |

Смежные проверки, не весь файл: `test_response_choice` (не открывать выбор формата) и `test_outgoing_voice` (музыкальное намерение без автоголоса) прошли. В `test_user_menu`, `test_voice_bot_reply` и `test_outgoing_voice` по одному пропуску без MongoDB. Повторить с настоящей тестовой БД. Эти проверки защищают маршрутизацию, а не скачивание. Отдельно сверить [нормализацию](../ai_music_query.py), поведение при двух одновременных выборах и границу реальной доступности SoundCloud. Пять подмен — примеры, не процент покрытия и не обнаруженные дефекты бота.

## Блок I · общение, меню, поиск, ИИ и медиа

Срез после #739. Первичный разбор по группам и утверждениям: 23 файла, включая музыку. Это не индивидуальная проверка чувствительности каждого утверждения. В реестре `[x]` — разобран файл, не гарантия прохождения. Для повторения из корня: `PYTHON_DOTENV_DISABLED=1 python -m pytest -q -rs` с путями из таблицы (`tests/test_ИМЯ.py`), тестовые зависимости по [инструкции](../tests/README.md). Без рабочей конфигурации. В столбце — пройдено / пропущено. Повторяющийся assert в разных сценариях сам по себе не дубль.

| Имя | Результат | Зачем сохранять и что не считать доказанным |
|---|---:|---|
| `bender_clip` | 27 / 0 | Границы обращения, тема чата, очередь, повтор и неопределённая отправка. Не заменяет реальный клиент. |
| `bender_fallback_integration` | 2 / 0 | Два потребителя готового видео после потери ответа склада. Удаление одного пути не означает удаления второго. |
| `bender_media_history` | 0 / 10 | Подтверждение, неоднозначность, таймаут записи, восстановление старой очереди. Не путать повтор записи с повтором отправки. |
| `bender_queue` | 0 / 6 | Конкуренция, вместимость, владение и восстановление. Нужна семантика MongoDB, не простая заглушка словаря. |
| `bender_tone` | 7 / 2 | Инициализация и применение роли. Совпадение фраз промпта ловит редактуру, но не оценивает качество юмора. |
| `bender_worker_client` | 15 / 0 | URL, таймаут, перенаправление, восстановление по тому же UUID без нового POST. Отдельная гарантия транспортного слоя. |
| `direct_photo` | 4 / 12 | Загрузка и анализ фото отдельно от права ответа и маршрута через кнопки. Не смешивать с генерацией. |
| `image_providers` | 46 / 1 | Провайдеры, резерв, диагностика, очередь и учёт. Один пропуск зависит от разбора глубокой структуры в Python. Не доказывает фактическую доступность провайдера. |
| `markdown_safe` | 4 / 0 | Экранирование старого Markdown нужно играм, отчётам и RP. Это не тест HTML или MarkdownV2. |
| `menu_locale_drafts` | 7 / 0 | Структура шести переводов, подстановки и доступность девяти языков. Вводное описание «пока недоступные» устарело, сами проверки нужны; качество перевода не измеряется. |
| `music` | 17 / 0 | Подробный разбор выше, учтён один раз. |
| `outgoing_voice` | 23 / 11 | Кодек, воркер, клиент, выбор, очередь и автоматический ответ. В одном файле соседствуют тяжёлые и точечные сценарии. |
| `response_choice` | 6 / 19 | Отказ от меню для особых запросов, авторство, повторные кнопки и уборка. Маршрут не проверяет конечную загрузку трека. |
| `search_api` | 22 / 0 | Окна дат, первичный поиск, резерв, различие пустого результата и сбоя. Не измеряет свежесть живого источника. |
| `search_images` | 16 / 1 | Отбор картинки и доставка ответа с продолжением, сохранение текста при сбое. Не дубль генератора. |
| `user_menu` | 2 / 18 | Области команд, язык, переходы в реальные обработчики. Показ кнопки и право выполнить действие проверять раздельно. |
| `voice_bot_reply` | 0 / 14 | Обращение, ответ на сообщение, отключённые модули, исключения для особых намерений. Не заменяется проверкой синтеза. |
| `voice_history_context` | 0 / 31 | Сохранённая расшифровка, повторное использование и контекст ответов. Отличать от записи исходящего медиа. |
| `voice_settings_permissions` | 0 / 8 | Группа, ЛС, владелец, отказ проверки и реальная маршрутизация. Разные уровни, не дубли. |
| `voice_studio_integration` | 0 / 1 | Цепочка от очереди через кодек к подтверждённой истории. Наличие отдельных зелёных звеньев не подтверждает стык. |
| `web_search` | 14 / 0 | Проверка релевантности, отказ ИИ, запасной источник и предел ответа. Не заменяет тесты API поставщика. |
| `help_and_gossip_independence` | 2 / 1 | Разделение справки, сплетен и суточного отчёта; отказ авторизации. Большой диспетчерский сценарий требует БД. |
| `telegram_error_codes` | 10 / 0 | Известные и неизвестные коды, исключение свободного текста. Структура списка не подтверждает полноту всех ответов Telegram. |

**Итого:** 224 прошли, 135 пропущены (134 MongoDB и 1 версия Python), 577 подслучаев отдельно. Исторический [CI #724](https://github.com/boozygrimm/Expertbot/actions/runs/53107188992) подтверждает успешность двух Python-заданий, не индивидуальные результаты текущего набора. Детальные логи недоступны. До закрытия аудита повторить пропущенное с настоящей тестовой MongoDB. Попытка `TEST_MONGO_FAKE=1` прервана по таймауту: в [помощнике](../tests/_testmongo.py) флаг меняет `AVAILABLE`, но создаётся настоящий `AsyncMongoClient`. Это не второй успешный прогон.

**Контроль чувствительности** (отдельный процесс, подмена `__code__` одной функции, затем восстановление; без изменения файлов):

- `_generate_request`: срез подписи 1500 вместо 1023 — сработал `test_long_prompt_and_empty_input`.
- `_take_text`: считать все символы одной единицей — сработали две проверки длинного Unicode-текста, включая отказ отправки фото.
- `_render_result`: предел 9000 вместо 4000 — сработал `test_output_capped`.
- `parse_video_request`: пустая строка вместо `None` при отсутствии обращения — обнаружили разбор триггеров и определение модуля. В первом пробном запуске подавление журналов мешало `assertLogs`; результаты взяты после повторения с обычным логированием.

**Связи за пределами блока.** Отдельно прошёл `tests/test_general_editorial.py::test_bot_provider_rotations_are_independent`: проверяет последовательности трёх пулов и пустой Groq, не конкуренцию повторов и не [паузу Gemini](RESILIENCE_MAP.md). В итог 359 не входит, файл целиком оставить редакционному блоку. Проверки сводок связывать с Вестником, TTS и производство — со студией. Перед финалом отдельно сверить полноту путей ИИ, включая нормализацию музыкального запроса. Оснований удалять файлы по этому проходу нет.

**Повтор на настоящей MongoDB:** [ExpertLab 53133852150](https://github.com/boozygrimm/Expertbot/actions/runs/53133852150) на `a3fb6835919eea1128c57c9f7e60d52fe5bf5554`, Python 3.12, MongoDB 7.0.50. Те же 23 файла: 359 прошли, 0 пропущено, 0 ошибок, 22 с исполнения, 123 с задание. Ограничение локального прогона снято для этого блока. Прохождение не опровергает пробелы чувствительности. [Повторить опыт](../expertlab/bench/README.md).

## Блок II · права, хранение, Вестник и игры

[ExpertLab 53144566459](https://github.com/boozygrimm/Expertbot/actions/runs/53144566459), `5d3a6964f76d7e8c538fabaccdc6e96e9a09a7e7`, MongoDB 7.0.50: **194 прошли, 0 пропусков, 15 с исполнения**. Локально без базы: 84 прошли, 110 пропущено. Числа по файлам — локальная коллекция JUnit; с лабораторией сопоставлен итог. Предварительная проба 53144422680 включала видеокамео `pai_mei` вместо `owner_post_sender`, её не суммировать. Камео разбирать со студией.

| Имя в `tests/test_ИМЯ.py` | Случаев | Что защищает и где граница |
|---|---:|---|
| `owner_control_panel` | 14 | Права личного пульта, миграция настроек, фактический выбор, меню и статус. Старые кнопки — совместимость. Не подтверждает состояние VM. |
| `owner_navigation` | 8 | Общие правила клавиатуры, возврат в нужный раздел и путь. Точный порядок кнопок чувствителен к перестановке. |
| `owner_panel_status_navigation` | 9 | Чтение сохранённых данных, сбой БД, отказ постороннему, различие очистки и запрета с выходом. Не дубль проверки вида клавиатуры. |
| `owner_tools_panel` | 25 | Чужие callbacks и ввод, повторная проверка группы, адресат очков, подтверждение, отмена во время обработки, старая кнопка против нового ввода. Отмену до и после захвата действия не объединять. |
| `owner_post_sender` | 10 | Текст, медиа, подтверждение, повтор, отзыв допуска, адресация. Проверка чужого публичного имени передаёт известное имя группы; вариант без него остаётся открытым (33). |
| `background` | 7 | Завершение и освобождение задач, сбой обработчика ошибок, отмена и таймаут. Не восстановление после рестарта. |
| `health_monitor` | 3 | Подтверждение, восстановление, повтор оповещения и публичные ответы. Пропущены две части критерия готовности, см. ниже. |
| `message_retention` | 6 | Создание TTL на 180 дней, продление без удаления индекса, сохранение более долгого срока, сбои. Здесь команды БД подменены даже на стенде, не измеряется физическое удаление. |
| `feedback` | 7 | Сохранение, оценка, ранжирование, напоминания, локализация и сводка. Не решает вопрос «просмотрены показанные или все» при поступлении новых записей. |
| `reports_persona_selection` | 5 | Нет персонажей, один или несколько, ограничение объёма сплетен. Не тест суточного Вестника. |
| `vest_reliability` | 4 | Чанки, даты, порядок, неполная выжимка, резерв и запрет закрепления при сбое. Выбор чата не защищён этим файлом. |
| `game_stats` | 11 | Права на корректировку, списание, адресат, рейтинг только текущего чата и отказ БД. Не доказывает разделение ключей самих игр. |
| `anachronism` | 13 | Ставка и сбор, баланс, ответ другого игрока, повтор начисления и откат отметки. Один и тот же ключ испытывается в одной группе. |
| `pole_chudes` | 17 | Баллы, очередь хода, барабан, клавиатура, завершение и разовая запись выигрыша. Нужна отдельная проверка совместного `/stop` с другой игрой. |
| `viselitsa` | 10 | Запоздалый таймер, ход, исход игры, отмена и ограничения на слово. Не переносить величину награды из «Поля». |
| `social_rp` | 45 | Ники, ограничения по людям и группам, склонения, локальная фраза. Это pytest-классы: `unittest` не подтверждает их запуск. |

### Проверка чувствительности и связи между группами

Локально в отдельном процессе заменяли по одной реализации в памяти, не меняя файлов. Результат относится к соответствующему файлу, не ко всему репозиторию.

- **Пойманы:** создание TTL на 10 секунд, 4 вместо 3 за согласную в «Поле», чтение задержки RP всегда из одной группы (pytest `test_separate_chats`), включение точной границы 24 ч и допуск неполного набора выжимок Вестника. В «Поле» шесть зависимых от БД случаев не участвовали в подмене.
- **Не пойманы:** в `get_daily_summary` заменить фильтр группы на `{}` — тестовый курсор всё равно возвращает готовые строки. В `HealthMonitor.ready` по отдельности убрать `fresh` или `polling_active` — обе версии проходят. Нужны сценарии с устаревшими успешными результатами и выключением polling после успешной проверки. У рабочего Вестника фильтр есть; это пробелы тестов.
- **Без изменения игровой логики:** для игрока 7 записать подряд в `active_anachronism_games[42]` два синтетических состояния групп −101 и −202 со ставкой 10 и верным вариантом 0. Вызвать [обработчик](../handlers/anachronism.py) кнопкой `anach:0` из −101. Вызов `pay_once` получил −202, ключ `anachronism:42`, сумму 25. При ответе заглушки `False` интерфейс всё равно объявил победу и +25. Не создавались реальные партии и записи. При ремонте отдельно проверить ключи ставки, выплаты, обработчика и часовой очистки, а также повтор в одной группе. Не переносить вывод на уже сохранённые балансы без данных.

Файлов для удаления по этому проходу не выявлено. Следующий блок — редакция и студия; отдельно учесть изменения склада после #743 и связи с блоками I–II.

## Блок III · редакция, доставка и студия

Срез `0603f66`. 115 файлов, 1205 случаев pytest. Первичная карта по группам функций, импортам и утверждениям; подробная проверка с подменами только для указанных ниже сценариев. Не индивидуальная аттестация всех 4449 найденных конструкций assert (включая вспомогательные). Для воспроизведения взять из реестра `tests/` все файлы за вычетом I–II, `raid_*`, `snowball_*`, `documentation`, `suite_split`, упорядочить по имени и разделить после 39-го и 78-го. [Стенд](../expertlab/bench/README.md), Mongo 7.0.50:

| Последний файл | Запуск | Итог |
|---|---|---|
| flask_eye_render | 53149028021 | 282 прошли, 206 с |
| owner_drafts | 53149030353 | 601 прошёл, 1 отказ, 63 с |
| worker_media_doctor | 53149032884 | 321 прошёл, 81 с |

### Что защищают соседние группы

Имена без `tests/test_` и `.py`, семейства по префиксу. Нельзя считать все эти проверки обязательными для каждой правки газеты.

- **Вход.** `article_*`, `collect_news`, `news_sources`, `news_intake`, `telegram_public_source`, `general_scout`, `general_source_diversity`, `general_translation`: адреса и перенаправления, извлечение, отбор и язык. Запрет локального адреса при переходе не заменяет проверку всех ответов DNS. `news_image*` отделяют допустимый файл от описания: оно не первоисточник для цитаты (`story_review`). Доступность сегодняшних сайтов не измеряется.
- **Редакция.** `general_*` от отбора до резерва и панели, `editor_client`, `editorial_queue`, `story_editor`, `story_review`, `story_pipeline`, `single_story_studio`: не путать отказ принять выдуманную цитату, привязку рецензии к версии при конкурентной правке и достоверность свободного пересказа. В `general_editorial` (171 случай) разделение трёх пулов не доказывает поведение при одновременных повторах и паузе Gemini.
- **Ручная и прежняя газета.** `owner_*`, `news_owner_panel`, `news_workflow_foundation`, `news_queue`, `news_scheduler`, `news_end_to_end`, `live_trial`, `review_delivery`, `telegram_post`: права, истечение выбора, подтверждение, освобождение аренды даже при ошибке. `owner_legacy_news` всё ещё нужен для подключённого ручного пути: два подтверждения не должны дважды сохранить ввод. Старый прямой sendRichMessage, часовой цикл и ручной выбор группы не проверяют нынешний `scheduled → dispatch → copy_message`. Не удалять по слову legacy.
- **Сборка выпуска.** `bulletin_*`, `owner_bulletin*`, `send_bulletin_preview`, `telegram_story_loop_rerender`: различать ручной и многосюжетный договор, допуск, длительность, нарезку, сборку и доставку. `bulletin_queue` запрещает повтор при неясном приёме и передачу старому воркеру, `bulletin_full_video_delivery` проверяет уже отправку видео. Это разные места для дубля. Локальный HTTP без настоящего синтеза не доказывает работу провайдера.
- **Звук и сцена.** `story_audio`, `gemini_tts`, `tera_speech`, `tts_audition`, `voice_*`, `pipeline_gemini`, `scene_pipeline_integration`, `video_prototype`, `pai_mei`, `*_render`, `*_demo`, `cigar_rig`, `combined_effects`, `desk_ticker`, `dynamic_sign`, `scripted_reactions`, `smoke_pipeline`: отдельно синтез, стыки, кадры, реквизит и демонстрации. В `bulletin_video_insert_motion` FFmpeg даёт 24 кадра, сравнивается область на 0,15 и 0,8 с — не плавность всего ролика. Геометрию конкретных персонажей пересмотреть при замене сцены, не раньше; синхронизация и резерв останутся нужны.
- **Общая студия.** `news_bender_run`, `news_worker*`, `video_worker`, `media_tools`, `worker_media_doctor`, `deploy_*`, `sign_deploy`: возможность рендера, протокол, уборка каталогов и установка. У `video_worker` подтверждённый file_id важнее поздней ошибки; неполный файл не резерв. Сверять с клиентом и историей кружков блока I. 49 случаев `deploy_scripts` — матрица пяти модулей, не 49 установок. Совпадение команд не проверяет состояние VM.

### Проверки чувствительности вне продакшна

1. **Сравнение без даты выхода.** В `editorial_preview.preview` с SQLite в памяти и подставным редактором источники сообщали лишь «Студия сравнила „Маяк“ с „Островом“». Инструкция о сравнении дошла. Нейтральный ответ и две несовместимые добавки «с ещё не вышедшим» / «с уже вышедшим» дали по одному материалу. Лишняя ссылка — ноль, `invalid_prose`. В `test_editorial_conflict_and_sensitive_claims` правильный ответ уже задан, минимальный автоматический сценарий без claims, `test_product_discovery_not_release` проверяет ресурс и ссылки. Нужен независимый пример с неподтверждённым выводом и контроль с явным подтверждением в источнике. Это предел проверки после генерации, не оценка живой модели или расследование №218.
2. **Передача.** В четырёх `paper_bridge` повтор загрузки вместо только new дал отказ и ошибку, снятие minimum — отказ. Отдельное отключение срока, проверки канала в ответе upload или конфликта digest оставляло четыре зелёных. Проверка входящего канала не заменяет ответ. Это не результат всех вызовов stage в проекте.
3. **Отправка.** Шесть сценариев `Shadow` с префиксами `copy`, `uncertain`, `two_ledgers`, `owner_veto`, `live_protocol`, `offline_studio`, локальная копия документа с проверкой rev вместо Mongo, исходно шесть прошли. По одной подмене `dispatch`: игнорирование паузы заметили два, снятие блока unknown — один, возврат withdrawn в отправку — один. Пропуск проверки истечения и разрешение неверного message ID по отдельности не заметил никто. Добавить границу expires == now после паузы и ответ без положительного номера: нельзя записывать ложный успех. Это не наблюдавшиеся сбои доставки.
4. **Независимость.** `paper_shadow` моделирует запас 3+1 и потерю подтверждения. Запас позволяет отправить готовое без студии; это не бесконечная автономность. `scheduled` сначала отправляет, потом пытается разбудить производство; unknown блокирует и пополнение. Снятие через `news_owner_panel` не удаляет публикацию в Telegram. Сверку двух журналов с фактическим курьером дополнить в V (`expertlab/test_stock.py`), не считать модель за проверку таймера VM.
5. **Красный `media_tools.test_child_env_prepends_the_directory_that_actually_has_the_binary`.** Тест оставляет `/usr/bin:/bin`, но ожидает первым временный fallback. `find` сначала ищет в PATH, а образ устанавливает FFmpeg. В том же тесте подмена `shutil.which` на None дала успех, на `/usr/bin/<имя>` — отказ. Развести пустой контролируемый PATH и приоритет установленного инструмента. Не менять рабочий приоритет ради теста.

Итого III: 1204 прошли, 1 отказ, без пропусков и ошибок. По блокам I–III нанесено на карту 154/203 файла, 49 остаются для IV–V.

## Блок IV · RAID, Android и Снежки

Срез `d797987`, 27 позиций реестра: 19 Python-файлов из `tests/`, две проверки сборки, четыре набора Node, один список и один отдельный сценарий дизайна. Первичный разбор по группам и точечные опыты, не индивидуальное доказательство каждого assert. ExpertLab [53151197411](https://github.com/boozygrimm/Expertbot/actions/runs/53151197411), `paths` из `tests/test_{raid,snowball}_*.py`: Mongo 7.0.50, 62 с, **575 прошли, без пропусков, ошибок и отказов**. Количество совпало с локальным сбором pytest. Ни рабочая база, ни её резервная копия для этого не нужны.

### Сервер и бот

| `test_…` | Случаи | Актуальная гарантия и граница |
|---|---:|---|
| raid_api | 49 | Вход, ограничения результата, конкурирующая первая синхронизация, гость → Telegram, старые сохранения, сезоны, выдача APK и карточка. Проверка входных данных не воспроизводит каждый бой. |
| raid_daily_rivals | 37 | Стабильный состав по UTC, календарь, старые правила, расписание и запись лучшего результата. Сравнение QuickJS с Node нужно даже при сервере без Node; общий исходник не даёт независимого эталона правил. |
| raid_leaderboard_rivals | 17 | Записанные партии, смешанный рейтинг, старый вызов и награда, реальные игроки при повреждении данных соперников. Не дубль ежедневной симуляции. |
| raid_player_stats | 11 | Не считать соперников людьми и гостя повторно после объединения; частичная ошибка БД не должна стать заниженной статистикой. Это не проверка восстановления RAID из копии. |
| raid_picnic | 3 | Слияние двух порядков, ранний выбор и равное время, годы отдельно, плохой пакет и старый клиент. Не тест инструмента дизайнера. |
| snowball_core | 105 | Сезон UTC, производство, ручная лепка, эффекты, исходы с заданной случайностью. Фиксированный декабрь 2025 не делает тест устаревшим; распределение реальной игры не измеряется. |
| snowball_store | 31 | Индексы, раздельные профили по сезонам, перенос языка, запись и чтение. Не заменять словарём при проверке уникальности. |
| snowball_service | 78 | Повтор команды, параллельные цели и лепка, сбой журнала без второй награды, покупки, следующий сезон. Конкурентные вызовы внутри теста не эмулируют перезапуск нескольких процессов. |
| snowball_api | 28 | Состояние, авторизация, CORS, ограничения тела, ID действия и ответы при ошибках. Наличие ID на входе не гарантирует однократное списание без сервиса. |
| snowball_handlers | 71 | Маршрутизатор, команда, приватная карточка, журнал имён, регистрация очистки 1 мая. Регистрация не доказывает реальный запуск по расписанию. |
| snowball_owner_panel | 23 | Права, ввод интервала, подтверждение выдачи и исчезновение профиля. Не путать с прямыми переключателями без подтверждения. |
| snowball_cleanup | 22 | Интервал, очередь удаления команд и ответов, повторы и исчерпание попыток. Это сообщения, а не сезонные профили. |
| snowball_boycott | 13 | Инициатор, явная и случайная цели, повтор добавления и снятие; сохранение списка не заменяет применения запрета. |
| snowball_achievements | 36 | Реестр → статистика → выдача → API и карточка. Проверки языка и лимита запросов также нужны при изменении интерфейса. |
| snowball_effect_messages | 7 | Описание следует фактическому получателю при перенаправлении, длительности и полные комбинации. Не оценка юмора. |
| snowball_art | 10 | Слои, прозрачность, размер, комплектность и сборка сцены. Геометрия не гарантирует читаемость на телефоне. |
| snowball_miniapp | 13 | Состав сборки, отсутствие снежной страницы в OTA рейда, build ID и ссылка запуска, соответствие реестров. Вызов check_build пересекается с CI, но не исчерпывает файл. |
| snowball_onboarding | 2 | Новичок, действующий игрок, ошибка БД и маршруты клавиатуры, не полная игровая сессия. |
| snowball_uk_draft | 19 | Название уже содержания: кроме украинского проверяются дополнительные языки, явный выбор, команды, обратная связь и кнопки. Число случаев включает параметры; качество перевода не измеряется. |

### Веб и Android

Из корня, Node 22.22.3, `npm ci --prefix miniapp_preview`. Обе `python3 <каталог>/check_build.py` подтвердили соответствие страниц исходникам. `node --test miniapp_preview/test.mjs miniapp_preview/event_template/template.test.mjs snowball_miniapp/test.mjs` — **685 прошли** (601 + 2 + 82). Итог взят из завершённого TAP, а не из таймаута оболочки.

- `miniapp_preview/test.mjs`: помимо боя и облака — календарь, пакеты, манифест OTA, инварианты интерфейса. Совпадение хешей не проверяет установку. Шаблон события отдельно защищает закрытый сезон от позднего ответа и настоящий прогресс от отладки. Это не автоматический тест каждого события, созданного по шаблону.
- `snowball_miniapp/test.mjs`: языки, запросы, переходы таймеров, уведомления о достижениях. Отличать показ готовности от серверного начисления. Не считать проверкой внутри Telegram.
- `miniapp_preview/smoke_tests.mjs` — данные для `run_checks.mjs`, не самостоятельный прогон. При регистрации без исполнения тел сверены 405 уникальных имён `integration.test.cjs`, все 32 позиции короткого списка нашли соответствия, выражение выбрало 32. Фильтр PR в `checks.yml` задан отдельно, не подменять его цифрой 32.
- Полная интеграция: **403 прошли, 2 отказа** из 405 уникальных имён. На машине с 4 ГиБ четыре процесса JSDOM пришлось остановить после 155 успешных результатов. Остаток — 24 части RAID_SHARD по два процесса, через обёртку регистрации без уже пройденных имён. Из-за экранирования `#` в TAP три успешных случая повторились, учтены один раз. Это совокупный результат, не один непрерывный запуск. Для повторения с нуля из `miniapp_preview`: `seq 1 24 | xargs -P2 -I@ env RAID_SHARD=@/24 node --test integration.test.cjs`.
- Оба отказа входят и в выборку PR. Часы среды исполнения показывали 1 января 2027 UTC. `Garage Wardrobe` проверяет выход из «Облика», но требует постоянный заголовок «Зимний Адвент и Контракт дня». С `wardrobeClock` на 27 декабря 2026 проходит, 1 января 2027 получает «Адвент — январь 2027 г.». Разделить проверку переключения режима и календарные заголовки с явными датами.
- `dev tools (debug gate)` по комментарию проверяет апрель, но выставляет месяц 3 или 4 и наследует день. В опыте на экране 1 марта 2027, подарки отключены, текст «Пак не загружен» вместо «Вне сезона». В копии через stdin явный выбор дня 15 сделал тест зелёным. Нужна фиксированная дата внутри окна и отдельная граница. Контрольные повторы не заменяют исходные отказы.
- Граница Android: в JSDOM подставлен мост для входа гостя, связи с Telegram, Back, выхода и вызова применения OTA для legacy и monthly. На стороне бота отдельно проверяется выдача APK. В `android/app/src` не найден нативный набор test/androidTest. Сборка direct/store в `android-apk.yml` не проверяет `SessionStore`, активацию после перезапуска в `OtaUpdater`, различие двух `ApkSelfUpdater` на устройстве. APK не собирали, телефон не использовали. При изменении моста сверять обе стороны и обе разновидности приложения.

### Опыты вне рабочего кода

- В памяти по одной замене в `raid_api.merge_picnic`, каждый раз три теста `raid_picnic`: самый поздний выбор вместо раннего поймали два. Более поздние `startedAt`/`completedAt` вместо ранних и допуск 2026 вместо нижней границы 2027 по отдельности не поймал ни один. Добавить две конфликтующие даты в обоих порядках и год до открытия. Это не обнаруженная порча сохранений.
- В `snowball.core` допуск мая в сезон заметили два из 105, истечение эффекта только после границы вместо точного момента — один. Сохранить проверки равенства, даже когда соседние сценарии похожи.
- `node design/mockups/picnic/placement_tool/smoke_dom.mjs`: под нагрузкой три отказа — после 300 мс ещё нет локальной копии, затем обращение к `savedItems[0]` обрывает остальные проверки. Запуск копии через stdin с заменой только первого ожидания на 1600 мс прошёл. `render` назначает запись через 200 мс **после** запуска и подготовки, а тест отсчитывает от вызова скрипта. Ждать валидные 23 предмета и метку времени с пределом, не увеличивать все паузы. Без параллельного прогона прошёл и оригинал. Это инструмент макета, не облачное сохранение игрока.

Итого I–IV: 181/203 на карте. Остались 22 позиции V; перед завершением пересчитать дерево и команды вне реестра.

## Реестр по файлам

### tests (175)

- [x] `tests/test_anachronism.py`
- [x] `tests/test_article_fetch.py`
- [x] `tests/test_article_images.py`
- [x] `tests/test_background.py`
- [x] `tests/test_beholder_render.py`
- [x] `tests/test_bender_clip.py`
- [x] `tests/test_bender_fallback_integration.py`
- [x] `tests/test_bender_media_history.py`
- [x] `tests/test_bender_queue.py`
- [x] `tests/test_bender_tone.py`
- [x] `tests/test_bender_worker_client.py`
- [x] `tests/test_bulletin_animation.py`
- [x] `tests/test_bulletin_concept_screen.py`
- [x] `tests/test_bulletin_dialogue_audio.py`
- [x] `tests/test_bulletin_fallback.py`
- [x] `tests/test_bulletin_foundation.py`
- [x] `tests/test_bulletin_full_video_delivery.py`
- [x] `tests/test_bulletin_layered_video.py`
- [x] `tests/test_bulletin_manual_video.py`
- [x] `tests/test_bulletin_multi_video.py`
- [x] `tests/test_bulletin_owner_end_to_end.py`
- [x] `tests/test_bulletin_pipeline.py`
- [x] `tests/test_bulletin_preflight.py`
- [x] `tests/test_bulletin_queue.py`
- [x] `tests/test_bulletin_remote_animation.py`
- [x] `tests/test_bulletin_video_candidate.py`
- [x] `tests/test_bulletin_video_cut.py`
- [x] `tests/test_bulletin_video_insert_motion.py`
- [x] `tests/test_bulletin_video_pipeline.py`
- [x] `tests/test_bulletin_video_regressions.py`
- [x] `tests/test_bulletin_video_remarks.py`
- [x] `tests/test_bulletin_video_timing_plan.py`
- [x] `tests/test_bulletin_video_worker_integration.py`
- [x] `tests/test_bulletin_wide_screen.py`
- [x] `tests/test_bulletin_worker.py`
- [x] `tests/test_cigar_rig.py`
- [x] `tests/test_coin_drop_render.py`
- [x] `tests/test_coin_render.py`
- [x] `tests/test_collect_news.py`
- [x] `tests/test_combined_effects.py`
- [x] `tests/test_deploy_news_trial.py`
- [x] `tests/test_deploy_scripts.py`
- [x] `tests/test_desk_ticker.py`
- [x] `tests/test_direct_photo.py`
- [ ] `tests/test_documentation.py`
- [x] `tests/test_dynamic_sign.py`
- [x] `tests/test_editor_client.py`
- [x] `tests/test_editorial_queue.py`
- [x] `tests/test_feedback.py`
- [x] `tests/test_flask_eye_render.py`
- [x] `tests/test_flask_render.py`
- [x] `tests/test_game_stats.py`
- [x] `tests/test_gemini_tts.py`
- [x] `tests/test_general_auto.py`
- [x] `tests/test_general_bulletin_selection.py`
- [x] `tests/test_general_cycle.py`
- [x] `tests/test_general_editorial.py`
- [x] `tests/test_general_end_to_end.py`
- [x] `tests/test_general_news.py`
- [x] `tests/test_general_news_panel.py`
- [x] `tests/test_general_reserve.py`
- [x] `tests/test_general_scout.py`
- [x] `tests/test_general_source_diversity.py`
- [x] `tests/test_general_translation.py`
- [x] `tests/test_health_monitor.py`
- [x] `tests/test_hedgehog_demo.py`
- [x] `tests/test_hedgehog_render.py`
- [x] `tests/test_help_and_gossip_independence.py`
- [x] `tests/test_image_providers.py`
- [x] `tests/test_live_trial.py`
- [x] `tests/test_markdown_safe.py`
- [x] `tests/test_media_tools.py`
- [x] `tests/test_menu_locale_drafts.py`
- [x] `tests/test_message_retention.py`
- [x] `tests/test_multi_gaze_demo.py`
- [x] `tests/test_music.py`
- [x] `tests/test_news_bender_run.py`
- [x] `tests/test_news_end_to_end.py`
- [x] `tests/test_news_image_vision.py`
- [x] `tests/test_news_images.py`
- [x] `tests/test_news_intake.py`
- [x] `tests/test_news_owner_panel.py`
- [x] `tests/test_news_queue.py`
- [x] `tests/test_news_scheduler.py`
- [x] `tests/test_news_sources.py`
- [x] `tests/test_news_worker.py`
- [x] `tests/test_news_worker_client.py`
- [x] `tests/test_news_workflow_foundation.py`
- [x] `tests/test_outgoing_voice.py`
- [x] `tests/test_owner_bulletin.py`
- [x] `tests/test_owner_bulletin_admission.py`
- [x] `tests/test_owner_bulletin_direct_panel.py`
- [x] `tests/test_owner_bulletin_panel.py`
- [x] `tests/test_owner_bulletin_sources.py`
- [x] `tests/test_owner_bulletin_video_review.py`
- [x] `tests/test_owner_control_panel.py`
- [x] `tests/test_owner_daily.py`
- [x] `tests/test_owner_discovery.py`
- [x] `tests/test_owner_drafts.py`
- [x] `tests/test_owner_legacy_news.py`
- [x] `tests/test_owner_manual_media.py`
- [x] `tests/test_owner_navigation.py`
- [x] `tests/test_owner_news_actions.py`
- [x] `tests/test_owner_news_trial.py`
- [x] `tests/test_owner_panel_status_navigation.py`
- [x] `tests/test_owner_post_sender.py`
- [x] `tests/test_owner_program.py`
- [x] `tests/test_owner_tools_panel.py`
- [x] `tests/test_owner_video_media.py`
- [x] `tests/test_owner_video_sender.py`
- [x] `tests/test_pai_mei.py`
- [x] `tests/test_paper_bridge.py`
- [x] `tests/test_paper_shadow.py`
- [x] `tests/test_pipeline_gemini.py`
- [x] `tests/test_pole_chudes.py`
- [x] `tests/test_pyramid_render.py`
- [x] `tests/test_raid_api.py`
- [x] `tests/test_raid_daily_rivals.py`
- [x] `tests/test_raid_leaderboard_rivals.py`
- [x] `tests/test_raid_picnic.py`
- [x] `tests/test_raid_player_stats.py`
- [x] `tests/test_random_guest_demo.py`
- [x] `tests/test_random_guest_render.py`
- [x] `tests/test_reports_persona_selection.py`
- [x] `tests/test_response_choice.py`
- [x] `tests/test_review_delivery.py`
- [x] `tests/test_scene_pipeline_integration.py`
- [x] `tests/test_scripted_reactions.py`
- [x] `tests/test_search_api.py`
- [x] `tests/test_search_images.py`
- [x] `tests/test_send_bulletin_preview.py`
- [x] `tests/test_sign_deploy.py`
- [x] `tests/test_single_story_studio.py`
- [x] `tests/test_smoke_layer_render.py`
- [x] `tests/test_smoke_pipeline.py`
- [x] `tests/test_smoke_render.py`
- [x] `tests/test_snowball_achievements.py`
- [x] `tests/test_snowball_api.py`
- [x] `tests/test_snowball_art.py`
- [x] `tests/test_snowball_boycott.py`
- [x] `tests/test_snowball_cleanup.py`
- [x] `tests/test_snowball_core.py`
- [x] `tests/test_snowball_effect_messages.py`
- [x] `tests/test_snowball_handlers.py`
- [x] `tests/test_snowball_miniapp.py`
- [x] `tests/test_snowball_onboarding.py`
- [x] `tests/test_snowball_owner_panel.py`
- [x] `tests/test_snowball_service.py`
- [x] `tests/test_snowball_store.py`
- [x] `tests/test_snowball_uk_draft.py`
- [x] `tests/test_social_rp.py`
- [x] `tests/test_story_audio.py`
- [x] `tests/test_story_editor.py`
- [x] `tests/test_story_pipeline.py`
- [x] `tests/test_story_review.py`
- [ ] `tests/test_suite_split.py`
- [x] `tests/test_telegram_error_codes.py`
- [x] `tests/test_telegram_post.py`
- [x] `tests/test_telegram_public_source.py`
- [x] `tests/test_telegram_story_loop_rerender.py`
- [x] `tests/test_tera_speech.py`
- [x] `tests/test_tts_audition.py`
- [x] `tests/test_user_menu.py`
- [x] `tests/test_vest_reliability.py`
- [x] `tests/test_video_prototype.py`
- [x] `tests/test_video_worker.py`
- [x] `tests/test_viselitsa.py`
- [x] `tests/test_voice_bot_reply.py`
- [x] `tests/test_voice_compare.py`
- [x] `tests/test_voice_deploy.py`
- [x] `tests/test_voice_history_context.py`
- [x] `tests/test_voice_settings_permissions.py`
- [x] `tests/test_voice_studio_integration.py`
- [x] `tests/test_web_search.py`
- [x] `tests/test_worker_media_doctor.py`

### expertlab (20)

- [ ] `expertlab/test_bench.py`

- [ ] `expertlab/test_attic.py`
- [ ] `expertlab/test_delivery.py`
- [ ] `expertlab/test_duty.py`
- [ ] `expertlab/test_install_attic.py`
- [ ] `expertlab/test_letter.py`
- [ ] `expertlab/test_mailbox_lab.py`
- [ ] `expertlab/test_mirror.py`
- [ ] `expertlab/test_news_snapshot.py`
- [ ] `expertlab/test_paper_lab.py`
- [ ] `expertlab/test_parcel.py`
- [ ] `expertlab/test_post.py`
- [ ] `expertlab/test_report.py`
- [ ] `expertlab/test_shadow_check.py`
- [ ] `expertlab/test_status.py`
- [ ] `expertlab/test_stock.py`
- [ ] `expertlab/test_studio.py`
- [ ] `expertlab/test_verify_vm.py`
- [ ] `expertlab/test_warehouse.py`
- [ ] `expertlab/test_workshop.py`

### miniapp_preview (5)

- [x] `miniapp_preview/check_build.py`
- [x] `miniapp_preview/event_template/template.test.mjs`
- [x] `miniapp_preview/integration.test.cjs`
- [x] `miniapp_preview/smoke_tests.mjs`
- [x] `miniapp_preview/test.mjs`

### snowball_miniapp (2)

- [x] `snowball_miniapp/check_build.py`
- [x] `snowball_miniapp/test.mjs`

### design (1)

- [x] `design/mockups/picnic/placement_tool/smoke_dom.mjs`
