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

## Реестр по файлам

### tests (175)

- [x] `tests/test_anachronism.py`
- [ ] `tests/test_article_fetch.py`
- [ ] `tests/test_article_images.py`
- [x] `tests/test_background.py`
- [ ] `tests/test_beholder_render.py`
- [x] `tests/test_bender_clip.py`
- [x] `tests/test_bender_fallback_integration.py`
- [x] `tests/test_bender_media_history.py`
- [x] `tests/test_bender_queue.py`
- [x] `tests/test_bender_tone.py`
- [x] `tests/test_bender_worker_client.py`
- [ ] `tests/test_bulletin_animation.py`
- [ ] `tests/test_bulletin_concept_screen.py`
- [ ] `tests/test_bulletin_dialogue_audio.py`
- [ ] `tests/test_bulletin_fallback.py`
- [ ] `tests/test_bulletin_foundation.py`
- [ ] `tests/test_bulletin_full_video_delivery.py`
- [ ] `tests/test_bulletin_layered_video.py`
- [ ] `tests/test_bulletin_manual_video.py`
- [ ] `tests/test_bulletin_multi_video.py`
- [ ] `tests/test_bulletin_owner_end_to_end.py`
- [ ] `tests/test_bulletin_pipeline.py`
- [ ] `tests/test_bulletin_preflight.py`
- [ ] `tests/test_bulletin_queue.py`
- [ ] `tests/test_bulletin_remote_animation.py`
- [ ] `tests/test_bulletin_video_candidate.py`
- [ ] `tests/test_bulletin_video_cut.py`
- [ ] `tests/test_bulletin_video_insert_motion.py`
- [ ] `tests/test_bulletin_video_pipeline.py`
- [ ] `tests/test_bulletin_video_regressions.py`
- [ ] `tests/test_bulletin_video_remarks.py`
- [ ] `tests/test_bulletin_video_timing_plan.py`
- [ ] `tests/test_bulletin_video_worker_integration.py`
- [ ] `tests/test_bulletin_wide_screen.py`
- [ ] `tests/test_bulletin_worker.py`
- [ ] `tests/test_cigar_rig.py`
- [ ] `tests/test_coin_drop_render.py`
- [ ] `tests/test_coin_render.py`
- [ ] `tests/test_collect_news.py`
- [ ] `tests/test_combined_effects.py`
- [ ] `tests/test_deploy_news_trial.py`
- [ ] `tests/test_deploy_scripts.py`
- [ ] `tests/test_desk_ticker.py`
- [x] `tests/test_direct_photo.py`
- [ ] `tests/test_documentation.py`
- [ ] `tests/test_dynamic_sign.py`
- [ ] `tests/test_editor_client.py`
- [ ] `tests/test_editorial_queue.py`
- [x] `tests/test_feedback.py`
- [ ] `tests/test_flask_eye_render.py`
- [ ] `tests/test_flask_render.py`
- [x] `tests/test_game_stats.py`
- [ ] `tests/test_gemini_tts.py`
- [ ] `tests/test_general_auto.py`
- [ ] `tests/test_general_bulletin_selection.py`
- [ ] `tests/test_general_cycle.py`
- [ ] `tests/test_general_editorial.py`
- [ ] `tests/test_general_end_to_end.py`
- [ ] `tests/test_general_news.py`
- [ ] `tests/test_general_news_panel.py`
- [ ] `tests/test_general_reserve.py`
- [ ] `tests/test_general_scout.py`
- [ ] `tests/test_general_source_diversity.py`
- [ ] `tests/test_general_translation.py`
- [x] `tests/test_health_monitor.py`
- [ ] `tests/test_hedgehog_demo.py`
- [ ] `tests/test_hedgehog_render.py`
- [x] `tests/test_help_and_gossip_independence.py`
- [x] `tests/test_image_providers.py`
- [ ] `tests/test_live_trial.py`
- [x] `tests/test_markdown_safe.py`
- [ ] `tests/test_media_tools.py`
- [x] `tests/test_menu_locale_drafts.py`
- [x] `tests/test_message_retention.py`
- [ ] `tests/test_multi_gaze_demo.py`
- [x] `tests/test_music.py`
- [ ] `tests/test_news_bender_run.py`
- [ ] `tests/test_news_end_to_end.py`
- [ ] `tests/test_news_image_vision.py`
- [ ] `tests/test_news_images.py`
- [ ] `tests/test_news_intake.py`
- [ ] `tests/test_news_owner_panel.py`
- [ ] `tests/test_news_queue.py`
- [ ] `tests/test_news_scheduler.py`
- [ ] `tests/test_news_sources.py`
- [ ] `tests/test_news_worker.py`
- [ ] `tests/test_news_worker_client.py`
- [ ] `tests/test_news_workflow_foundation.py`
- [x] `tests/test_outgoing_voice.py`
- [ ] `tests/test_owner_bulletin.py`
- [ ] `tests/test_owner_bulletin_admission.py`
- [ ] `tests/test_owner_bulletin_direct_panel.py`
- [ ] `tests/test_owner_bulletin_panel.py`
- [ ] `tests/test_owner_bulletin_sources.py`
- [ ] `tests/test_owner_bulletin_video_review.py`
- [x] `tests/test_owner_control_panel.py`
- [ ] `tests/test_owner_daily.py`
- [ ] `tests/test_owner_discovery.py`
- [ ] `tests/test_owner_drafts.py`
- [ ] `tests/test_owner_legacy_news.py`
- [ ] `tests/test_owner_manual_media.py`
- [x] `tests/test_owner_navigation.py`
- [ ] `tests/test_owner_news_actions.py`
- [ ] `tests/test_owner_news_trial.py`
- [x] `tests/test_owner_panel_status_navigation.py`
- [x] `tests/test_owner_post_sender.py`
- [ ] `tests/test_owner_program.py`
- [x] `tests/test_owner_tools_panel.py`
- [ ] `tests/test_owner_video_media.py`
- [ ] `tests/test_owner_video_sender.py`
- [ ] `tests/test_pai_mei.py`
- [ ] `tests/test_paper_bridge.py`
- [ ] `tests/test_paper_shadow.py`
- [ ] `tests/test_pipeline_gemini.py`
- [x] `tests/test_pole_chudes.py`
- [ ] `tests/test_pyramid_render.py`
- [ ] `tests/test_raid_api.py`
- [ ] `tests/test_raid_daily_rivals.py`
- [ ] `tests/test_raid_leaderboard_rivals.py`
- [ ] `tests/test_raid_picnic.py`
- [ ] `tests/test_raid_player_stats.py`
- [ ] `tests/test_random_guest_demo.py`
- [ ] `tests/test_random_guest_render.py`
- [x] `tests/test_reports_persona_selection.py`
- [x] `tests/test_response_choice.py`
- [ ] `tests/test_review_delivery.py`
- [ ] `tests/test_scene_pipeline_integration.py`
- [ ] `tests/test_scripted_reactions.py`
- [x] `tests/test_search_api.py`
- [x] `tests/test_search_images.py`
- [ ] `tests/test_send_bulletin_preview.py`
- [ ] `tests/test_sign_deploy.py`
- [ ] `tests/test_single_story_studio.py`
- [ ] `tests/test_smoke_layer_render.py`
- [ ] `tests/test_smoke_pipeline.py`
- [ ] `tests/test_smoke_render.py`
- [ ] `tests/test_snowball_achievements.py`
- [ ] `tests/test_snowball_api.py`
- [ ] `tests/test_snowball_art.py`
- [ ] `tests/test_snowball_boycott.py`
- [ ] `tests/test_snowball_cleanup.py`
- [ ] `tests/test_snowball_core.py`
- [ ] `tests/test_snowball_effect_messages.py`
- [ ] `tests/test_snowball_handlers.py`
- [ ] `tests/test_snowball_miniapp.py`
- [ ] `tests/test_snowball_onboarding.py`
- [ ] `tests/test_snowball_owner_panel.py`
- [ ] `tests/test_snowball_service.py`
- [ ] `tests/test_snowball_store.py`
- [ ] `tests/test_snowball_uk_draft.py`
- [x] `tests/test_social_rp.py`
- [ ] `tests/test_story_audio.py`
- [ ] `tests/test_story_editor.py`
- [ ] `tests/test_story_pipeline.py`
- [ ] `tests/test_story_review.py`
- [ ] `tests/test_suite_split.py`
- [x] `tests/test_telegram_error_codes.py`
- [ ] `tests/test_telegram_post.py`
- [ ] `tests/test_telegram_public_source.py`
- [ ] `tests/test_telegram_story_loop_rerender.py`
- [ ] `tests/test_tera_speech.py`
- [ ] `tests/test_tts_audition.py`
- [x] `tests/test_user_menu.py`
- [x] `tests/test_vest_reliability.py`
- [ ] `tests/test_video_prototype.py`
- [ ] `tests/test_video_worker.py`
- [x] `tests/test_viselitsa.py`
- [x] `tests/test_voice_bot_reply.py`
- [ ] `tests/test_voice_compare.py`
- [ ] `tests/test_voice_deploy.py`
- [x] `tests/test_voice_history_context.py`
- [x] `tests/test_voice_settings_permissions.py`
- [x] `tests/test_voice_studio_integration.py`
- [x] `tests/test_web_search.py`
- [ ] `tests/test_worker_media_doctor.py`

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

- [ ] `miniapp_preview/check_build.py`
- [ ] `miniapp_preview/event_template/template.test.mjs`
- [ ] `miniapp_preview/integration.test.cjs`
- [ ] `miniapp_preview/smoke_tests.mjs`
- [ ] `miniapp_preview/test.mjs`

### snowball_miniapp (2)

- [ ] `snowball_miniapp/check_build.py`
- [ ] `snowball_miniapp/test.mjs`

### design (1)

- [ ] `design/mockups/picnic/placement_tool/smoke_dom.mjs`
