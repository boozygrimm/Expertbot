# Шаблон нового ивента (event_template)

Каркас ежегодного события. Обновлён после [Пикника](../../docs/HANGAR_PICNIC.md) (#645). Его первоначальный `NEXT_EVENT_PLAN.md` — архив, не задание для следующего события. В шаблоне нет готового каталога, боевой таблицы, макета и серверного слияния прогресса. Их нужно реализовать по утверждённым ответам.

Перед копированием: `node --test miniapp_preview/event_template/template.test.mjs` из корня (Node 22). Это проверка каркаса во временном каталоге с имитацией сети и профиля. `test_snippets.mjs` — отдельные заготовки для тестов конкретного события.

## Как развернуть (порядок)

0. Заполнить `QUESTIONNAIRE.md` (владелец отвечает на вопросы §1–§9,
   агент собирает план, владелец утверждает) — вопросы определяют даты,
   механику и состав пака; содержательные пробелы (сцена, музыка, каталоги)
   генерация достраивает по ответам, каркас же (циклы, вкладки, retire,
   гардероб, дебаг-контракт) уже собран в шаблоне.
1. Придумать имя события `your_event` (короткое, латиница) и цикл:
   `START_MD`, `END_MD` (может быть в следующем году), `RETIRE_MD`
   (или `null`), `DOWNLOAD_LEAD_DAYS` (дефолт 7) — всё в
   `foundation.mjs`, год нигде не хардкодится.
2. Разложить файлы по местам и переименовать токены (см. карту ниже).
3. Нарисовать арт → собрать пак билдером → вписать SHA манифеста в загрузчик.
4. Вставить HTML-хосты и модалки (карта ниже), CSS-блок (копия весеннего,
   переименовать классы, свой z-index).
5. Зарегистрировать модуль в бандле, хуки в `init_onboarding.js`
   (включая гардеробные!), ползунки в `DEV_EVENT_BLOCKS`.
6. Вставить тестовые блоки из `test_snippets.mjs` в `miniapp_preview/test.mjs`.
7. Прогнать: `python3 miniapp_preview/tools/build_your_event_pack.py --check`,
   сборка приложения, полный сьют, QA по датам (чек-лист внизу).

## Карта файлов

| Файл шаблона | Куда кладём | Что заменить |
|---|---|---|
| `foundation.mjs` | `miniapp_preview/holiday_foundation/your_event.mjs` | Slug, `*_MD` даты цикла, `FIRST_CYCLE_YEAR`, `YOUR_EVENT_TRAIL_IDS` |
| `pack_loader.mjs` | `miniapp_preview/src/your_event_pack.mjs` | `MANIFEST_SHA` после сборки пака, `ROOT`, `PACK_IDS`, ключи БД/событий |
| `build_pack.py` | `miniapp_preview/tools/build_your_event_pack.py` | Список ассетов `SOURCE_ITEMS` |
| `event_module.js` | `miniapp_preview/src/your_event.js` | Каталог предметов, вкладки, тексты, механика дропа |
| `test_snippets.mjs` | вставить в `miniapp_preview/test.mjs` | Имена функций/констант события |

## Карта размещения блоков (DOM)

Единственный источник правды в коде — `YOUR_EVENT_DOM` в `event_module.js`.
Ниже — та же карта человеческим языком. Все хосты живут в
`raid_magitech.html`.

### Гараж (экран `.picker-main`, порядок сверху вниз)

| # | Блок | Место в разметке | Id / класс (шаблон → живые прецеденты) | Когда виден |
|---|---|---|---|---|
| 1 | Фон гаража | `.garage-bg` (абсолют, z=0) | — | всегда |
| 2 | Виньетка | `.vignette` (абсолют, z=1, pointer-events none) | — | всегда |
| 3 | Декор-сцена ивента | сразу после снежного канваса и ёлочного оверлея, абсолютный слой под контентом | `garage-your-event-scene` / `.garage-your-event-scene` (прецеденты: `garage-valentine-scene`, `garage-spring-scene`) | только когда ивент жив (`stage=active` в окне) |
| 4 | Заголовок, инструменты, рация, OTA-баннеры | обычный поток | — | всегда |
| 5 | Баннер ёлки | поток, после рации | `garage-seasonal-banner` | по своим правилам ёлки |
| 6 | **Строка ивента** | поток, сразу после ёлочного баннера, перед соседними ивентами и `.picker-grid` | `your-event-garage-row` → `spring-garage-row` / `valentine-garage-row` | `stage=active`, в окне, не убран в этом сезоне |
| 7 | Кнопка открытия | внутри строки, слева | `your-event-garage-button` (span label + meta-прогресс + каретка `›`) | как строка |
| 8 | Кнопка музыки (опц.) | внутри строки, справа от кнопки | `your-event-music-btn` + `your-event-music-art` | пак готов и музыка есть |
| 9 | Статичная строка-подсказка | сразу после строки ивента, отдельный div | `your-event-garage-pending` | стадия `artifact_found` (ивент ещё не активен) |
| 10 | Сетка мехов | `.picker-grid` | — | всегда |

- Строка — flex (`display:flex; align-items:stretch; gap:6px`), кнопка
  тянется на всю ширину строки. Подпись прогресса — второй `<span>`
  внутри кнопки (`n/max`).
- Сцена-декор: шкафы/объекты стоят внизу экрана (`bottom:0`), у весны
  подняты на 56px над нижним баром гаража (`.spring-garage-cabinets
  {bottom:56px}`) — иначе нижний ряд перекрыт. Гараж целиком —
  `min-height:100dvh; overflow:hidden`: декорация не должна выходить
  за вьюпорт и не должна перехватывать клики (`pointer-events:none`
  на слое объектов).

### Модалки (конец `<body>`, перед бандл-скриптом)

У каждого окна — свой оверлей-div (весенний прецедент; ёлка одна на всё).
Каркас у всех окон один:

```
<div class="{event}-modal" id="{event}-modal" role="dialog" aria-modal="true"
     aria-labelledby="{event}-modal-title" hidden>
  <div class="{event}-card">
    <header class="{event}-header">
      <h3 id="{event}-modal-title">…</h3>
      <button class="menu-x-close {event}-close-btn" id="{event}-close" aria-label="…">×svg</button>
    </header>
    <div class="{event}-tabs" id="{event}-tabs" role="tablist" hidden>
      <button class="{event}-tab is-active" role="tab" id="{event}-tab-showcase"
              data-your-event-tab="showcase" aria-selected="true"
              aria-controls="garage-your-event-banner">🌷 Витрина</button>
      …
    </div>
    <div class="{event}-body" id="garage-your-event-banner"></div>
  </div>
</div>
```

| Окно | Id (шаблон) | Вкладки | Тело |
|---|---|---|---|
| Главное окно ивента | `your-event-modal` | да (см. ниже) | `garage-your-event-banner` (исторический id, у всех трёх ивентов он же — не чинить) |
| Финал события | `your-event-final-modal` | нет | `your-event-final-body` |
| Выбор сувенира | `your-event-souvenir-modal` | нет | `your-event-souvenir-body` |
| Капсула/награда (опц.) | `your-event-capsule-modal` | нет | `your-event-capsule-body` |
| Сюжетный диалог (опц.) | `your-event-surprise-modal` | нет | `your-event-surprise-body` |

Ёлочный вариант: одна модалка `seasonal-modal` на всё (уборка
подтверждается подменой тела через `showSeasonalModalContent`). Для
нового ивента бери весенний вариант — отдельные оверлеи, проще гейты.

### Высота и размеры окон (сверено по CSS всех трёх ивентов)

| Элемент | Значение | Откуда |
|---|---|---|
| Гараж целиком | `min-height:100dvh; overflow:hidden` | `.garage` |
| Оверлей модалки | `position:fixed; inset:0; padding:12px`, центровка flex, затемнение `rgba(…, .84–.965)` | `.seasonal/.valentine/.spring-modal` |
| Карточка окна | `width:min(440px,100%); max-height:calc(100dvh − 24px); display:flex; flex-direction:column; border-radius:18px; overflow:hidden` | все три `.…-card` |
| Шапка | flex space-between, `padding:12px 14px`, заголовок 16px; весна дополнительно жмёт `#spring-modal .spring-header{padding:6px 12px}` и крестик 34px | `.…-header` |
| Крестик | 40×40 (весна), SVG 16×16 | `.spring-close-btn` |
| Ряд вкладок | `display:flex; gap:6px; padding:8px 12px`, горизонтальный скролл при нехватке места (`overflow-x:auto`, скроллбар спрятан) | `.valentine/spring-tabs` |
| Вкладка | `min-height:40px` (весна/ёлка) – `44px` (валентинка), `padding:7px 6px`, шрифт 11.5px, `white-space:nowrap` | `.…-tab` |
| Тело окна | `flex:1`-колонка с `overflow-y:auto`, padding 12px; у весны `display:flex;flex-direction:column;gap:10px` и `padding-bottom:64px` (не залезать под нижний бар) | `.…-body` |
| z-index окон | ёлка 95, валентинка 96, весна 98 → новому ивенту свободный из диапазона 95–99 (финал/сувенир/капсула — тем же z, что главное окно: они не открыты одновременно) | `.…-modal` |

Правила вкладок:

- первая вкладка — витрина (`showcase`), дальше по смыслу ивента
  (валентинка: подарки/письма; весна: цветы/задания/икебаны — 4 вкладки
  уже требуют скролла ряда, это нормально);
- ряд вкладок `hidden`, пока ивент не активен (стадия не `active` или
  событие убрано в этом сезоне) — тело при этом показывает архивный вид;
- кнопка вкладки: `role=tab`, `aria-selected`, `aria-controls` на id
  тела, класс `is-active` на выбранной; переключатель перерисовывает
  только тело;
- условные вкладки (как печеньки у ёлки) — атрибут `hidden` на самой
  кнопке.

### Гардероб («Облик») и боевые следы

- Запись выбора сувенира живёт в гардеробе и видна, только пока
  `isYourEventSouvenirPending()`; после выбора запись исчезает.
- Архив следов enforced **строго** (решение владельца 2026-12-24):
  архивный след не рендерится в гардеробе, его нельзя надеть, он не
  виден в бою и не светится в активных косметиках. Точки проводки —
  шаг 6 чек-листа ниже (пропуск любой из них = след снова надевается).

## Календарь и годовые циклы

Всё решает `foundation.mjs` по дате; год нигде не захардкожен:

- `yourEventDates(year)` — download (`START − lead`), start, retire
  (опц.), end (может лежать в следующем году);
- `yourEventCycleYearAt(now)` — текущий цикл: год, чей download
  открылся последним (в январе это прошлогодний сезон — как у ёлки);
- `yourEventFinishedCycleYearAt(now)` — последний ЗАВЕРШЁННЫЙ цикл.
  Постсезон (архив следов, выбор сувенира) привязан к нему, а не к
  календарному году: в январе сувенир прошлого сезона ещё выбирается,
  окно закрывается со стартом следующего ивента;
- `yourEventCalendar(year, now)` — периоды
  `before_download → download_only → event → extended_event → after_event`
  и флаги `mayRequestPack / canDropOrCollectLoot / canVoluntarilyComplete`;
- прогресс — per-year бакеты `years[<cycleYear>]` в одном блобе
  (`raid:your_event:v1`); лут со старым годом ивента коллектор отклоняет;
- запись уборки (`retire`) одна на блоб, но действует только в своём
  сезоне: `isYourEventRetired` сравнивает сезоны, облачный мерж между
  сезонами берёт более позднюю запись (фикс 2026-12-24).

## Дебаг-ползунки (единый контракт)

Событие экспортирует `applyDevYourEventProgress` / `readDevYourEventProgress`
(см. `event_module.js`), а в `src/dev_tools.js` добавляется блок в
`DEV_EVENT_BLOCKS`: main-счётчик (обычно 0–20, с пресетами) +
дополнительные поля. Сид обязан ставить ровно N, без «+запас» (§19.11).

- reader отдаёт `{ pack, inWindow, ... }`, где `inWindow` — окно загрузки
  пака (`mayRequestYourEventPack` текущего цикла); `apply` вне окна
  отклоняет запись (`not_in_window`), сид пишет в бакет ТЕКУЩЕГО цикла;
- поле включается только в окне и с готовым паком:
  `enabled: state => state.inWindow && state.pack === 'ready'`;
- подпись значения: вне окна — общий ключ `devOutOfSeason` («Вне сезона»),
  в окне без пака — `devYourEventPackMissing` («Пак не загружен»),
  иначе счётчик. EN-ключи — в `src/locale_en.js` в том же PR.

## Регистрация в сборке (не пропустить — §19.10)

1. `src/your_event_pack.mjs` и `src/your_event.js` — в `JS_SOURCES`
   билдера приложения; `holiday_foundation/your_event.mjs` — в `SOURCES`
   билдера (иначе fingerprint бандла не узнает об изменениях).
2. Файлы пака в `content/holidays/your_event/v1/` — **не** в `SOURCES`:
   пак не должен попадать в OTA-манифест.
3. URL ассетов бандла (если есть) — только через токены билдера
   + зеркало в тесте бандла. Голый путь в `SOURCES` URL не версионирует.
4. HTML: хосты гаража (строка 6–9 карты) и модалки перед `<script>`
   бандла; CSS-блок — клон весеннего с переименованными классами и
   своим z-index (таблица высот выше).
5. `init_onboarding.js`: `initYourEvent()` + регистрация в адвент-хуки:
   `isYourEventTrailArchived`, `isYourEventSouvenirPending` (как
   `springSouvenirPending: () => is…Pending()`), `openYourEventSouvenir`;
   плюс `registerYourEventHooks({ onProgressChanged })` и облачный мерж
   блоба (per-year бакеты + `mergeYourEventRetireRecords`).
6. **Гардероб (шаг нельзя пропустить, фикс 2026-12-24):**
   `HOOKS.isYourEventTrailArchived` должен потребляться в
   `advent_cosmetics.js` во всех местах, где живут остальные архивы:
   `trailUsableNow` (видимость вкладки/чипов), `renderStyleTab` (флаг
   archived), `equipCosmetic` (запрет надевания), `getActiveCosmeticsState`
   (активный вид) и `activeCombatCosmetic` (бой). В шаблоне это
   оформлено тестом-сниппетом с source-ассертами.
7. `COSMETIC_TRAILS`: id следов события совпадают с
   `YOUR_EVENT_TRAIL_IDS` в фундаменте.
8. `dev_tools.js`: блок в `DEV_EVENT_BLOCKS` + ключи в `locale_en.js`.

9. `cloud_api.js`: при `yourEventSyncPaused()` не отправлять и не подмешивать блок события. Не отключать остальные блоки. Прогресс после ползунка хранит `eventStorage()` в памяти по профилю. Не писать в обход него, не разблокировать настоящую косметику.
10. `registerYourEventHooks({ onCalendarChanged })`: обновить поле после смены даты и добровольного выхода. В обработке поля и восстановления сейва проверить `isExpiredYourEventLoot(loot)` для **своих** клеток и заменить просроченные обычной плиткой без награды. Не удалять добычу лишь потому, что пак не готов. Образец: `renderBoard` в `src/board_combat.js`.
11. Для превью следа поставить `data-your-event-trail` на карточку внутри окна. `observeTrailCards` уже подключён при открытии, смене вкладки и возврате с фона. После перерисовки наград вызвать его повторно. Для SVG по образцу Валентина добавить в CSS (с заменой slug):

```css
[data-your-event-trail].is-motion-visible :is(.trail-path-dash, .trail-orbit, .trail-tip) {
  animation-play-state: running;
}
```

## QA по датам (перед релизом)

- `downloadAt − 1` / `downloadAt`: пак не качается раньше, качается в день;
- `startAt − 1` / `startAt`: дропы и модалка спят до старта даже с активным сейвом;
- `retireAt`: кнопка уборки/добровольного завершения появляется;
- `endAt − 1` / `endAt`: всё закрывается, пак эвиктится, строки уходят из гаража;
- январь после `endAt`: сувенир прошлого цикла ещё выбирается, архив следов держится;
- старт следующего цикла: окно выбора закрылось, следы — по правилам нового цикла;
- вне сезона целиком (июнь для зимнего ивента и т.п.): гардероб не предлагает ничего архивного.

Дополнительно: [пограничные сценарии §24](../../SEASONAL_EVENT_PLAYBOOK.md). Проверять первый год и повторный запуск без ручного флага.

## Красные линии из граблей

- Логика и выбор сувенира не зависят от загруженного пака (§19.7).
- До START ивент спит целиком; после END — тоже (§19.8). Год цикла
  резолвится по дате; прошлогодняя запись уборки не закрывает новый сезон.
- Пустое/settled окно не открывается; гардероб показывает только
  доступное сейчас (§19.9) — архивный след не рендерится и не надевается.
- Постсезон живёт у последнего завершённого цикла до старта следующего
  ивента — не привязывай архив/сувенир к текущему календарному году.
- Запиненный пак v1 неизменяем: новый арт — v2 или ассет бандла (§19.10).
- Дебаг-ползунки живут только в окне пака: вне сезона серые с подписью
  «Вне сезона», сид вне окна отклоняется (`not_in_window`) (§19.11).
- Dev-часы клампят смещение ±366 дней: «январь следующего года» и
  дедлайны проверяй явным `nowMs` в функциях, а не сдвигом часов.
