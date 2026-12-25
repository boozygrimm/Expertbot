// «Снежки · Крепость» — снежная Mini App (Этап E).
// Чистый ванильный JS без зависимостей: собирается esbuild в один IIFE.
// Данные — только с /api/snowball/* по подписанному Telegram initData.

const DEFAULT_API = 'https://expertbot-mgiw.onrender.com';
const API_PREFIX = '/api/snowball';
const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const LANG_KEY = 'snowball_lang';

const PLATE_KEYS = ['warehouse', 'workshop', 'range', 'polygon', 'press', 'heater', 'walls'];
// Вторичные карточки крепости: в режиме сцены они скрыты и открываются
// шторками с рельса, в режиме «списком» показываются как обычный стек.
const PANEL_CARDS = ['card-storage', 'card-status',
  'card-journal', 'card-achievements', 'card-top'];
const LEVEL_ROMAN = ['—', 'I', 'II', 'III', 'IV', 'V'];
const BRANCH_UNITS = {
  warehouse: 'places', workshop: 'percent', range: 'pp', polygon: 'effects',
  press: 'seconds', heater: 'seconds', walls: 'pp',
};
// Арт-кит сцены (Этап G) лежит рядом со страницей на GitHub Pages:
// снежная страница в корне, спрайты — в `snowball_art/` (см. manifest.json).
const ART_DIR = 'snowball_art/';
const ART_MANIFEST = ART_DIR + 'manifest.json';
const VIEW_KEY = 'snowball_view';
// Уровень ветки 0–5 → стадия спрайта; совпадает с manifest.level_to_stage.
const DEFAULT_LEVEL_TO_STAGE = [1, 1, 1, 3, 3, 5, 5];

// Небольшие советы в одном и том же порядке на обоих языках.
const TIP_INTERVAL_MS = 20000;
const GAME_TIPS = {
  ru: [
    '❄️ Ответь на сообщение командой «снежок», чтобы бросить в игрока.',
    '🎲 «снежок рандом» выбирает случайную размороженную цель.',
    '👥 «снежок в чат 3» бросает максимум в трёх участников беседы.',
    '🎯 Серия тратит все снежки и заканчивается на первом результате не «мимо».',
    '⏳ После прицельной заморозки повторный прицельный бросок в цель — через 12 часов.',
    '🧊 При заморозке бросать нельзя, но лепить и улучшать постройки можно.',
    '🧤 Ручная лепка готовит снежок и сокращает оставшуюся заморозку на 10 секунд.',
    '⚡ +1 энергия за заморозку размороженной цели; ещё +1 — за новый для неё эффект.',
    '✨ Один и тот же активный эффект на цели не даёт повторный бонус энергии.',
    '🏗️ Энергия улучшает постройки; скачки уровня строятся по одному заказу.',
    '📦 Склад увеличивает запас, а Мастерская ускоряет производство.',
    '🛡️ Стены снижают шанс заморозки, Обогрев сокращает её время.',
    '🏰 «форт» показывает крепость, а «-форт» скрывает её от других.',
    '📅 Сезон длится с 1 октября до 1 мая по UTC.',
  ],
  en: [
    '❄️ Reply to a message with /snowball to throw at that player.',
    '🎲 /snowball random picks a random unfrozen target.',
    '👥 /snowball in chat 3 targets up to three chat members.',
    '🎯 A series spends all snowballs and ends on the first result that is not a miss.',
    '⏳ After a targeted freeze, wait 12 hours before targeting that player again.',
    '🧊 While frozen, you cannot throw, but you can craft and upgrade buildings.',
    '🧤 Manual crafting makes a snowball and reduces remaining freeze by 10 seconds.',
    '⚡ Earn 1 energy for freezing an unfrozen target, plus 1 for an effect not active on them.',
    '✨ Reapplying the same active effect to a target gives no extra effect energy.',
    '🏗️ Spend energy on buildings; level jumps are built one at a time.',
    '📦 The warehouse increases capacity; the workshop speeds up production.',
    '🛡️ Walls reduce the chance of being frozen; the heater shortens freezes.',
    '🏰 /форт shows a fortress; -форт hides yours from other players.',
    '📅 The season runs from October 1 to May 1 UTC.',
  ],
};

const STRINGS = {
  ru: {
    title: 'Снежки · Крепость',
    loading: 'Загружаем крепость…',
    loginTitle: 'Открой крепость из Telegram',
    loginBody: 'Эта страница работает только внутри Telegram: нажми «Снежки» в меню бота или отправь боту /крепость.',
    errorTitle: 'Не получилось загрузить крепость',
    retry: 'Повторить',
    refresh: 'Обновить',
    demoNotice: 'Демо-режим предпросмотра: данные ненастоящие.',
    offseasonTitle: 'Сезон закрыт',
    offseasonBody: 'Снежки живут с 1 октября по 1 мая. Новый сезон откроется {when}.',
    offseasonHint: 'Журнал прошлого сезона останется в чатах, а запасы начнутся заново.',
    storage: 'Запас снежков',
    stockOf: 'из {cap} на складе',
    stockProgressFull: 'Склад полон — бросай снежки в чатах!',
    stockProgressNext: 'До следующего снежка: {time}',
    stockProgressUpdating: 'Обновляем запас…',
    stockProgressUnknown: 'Обнови данные, чтобы увидеть таймер.',
    productionHint: 'Снежок лепится сам: {time} на штуку (≈ {perHour}).',
    perHourUnit: 'шт/ч',
    frozenPill: 'Заморожен',
    craftStart: 'Лепить снежок вручную',
    craftOpen: 'Лепить',
    craftBusy: 'Лепится… осталось {time}',
    craftReady: 'Лепка готова — забери снежок!',
    craftCollect: 'Забрать снежок',
    craftHintWarm: 'Готовая лепка сокращает оставшуюся заморозку на 10 с.',
    craftHintBase: 'Ручная лепка занимает {time}.',
    status: 'Состояние',
    frozenLine: 'Заморозка ещё {time} — обычные броски и серии в чатах под запретом. Производство и ручная лепка продолжаются.',
    frozenNone: 'Не заморожен.',
    effectLine: 'Эффект: {title} (ещё {time})',
    effectNone: 'Смешного эффекта нет.',
    energyLabel: 'Энергия',
    energyHint: 'Энергия: +1 за заморозку размороженной цели и +1 за эффект, который на ней не действует.',
    visibility: 'Крепость для других',
    visibilityVisible: 'Открыта: другие могут посмотреть карточку крепости.',
    visibilityHidden: 'Скрыта: другие не могут посмотреть карточку крепости.',
    visibilityShow: 'Сделать открытой',
    visibilityHide: 'Скрыть крепость',
    buildingsHint: 'Энергия тратится на постройки: подуровни вступают сразу, скачки уровня (I–V) робот строит по одному заказу.',
    branch_warehouse: 'Склад',
    branch_workshop: 'Мастерская',
    branch_range: 'Тир',
    branch_polygon: 'Полигон',
    branch_press: 'Пресс',
    branch_heater: 'Обогрев',
    branch_walls: 'Стены',
    curWarehouse: '{value} мест на складе',
    curWorkshop: '+{value}% к производству',
    curRange: '+{value} п.п. к шансу «Замёрз»',
    curPolygon: 'открыто эффектов: {value} из 25',
    curPress: '{value} с к заморозке',
    curHeater: '−{value} с входящей заморозки',
    curWalls: '−{value} п.п. к шансу «Замёрз» по тебе',
    nextWarehouse: '+{gain} мест',
    nextWorkshop: '+{gain}% к производству',
    nextRange: '+{gain} п.п. к шансу «Замёрз»',
    nextPolygon: 'новый эффект: {title}',
    nextPress: '+{gain} с к заморозке',
    nextHeater: '−{gain} с входящей заморозки',
    nextWalls: '−{gain} п.п. к шансу «Замёрз» по тебе',
    levelShort: 'Ур. {level}',
    stepShort: 'шаг {step}/{max}',
    nextPrefix: 'Далее',
    nextNone: 'Ветка прокачана до предела',
    buildButton: 'Улучшить · {price}',
    upgradeDone: '{branch}: шаг {step} — готово!',
    upgradeStarted: '{branch}: скачок уровня строится · {time}',
    buildingHere: 'Строится… {time}',
    buildBanner: 'Робот строит: {branch} до уровня {level} · осталось {time}',
    buildJumpHint: 'скачок уровня: {time}',
    notEnoughEnergy: 'Не хватает Энергии: нужно {price}, есть {energy}.',
    branchComplete: 'Ветка уже прокачана до предела.',
    buildInProgressError: 'Робот ещё строит — дождись окончания стройки.',
    journal: 'Журнал сезона',
    journalEmpty: 'Пока пусто: брось кому-нибудь снежок в чате.',
    top: 'Топ последней беседы',
    topEmpty: 'Ты ещё не бросал снежки в чатах этого сезона.',
    topChat: 'Беседа: {chat}',
    topXp: '{xp} XP',
    massChat: 'по чату',
    someone: 'игрок',
    outcomeMiss: 'мимо',
    outcomeHit: 'попал',
    outcomeFreeze: 'заморозил',
    outcomeDodge: 'уклонился',
    streak: '×{n}',
    eventFreeze: 'заморожен',
    eventEnergy: 'энергия +{n}',
    roomCraft: 'Лепка снежка',
    roomFrozen: 'Заморожен до {time}',
    roomFrozenEnded: 'тебя разморозили',
    requestFailed: 'Не получилось, попробуй ещё раз.',
    moduleDisabled: 'Снежки сейчас выключены.',
    rateLimited: 'Слишком часто, подожди немного.',
    craftAlready: 'Лепка уже идёт.',
    warehouseFull: 'Склад полон.',
    seasonClosed: 'Сезон закрыт.',
    timeHours: '{h} ч {m} мин',
    timeMin: '{m} мин',
    timeSec: '{s} с',
    timeDays: '{d} д {h} ч',
    sceneTitle: 'Сцена крепости',
    sceneHint: 'Нажми на постройку, чтобы открыть карточку прокачки.',
    sceneRobot: 'Робот-строитель — нажми, и он кинет снежок прямо в экран',
    sceneLoading: 'Загружаем сцену…',
    sceneBuilding: 'Строится… {time}',
    closeCard: 'Закрыть',
    viewCap: 'Вид',
    modeLabel: 'Вид построек',
    railStatus: 'Состояние',
    railJournal: 'Журнал',
    railTop: 'Топ',
    railAchievements: 'Достижения',
    achievements: 'Достижения',
    achievementsSummary: 'Получено {n} из {m}',
    achievementsEmpty: 'Пока нет ни одного достижения — бросай снежки и строй крепость.',
    achievementNew: '🏅 Новое достижение: {title}',
  },
  en: {
    title: 'Snowballs · Fortress',
    loading: 'Loading your fortress…',
    loginTitle: 'Open the fortress from Telegram',
    loginBody: 'This page works only inside Telegram: tap “Snowballs” in the bot menu or send /крепость to the bot.',
    errorTitle: 'Could not load the fortress',
    retry: 'Retry',
    refresh: 'Refresh',
    demoNotice: 'Preview demo mode: fake data.',
    offseasonTitle: 'Season is closed',
    offseasonBody: 'Snowballs live from October 1 to May 1. The new season opens {when}.',
    offseasonHint: 'The old season journal stays in chats; stock starts from zero.',
    storage: 'Snowball stock',
    stockOf: 'of {cap} in the warehouse',
    stockProgressFull: 'Warehouse is full — throw snowballs in chats!',
    stockProgressNext: 'Next snowball in {time}',
    stockProgressUpdating: 'Updating stock…',
    stockProgressUnknown: 'Refresh to see the production timer.',
    productionHint: 'A snowball crafts itself every {time} (≈ {perHour}).',
    perHourUnit: 'pcs/h',
    frozenPill: 'Frozen',
    craftStart: 'Craft a snowball manually',
    craftOpen: 'Craft',
    craftBusy: 'Crafting… {time} left',
    craftReady: 'Crafting is done — take the snowball!',
    craftCollect: 'Take the snowball',
    craftHintWarm: 'A completed craft reduces any remaining freeze by 10 s.',
    craftHintBase: 'Manual crafting takes {time}.',
    status: 'Status',
    frozenLine: 'Frozen for {time} more.',
    frozenNone: 'Not frozen.',
    effectLine: 'Effect: {title} ({time} left)',
    effectNone: 'No silly effect.',
    energyLabel: 'Energy',
    energyHint: 'Energy: +1 for freezing an unfrozen target and +1 for an effect not active on them.',
    visibility: 'Fortress visibility',
    visibilityVisible: 'Visible: other players can view your fortress card.',
    visibilityHidden: 'Hidden: other players cannot view your fortress card.',
    visibilityShow: 'Make visible',
    visibilityHide: 'Hide the fortress',
    buildingsHint: 'Spend Energy on buildings: sublevels apply instantly, level jumps (I–V) are built by the robot one order at a time.',
    branch_warehouse: 'Warehouse',
    branch_workshop: 'Workshop',
    branch_range: 'Range',
    branch_polygon: 'Polygon',
    branch_press: 'Press',
    branch_heater: 'Heater',
    branch_walls: 'Walls',
    curWarehouse: '{value} warehouse slots',
    curWorkshop: '+{value}% production',
    curRange: '+{value} pp freeze chance',
    curPolygon: 'effects unlocked: {value} of 25',
    curPress: '+{value} s freeze',
    curHeater: '−{value} s incoming freeze',
    curWalls: '−{value} pp freeze chance on you',
    nextWarehouse: '+{gain} slots',
    nextWorkshop: '+{gain}% production',
    nextRange: '+{gain} pp freeze chance',
    nextPolygon: 'new effect: {title}',
    nextPress: '+{gain} s freeze',
    nextHeater: '−{gain} s incoming freeze',
    nextWalls: '−{gain} pp freeze chance on you',
    levelShort: 'Lv. {level}',
    stepShort: 'step {step}/{max}',
    nextPrefix: 'Next',
    nextNone: 'Branch is fully upgraded',
    buildButton: 'Upgrade · {price}',
    upgradeDone: '{branch}: step {step} — done!',
    upgradeStarted: '{branch}: level jump is being built · {time}',
    buildingHere: 'Building… {time}',
    buildBanner: 'Robot is building: {branch} to level {level} · {time} left',
    buildJumpHint: 'level jump: {time}',
    notEnoughEnergy: 'Not enough Energy: need {price}, have {energy}.',
    branchComplete: 'This branch is already fully upgraded.',
    buildInProgressError: 'The robot is still building — wait for it to finish.',
    journal: 'Season journal',
    journalEmpty: 'Nothing yet: throw a snowball at someone in a chat.',
    top: 'Top of your latest chat',
    topEmpty: 'You have not thrown snowballs in chats this season yet.',
    topChat: 'Chat: {chat}',
    topXp: '{xp} XP',
    massChat: 'to the chat',
    someone: 'player',
    outcomeMiss: 'miss',
    outcomeHit: 'hit',
    outcomeFreeze: 'froze',
    outcomeDodge: 'dodged',
    streak: '×{n}',
    eventFreeze: 'frozen',
    eventEnergy: 'energy +{n}',
    roomCraft: 'Snowball crafting',
    roomFrozen: 'Frozen until {time}',
    roomFrozenEnded: 'the frost is gone',
    requestFailed: 'Something went wrong, try again.',
    moduleDisabled: 'Snowballs are disabled right now.',
    rateLimited: 'Too often, wait a bit.',
    craftAlready: 'Crafting is already in progress.',
    warehouseFull: 'Warehouse is full.',
    seasonClosed: 'Season is closed.',
    timeHours: '{h} h {m} min',
    timeMin: '{m} min',
    timeSec: '{s} s',
    timeDays: '{d} d {h} h',
    sceneTitle: 'Fortress scene',
    sceneHint: 'Tap a building to open its upgrade card.',
    sceneRobot: 'Builder robot — tap it and it will throw a snowball at the screen',
    sceneLoading: 'Loading the scene…',
    sceneBuilding: 'Building… {time}',
    closeCard: 'Close',
    viewCap: 'View',
    modeLabel: 'Buildings view',
    railStatus: 'Status',
    railJournal: 'Journal',
    railTop: 'Top',
    railAchievements: 'Achievements',
    achievements: 'Achievements',
    achievementsSummary: 'Unlocked {n} of {m}',
    achievementsEmpty: 'No achievements yet — throw snowballs and build your fortress.',
    achievementNew: '🏅 New achievement: {title}',
  },
};

