# Аудит тестов: нужность, актуальность, скорость — строгий план

Дата начала: 2026-12-21. Ветка: `arena/b5c1e2de-expertbot`.

## Решения владельца (консультации 2026-12-21)

1. **Цель:** нужность и актуальность — первично, скорость — вторично.
2. **Зоны проб:** классификация утверждена владельцем. Кандидаты на удаление —
   зоны bulletin duo, bulletin full, telegram story, podcast, sensei, render,
   misc целиком и экспериментальные 5 файлов зоны news (всего 28 файлов).
   Остаются: `test_owner_news_trial.py`, `test_live_trial.py`,
   `test_deploy_news_trial.py`.
3. **Область:** точечная — согласованные зоны, самые медленные файлы и тесты,
   проверяющие только прототипный код. Остальной набор не трогаем.
4. **Критерии удаления вне зон:** доказуемые дубли (указывается тест, который
   покрывает вместо него); тесты только прототипного кода; слабые по
   соотношению цена/ценность — последние только отдельным списком с
   утверждением владельца по каждому пункту.
5. **Симуляции рейда:** batch+cache без потери проверок (решение владельца
   2026-12-21 по итогам этапа 1.2: один Node-процесс на пачку игр, кэш
   исходника на класс, дедупликация одинаковых игр между тестами).
6. **Прод-код не трогаем** — только тесты и тестовая инфраструктура. Модули
   прототипов остаются в репозитории как есть.

## Принципы

- Отметки — только после проверки.
- Удаления — только из утверждённого списка; каждое с обоснованием
  «чем покрыто теперь / почему не нужно».
- Ускорения без потери проверок — прежде удалений спорного.

## Этап 0. База (замер)

- [x] 0.1 Инвентаризация: 205 файлов, 42 126 строк тестов, 2 150 `def test`;
  в обычном прогоне 1 628 тестов + 2 840 сабтестов; 78 файлов ходят в
  настоящую MongoDB (`tests/_testmongo.py`), 127 — чистая логика/моки.
- [x] 0.2 Профиль скорости (`--durations`, локально на имитации, 2 ядра):
  суммарно 128 с CPU (стены 82 с). Топ: `test_raid_daily_rivals.py` — 46,8 с
  (37%), `test_suite_split.py` — 15,2 с (12%), `test_snowball_handlers.py` —
  9,4 с; далее пачки dispatcher-тестов по 2,5–3 с.