const ERROR_KEYS = {
  module_disabled: 'moduleDisabled',
  rate_limited: 'rateLimited',
  manual_craft_active: 'craftAlready',
  warehouse_full: 'warehouseFull',
  season_closed: 'seasonClosed',
  not_enough_energy: 'notEnoughEnergy',
  branch_complete: 'branchComplete',
  build_in_progress: 'buildInProgressError',
};

function normalizeLang(raw) {
  const code = String(raw || '').toLowerCase();
  if (code.startsWith('en')) return 'en';
  // Черновой код оставляем только когда пакет уже загружен: без строк
  // лучше показать понятный RU, чем упасть на отсутствующем словаре.
  if (PLANNED_LOCALES.includes(code) && STRINGS[code]) return code;
  return 'ru';
}


// Черновые пакеты не появляются в выборе и не загружаются при старте.
// Версия совпадает с первыми 12 символами sha256 файла и проверяется тестом.
const LOCALE_PACKS = Object.freeze({
  uk: Object.freeze({ path: 'snowball_miniapp/locales/uk.json', version: 'e6a74368bf44' }),
  fa: Object.freeze({ path: 'snowball_miniapp/locales/fa.json', version: '8247f2bb9aa8' }),
  it: Object.freeze({ path: 'snowball_miniapp/locales/it.json', version: '7de6e962b6f1' }),
  es: Object.freeze({ path: 'snowball_miniapp/locales/es.json', version: 'af8dfd08ec06' }),
  pt: Object.freeze({ path: 'snowball_miniapp/locales/pt.json', version: '7ef54d9303a9' }),
  fr: Object.freeze({ path: 'snowball_miniapp/locales/fr.json', version: '5faafd7aec70' }),
  de: Object.freeze({ path: 'snowball_miniapp/locales/de.json', version: '4bba442065df' }),
});
const PLANNED_LOCALES = Object.freeze(['uk', 'fa', 'it', 'es', 'pt', 'fr', 'de']);
// Сверяется с серверным реестром эффектов отдельным тестом.
const LOCALE_EFFECT_IDS = Object.freeze([
  'sneeze', 'shiver', 'frost', 'icicles', 'red_nose', 'chattering', 'snow_in_boot', 'hiccups', 'goosebumps',
  'snot_icicle', 'numb_ears', 'snowman', 'snow_mustache', 'icy_hair', 'frozen_phone', 'penguin_turn',
  'cold_coffee', 'penguin_walk', 'snow_angel', 'frosty_breath', 'polar_bear', 'ice_brows', 'nose_icicle',
  'snow_beard', 'icy_sneakers', 'snowflake_tongue', 'blizzard_head', 'cold_fingers', 'blue_lips',
  'brain_freeze', 'chilly_chair', 'snow_hat', 'icy_glasses', 'ice_cream_king',
]);
// Сверяется с серверным реестром `snowball/achievements.py` отдельным тестом.
const LOCALE_ACHIEVEMENT_IDS = Object.freeze([
  'first_throw', 'throws_10', 'throws_50', 'throws_250',
  'first_freeze', 'freezes_25', 'freezes_100', 'many_targets',
  'dodge_10', 'counter_10',
  'seen_base_effects', 'seen_20_effects', 'seen_all_effects',
  'effect_dupe', 'triple_wrap', 'stack_master',
  'first_upgrade', 'energy_100', 'energy_1000', 'craft_10',
  'xp_500', 'xp_2000', 'branch_max', 'fortress_master',
]);
const LOCALE_EFFECT_TITLES = Object.create(null);
const LOCALE_ACHIEVEMENT_TEXTS = Object.create(null);
const LOCALE_DIRECTIONS = Object.create(null);

function localeVariables(text) {
  return [...new Set(text.match(/\{[A-Za-z_][A-Za-z0-9_]*\}/g) || [])].sort();
}

function validateLocalePayload(pack) {
  const errors = [];
  if (!pack || typeof pack !== 'object' || Array.isArray(pack)) return ['pack must be an object'];
  if (!PLANNED_LOCALES.includes(pack.language)) errors.push('unsupported language');
  if (pack.direction !== (pack.language === 'fa' ? 'rtl' : 'ltr')) errors.push('invalid direction');
  const strings = pack.strings;
  if (!strings || typeof strings !== 'object' || Array.isArray(strings)) {
    errors.push('strings must be an object');
  } else {
    for (const [key, base] of Object.entries(STRINGS.en)) {
      const text = strings[key];
      if (typeof text !== 'string' || !text.trim()) errors.push(`missing string: ${key}`);
      else if (JSON.stringify(localeVariables(text)) !== JSON.stringify(localeVariables(base))) {
        errors.push(`incorrect placeholders: ${key}`);
      }
    }
    for (const key of Object.keys(strings)) {
      if (!Object.prototype.hasOwnProperty.call(STRINGS.en, key)) errors.push(`unknown string: ${key}`);
    }
  }
  const effects = pack.effects;
  if (!effects || typeof effects !== 'object' || Array.isArray(effects)) {
    errors.push('effects must be an object');
  } else {
    for (const id of LOCALE_EFFECT_IDS) {
      if (typeof effects[id] !== 'string' || !effects[id].trim()) errors.push(`missing effect: ${id}`);
    }
    for (const id of Object.keys(effects)) {
      if (!LOCALE_EFFECT_IDS.includes(id)) errors.push(`unknown effect: ${id}`);
    }
  }
  const achievements = pack.achievements;
  if (!achievements || typeof achievements !== 'object' || Array.isArray(achievements)) {
    errors.push('achievements must be an object');
  } else {
    for (const id of LOCALE_ACHIEVEMENT_IDS) {
      const entry = achievements[id];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        errors.push(`missing achievement: ${id}`);
        continue;
      }
      if (typeof entry.title !== 'string' || !entry.title.trim()) {
        errors.push(`missing achievement title: ${id}`);
      }
      if (typeof entry.desc !== 'string' || !entry.desc.trim()) {
        errors.push(`missing achievement desc: ${id}`);
      }
    }
    for (const id of Object.keys(achievements)) {
      if (!LOCALE_ACHIEVEMENT_IDS.includes(id)) errors.push(`unknown achievement: ${id}`);
    }
  }
  if (!Array.isArray(pack.tips) || pack.tips.length !== GAME_TIPS.en.length) {
    errors.push(`tips must contain ${GAME_TIPS.en.length} items`);
  } else {
    for (const [index, tip] of pack.tips.entries()) {
      if (typeof tip !== 'string' || !tip.trim()) errors.push(`missing tip: ${index + 1}`);
      else if (JSON.stringify(localeVariables(tip)) !== JSON.stringify(localeVariables(GAME_TIPS.en[index]))) {
        errors.push(`incorrect placeholders: tip ${index + 1}`);
      }
    }
  }
  return errors;
}


function registerLocalePayload(pack) {
  // Только после загрузки и полной проверки, сам по себе вызов не меняет язык.
  if (validateLocalePayload(pack).length) throw new Error('Invalid locale pack');
  STRINGS[pack.language] = { ...pack.strings };
  GAME_TIPS[pack.language] = [...pack.tips];
  LOCALE_EFFECT_TITLES[pack.language] = { ...pack.effects };
  LOCALE_ACHIEVEMENT_TEXTS[pack.language] = { ...pack.achievements };
  LOCALE_DIRECTIONS[pack.language] = pack.direction;
}

function resetLocalePayload(code) {
  delete STRINGS[code];
  delete GAME_TIPS[code];
  delete LOCALE_EFFECT_TITLES[code];
  delete LOCALE_ACHIEVEMENT_TEXTS[code];
  delete LOCALE_DIRECTIONS[code];
}

function localeDirection(code) {
  return LOCALE_DIRECTIONS[code] === 'rtl' ? 'rtl' : 'ltr';
}

function localizedEffectTitle(id, lang, fallback) {
  const titles = LOCALE_EFFECT_TITLES[lang];
  return (titles && Object.prototype.hasOwnProperty.call(titles, id) && titles[id]) || fallback || id || '';
}

function createLocaleLoader(fetchImpl, locationLike) {
  // Язык передаётся только как ключ манифеста, не как URL/путь. Не делаем
  // запросов до явного вызова; неуспех не попадает в кэш и разрешает повтор.
  const cache = new Map();
  const pending = new Map();
  return async function loadLocale(code) {
    if (typeof code !== 'string' || !Object.prototype.hasOwnProperty.call(LOCALE_PACKS, code)) {
      throw new Error('Locale unavailable');
    }
    if (cache.has(code)) return cache.get(code);
    if (pending.has(code)) return pending.get(code);
    const entry = LOCALE_PACKS[code];
    const task = (async () => {
      if (typeof fetchImpl !== 'function') throw new Error('Locale download unavailable');
      const base = artBaseUrl(locationLike);
      if (!base) throw new Error('Locale base unavailable');
      const url = new URL(entry.path, base);
      url.searchParams.set('v', entry.version);
      const response = await fetchImpl(url.href, { method: 'GET', redirect: 'error', credentials: 'same-origin' });
      if (!response || !response.ok) throw new Error('Locale download failed');
      const payload = await response.json();
      if (!payload || payload.language !== code || validateLocalePayload(payload).length) throw new Error('Invalid locale pack');
      cache.set(code, payload);
      return payload;
    })();
    pending.set(code, task);
    try { return await task; } finally { pending.delete(code); }
  };
}

function formatTemplate(template, params) {
  return String(template).replace(/\{(\w+)\}/g, (_, key) =>
    params && key in params ? String(params[key]) : '');
}

function formatDuration(seconds, lang) {
  const s = Math.max(0, Math.ceil(Number(seconds) || 0));
  const t = STRINGS[lang];
  if (s < 60) return formatTemplate(t.timeSec, { s });
  if (s < 3600) return formatTemplate(t.timeMin, { m: Math.ceil(s / 60) });
  if (s < 86400) {
    const h = Math.floor(s / 3600);
    const m = Math.ceil((s % 3600) / 60);
    return formatTemplate(t.timeHours, { h, m });
  }
  const d = Math.floor(s / 86400);
  const h = Math.ceil((s % 86400) / 3600);
  return formatTemplate(t.timeDays, { d, h });
}

function buildApiBase(search, locationLike) {
  const params = new URLSearchParams(search || '');
  const raw = params.get('api');
  if (!raw) return DEFAULT_API;
  let url;
  try {
    url = new URL(raw);
  } catch (_) {
    return DEFAULT_API;
  }
  const host = (url.hostname || '').toLowerCase();
  const local = host === 'localhost' || host === '127.0.0.1' || host.endsWith('.e2b.app') ||
    host.endsWith('.arena.ai');
  if (!local) return DEFAULT_API;
  if (locationLike && locationLike.protocol === 'https:' && url.protocol === 'http:') {
    return DEFAULT_API;
  }
  return url.origin;
}

function readInitData(win) {
  const tg = (win && win.Telegram && win.Telegram.WebApp) || null;
  if (tg && tg.initData) return String(tg.initData);
  try {
    return (win && win.sessionStorage && win.sessionStorage.getItem('__telegram__initData')) || '';
  } catch (_) {
    return '';
  }
}

function getTelegramInitData() {
  return readInitData(typeof window !== 'undefined' ? window : null);
}

function makeRequestId() {
  const bytes = new Uint8Array(12);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function usableName(value) {
  if (typeof value !== 'string') return '';
  const name = value.trim();
  return /^(?:undefined|null|none)$/i.test(name) ? '' : name;
}

function displayName(entry, fallback) {
  if (entry && typeof entry === 'object') {
    const display = usableName(entry.display_name);
    if (display) return display;
    const username = usableName(entry.username);
    if (username) return '@' + username.replace(/^@/, '');
  }
  return usableName(fallback);
}

function eventSummary(event, lang) {
  const t = STRINGS[lang];
  const kind = event.kind === 'mass_chat' ? t.massChat : '';
  const outcomes = Array.isArray(event.outcomes) ? event.outcomes : [];
  const last = outcomes.length ? outcomes[outcomes.length - 1] : '';
  const map = { miss: t.outcomeMiss, hit: t.outcomeHit, freeze: t.outcomeFreeze, dodge: t.outcomeDodge };
  const outcome = map[last] || last || '';
  const size = outcomes.length > 1 ? ' ' + formatTemplate(t.streak, { n: outcomes.length }) : '';
  return [kind, outcome + size].filter(Boolean).join(' · ');
}

// ---------------------------------------------------------------------------
// Чистые рендер-функции (тестируются через node --test без DOM)
// ---------------------------------------------------------------------------

function describeTimer(state, lang, nowSeconds) {
  const t = STRINGS[lang];
  const now = Number.isFinite(nowSeconds) ? nowSeconds : Number(state.server_now || 0);
  const result = {
    stockPercent: 0,
    stockText: '',
    craftAvailable: false,
    craftLabel: '',
    craftHint: '',
    frozenText: t.frozenNone,
    frozen: false,
    effectText: t.effectNone,
    effect: false,
    frozenUntilSeconds: 0,
  };
  const capacity = Number(state.capacity || 0);
  const stock = Number(state.stock || 0);
  result.stockPercent = capacity > 0 ? Math.max(0, Math.min(100, Math.round((stock / capacity) * 100))) : 0;
  if (capacity > 0 && stock >= capacity) {
    result.stockText = t.stockProgressFull;
  } else if (state.next_snowball_at) {
    const left = Math.max(0, Number(state.next_snowball_at) - now);
    result.stockText = left > 0.5
      ? formatTemplate(t.stockProgressNext, { time: formatDuration(left, lang) })
      : t.stockProgressUpdating;
  } else {
    result.stockText = t.stockProgressUnknown;
  }
  const craft = state.manual_craft;
  if (craft && Number(craft.ends_at)) {
    const left = Number(craft.ends_at) - now;
    if (left > 0) {
      result.craftAvailable = false;
      result.craftLabel = formatTemplate(t.craftBusy, { time: formatDuration(left, lang) });
    } else {
      result.craftAvailable = true;
      result.craftLabel = t.craftCollect;
    }
  } else {
    result.craftAvailable = true;
    result.craftLabel = t.craftStart;
  }
  if (state.is_frozen && Number(state.frozen_until)) {
    result.frozen = true;
    result.frozenUntilSeconds = Math.max(0, Number(state.frozen_until) - now);
    result.frozenText = formatTemplate(t.frozenLine, { time: formatDuration(result.frozenUntilSeconds, lang) });
  }
  // Стак эффектов (решение владельца 2026-12-20): сервер присылает свежий
  // первый; без поля `effects` — старый одиночный `state.effect`.
  const effectStack = (Array.isArray(state.effects) && state.effects.length)
    ? state.effects.filter((entry) => entry && entry.id)
    : ((state.effect && state.effect.id) ? [state.effect] : []);
  if (effectStack.length) {
    const titles = effectStack.map((entry, index) =>
      localizedEffectTitle(entry.id, lang,
        index === 0 ? (state.effect_title || entry.title) : entry.title));
    const untils = effectStack
      .map((entry) => Number(entry.until || 0))
      .filter((value) => value > 0);
    const left = untils.length ? Math.max(0, Math.min(...untils) - now) : 0;
    result.effect = true;
    result.effectText = formatTemplate(t.effectLine, {
      title: titles.join(' · '),
      time: formatDuration(left, lang),
    });
  }
  return result;
}

function clearNode(node) {
  if (!node) return;
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
  } else {
    node.textContent = '';
  }
}

function formatNumber(value, lang) {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value ?? '');
  const rounded = Math.round(n * 10) / 10;
  const text = String(rounded);
  return lang === 'ru' || lang === 'uk' ? text.replace('.', ',') : text;
}

function branchTitle(key, lang) {
  const name = 'branch_' + key;
  const table = STRINGS[lang];
  return table[name] || key;
}

function branchUnit(key) {
  return BRANCH_UNITS[key] || 'pp';
}

function formatGain(key, value, lang) {
  const number = formatNumber(value, lang);
  return branchUnit(key) === 'percent' ? number + '%' : number;
}

function branchCurrentText(view, lang) {
  const value = formatNumber(view.effect, lang);
  const key = 'cur' + view.key.charAt(0).toUpperCase() + view.key.slice(1);
  return formatTemplate(STRINGS[lang][key] || '{value}', { value });
}

function branchNextText(view, lang) {
  if (view.next_price == null) return STRINGS[lang].nextNone;
  const key = 'next' + view.key.charAt(0).toUpperCase() + view.key.slice(1);
  return formatTemplate(STRINGS[lang][key] || '+{gain}', {
    gain: formatGain(view.key, view.next_gain, lang),
    title: localizedEffectTitle(view.next_effect_id, lang, view.next_effect_title),
  });
}

// Чистые представления карточек построек (тестируются через node --test).
function describeBranches(state, lang, nowSeconds) {
  const t = STRINGS[lang];
  const now = Number.isFinite(nowSeconds) ? nowSeconds : Number(state.server_now || 0);
  const fromServer = Array.isArray(state.branches) ? state.branches : [];
  const byKey = {};
  fromServer.forEach((item) => { if (item && item.key) byKey[item.key] = item; });
  const upgrades = state.upgrades || {};
  return PLATE_KEYS.map((key) => {
    const raw = byKey[key] || {
      key,
      step: Number((upgrades[key] || {}).level || 0),
      max_step: 25,
      level: 0,
      max_level: 5,
      effect: 0,
      next_step: null,
      next_price: null,
      next_gain: null,
      next_effect: null,
      next_is_jump: false,
      next_build_hours: 0,
      building: false,
      build_ends_at: null,
    };
    const building = !!raw.building && Number(raw.build_ends_at) > now;
    const buildLeft = building ? Math.max(0, Number(raw.build_ends_at) - now) : 0;
    const price = raw.next_price == null ? null : Number(raw.next_price);
    const energy = Number(state.energy || 0);
    let label;
    if (building) {
      label = formatTemplate(t.buildingHere, { time: formatDuration(buildLeft, lang) });
    } else if (price == null) {
      label = t.nextNone;
    } else {
      label = formatTemplate(t.buildButton, { price });
    }
    const jumpHint = raw.next_is_jump && Number(raw.next_build_hours) > 0
      ? formatTemplate(t.buildJumpHint, { time: formatDuration(Number(raw.next_build_hours) * 3600, lang) })
      : '';
    return {
      key,
      title: branchTitle(key, lang),
      level: Number(raw.level || 0),
      levelText: formatTemplate(t.levelShort, { level: LEVEL_ROMAN[Number(raw.level || 0)] || '—' }),
      step: Number(raw.step || 0),
      maxStep: Number(raw.max_step || 25),
      stepText: formatTemplate(t.stepShort, { step: Number(raw.step || 0), max: Number(raw.max_step || 25) }),
      progressPercent: Math.round(Math.max(0, Math.min(100, (Number(raw.step || 0) / Number(raw.max_step || 25)) * 100))),
      currentText: branchCurrentText(raw, lang),
      nextText: branchNextText(raw, lang),
      jumpHint,
      price,
      building,
      buildLeft,
      buildPercent: building && Number(raw.next_build_hours) > 0
        ? Math.round(100 - Math.min(100, (buildLeft / (Number(raw.next_build_hours) * 3600)) * 100))
        : 0,
      label,
      disabled: building || price == null || price > energy,
      affordable: price != null && price <= energy && !building,
    };
  });
}

function describeBuild(state, lang, nowSeconds) {
  const now = Number.isFinite(nowSeconds) ? nowSeconds : Number(state.server_now || 0);
  const build = state.build;
  if (!build || !(Number(build.ends_at) > now)) return '';
  const title = branchTitle(build.branch, lang);
  const level = Number(build.step || 0);
  let roman = '';
  const ends = [3, 7, 12, 18, 25];
  for (let i = 0; i < ends.length; i += 1) {
    if (level >= ends[i]) roman = LEVEL_ROMAN[i + 1] || '';
  }
  return formatTemplate(STRINGS[lang].buildBanner, {
    branch: title,
    level: roman || String(level),
    time: formatDuration(Number(build.ends_at) - now, lang),
  });
}

function renderBuildings(container, doc, state, lang, nowSeconds, onBuy, onlyKey) {
  const views = describeBranches(state || {}, lang || 'ru', nowSeconds);
  // Не заменяем DOM каждую секунду: это сбрасывает фокус и мешает прокрутке.
  // buildLeft/buildPercent не выводятся в карточке; отображаемый таймер — label.
  const visibleViews = views.filter((view) => !onlyKey || view.key === onlyKey);
  const signature = JSON.stringify([lang, onlyKey, visibleViews.map(({ buildLeft, buildPercent, ...view }) => view)]);
  if (!onlyKey && container._snowballBuildingsSignature === signature) return;
  if (!onlyKey) container._snowballBuildingsSignature = signature;
  clearNode(container);
  visibleViews.forEach((view) => {
    const card = doc.createElement('div');
    card.className = 'plate branch-card';
    card.dataset.branch = view.key;
    const head = doc.createElement('div');
    head.className = 'branch-head';
    const title = doc.createElement('b');
    title.textContent = view.title;
    const level = doc.createElement('span');
    level.className = 'branch-level';
    level.textContent = view.levelText;
    head.appendChild(title);
    head.appendChild(level);
    card.appendChild(head);

    const bar = doc.createElement('div');
    bar.className = 'bar branch-bar';
    const fill = doc.createElement('span');
    fill.style.width = view.progressPercent + '%';
    bar.appendChild(fill);
    card.appendChild(bar);

    const stepLine = doc.createElement('div');
    stepLine.className = 'branch-step';
    stepLine.textContent = view.stepText;
    card.appendChild(stepLine);

    const current = doc.createElement('div');
    current.className = 'branch-current';
    current.textContent = view.currentText;
    card.appendChild(current);

    const next = doc.createElement('div');
    next.className = 'branch-next';
    next.textContent = t_next(view, lang);
    card.appendChild(next);

    if (view.jumpHint) {
      const jump = doc.createElement('div');
      jump.className = 'branch-jump';
      jump.textContent = view.jumpHint;
      card.appendChild(jump);
    }

    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-buy' + (view.affordable ? ' btn-primary' : '');
    button.dataset.branch = view.key;
    button.textContent = view.label;
    button.disabled = view.disabled;
    button.addEventListener('click', () => { if (onBuy) onBuy(view.key); });
    card.appendChild(button);
    container.appendChild(card);
  });
}

function t_next(view, lang) {
  return STRINGS[lang].nextPrefix + ': ' + view.nextText;
}

// ---------------------------------------------------------------------------
// Сцена крепости (Этап G): раскладка слоёв по manifest.json арт-кита.
// Чистые функции — тестируются через node --test без DOM.
// ---------------------------------------------------------------------------

function sceneStage(level, table) {
  const map = Array.isArray(table) && table.length ? table : DEFAULT_LEVEL_TO_STAGE;
  const idx = Math.max(0, Math.min(map.length - 1, Math.round(Number(level) || 0)));
  return Number(map[idx]) || 1;
}

// Слой манифеста → конкретный спрайт для уровня ветки (0–5). Если нужной
// стадии в наборе нет, берём ближайшую готовую ниже (как в preview.py).
function sceneSpriteSpec(layer, level, table) {
  if (!layer) return null;
  if (layer.kind === 'character' || !layer.sprites) return layer.sprite || null;
  const want = sceneStage(level, table);
  let spec = layer.sprites[String(want)] || null;
  if (!spec) {
    const lower = Object.keys(layer.sprites)
      .map((key) => Number(key))
      .filter((stage) => Number.isFinite(stage) && stage <= want)
      .sort((a, b) => b - a);
    spec = lower.length ? layer.sprites[String(lower[0])] : null;
  }
  return spec || null;
}

// Слои сцены к отрисовке: доли сцены (0–1) + файлы от корня страницы.
// Порядок — порядок отрисовки из манифеста (стены сзади, робот спереди).
function sceneLayers(manifest, branches) {
  if (!manifest || !Array.isArray(manifest.layers)) return [];
  const table = manifest.level_to_stage || DEFAULT_LEVEL_TO_STAGE;
  const byKey = {};
  (Array.isArray(branches) ? branches : []).forEach((item) => {
    if (item && item.key) byKey[item.key] = item;
  });
  const out = [];
  manifest.layers.forEach((layer) => {
    if (!layer) return;
    const level = layer.branch && byKey[layer.branch] ? Number(byKey[layer.branch].level || 0) : 0;
    const spec = sceneSpriteSpec(layer, level, table);
    if (!spec || !spec.file) return;
    // w/h манифеста уже учитывают stage_scale (build_art.py растит спрайт сам).
    out.push({
      id: layer.id || layer.branch || 'layer',
      kind: layer.kind || 'building',
      branch: layer.branch || null,
      cx: Number(layer.cx || 0),
      base: Number(layer.base || 1),
      file: ART_DIR + String(spec.file).replace(/^\/+/, ''),
      w: Number(spec.w || 0),
      h: Number(spec.h || 0),
      stage: layer.kind === 'character' ? null : sceneStage(level, table),
      level,
      // Идёт ли стройка: спрайт слегка «работает» (CSS), а робот по прибытии
      // к такой постройке подпрыгивает рядом.
      building: !!(layer.branch && byKey[layer.branch] && byKey[layer.branch].building),
    });
  });
  return out;
}