- [x] 0.3 CI-база: core 2m19s, studio 3m55s (PR #539). 29 из 31 probe/trial
  файлов — в бакете `studio_video` (только полный режим), 2 — в `studio_fast`.

## Этап 1. Классификация точечной зоны

- [x] 1.1 Точный список 28 файлов зон (см. находки ниже) + проверка обратных
  импортов. Найден один узел: `make_segment` из `test_podcast_video_trial.py`
  импортируют 7 сохраняемых файлов → подшаг 3.1. Прочие кандидаты извне
  тестами не импортируются.
- [x] 1.2 Причины медленности самых тяжёлых мест (находки ниже):
  raid-симуляции спавнят Node-процесс на каждую игру и пересобирают исходник
  симуляции в каждом тесте; `test_suite_split.py` гоняет подпроцессы
  (CLI `_suite_split`, `bash tests/_ci_filter.sh`, `git` во временных репо);
  отдельные тесты собирают настоящий диспетчер бота (2,5–3 с).
- [x] 1.3 Островные тесты вне probe/trial: по карте достижимости модулей от
  живого кода — 9 файлов / 29 тестов (список в находках). Подпадают под
  критерий «только прототипный код», идут в отчёт на утверждение (1.5).
- [x] 1.4 Кандидаты по критериям «дубль по смыслу» и «слабое цена/ценность»:
  проход по самым медленным файлам зоны дублей не выявил (имена тестов между
  файлами снежков и owner-панелей не пересекаются; сценарии разные по смыслу).
  Медленность этих файлов решается этапом 2, а не удалениями; глубокий
  coverage-анализ не понадобился.
- [x] 1.5 Отчёт владельцу: островные утверждены владельцем (`approve_all`);
  решение по симуляциям получено (п.5); value_ratio-кандидатов вне
  утверждённых списков не найдено (этап 1.4).

## Этап 2. Ускорения без удалений

- [x] 2.1 `test_suite_split.py` применено: кэш `list_test_files`/
  `classify_test_file` на время модуля (`setUpModule`, с восстановлением в
  `tearDownModule`); префильтр exemptions по байтам (AST только для файлов с
  маркерами); шаблонный git-репозиторий на класс + копия на тест вместо
  пересборки в каждом `setUp`. Файл локально: 16,38 с → 8,58 с
  (`test_every_test_file...` 5,05 → 1,25 с; exemptions почти ушёл из топа).
  Ассерты те же; сабтесты exemptions теперь только для файлов-кандидатов
  (остальные заведомо чисты по префильтру).
- [x] 2.2 Dispatcher-тесты ОЦЕНЕНЫ, не применено: 14 сценариев в 11 файлах —
  каждый осознанно в отдельном подпроцессе `python -c` (чистая проверка
  проводки). Слияние сценариев в один процесс экономит заметно только трём
  файлам с двумя сценариями (~7 с CPU суммарно) ценой риска протечек
  состояния (FSM, патчи модулей) между сценариями. При приоритете нужности
  над скоростью — не применяем.
- [x] 2.3 Симуляции рейда ОЦЕНЕНЫ замером, батчинг ОТКАЧЕН по факту:
  один Node-процесс на пачку игр ломает результаты — shipped-скрипт делит
  глобальное состояние между играми (первая игра совпадает, остальные
  расходятся); свежий процесс на игру семантически необходим. Кэш исходника
  и передача `source=` в `_play_one` замерены нейтральными (47,7 с против
  47,55 с базы) и откачены ради чистоты. Доминирует продовый QuickJS-
  `eval`+игра на каждый вызов — ускорение возможно только правкой прода
  (переиспользуемый контекст в `_play_one`), вне области этой задачи.

## Этап 3. Удаления (только утверждённые)

- [x] 3.1 `make_segment` вынесен в `tests/_trial_helpers.py`; импорты 7 файлов
  переключены; все 7 прогнаны локально — зелёные.
- [x] 3.2 Удалены 28 файлов зон.
- [x] 3.3 Удалены утверждённые островные файлы (9; этап 1.5).
- [x] 3.4 Чистка хвостов не потребовалась: множества `_suite_split` по-прежнему
  ссылаются на модули, импортируемые сохраняемыми тестами
  (`telegram_video_source_probe`, `ticker_trial`); `test_suite_split.py` зелёный;
  упоминаний удалённых файлов в `tests/README.md` нет.

## Этап 4. Проверка

- [x] 4.1 Локальный строгий прогон: зелёный — 1618 passed / 2781 subtests против
  1628 / 2840 до удалений (разница мала: большинство удалённого жило в
  `studio_video`, вне быстрого прогона).
- [x] 4.2 CI PR #540: core pass 1m51s (было 2m19s), studio pass 3m14s (было 3m55s)
  на настоящей MongoDB со строгими предупреждениями.
- [x] 4.3 Запись в `SESSION_NOTES.md` внесена; смержено после зелёного CI.

## Находки этапа 1

### Кандидаты зон (28 файлов, ~140 тестов)

bulletin duo: `test_bulletin_duo_cheeky_probe`, `test_bulletin_duo_content_probe`,
`test_bulletin_duo_probe`. Bulletin full: `test_bulletin_full_dialogue_trial`,
`test_bulletin_full_video_trial`, `test_bulletin_video_insert_trial`.
Telegram story: `test_telegram_story_continuous_trial`,
`test_telegram_story_fullscreen_trial`, `test_telegram_story_overlay_trial`,
`test_telegram_story_podcast_trial`. Podcast: `test_podcast_audio_trial`,
`test_podcast_video_trial`, `test_run_podcast_video_trial`.
Sensei: `test_sensei_hatch_trial`, `test_run_sensei_hatch_trial`.
Render: `test_combined_trial`, `test_edge_long_trial`, `test_gaze_trial_render`,
`test_hedgehog_trial`, `test_mouth_trial_render`, `test_sign_trial`.
News (эксперименты): `test_news_trial_bootstrap`, `test_news_trial_delivery`,
`test_news_bender_trial`, `test_news_soft_teeth_trial`,
`test_news_transition_trial`. Misc: `test_livliv_probe`,
`test_telegram_video_source_probe`.

### Обратные импорты

- `make_segment` (строка 15 `test_podcast_video_trial.py`) импортируют:
  `test_bulletin_layered_video`, `test_news_images`,
  `test_news_workflow_foundation`, `test_owner_manual_media`,
  `test_owner_program`, `test_single_story_studio`, `test_story_audio`
  (+ кандидат `test_combined_trial`). Решение — подшаг 3.1.
- Кандидаты импортируют сохраняемые тесты: `test_bulletin_full_dialogue_trial`
  ← `test_bulletin_dialogue_audio`; `test_bulletin_full_video_trial` ←
  `test_bulletin_pipeline`. Удаление импортёров сохраняемые не ломает.

### Симуляции рейда (`test_raid_daily_rivals.py`, 46,8 с)

- Каждый тяжёлый тест строит исходник JS-симуляции (`daily._simulation_source()`)
  заново и на каждую игру запускает отдельный `node`-процесс
  (`subprocess.run(['node'], input=source + call)`) — строки 150, 189, 237.
- Топ по времени: `test_completed_real_games_match_node...` (10,2 с),
  `test_spring_and_expanded_winter_star...` (10,0 с),
  `test_spring_rival_snapshots...` (5,3 с), `test_legacy_rival_games...` (4,2 с),
  `test_historical_simulations...` (3,5 с), `test_annual_cycle_simulator...` (3,0 с).
- Резерв без потери проверок: один Node-процесс на пачку игр, кэш исходника
  на класс, дедупликация игр между тестами.

### suite_split (15,2 с) и dispatcher-тесты

- `test_suite_split.py`: подпроцессы CLI `tests._suite_split`, `bash
  tests/_ci_filter.sh` (8+ тестов), `git` во временных репозиториях; топ —
  `test_every_test_file_belongs_to_exactly_one_bucket` (5,4 с),
  `test_raid_only_exemptions_remain_isolated` (4,3 с).
- Dispatcher: тесты с настоящей сборкой диспетчера по 2,5–3,0 с
  (`test_owner_*`, `test_general_bulletin_selection`, `test_documentation`,
  `test_snowball_handlers::test_dispatcher_registers...` — 4,9 с).

### Островные тесты вне probe/trial (9 файлов, 29 тестов)

Модули этих тестов недостижимы от живого кода (карта импортов от корней
`main.py`/`handlers`/`snowball`/`raid_api` и др.):

- `test_bulletin_recovery_inspect` → `news_prototype.bulletin_recovery_inspect`
- `test_digest_job` → `news_prototype.digest_job`
- `test_digest_video` → `news_prototype.digest_video`
- `test_gaze_planner` → `video_prototype.gaze_planner`, `multi_gaze_render`
- `test_guest_planner` → `video_prototype.gaze_planner`, `guest_planner`
- `test_resend_bulletin_power_preview` → `news_prototype.resend_bulletin_power_preview`
- `test_sensei_audition` → `news_prototype.sensei_audition`
- `test_sensei_voice_launcher` → `news_prototype.start_podcast_audio_trial`,
  `start_sensei_audition`
- `test_video_stress` → `video_prototype.stress`

## Последующая задача (решение владельца 2026-12-21): байткод в _play_one

- [x] Проба: compile + eval_bytecode в свежем контексте — результаты
  идентичны eval на 6 играх; 0,72 -> 0,61 с/игру. Переиспользуемый живой
  контекст опровергнут пробой: вторая игра падает («did not record its
  finished Daily Contract»), как и Node-батчинг.
- [x] Реализация: `_compiled_source` (lru_cache) в `raid_daily_rivals.py`;
  `_play_one` исполняет байткод в свежем контексте; сигнатура и вызывающие
  места не меняются.
- [x] Проверка локально: рейд-файл 47,55 -> 46,56 с, 37 passed (выигрыш
  python-only тестов ~12%; остальной шум — Node-подпроцессы).
- [x] CI и merge PR по этой задаче (core pass на настоящей MongoDB).

## Итог аудита (2026-12-21)

- Тестовых файлов: 205 -> 168; удалена 181 тест-функция ненужных (зоны проб +
  островные), прод-код прототипов не тронут.
- Ускорения: `test_suite_split.py` 16,38 -> 8,58 с локально; симуляции рейда
  −15% на игру через байткод в `_play_one` (продакшн); Node-батчинг и живой
  контекст опровергнуты замерами и не применены.
- CI: core/studio зелёные на настоящей MongoDB со строгими предупреждениями
  на каждом этапе (PR #540, #541, #542).