// Крупные hit-area постройки для пальца: прямоугольник вокруг спрайта,
// расширенный до минимальной доли сцены и прижатый к границам кадра.
// Минимальная высота не должна заставлять соседние ряды пересекаться:
// между рядами оставляем 0.5% сцены для рамки и focus outline. Подписи
// находятся вне hit-area и имеют собственный отступ в CSS.
function sceneHitBoxes(layers, minW = 0.2, minH = 0.22) {
  const rowGap = 0.005;
  const boxes = (Array.isArray(layers) ? layers : [])
    .filter((layer) => layer && layer.kind === 'building' && layer.branch)
    .map((layer) => {
      const w = Math.min(1, Math.max(Number(minW) || 0, layer.w));
      const h = Math.min(1, Math.max(Number(minH) || 0, layer.h));
      let left = layer.cx - w / 2;
      let top = layer.base - h;
      left = Math.max(0, Math.min(1 - w, left));
      top = Math.max(0, Math.min(1 - h, top));
      return { branch: layer.branch, left, top, w, h, base: layer.base };
    })
    // Дальние зоны раньше ближних: при наложении тап получает ближний объект.
    .sort((a, b) => a.base - b.base);
  const rowBases = [...new Set(boxes.map((box) => box.base))].sort((a, b) => a - b);
  boxes.forEach((box) => {
    const row = rowBases.indexOf(box.base);
    if (row < 1) return;
    const available = box.base - rowBases[row - 1] - rowGap;
    if (available <= 0) return;
    box.h = Math.min(box.h, available);
    box.top = box.base - box.h;
  });
  return boxes;
}

// Короткая подпись на зоне сцены: название постройки и римский уровень —
// текстом, без эмодзи (решение владельца 2026-12-17). Полное имя, цена
// и «строится» — в карточке постройки, которую открывает тап.
function sceneHitLabel(view) {
  if (!view) return '';
  const roman = Number(view.level) > 0 ? (LEVEL_ROMAN[Number(view.level)] || '') : '';
  return [view.title || '', roman].filter(Boolean).join(' ');
}

// Анимации сцены: робот-строитель ходит к выбранной постройке и кидает
// снежок «в экран» по нажатию на себя (решение владельца 2026-12-21).
// Чистая математика вынесена из createApp и тестируется без DOM.

function clamp01(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function easeInOutCubic(t) {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

// Перспективный масштаб робота по глубине ряда: у дальней стены (base 0.36)
// он заметно меньше домашнего переднего места (base робота из манифеста).
function robotScaleForBase(base, homeBase) {
  const home = Number(homeBase) || 0.855;
  const t = clamp01((Number(base) - 0.36) / Math.max(0.05, home - 0.36));
  return 0.68 + 0.32 * t;
}

// Место, где робот встаёт рядом с постройкой: сбоку, с той стороны, откуда
// пришёл (стена в центре — к ближайшему краю), чуть впереди её основания.
function robotStandSpot(building, robot, fromCx) {
  const scale = robotScaleForBase(building.base, robot.base);
  const half = (Number(robot.w || 0) * scale) / 2;
  const side = Number(fromCx) <= Number(building.cx || 0) ? -1 : 1;
  const wanted = Number(building.cx || 0) +
    side * (Number(building.w || 0) / 2 + half + 0.012);
  return {
    cx: Math.max(half, Math.min(1 - half, wanted)),
    base: Math.min(0.97, Number(building.base || 0) + 0.015),
    scale,
  };
}

// Точка полёта снежка «в экран»: квадратичная кривая Безье с подъёмом дуги,
// размер растёт к концу (снежок приближается к зрителю). Все доли сцены:
// from/to — {x, y} центры, size — ширина от ширины сцены.
function snowballFlightPoint(from, to, t) {
  const k = clamp01(t);
  const cx = (Number(from.x) + Number(to.x)) / 2;
  const cy = Math.min(Number(from.y), Number(to.y)) - 0.14;
  const a = (1 - k) * (1 - k);
  const b = 2 * (1 - k) * k;
  const c = k * k;
  return {
    x: a * Number(from.x) + b * cx + c * Number(to.x),
    y: a * Number(from.y) + b * cy + c * Number(to.y),
    size: 0.045 + 0.255 * k * k,
  };
}

function placeBox(node, box) {
  if (!node || !box) return;
  const spec = [
    (box.left * 100).toFixed(2), (box.top * 100).toFixed(2),
    (box.w * 100).toFixed(2), (box.h * 100).toFixed(2),
  ].join(' ');
  if (node.dataset && node.dataset.box === spec) return;
  if (node.dataset) node.dataset.box = spec;
  node.style.left = (box.left * 100).toFixed(2) + '%';
  node.style.top = (box.top * 100).toFixed(2) + '%';
  node.style.width = (box.w * 100).toFixed(2) + '%';
  node.style.height = (box.h * 100).toFixed(2) + '%';
}

function queryFlag(win, name) {
  try {
    const search = (win && win.location && win.location.search) || '';
    return new URLSearchParams(search).get(name) === '1';
  } catch (_) {
    return false;
  }
}

function readStoredView(win) {
  try {
    const raw = win && win.localStorage && win.localStorage.getItem(VIEW_KEY);
    return raw === 'list' || raw === 'scene' ? raw : '';
  } catch (_) {
    return '';
  }
}

// Дешёвый режим по железу и экономии трафика (как в RAID): слабое устройство,
// мало памяти или включённая экономия не качают арт-кит сцены, пока игрок сам
// не выберет «Сценой». Решение устройства — только про старт экрана.
function deviceLite(win) {
  const nav = win && win.navigator;
  if (!nav) return false;
  const conn = nav.connection || nav.mozConnection || nav.webkitConnection;
  if (conn && (conn.saveData === true || /^(slow-2g|2g)$/i.test(String(conn.effectiveType || '')))) {
    return true;
  }
  const cores = Number(nav.hardwareConcurrency);
  if (Number.isFinite(cores) && cores > 0 && cores <= 2) return true;
  const mem = Number(nav.deviceMemory);
  if (Number.isFinite(mem) && mem > 0 && mem <= 2) return true;
  return false;
}

// Стартовый вид построек: явный ?lite=1 — всегда список; сохранённый выбор
// игрока важнее устройства (если не пуст и не «scene» — только явный 'list');
// без выбора слабое устройство начинает со списка.
function initialViewMode(win, lite) {
  if (lite) return 'list';
  const stored = readStoredView(win);
  if (stored) return stored;
  return deviceLite(win) ? 'list' : 'scene';
}

// База для ассетов сцены: каталог снежной страницы (на GitHub Pages —
// корень репозитория, где рядом лежат `snowball.html` и `snowball_art/`).
function artBaseUrl(locationLike) {
  const loc = locationLike || {};
  const raw = String(loc.href || loc.pathname || '');
  if (raw) {
    const clean = raw.replace(/[?#].*$/, '');
    if (/\/$/.test(clean)) return clean;
    if (/\.[a-z0-9]+$/i.test(clean)) return clean.replace(/[^/]*$/, '');
  }
  if (loc.origin) return String(loc.origin).replace(/\/+$/, '') + '/';
  return '';
}

function DEMO_BRANCHES(now) {
  const demoSteps = { warehouse: 2, workshop: 3, range: 3, polygon: 1, press: 0, heater: 0, walls: 0 };
  const demoTitles = {
    ru: { warehouse: 'Склад', workshop: 'Мастерская', range: 'Тир', polygon: 'Полигон',
      press: 'Пресс', heater: 'Обогрев', walls: 'Стены' },
    en: { warehouse: 'Warehouse', workshop: 'Workshop', range: 'Range', polygon: 'Polygon',
      press: 'Press', heater: 'Heater', walls: 'Walls' },
  };
  const gains = {
    warehouse: [4, 4, 3], workshop: [80, 60, 50], range: [4, 3, 3], polygon: [1, 1, 1],
    press: [30, 30, 29], heater: [18, 16, 14], walls: [4, 3, 3],
  };
  const prices = [3, 4, 5, 6, 7];
  const units = { warehouse: 'places', workshop: 'percent', range: 'pp', polygon: 'effects',
    press: 'seconds', heater: 'seconds', walls: 'pp' };
  const ends = [3, 7, 12, 18, 25];
  const demoEffects = ['Сопля-сосулька', 'Замлевшие уши', 'Снеговик'];
  return PLATE_KEYS.map((key) => {
    const step = demoSteps[key];
    const level = ends.filter((end) => step >= end).length;
    const nextStep = step < 25 ? step + 1 : null;
    return {
      key, title: demoTitles.ru[key], unit: units[key], step, max_step: 25,
      level, max_level: 5, effect: gains[key].slice(0, step).reduce((a, b) => a + b, 0),
      next_step: nextStep, next_price: nextStep ? prices[step] : null,
      next_gain: nextStep ? gains[key][step] : null, next_effect: null, next_level: level,
      next_is_jump: nextStep != null && ends.includes(nextStep),
      next_build_hours: nextStep === 3 ? 2 : 0,
      building: key === 'workshop' && step === 3,
      build_ends_at: key === 'workshop' && step === 3 ? now + 3600 : null,
      next_effect_title: key === 'polygon' ? demoEffects[step % demoEffects.length] : null,
    };
  });
}

// ---------------------------------------------------------------------------
// Приложение
// ---------------------------------------------------------------------------

function createApp(options) {
  const opts = options || {};
  const doc = opts.document || (typeof document !== 'undefined' ? document : null);
  if (!doc) throw new Error('document is required');
  const win = opts.window || (typeof window !== 'undefined' ? window : {});
  const apiBase = opts.apiBase || buildApiBase(win.location ? win.location.search : '', win.location);
  const tg = win.Telegram && win.Telegram.WebApp ? win.Telegram.WebApp : null;
  const demo = !!opts.demo;
  const fetchImpl = opts.fetch || (typeof fetch !== 'undefined' ? fetch.bind(win) : null);
  // Все языки доступны сразу: пакеты uk/fa/it/es догружаются по запросу.
  const languageCodes = ['ru', 'en', ...PLANNED_LOCALES];
  const loadLocale = createLocaleLoader(fetchImpl, win.location);
  let languageBusy = false;
  let languageRevision = 0;
  const $ = (id) => doc.getElementById(id);

  let state = null;
  let lang = 'ru';
  let journal = [];
  let journalNames = {};
  let top = { chat_id: null, entries: [] };
  let achievementsList = [];
  let busy = false;
  let ticker = null;
  let tipTicker = null;
  let tipIndex = 0;
  let loadedAtMs = Date.now();
  let nextSyncAttemptMs = 0;

  function setState(next) {
    state = next;
    loadedAtMs = Date.now();
  }
  // Сцена (Этап G): манифест и спрайты грузятся лениво с GitHub Pages,
  // поля сцены — доли сцены (0–1), отдельно от картинки.
  const artBase = artBaseUrl(win.location);
  const forcedLite = queryFlag(win, 'lite');
  let artManifest = null;
  let artRequested = false;
  let artFailed = false;
  let viewMode = initialViewMode(win, forcedLite);
  let selectedBranch = null;
  let sceneCardSig = '';
  const sceneLayerNodes = {};
  const sceneHitNodes = {};
  // Робот-строитель: домашняя позиция — из манифеста; robotPos — текущая
  // (null = дом). lastSceneLayers — последний рендер сцены для маршрутов.
  let robotLayer = null;
  let robotPos = null;
  let robotWalk = null;
  let robotWalkRaf = null;
  let robotThrowRaf = null;
  let robotThrowing = false;
  let robotSplatTimer = null;
  let robotArriveTimer = null;
  let robotHitEntry = null;
  let sceneFxBall = null;
  let sceneFxSplat = null;
  let lastSceneLayers = [];
  let artBgLoaded = false;
  let artBgStarted = false;

  function effectiveNow() {
    const base = Number((state && state.server_now) || 0);
    const drift = (Date.now() - loadedAtMs) / 1000;
    return base > 0 ? base + drift : (Date.now() / 1000);
  }

  function t(key, params) {
    return formatTemplate(STRINGS[lang][key], params || {});
  }

  function show(id, visible) {
    const el = $(id);
    if (el) el.hidden = !visible;
  }

  function showOnly(screen) {
    ['screen-loading', 'screen-login', 'screen-error', 'screen-offseason', 'screens-fortress']
      .forEach((id) => show(id, id === screen));
    const app = $('app');
    if (app) app.dataset.screen = screen;
  }

  function toast(message) {
    const el = $('toast');
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { el.hidden = true; }, 2600);
  }

  function errorMessage(err) {
    if (err && err.code && ERROR_KEYS[err.code]) {
      const key = ERROR_KEYS[err.code];
      if (key === 'notEnoughEnergy' && (err.price != null || err.energy != null)) {
        return t(key, { price: err.price ?? '?', energy: err.energy ?? '?' });
      }
      if (key === 'notEnoughEnergy') return err.detail || t('requestFailed');
      return t(key);
    }
    return t('requestFailed');
  }

  function apiFetch(path, init) {
    const initData = readInitData(win);
    if (!demo && !initData) {
      const err = new Error('no_init_data');
      err.code = 'no_init_data';
      return Promise.reject(err);
    }
    const headers = Object.assign({}, init ? init.headers : {});
    if (initData) headers['X-Telegram-Init-Data'] = initData;
    const requestInit = Object.assign({}, init, { headers });
    if (!demo && requestInit.body) headers['Content-Type'] = 'application/json';
    return fetchImpl(apiBase + API_PREFIX + path, requestInit).then(async (resp) => {
      let body = null;
      try { body = await resp.json(); } catch (_) { body = null; }
      if (!resp.ok) {
        const err = new Error((body && body.error) || ('http_' + resp.status));
        err.code = (body && body.error) || '';
        err.status = resp.status;
        if (body && body.price != null) err.price = body.price;
        if (body && body.energy != null) err.energy = body.energy;
        if (body && body.message) err.detail = body.message;
        throw err;
      }
      return body || {};
    });
  }

  // Демо-режим для предпросмотра на странице без Telegram (как в RAID).
  function demoFetch(path) {
    const now = Date.now() / 1000;
    if (path.startsWith('/state')) {
      return Promise.resolve({
        ok: true, season_active: true, season_id: 2026, server_now: now,
        tg_id: 1, language: 'ru', display_name: 'Демо-дворянин', username: 'demo',
        stock: 3, capacity: 5, production_rate: 1 / 3600, last_production_at: now - 900,
        seconds_to_next_snowball: 2700, next_snowball_at: now + 2700,
        manual_craft: null, frozen_until: null, is_frozen: false, effect: null,
        effect_title: null, seasonal_xp: 40, energy: 12, rank: 'player',
        upgrades: {}, branches: DEMO_BRANCHES(now), build: null,
        seen_effects: ['sneeze', 'shiver'], fortress_visible: true,
      });
    }
    if (path.startsWith('/journal')) {
      return Promise.resolve({
        ok: true,
        events: [{
          kind: 'salvo', salvo_size: 3, outcomes: ['miss', 'hit', 'freeze'],
          strongest_outcome: 'freeze', caster_tg_id: 1, target_tg_id: 2, effect: 'sneeze',
          energy_granted: 1, created_at: now - 600,
        }],
        names: { '1': { display_name: 'Демо-дворянин' }, '2': { display_name: 'Сосед' } },
      });
    }
    if (path.startsWith('/top')) {
      return Promise.resolve({
        ok: true, chat_id: -1001,
        entries: [
          { tg_id: 2, display_name: 'Сосед', username: 'neighbor', seasonal_xp: 80, rank: 'player' },
          { tg_id: 1, display_name: 'Демо-дворянин', username: 'demo', seasonal_xp: 40, rank: 'player' },
        ],
      });
    }
    return Promise.resolve({ ok: true });
  }

  function call(path, init) {
    return demo ? demoFetch(path) : apiFetch(path, init);
  }

  function applyLanguage(next, persist, preserveStorage) {
    lang = normalizeLang(next);
    doc.documentElement.setAttribute('data-snowball-lang', lang);
    doc.documentElement.setAttribute('dir', localeDirection(lang));
    doc.documentElement.style && (doc.documentElement.lang = lang);
    if (!preserveStorage) {
      try { win.localStorage && win.localStorage.setItem(LANG_KEY, lang); } catch (_) { /* ignore */ }
    }
    if (tg && typeof tg.setHeaderColor === 'function') {
      try { tg.setHeaderColor('#0b2239'); } catch (_) { /* ignore */ }
    }
    const langBtn = $('lang-btn');
    if (langBtn) {
      langBtn.textContent = '🌐 ' + lang.toUpperCase();
      langBtn.setAttribute('aria-pressed', 'false');
    }
    renderStaticTexts();
    if (state) renderState();
    renderJournal();
    renderTop();
    renderAchievements();
    if (persist && !demo) {
      const body = JSON.stringify({ language: lang });
      call('/language', { method: 'POST', body }).then((next) => {
        if (next && next.ok) {
          setState(next);
          renderState();
        }
      }).catch(() => { /* язык останется на клиенте */ });
    }
  }

  const LANGUAGE_NOTICES = {
    ru: 'Украинский, персидский, итальянский, испанский, португальский, французский и немецкий переводы тестируются. Об ошибках напиши через «Обратная связь» в меню бота или командой /feedback в личке.',
    en: 'The Ukrainian, Persian, Italian, Spanish, Portuguese, French and German translations are being tested. Report mistakes through Feedback in the bot menu or with /feedback in a private chat.',
    uk: 'Український, персидський, італійський, іспанський, португальський, французький і німецький переклади тестуються. Про помилки напиши через «Зворотний зв’язок» у меню бота або командою /feedback в особистому чаті.',
    fa: 'ترجمه‌های اوکراینی، فارسی، ایتالیایی، اسپانیایی، پرتغالی، فرانسوی و آلمانی در حال آزمایش هستند. درباره اشتباهات از طریق «بازخورد» در منوی ربات یا با دستور /feedback در چت خصوصی بنویس.',
    it: 'Le traduzioni ucraina, persiana, italiana, spagnola, portoghese, francese e tedesca sono in fase di test. Segnala gli errori tramite «Feedback» nel menu del bot o con /feedback in chat privata.',
    es: 'Las traducciones ucraniana, persa, italiana, española, portuguesa, francesa y alemana están en prueba. Informa de los errores desde «Comentarios» en el menú del bot o con /feedback en el chat privado.',
    pt: 'As traduções ucraniana, persa, italiana, española, portuguesa, francesa e alemã estão em teste. Reporta erros através de «Feedback» no menu do bot ou com /feedback no chat privado.',
    fr: 'Les traductions ukrainienne, persane, italienne, espagnole, portugaise, française et allemande sont en test. Signale les erreurs via « Retour » dans le menu du bot ou avec /feedback en chat privé.',
    de: 'Die ukrainischen, persischen, italienischen, spanischen, portugiesischen, französischen und deutschen Übersetzungen sind im Test. Melde Fehler über „Feedback“ im Bot-Menü oder mit /feedback im Privatchat.',
  };

  const LANGUAGE_ERRORS = {
    ru: 'Не удалось сменить язык. Попробуй ещё раз.',
    en: 'Could not change language. Try again.',
    uk: 'Не вдалося змінити мову. Спробуй ще раз.',
    fa: 'تغییر زبان انجام نشد. دوباره تلاش کن.',
    it: 'Impossibile cambiare lingua. Riprova.',
    es: 'No se pudo cambiar el idioma. Inténtalo de nuevo.',
    pt: 'Não foi possível mudar o idioma. Tenta outra vez.',
    fr: 'Impossible de changer la langue. Réessaie.',
    de: 'Sprache konnte nicht gewechselt werden. Versuch es erneut.',
  };

  const LANGUAGE_LOAD_ERRORS = {
    ru: 'Не удалось загрузить язык. Попробуй ещё раз.',
    en: 'Could not load language. Try again.',
    uk: 'Не вдалося завантажити мову. Спробуй ще раз.',
    fa: 'بارگذاری زبان انجام نشد. دوباره تلاش کن.',
    it: 'Impossibile caricare la lingua. Riprova.',
    es: 'No se pudo cargar el idioma. Inténtalo de nuevo.',
    pt: 'Não foi possível carregar o idioma. Tenta outra vez.',
    fr: 'Impossible de charger la langue. Réessaie.',
    de: 'Sprache konnte nicht geladen werden. Versuch es erneut.',
  };

  async function selectLanguage(code) {
    if (languageBusy || !languageCodes.includes(code)) return false;
    languageBusy = true;
    languageRevision++;
    languageCodes.forEach(id => { const btn = $('lang-' + id); if (btn) btn.disabled = true; });
    try {
      if (PLANNED_LOCALES.includes(code) && !STRINGS[code]) {
        registerLocalePayload(await loadLocale(code));
      }
      if (!demo) {
        const saved = await call('/language', { method: 'POST', body: JSON.stringify({ language: code }) });
        if (!saved || !saved.ok || saved.language !== code) throw new Error('language save failed');
        setState(saved);
      }
      applyLanguage(code, false);
      const picker = $('lang-picker');
      if (picker) picker.hidden = true;
      const button = $('lang-btn');
      if (button) button.setAttribute('aria-expanded', 'false');
      // Данные с сервера загружены на старом языке — перечитываем на новом
      // (сбой списка не должен отменять успешный выбор языка).
      await refreshLists().catch(() => {});
      return true;
    } catch (_) {
      toast(LANGUAGE_ERRORS[lang] || LANGUAGE_ERRORS.ru);
      return false;
    } finally {
      languageBusy = false;
      languageCodes.forEach(id => { const btn = $('lang-' + id); if (btn) btn.disabled = false; });
    }
  }

  function renderStaticTexts() {
    const notice = $('lang-notice');
    if (notice) {
      notice.textContent = LANGUAGE_NOTICES[lang] || LANGUAGE_NOTICES.ru;
    }
    if (doc.title !== undefined) doc.title = t('title');
    const loading = $('loading-text');
    if (loading) loading.textContent = t('loading');
    const loginTitle = $('login-title');
    if (loginTitle) loginTitle.textContent = t('loginTitle');
    const loginText = $('login-text');
    if (loginText) loginText.textContent = t('loginBody');
    const errTitle = $('error-text');
    if (errTitle) errTitle.textContent = t('errorTitle');
    const retry = $('retry-btn');
    if (retry) retry.textContent = t('retry');
    const offTitle = $('offseason-title');
    if (offTitle) offTitle.textContent = t('offseasonTitle');
    const offBody = $('offseason-body');
    if (offBody && state) {
      const when = state.next_season_start ? formatDuration(state.next_season_start - state.server_now, lang) : '';
      offBody.textContent = t('offseasonBody', { when });
    }
    const offHint = $('offseason-hint');
    if (offHint) offHint.textContent = t('offseasonHint');
    const offBtn = $('offseason-refresh-btn');
    if (offBtn) offBtn.textContent = t('refresh');
    const ids = {
      'storage-title': 'storage', 'status-title': 'status',
      'energy-label': 'energyLabel', 'energy-hint': 'energyHint',
      'visibility-title': 'visibility',
      'journal-title': 'journal', 'journal-empty': 'journalEmpty',
      'top-title': 'top', 'top-empty': 'topEmpty',
      'achievements-title': 'achievements', 'achievements-empty': 'achievementsEmpty',
      'view-cap': 'viewCap',
      'btn-top': 'railTop', 'btn-journal': 'railJournal', 'btn-status': 'railStatus',
      'btn-achievements': 'railAchievements',
      'craft-open': 'craftOpen',
      'demo-notice': 'demoNotice',
      'close-storage': 'closeCard', 'close-status': 'closeCard',
      'close-journal': 'closeCard', 'close-top': 'closeCard',
      'close-achievements': 'closeCard',
    };
    Object.keys(ids).forEach((id) => {
      const el = $(id);
      if (el) el.textContent = t(ids[id]);
    });
    const toggle = $('view-toggle');
    if (toggle) toggle.setAttribute('aria-label', t('modeLabel'));
    const refresh = $('refresh-btn');
    if (refresh) refresh.setAttribute('aria-label', t('refresh'));
    const langBtn = $('lang-btn');
    if (langBtn) langBtn.textContent = '🌐 ' + lang.toUpperCase();
  }

  // -------------------------------------------------------------------------
  // Сцена крепости (Этап G)
  // -------------------------------------------------------------------------

  function artAvailable() {
    return !!(artManifest && !artFailed);
  }

  function ensureArt() {
    if (artRequested || artFailed) return;
    artRequested = true;
    if (typeof fetchImpl !== 'function') {
      artFailed = true;
      return;
    }
    let request;
    try {
      request = fetchImpl(artBase + ART_MANIFEST, { method: 'GET' });
    } catch (_) {
      artFailed = true;
      return;
    }
    Promise.resolve(request)
      .then((resp) => (resp && resp.ok ? resp.json() : null))
      .then((manifest) => {
        if (!manifest || !Array.isArray(manifest.layers) || !manifest.layers.length) {
          artFailed = true;
          return;
        }
        artManifest = manifest;
        loadSceneBg();
        if (state) renderState();
      })
      .catch(() => {
        artFailed = true;
        if (state) renderState();
      });
  }

  function loadSceneBg() {
    if (artBgStarted || !artManifest) return;
    artBgStarted = true;
    const bg = $('scene-bg');
    if (!bg) return;
    const done = () => {
      artBgLoaded = true;
      if (state) renderState();
    };
    const fail = () => {
      artFailed = true;
      if (state) renderState();
    };
    if (typeof bg.addEventListener === 'function') {
      bg.addEventListener('load', done);
      bg.addEventListener('error', fail);
    }
    const spec = (artManifest.scene && artManifest.scene.background) || 'bg.webp';
    bg.src = artBase + ART_DIR + String(spec).replace(/^\/+/, '');
    // Кэшированный WebP может завершиться раньше подписки — проверяем сами.
    if (bg.complete && Number(bg.naturalWidth) > 0) done();
  }

  function pct(value) {
    return (Number(value) * 100).toFixed(2) + '%';
  }

  function renderSceneLayers(layers) {
    const container = $('scene-layers');
    if (!container) return;
    const seen = {};
    layers.forEach((layer) => {
      seen[layer.id] = true;
      if (layer.kind === 'character') {
        robotLayer = { id: layer.id, cx: layer.cx, base: layer.base,
          w: layer.w, h: layer.h };
      }
      let entry = sceneLayerNodes[layer.id];
      if (!entry) {
        const img = doc.createElement('img');
        img.className = 'scene-layer' + (layer.kind === 'character' ? ' scene-character' : '');
        img.setAttribute('alt', '');
        img.setAttribute('decoding', 'async');
        img.setAttribute('draggable', 'false');
        if (typeof img.addEventListener === 'function') {
          img.addEventListener('error', () => { img.hidden = true; });
        }
        container.appendChild(img);
        entry = { img, src: '' };
        sceneLayerNodes[layer.id] = entry;
      }
      const src = artBase + layer.file;
      if (entry.src !== src) {
        entry.src = src;
        entry.img.src = src;
      }
      if (entry.img.dataset) {
        entry.img.dataset.layer = layer.id;
        if (layer.branch) entry.img.dataset.branch = layer.branch;
        if (layer.stage) entry.img.dataset.stage = String(layer.stage);
      }
      // Строящаяся постройка слегка «работает» (CSS-вигл у основания).
      if (entry.img.classList) {
        entry.img.classList.toggle('scene-building-inprogress', !!layer.building);
      }
      const box = [
        pct(layer.cx - layer.w / 2), pct(layer.base - layer.h),
        pct(layer.w), pct(layer.h),
      ].join(' ');
      if (entry.box === box) return;
      entry.box = box;
      entry.img.style.left = pct(layer.cx - layer.w / 2);
      entry.img.style.top = pct(layer.base - layer.h);
      entry.img.style.width = pct(layer.w);
      entry.img.style.height = pct(layer.h);
    });
    Object.keys(sceneLayerNodes).forEach((id) => {
      const entry = sceneLayerNodes[id];
      if (!seen[id] && entry && entry.img) entry.img.hidden = true;
    });
    // Рендер по тику не должен сбрасывать робота на дом посреди ходьбы:
    // возвращаем текущую анимированную позицию поверх домашних координат.
    if (robotLayer && robotPos) applyRobotPos(robotPos, !!robotWalk);
  }

  function renderSceneHits(views, layers) {
    const container = $('scene-hits');
    if (!container) return;
    const byBranch = {};
    views.forEach((view) => { byBranch[view.key] = view; });
    sceneHitBoxes(layers).forEach((box) => {
      const view = byBranch[box.branch];
      if (!view) return;
      let entry = sceneHitNodes[box.branch];
      if (!entry) {
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = 'scene-hit';
        button.dataset.branch = box.branch;
        const label = doc.createElement('span');
        label.className = 'scene-hit-label';
        button.appendChild(label);
        button.addEventListener('click', () => selectBranch(box.branch));
        container.appendChild(button);
        entry = { button, label };
        sceneHitNodes[box.branch] = entry;
      }
      placeBox(entry.button, box);
      entry.label.textContent = sceneHitLabel(view);
      const aria = view.title + ' · ' + view.levelText +
        (view.building ? ' · ' + t('sceneBuilding', { time: formatDuration(view.buildLeft, lang) }) : '');
      entry.button.setAttribute('aria-label', aria);
      entry.button.setAttribute('aria-pressed', String(selectedBranch === box.branch));
      entry.button.classList.toggle('scene-hit-selected', selectedBranch === box.branch);
      entry.button.classList.toggle('scene-hit-building', !!view.building);
    });
    // Кнопка робота — поверх построек и всегда над его текущей позицией:
    // нажатие запускает бросок снежка «в экран» (см. robotThrowSnowball).
    if (robotLayer) {
      if (!robotHitEntry) {
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = 'scene-hit scene-robot-hit';
        button.dataset.robot = '1';
        button.addEventListener('click', () => robotThrowSnowball());
        container.appendChild(button);
        robotHitEntry = { button };
      }
      robotHitEntry.button.setAttribute('aria-label', t('sceneRobot'));
      const pos = currentRobotPos();
      if (pos) {
        const w = robotLayer.w * pos.scale;
        const h = robotLayer.h * pos.scale;
        placeBox(robotHitEntry.button, {
          left: pos.cx - w / 2, top: pos.base - h, w, h, base: pos.base,
        });
      }
    }
  }

  function renderSceneCard(views, now) {
    const wrap = $('scene-selected');
    const slot = $('scene-card');
    const close = $('scene-close');
    if (!wrap || !slot) return;
    const view = selectedBranch ? views.find((item) => item.key === selectedBranch) : null;
    const open = !!view;
    if (!open) selectedBranch = null;
    wrap.hidden = !open;
    // Открытая карточка прячет подписи зон под ней (has-card).
    const stage = $('scene-stage');
    if (stage) stage.classList.toggle('has-card', open);
    if (close) {
      close.textContent = '✕';
      close.setAttribute('aria-label', t('closeCard'));
      close.hidden = !open;
    }
    if (!open) {
      sceneCardSig = '';
      clearNode(slot);
      return;
    }
    // Карточку пересобираем только когда меняются её данные: иначе тик
    // таймера раз в секунду сбрасывал бы фокус на кнопке «Улучшить».
    const sig = [
      view.key, lang, view.step, view.level, view.price, view.affordable,
      view.nextText, view.jumpHint, view.label, view.disabled,
      view.building ? Math.ceil(view.buildLeft) : 0,
    ].join('|');
    if (sig === sceneCardSig) return;
    sceneCardSig = sig;
    renderBuildings(slot, doc, state, lang, now, buyUpgrade, selectedBranch);
  }

  function renderScene(now) {
    const card = $('card-scene');
    if (!card) return;
    // Ленивая загрузка: арт запрашивается, только когда выбран режим сцены.
    if (viewMode === 'scene' && !forcedLite && !artManifest && !artFailed) ensureArt();
    const toggle = $('view-toggle');
    const stage = $('scene-stage');
    const loading = $('scene-loading');
    const hint = $('scene-hint');
    if (hint) hint.textContent = GAME_TIPS[lang][tipIndex % GAME_TIPS[lang].length];
    const available = artAvailable();
    const ready = available && artBgLoaded;
    const sceneMode = ready && viewMode === 'scene';

    const screens = $('screens-fortress');
    if (screens && screens.dataset) screens.dataset.view = sceneMode ? 'scene' : 'list';
    // Переключатель вида живёт в шапке приложения и виден из любого
    // режима, пока арт не сломан: из «списком» всегда есть кнопка «Сценой».
    // Шторки (PANEL_CARDS) рендерер не трогает — их открывает только рельс.
    if (toggle) {
      toggle.hidden = artFailed;
      const ico = $('view-ico');
      if (ico) ico.textContent = sceneMode ? '☰' : '🏔';
      const cap = $('view-cap');
      if (cap) cap.textContent = t('viewCap');
    }
    const tiles = $('tiles-view');

    if (sceneMode) {
      card.hidden = false;
      if (stage) stage.hidden = false;
      if (tiles) tiles.hidden = true;
      if (loading) {
        loading.hidden = true;
        loading.textContent = '';
      }
      const views = describeBranches(state, lang, now);
      const layers = sceneLayers(artManifest, views);
      lastSceneLayers = layers;
      renderSceneLayers(layers);
      renderSceneHits(views, layers);
      renderSceneCard(views, now);
      return;
    }

    // Не сцена: плитки построек в один экран. Пока арт грузится — заглушка
    // сцены с текстом в подсказке; если арт сломан или не запрашивали
    // (?lite=1) — сразу плитки.
    const loadingArt = !artFailed && artRequested && !artBgLoaded;
    card.hidden = artFailed || !loadingArt;
    if (stage) stage.hidden = true;
    const selected = $('scene-selected');
    if (selected) selected.hidden = true;
    if (tiles) tiles.hidden = loadingArt;
    if (loading) {
      loading.hidden = !loadingArt;
      loading.textContent = loadingArt ? t('sceneLoading') : '';
    }
  }

  function selectBranch(branch) {
    selectedBranch = selectedBranch === branch ? null : branch;
    if (state) renderState();
    // Робот идёт к выбранной постройке (или домой при закрытии карточки) —
    // пока карточка открыта, он стоит рядом и «работает».
    if (robotLayer) {
      const from = currentRobotPos();
      if (selectedBranch) {
        const layer = (lastSceneLayers || []).find(
          (item) => item.branch === selectedBranch && item.kind === 'building');
        if (layer && from) {
          walkRobotTo(robotStandSpot(layer, robotLayer, from.cx), selectedBranch);
        }
      } else {
        walkRobotTo(robotHomePos(), null);
      }
    }
    const wrap = $('scene-selected');
    if (selectedBranch && wrap && typeof wrap.scrollIntoView === 'function') {
      try {
        wrap.scrollIntoView({ block: 'nearest' });
      } catch (_) { /* ignore */ }
    }
  }

  // --- Анимации робота-строителя: ходьба к постройкам и бросок в экран ---
  // Позиция обновляется каждый кадр (доли сцены), покачивание/наклон —
  // CSS-классами на спрайтах; математика — чистые функции выше файла.

  function sceneNowMs() {
    return (win.performance && typeof win.performance.now === 'function')
      ? win.performance.now() : Date.now();
  }

  function sceneRaf(callback) {
    if (typeof win.requestAnimationFrame === 'function') {
      return win.requestAnimationFrame(callback);
    }
    return setTimeout(() => callback(Date.now()), 16);
  }

  function sceneCancelRaf(id) {
    if (id === null || id === undefined) return;
    if (typeof win.cancelAnimationFrame === 'function') win.cancelAnimationFrame(id);
    else clearTimeout(id);
  }

  function robotHomePos() {
    if (!robotLayer) return null;
    return { cx: robotLayer.cx, base: robotLayer.base, scale: 1 };
  }

  function currentRobotPos() {
    if (robotPos) return { ...robotPos };
    return robotHomePos();
  }

  function robotImgNode() {
    if (!robotLayer) return null;
    const entry = sceneLayerNodes[robotLayer.id];
    return entry ? entry.img : null;
  }

  function applyRobotPos(pos, walking) {
    if (!pos || !robotLayer) return;
    robotPos = { cx: pos.cx, base: pos.base, scale: pos.scale };
    const w = robotLayer.w * pos.scale;
    const h = robotLayer.h * pos.scale;
    const left = pos.cx - w / 2;
    const top = pos.base - h;
    const img = robotImgNode();
    if (img) {
      img.style.left = pct(left);
      img.style.top = pct(top);
      img.style.width = pct(w);
      img.style.height = pct(h);
      if (img.classList) img.classList.toggle('scene-robot-walking', !!walking);
    }
    if (robotHitEntry) {
      placeBox(robotHitEntry.button, { left, top, w, h, base: pos.base });
    }
  }

  function cancelRobotWalk() {
    if (robotWalkRaf !== null) sceneCancelRaf(robotWalkRaf);
    robotWalkRaf = null;
    robotWalk = null;
    const img = robotImgNode();
    if (img && img.classList) img.classList.toggle('scene-robot-walking', false);
  }

  function cancelRobotAnimations() {
    cancelRobotWalk();
    if (robotThrowRaf !== null) sceneCancelRaf(robotThrowRaf);
    robotThrowRaf = null;
    robotThrowing = false;
    if (robotSplatTimer) clearTimeout(robotSplatTimer);
    robotSplatTimer = null;
    if (robotArriveTimer) clearTimeout(robotArriveTimer);
    robotArriveTimer = null;
    if (sceneFxBall) sceneFxBall.hidden = true;
    if (sceneFxSplat) {
      sceneFxSplat.hidden = true;
      if (sceneFxSplat.classList) sceneFxSplat.classList.toggle('scene-splat-show', false);
    }
    const img = robotImgNode();
    if (img && img.classList) {
      img.classList.toggle('scene-robot-throw', false);
      img.classList.toggle('scene-robot-happy', false);
    }
  }

  function robotArrivedAt(branch) {
    const img = robotImgNode();
    if (img && img.classList) {
      img.classList.toggle('scene-robot-happy', true);
      if (robotArriveTimer) clearTimeout(robotArriveTimer);
      robotArriveTimer = setTimeout(() => {
        robotArriveTimer = null;
        if (img.classList) img.classList.toggle('scene-robot-happy', false);
      }, 600);
    }
    const entry = branch ? sceneLayerNodes[branch] : null;
    if (entry && entry.img && entry.img.classList) {
      entry.img.classList.toggle('scene-building-arrived', true);
      setTimeout(() => {
        if (entry.img.classList) entry.img.classList.toggle('scene-building-arrived', false);
      }, 950);
    }
  }

  function walkRobotTo(dest, branch) {
    const from = currentRobotPos();
    if (!from || !dest) return;
    cancelRobotWalk();
    if (robotThrowing) {
      // Бросок важнее ходьбы: прерываем его анимацию жеста, снежок долетит сам.
      if (robotThrowRaf !== null) sceneCancelRaf(robotThrowRaf);
      robotThrowRaf = null;
      robotThrowing = false;
      const img0 = robotImgNode();
      if (img0 && img0.classList) img0.classList.toggle('scene-robot-throw', false);
      if (sceneFxBall) sceneFxBall.hidden = true;
    }
    const dx = dest.cx - from.cx;
    const dy = dest.base - from.base;
    const dist = Math.hypot(dx, dy);
    const to = { cx: dest.cx, base: dest.base,
      scale: dest.scale || robotScaleForBase(dest.base, robotLayer.base) };
    if (dist < 0.005) {
      applyRobotPos(to, false);
      if (branch) robotArrivedAt(branch);
      return;
    }
    const dur = Math.max(420, Math.min(1700, (dist / 0.55) * 1000));
    const started = sceneNowMs();
    robotWalk = { from, to, started, dur, branch: branch || null };
    applyRobotPos(from, true);
    const step = (ts) => {
      if (!robotWalk) return;
      const stamp = (typeof ts === 'number' && Number.isFinite(ts)) ? ts : sceneNowMs();
      const t = clamp01((stamp - started) / dur);
      const e = easeInOutCubic(t);
      applyRobotPos({
        cx: from.cx + (to.cx - from.cx) * e,
        base: from.base + (to.base - from.base) * e,
        scale: from.scale + (to.scale - from.scale) * e,
      }, t < 1);
      if (t < 1) {
        robotWalkRaf = sceneRaf(step);
      } else {
        const arrivedBranch = robotWalk.branch;
        robotWalk = null;
        robotWalkRaf = null;
        applyRobotPos(to, false);
        if (arrivedBranch) robotArrivedAt(arrivedBranch);
      }
    };
    robotWalkRaf = sceneRaf(step);
  }

  function ensureSceneFx() {
    const stage = $('scene-stage');
    if (!stage) return null;
    if (!sceneFxBall) {
      sceneFxBall = doc.createElement('div');
      sceneFxBall.className = 'scene-snowball';
      sceneFxBall.hidden = true;
      stage.appendChild(sceneFxBall);
      sceneFxSplat = doc.createElement('div');
      sceneFxSplat.className = 'scene-splat';
      sceneFxSplat.hidden = true;
      stage.appendChild(sceneFxSplat);
    }
    return { ball: sceneFxBall, splat: sceneFxSplat };
  }

  function finishRobotThrow(to) {
    const fx = ensureSceneFx();
    robotThrowRaf = null;
    robotThrowing = false;
    const img = robotImgNode();
    if (img && img.classList) img.classList.toggle('scene-robot-throw', false);
    if (!fx) return;
    fx.ball.hidden = true;
    fx.splat.style.left = (to.x * 100).toFixed(2) + '%';
    fx.splat.style.top = (to.y * 100).toFixed(2) + '%';
    if (fx.splat.classList) fx.splat.classList.toggle('scene-splat-show', false);
    fx.splat.hidden = false;
    // Перезапуск CSS-анимации всплеска при повторных бросках.
    if (typeof fx.splat.offsetWidth === 'number') void fx.splat.offsetWidth;
    if (fx.splat.classList) fx.splat.classList.toggle('scene-splat-show', true);
    if (robotSplatTimer) clearTimeout(robotSplatTimer);
    robotSplatTimer = setTimeout(() => {
      robotSplatTimer = null;
      fx.splat.hidden = true;
      if (fx.splat.classList) fx.splat.classList.toggle('scene-splat-show', false);
    }, 1500);
  }

  function robotThrowSnowball() {
    if (robotThrowing || !robotLayer) return;
    const fx = ensureSceneFx();
    const img = robotImgNode();
    const pos = currentRobotPos();
    if (!fx || !img || !pos) return;
    cancelRobotWalk();
    prepRobotThrow(img);
    robotThrowing = true;
    if (robotSplatTimer) clearTimeout(robotSplatTimer);
    robotSplatTimer = null;
    fx.splat.hidden = true;
    if (fx.splat.classList) fx.splat.classList.toggle('scene-splat-show', false);
    const rw = robotLayer.w * pos.scale;
    const rh = robotLayer.h * pos.scale;
    const from = { x: pos.cx + rw * 0.3, y: pos.base - rh * 0.52 };
    const to = { x: 0.36 + Math.random() * 0.28, y: 0.3 + Math.random() * 0.26 };
    const dur = 640;
    const started = sceneNowMs();
    fx.ball.hidden = false;
    const step = (ts) => {
      if (!robotThrowing) return;
      const stamp = (typeof ts === 'number' && Number.isFinite(ts)) ? ts : sceneNowMs();
      const t = clamp01((stamp - started) / dur);
      const point = snowballFlightPoint(from, to, t);
      fx.ball.style.left = (point.x * 100).toFixed(2) + '%';
      fx.ball.style.top = (point.y * 100).toFixed(2) + '%';
      fx.ball.style.width = (point.size * 100).toFixed(2) + '%';
      if (t < 1) {
        robotThrowRaf = sceneRaf(step);
      } else {
        finishRobotThrow(to);
      }
    };
    robotThrowRaf = sceneRaf(step);
  }

  function prepRobotThrow(img) {
    if (img.classList) {
      img.classList.toggle('scene-robot-happy', false);
      img.classList.toggle('scene-robot-throw', true);
    }
  }

  // Шторка вторичной карточки: одна открытая за раз, работает и в сцене,
  // и в «плитках» — на весь экран поверх фона, без скролла страницы.
  // Карта «шторка → кнопка в полосе»: открытая шторка подсвечивает
  // свою кнопку, закрытие снимает подсветку со всех.
  const SHEET_TABS = {
    'card-storage': ['craft-open'],
    'card-status': ['btn-status'],
    'card-journal': ['btn-journal'],
    'card-achievements': ['btn-achievements'],
    'card-top': ['btn-top'],
  };

  function openSheet(id) {
    PANEL_CARDS.forEach((cardId) => {
      const el = $(cardId);
      if (el) el.hidden = cardId !== id;
    });
    Object.keys(SHEET_TABS).forEach((cardId) => {
      SHEET_TABS[cardId].forEach((tabId) => {
        const tab = $(tabId);
        if (tab) tab.classList.toggle('active', cardId === id);
      });
    });
  }

  function setViewMode(mode) {
    viewMode = mode === 'list' ? 'list' : 'scene';
    openSheet(null);
    try {
      win.localStorage && win.localStorage.setItem(VIEW_KEY, viewMode);
    } catch (_) { /* ignore */ }
    if (viewMode === 'scene') ensureArt();
    if (state) renderState();
  }

  function renderState() {
    if (!state || !state.ok) return;
    if (!state.season_active) {
      renderStaticTexts();
      showOnly('screen-offseason');
      return;
    }
    showOnly('screens-fortress');
    const now = effectiveNow();
    const view = describeTimer(state, lang, now);
    const title = $('brand-title');
    const name = displayName(state, '');
    if (title) title.textContent = name;
    const avatar = $('brand-avatar');
    if (avatar) avatar.textContent = name ? name.charAt(0).toUpperCase() : '';

    const stockBig = $('stock-big');
    if (stockBig) stockBig.textContent = String(state.stock ?? 0);
    const stockOf = $('stock-of');
    if (stockOf) stockOf.textContent = t('stockOf', { cap: state.capacity ?? 0 });
    const stockCount = $('stock-count');
    if (stockCount) {
      stockCount.textContent = `${state.stock ?? 0}/${state.capacity ?? 0}`;
    }
    const stockMini = $('stock-mini-bar');
    if (stockMini) stockMini.style.width = view.stockPercent + '%';
    const barWrap = $('stock-bar-wrap');
    if (barWrap) barWrap.setAttribute('aria-valuenow', String(view.stockPercent));
    const bar = $('stock-bar');
    if (bar) bar.style.width = view.stockPercent + '%';
    const progress = $('stock-progress');
    if (progress) progress.textContent = view.stockText;
    const produ = $('production-hint');
    if (produ) {
      const rate = Number(state.production_rate || 0);
      const perHour = rate > 0 ? Math.round(rate * 3600 * 100) / 100 : 0;
      const period = rate > 0 ? 1 / rate : 3600;
      produ.textContent = t('productionHint', {
        time: formatDuration(period, lang), perHour: perHour + ' ' + t('perHourUnit'),
      });
    }

    const craftBtn = $('craft-btn');
    if (craftBtn) {
      craftBtn.textContent = view.craftLabel;
      craftBtn.disabled = busy || !view.craftAvailable ||
        (!state.manual_craft && Number(state.stock) >= Number(state.capacity));
    }
    const craftHint = $('craft-hint');
    if (craftHint) {
      const craft = state.manual_craft;
      const durationMs = craft ? Number(craft.duration_ms) : 900000;
      craftHint.textContent = t('craftHintBase', {
        time: formatDuration(durationMs / 1000, lang),
      }) + ' ' + t('craftHintWarm');
    }

    const frozenPill = $('frozen-pill');
    if (frozenPill) {
      frozenPill.hidden = !view.frozen;
      frozenPill.textContent = t('frozenPill');
      frozenPill.classList.toggle('frozen', view.frozen);
    }
    const frozenLine = $('frozen-line');
    if (frozenLine) {
      frozenLine.textContent = view.frozenText;
      frozenLine.className = view.frozen ? '' : 'muted';
    }
    const effectLine = $('effect-line');
    if (effectLine) {
      effectLine.textContent = view.effectText;
      effectLine.className = view.effect ? '' : 'muted';
    }

    const energy = $('energy-value');
    if (energy) energy.textContent = String(state.energy ?? 0);

    const visState = $('visibility-state');
    if (visState) {
      visState.textContent = state.fortress_visible ? t('visibilityVisible') : t('visibilityHidden');
    }
    const visBtn = $('visibility-btn');
    if (visBtn) {
      visBtn.textContent = state.fortress_visible ? t('visibilityHide') : t('visibilityShow');
      visBtn.disabled = busy;
    }

    const plates = $('buildings-plates');
    if (plates) renderBuildings(plates, doc, state, lang, now, buyUpgrade);
    const buildBanner = $('build-banner');
    if (buildBanner) {
      const text = describeBuild(state, lang, now);
      buildBanner.textContent = text;
      buildBanner.hidden = !text;
    }
    renderScene(now);
  }

  function renderJournal() {
    const rows = $('journal-rows');
    if (!rows) return;
    clearNode(rows);
    const empty = $('journal-empty');
    if (empty) empty.hidden = journal.length > 0;
    journal.forEach((event) => {
      const li = doc.createElement('li');
      const main = doc.createElement('div');
      main.className = 'row-main';
      const title = doc.createElement('div');
      title.className = 'row-title';
      const targetId = event.target_tg_id;
      const target = displayName(journalNames[String(targetId)], t('someone'));
      title.textContent = target;
      const sub = doc.createElement('div');
      sub.className = 'row-sub';
      sub.textContent = eventSummary(event, lang);
      main.appendChild(title);
      main.appendChild(sub);
      li.appendChild(main);
      const extra = doc.createElement('div');
      extra.className = 'row-extra';
      const extras = [];
      const energyGranted = event.energy_granted;
      if (typeof energyGranted === 'number' && Number.isFinite(energyGranted) && energyGranted > 0) {
        extras.push(t('eventEnergy', { n: energyGranted }));
      }
      extra.textContent = extras.join(' ');
      li.appendChild(extra);
      rows.appendChild(li);
    });
  }

  function renderTop() {
    const rows = $('top-rows');
    if (!rows) return;
    clearNode(rows);
    const empty = $('top-empty');
    if (empty) empty.hidden = top.entries.length > 0;
    let header = $('top-chat');
    if (header) {
      header.hidden = !top.chat_id;
      header.textContent = top.chat_id ? t('topChat', { chat: top.chat_id }) : '';
    }
    top.entries.forEach((entry, index) => {
      const li = doc.createElement('li');
      const main = doc.createElement('div');
      main.className = 'row-main';
      const title = doc.createElement('div');
      title.className = 'row-title';
      if (state && entry.tg_id === state.tg_id) title.classList.add('top-me');
      const rank = doc.createElement('span');
      rank.className = 'top-rank';
      rank.textContent = '#' + (index + 1);
      title.appendChild(rank);
      title.appendChild(doc.createTextNode(displayName(entry, t('someone'))));
      main.appendChild(title);
      li.appendChild(main);
      const extra = doc.createElement('div');
      extra.className = 'row-extra';
      extra.textContent = t('topXp', { xp: entry.seasonal_xp ?? 0 });
      li.appendChild(extra);
      rows.appendChild(li);
    });
  }

  // Достижения: чистая строка списка (заголовок, описание, прогресс/галочка)
  // — вынесена для тестов без DOM.
  function achievementRow(item, texts) {
    const unlocked = !!(item && item.unlocked);
    const icon = (item && item.icon) || '';
    const id = (item && item.id) || '';
    const translated = (texts && id && texts[id]) || null;
    const title = (item && ((translated && translated.title) || item.title || item.id)) || '';
    return {
      title: icon ? icon + ' ' + title : title,
      sub: (translated && translated.desc) || (item && item.desc) || '',
      extra: unlocked ? '✓'
        : `${Number((item && item.current) || 0)}/${Number((item && item.goal) || 0)}`,
      unlocked,
      tier: (item && item.tier) || '',
    };
  }

  function renderAchievements() {
    const rows = $('achievement-rows');
    if (!rows) return;
    clearNode(rows);
    const unlockedCount = achievementsList.filter((item) => item && item.unlocked).length;
    const summary = $('achievements-summary');
    if (summary) {
      summary.hidden = achievementsList.length === 0;
      summary.textContent = achievementsList.length
        ? t('achievementsSummary', { n: unlockedCount, m: achievementsList.length })
        : '';
    }
    const empty = $('achievements-empty');
    if (empty) empty.hidden = achievementsList.length > 0;
    achievementsList.forEach((item) => {
      const row = achievementRow(item, LOCALE_ACHIEVEMENT_TEXTS[lang]);
      const li = doc.createElement('li');
      li.className = 'ach-row ' + (row.unlocked ? 'ach-done' : 'ach-locked');
      if (row.tier) li.classList.add('ach-' + row.tier);
      const main = doc.createElement('div');
      main.className = 'row-main';
      const title = doc.createElement('div');
      title.className = 'row-title';
      title.textContent = row.title;
      const sub = doc.createElement('div');
      sub.className = 'row-sub';
      sub.textContent = row.sub;
      main.appendChild(title);
      main.appendChild(sub);
      li.appendChild(main);
      const extra = doc.createElement('div');
      extra.className = 'row-extra';
      extra.textContent = row.extra;
      li.appendChild(extra);
      rows.appendChild(li);
    });
  }

  // Новые достижения после действия в Mini App: тост по разнице списков
  // (список из `state.achievements_unlocked`; первоначальная загрузка — без
  // тоста, чтобы не оповещать о старых выдачах).
  function toastNewAchievements(before, after) {
    const previous = new Set(Array.isArray(before) ? before : []);
    const fresh = (Array.isArray(after) ? after : [])
      .filter((id) => id && !previous.has(id));
    if (!fresh.length) return;
    // Оптимистично помечаем выданным — список шторки не перезапрашиваем.
    achievementsList.forEach((entry) => {
      if (entry && fresh.includes(entry.id)) entry.unlocked = true;
    });
    fresh.slice(0, 3).forEach((id) => {
      const item = achievementsList.find((entry) => entry && entry.id === id);
      const texts = LOCALE_ACHIEVEMENT_TEXTS[lang];
      const translated = (texts && texts[id]) || null;
      toast(t('achievementNew', {
        title: (translated && translated.title) || (item ? item.title : id),
      }));
    });
    renderAchievements();
  }

  // Списки с сервера (журнал, топ, достижения) зависят от языка запроса.
  // Вызывается и при старте, и после смены языка — иначе шторка достижений
  // остаётся на прежнем языке (запрос владельца 2026-12-21).
  async function refreshLists() {
    const revision = languageRevision;
    const forLang = lang;
    const [journalResp, topResp, achievementsResp] = await Promise.all([
      call('/journal?limit=20', { method: 'GET' }).catch(() => ({ events: [], names: {} })),
      call('/top/latest?limit=10', { method: 'GET' }).catch(() => ({ chat_id: null, entries: [] })),
      call('/achievements?language=' + encodeURIComponent(forLang), { method: 'GET' })
        .catch(() => null),
    ]);
    // Пока летали запросы, язык могли сменить: устаревший ответ не должен
    // затирать списки, уже перечитанные selectLanguage на новом языке
    // (иначе шторка достижений снова останется на старом языке).
    if (revision !== languageRevision || lang !== forLang) return;
    journal = Array.isArray(journalResp.events) ? journalResp.events : [];
    journalNames = journalResp.names || {};
    top = {
      chat_id: topResp.chat_id ?? null,
      entries: Array.isArray(topResp.entries) ? topResp.entries : [],
    };
    achievementsList = (achievementsResp && Array.isArray(achievementsResp.achievements))
      ? achievementsResp.achievements : [];
    renderJournal();
    renderTop();
    renderAchievements();
  }

  async function refreshAll(initial) {
    const revision = languageRevision;
    if (initial) showOnly('screen-loading');
    try {
      const next = await call('/state?language=' + encodeURIComponent(lang), { method: 'GET' });
      // Старый GET не должен затирать свежий ответ сохранения языка.
      if (revision === languageRevision || !state) setState(next);
      if (!languageBusy && revision === languageRevision) {
        // Предпочтение профиля важнее локального хранилища на другом устройстве.
        // Ошибка загрузки пакета не меняет и не перезаписывает серверный выбор.
        const savedLanguage = languageCodes.includes(state.language) ? state.language : 'ru';
        if (PLANNED_LOCALES.includes(savedLanguage) && !STRINGS[savedLanguage]) {
          try { registerLocalePayload(await loadLocale(savedLanguage)); }
          catch (_) {
            toast(LANGUAGE_LOAD_ERRORS[lang] || LANGUAGE_LOAD_ERRORS.ru);
          }
        }
        if (!languageBusy && revision === languageRevision &&
            (!PLANNED_LOCALES.includes(savedLanguage) || STRINGS[savedLanguage])) {
          applyLanguage(savedLanguage, false);
        }
      }
      if (!state.season_active) {
        renderStaticTexts();
        showOnly('screen-offseason');
        return;
      }
      renderStaticTexts();
      renderState();
      await refreshLists();
    } catch (err) {
      if (err && err.code === 'no_init_data') {
        showOnly('screen-login');
        return;
      }
      const text = $('error-text');
      if (text) text.textContent = errorMessage(err);
      showOnly('screen-error');
    }
  }

  async function craftAction() {
    if (busy || !state) return;
    busy = true;
    renderState();
    const beforeUnlocked = (state && state.achievements_unlocked) || [];
    try {
      const craft = state.manual_craft;
      if (craft && Number(craft.ends_at) > effectiveNow()) {
        // Лепка ещё идёт: кнопка неактивна, запрос не отправляем.
        return;
      }
      if (craft) {
        setState(await call('/craft/collect', { method: 'POST', body: JSON.stringify({ language: lang }) }));
      } else {
        setState(await call('/craft/start', {
          method: 'POST',
          body: JSON.stringify({ request_id: makeRequestId(), language: lang }),
        }));
      }
      toastNewAchievements(beforeUnlocked, state && state.achievements_unlocked);
    } catch (err) {
      toast(errorMessage(err));
      try {
        setState(await call('/state?language=' + encodeURIComponent(lang), { method: 'GET' }));
      } catch (_) { /* ignore */ }
    } finally {
      busy = false;
      if (state) renderState();
    }
  }

  async function toggleVisibility() {
    if (busy || !state) return;
    busy = true;
    renderState();
    try {
      setState(await call('/fortress', {
        method: 'POST',
        body: JSON.stringify({
          visible: !state.fortress_visible,
          request_id: makeRequestId(),
          language: lang,
        }),
      }));
      toast(state.fortress_visible ? t('visibilityVisible') : t('visibilityHidden'));
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      busy = false;
      if (state) renderState();
    }
  }

  async function buyUpgrade(branch) {
    if (busy || !state) return;
    busy = true;
    renderState();
    const beforeUnlocked = (state && state.achievements_unlocked) || [];
    try {
      setState(await call('/upgrade', {
        method: 'POST',
        body: JSON.stringify({ branch, request_id: makeRequestId(), language: lang }),
      }));
      const view = (state && Array.isArray(state.branches)
        ? state.branches.find((item) => item.key === branch) : null) || null;
      const title = (PLANNED_LOCALES.includes(lang) && STRINGS[lang])
        ? branchTitle(branch, lang) : ((view && view.title) || branchTitle(branch, lang));
      if (view && view.building && view.build_ends_at) {
        toast(t('upgradeStarted', {
          branch: title,
          time: formatDuration(Number(view.build_ends_at) - effectiveNow(), lang),
        }));
      } else if (view) {
        toast(t('upgradeDone', { branch: title, step: view.step }));
      }
      toastNewAchievements(beforeUnlocked, state && state.achievements_unlocked);
    } catch (err) {
      toast(errorMessage(err));
      try {
        setState(await call('/state?language=' + encodeURIComponent(lang), { method: 'GET' }));
      } catch (_) { /* ignore */ }
    } finally {
      busy = false;
      if (state) renderState();
    }
  }

  // Когда локальный таймер истёк, запрашиваем сервер: именно он начисляет
  // производство и завершённую лепку. При ошибке повторяем не чаще 10 секунд.
  async function syncDue() {
    if (demo || busy || !state || !state.season_active || Date.now() < nextSyncAttemptMs) return;
    const now = effectiveNow();
    const productionDue = Number(state.stock) < Number(state.capacity) &&
      Number(state.next_snowball_at) > 0 && Number(state.next_snowball_at) <= now;
    const craftDue = state.manual_craft && Number(state.manual_craft.ends_at) > 0 &&
      Number(state.manual_craft.ends_at) <= now;
    if (!productionDue && !craftDue) return;
    busy = true;
    nextSyncAttemptMs = Date.now() + 10000;
    try {
      setState(await call('/state?language=' + encodeURIComponent(lang), { method: 'GET' }));
    } catch (_) { /* оставляем корректное сообщение ожидания до повтора */ }
    finally {
      busy = false;
      if (state) renderState();
    }
  }

  function bind() {
    const langPicker = $('lang-picker');
    if (langPicker) langPicker.hidden = true;
    // Шторки закрыты с самого старта: в реальном DOM это атрибут hidden,
    // здесь (и в тестовой заглушке) выставляем явно — рендерер их не трогает.
    PANEL_CARDS.forEach((id) => {
      const el = $(id);
      if (el) el.hidden = true;
    });
    const on = (id, fn) => {
      const el = $(id);
      if (el) el.addEventListener('click', fn);
    };
    on('lang-btn', () => {
      const picker = $('lang-picker');
      if (picker) {
        picker.hidden = !picker.hidden;
        const button = $('lang-btn');
        if (button) button.setAttribute('aria-expanded', String(!picker.hidden));
      }
    });
    languageCodes.forEach(code => on('lang-' + code, () => { void selectLanguage(code); }));
    on('retry-btn', () => refreshAll(true));
    on('offseason-refresh-btn', () => refreshAll(true));
    on('refresh-btn', () => refreshAll(false));
    on('craft-btn', () => craftAction());
    on('visibility-btn', () => toggleVisibility());
    on('view-toggle', () => setViewMode(viewMode === 'scene' ? 'list' : 'scene'));
    on('scene-close', () => selectBranch(selectedBranch));
    // Кнопки полосы показателей открывают шторки; повторное нажатие
    // или «Закрыть» прячет шторку. «Лепить» ведёт в Склад.
    const sheets = {
      'craft-open': 'card-storage',
      'btn-status': 'card-status',
      'btn-journal': 'card-journal',
      'btn-achievements': 'card-achievements',
      'btn-top': 'card-top',
    };
    Object.keys(sheets).forEach((btnId) => {
      const sheetId = sheets[btnId];
      on(btnId, () => {
        const current = $(sheetId);
        openSheet(current && !current.hidden ? null : sheetId);
      });
    });
    ['storage', 'status', 'journal', 'achievements', 'top'].forEach((key) => {
      on('close-' + key, () => openSheet(null));
    });
  }

  function advanceTip() {
    tipIndex = (tipIndex + 1) % GAME_TIPS[lang].length;
    const hint = $('scene-hint');
    if (hint) hint.textContent = GAME_TIPS[lang][tipIndex];
  }

  function start() {
    bind();
    const saved = (() => {
      try { return win.localStorage && win.localStorage.getItem(LANG_KEY); } catch (_) { return null; }
    })();
    const tgUser = tg && tg.initDataUnsafe && tg.initDataUnsafe.user;
    const deviceLang = tgUser && tgUser.language_code;
    // Старт: последний выбор в приложении, затем язык Telegram. Язык Telegram
    // при первом входе сохраняется на профиль: GET /state создаёт профиль
    // с языком из ?language=, а дальше источник правды — язык профиля.
    lang = normalizeLang(saved || deviceLang || 'ru');
    // До загрузки пакета дополнительного языка показываем fallback, но не
    // стираем сохранённый выбор при временной ошибке сети или авторизации.
    applyLanguage(lang, false, !!saved && PLANNED_LOCALES.includes(saved));
    showOnly('screen-loading');
    // Сцена грузится лениво: только если она выбрана и не включён дешёвый
    // режим (?lite=1). Если арт не загрузился, остаётся простая панель.
    if (!forcedLite && viewMode === 'scene') ensureArt();
    // Первый вход без выбора пользователя: стартовый язык из Telegram
    // сохраняется на профиль (решение владельца 2026-12-16).
    refreshAll(true);
    if (!tipTicker) {
      tipTicker = setInterval(advanceTip, TIP_INTERVAL_MS);
      if (tipTicker && typeof tipTicker.unref === 'function') tipTicker.unref();
    }
    if (!demo) {
      ticker = setInterval(() => {
        if (state && state.season_active) { renderState(); void syncDue(); }
      }, 1000);
      // В node --test таймер не должен держать процесс живым.
      if (ticker && typeof ticker.unref === 'function') ticker.unref();
    }
  }

  function stop() {
    if (ticker) clearInterval(ticker);
    if (tipTicker) clearInterval(tipTicker);
    ticker = null;
    tipTicker = null;
    cancelRobotAnimations();
  }

  return {
    start,
    stop,
    refreshAll,
    applyLanguage,
    selectLanguage,
    craftAction,
    toggleVisibility,
    buyUpgrade,
    selectBranch,
    setViewMode,
    getViewMode: () => viewMode,
    showOnly,
    getState: () => state,
    getLang: () => lang,
    getApiBase: () => apiBase,
    setState,
    syncDue,
    _internal: { describeTimer, eventSummary, displayName, buildApiBase, formatDuration, makeRequestId, advanceTip, achievementRow },
  };
}

let booted = false;

function boot() {
  if (booted) return;
  booted = true;
  const win = typeof window !== 'undefined' ? window : null;
  if (!win || !win.document || !win.document.getElementById('app')) return;
  const tg = win.Telegram && win.Telegram.WebApp ? win.Telegram.WebApp : null;
  if (tg) {
    try {
      tg.ready();
      tg.expand();
      if (typeof tg.disableVerticalSwipes === 'function') tg.disableVerticalSwipes();
    } catch (_) { /* ignore */ }
  }
  const params = new URLSearchParams(win.location.search || '');
  const demo = params.get('demo') === '1';
  const app = createApp({ demo, window: win, document: win.document });
  win.__snowballApp = app;
  if (demo && !(win.Telegram && win.Telegram.WebApp && win.Telegram.WebApp.initData)) {
    const notice = win.document.getElementById('demo-notice');
    if (notice) notice.hidden = false;
  }
  app.start();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
}

export {
  STRINGS,
  GAME_TIPS,
  TIP_INTERVAL_MS,
  PLATE_KEYS,
  normalizeLang,
  LOCALE_PACKS,
  PLANNED_LOCALES,
  LOCALE_EFFECT_IDS,
  LOCALE_ACHIEVEMENT_IDS,
  registerLocalePayload,
  resetLocalePayload,
  localeDirection,
  validateLocalePayload,
  createLocaleLoader,
  formatDuration,
  buildApiBase,
  makeRequestId,
  describeTimer,
  describeBranches,
  describeBuild,
  eventSummary,
  displayName,
  sceneStage,
  sceneSpriteSpec,
  sceneLayers,
  sceneHitBoxes,
  sceneHitLabel,
  robotScaleForBase,
  robotStandSpot,
  snowballFlightPoint,
  easeInOutCubic,
  artBaseUrl,
  deviceLite,
  initialViewMode,
  createApp,
};
