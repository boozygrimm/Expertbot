// «Снежки · Крепость» — снежная Mini App (Этап E).
// Чистый ванильный JS без зависимостей: собирается esbuild в один IIFE.
// Данные — только с /api/snowball/* по подписанному Telegram initData.

const DEFAULT_API = 'https://expertbot-mgiw.onrender.com';
const API_PREFIX = '/api/snowball';
const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const LANG_KEY = 'snowball_lang';

const PLATE_KEYS = ['warehouse', 'workshop', 'range', 'press', 'heater', 'guardhouse'];
const PLATE_ICONS = {
  warehouse: '🏚️', workshop: '🛠️', range: '🎯',
  press: '🧱', heater: '🔥', guardhouse: '🐕',
};

const STRINGS = {
  ru: {
    title: 'Снежки · Крепость',
    loading: 'Загружаем крепость…',
    loginTitle: 'Открой крепость из Telegram',
    loginBody: 'Эта страница работает только внутри Telegram: нажми «❄️ Снежки» в меню бота или отправь боту /крепость.',
    errorTitle: 'Не получилось загрузить крепость',
    retry: 'Повторить',
    refresh: '🔄 Обновить',
    demoNotice: 'Демо-режим предпросмотра: данные ненастоящие.',
    offseasonTitle: 'Сезон закрыт',
    offseasonBody: 'Снежки живут с 1 октября по 1 мая. Новый сезон откроется {when}.',
    offseasonHint: 'Журнал прошлого сезона останется в чатах, а запасы начнутся заново.',
    storage: 'Запас снежков',
    stockOf: 'из {cap} на складе',
    stockProgressFull: 'Склад полон — бросай снежки в чатах!',
    stockProgressNext: 'До следующего снежка: {time}',
    productionHint: 'Снежок лепится сам: {time} на штуку (≈ {perHour} в час).',
    perHourUnit: 'шт/ч',
    frozenPill: 'Заморожен',
    craftStart: '🧤 Лепить снежок вручную',
    craftBusy: 'Лепится… осталось {time}',
    craftReady: 'Лепка готова — забери снежок!',
    craftCollect: '🧊 Забрать снежок',
    craftHintWarm: 'Тёплая мастерская: −10 с к лепке вручную.',
    craftHintBase: 'Ручная лепка занимает {time}.',
    status: 'Состояние',
    frozenLine: '❄️ Заморозка ещё {time} — обычные броски и серии в чатах под запретом. Производство и ручная лепка продолжаются.',
    frozenNone: 'Не заморожен.',
    effectLine: '😄 Эффект: {title} (ещё {time})',
    effectNone: 'Смешного эффекта нет.',
    xpLabel: 'Опыт сезона',
    rankLabel: 'Ранг',
    rankPlayer: 'Игрок',
    energyLabel: 'Энергия',
    energyHint: 'Энергия — счётчик заморозок с новыми эффектами (1 за каждую).',
    visibility: 'Крепость для других',
    visibilityVisible: 'Открыта: другие видят твою крепость.',
    visibilityHidden: 'Скрыта: другие не видят твою крепость.',
    visibilityShow: 'Сделать открытой',
    visibilityHide: 'Скрыть крепость',
    buildings: 'Постройки',
    buildingsHint: 'Постройки и улучшения — в следующем этапе. Пока только таблички.',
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
    eventEnergy: '+{n} ⚡',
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
  },
  en: {
    title: 'Snowballs · Fortress',
    loading: 'Loading your fortress…',
    loginTitle: 'Open the fortress from Telegram',
    loginBody: 'This page works only inside Telegram: tap “❄️ Снежки” in the bot menu or send /крепость to the bot.',
    errorTitle: 'Could not load the fortress',
    retry: 'Retry',
    refresh: '🔄 Refresh',
    demoNotice: 'Preview demo mode: fake data.',
    offseasonTitle: 'Season is closed',
    offseasonBody: 'Snowballs live from October 1 to May 1. The new season opens {when}.',
    offseasonHint: 'The old season journal stays in chats; stock starts from zero.',
    storage: 'Snowball stock',
    stockOf: 'of {cap} in the warehouse',
    stockProgressFull: 'Warehouse is full — throw snowballs in chats!',
    stockProgressNext: 'Next snowball in {time}',
    productionHint: 'A snowball crafts itself every {time} (≈ {perHour} per hour).',
    perHourUnit: 'pcs/h',
    frozenPill: 'Frozen',
    craftStart: '🧤 Craft a snowball manually',
    craftBusy: 'Crafting… {time} left',
    craftReady: 'Crafting is done — take the snowball!',
    craftCollect: '🧊 Take the snowball',
    craftHintWarm: 'Warm workshop: −10 s off manual crafting.',
    craftHintBase: 'Manual crafting takes {time}.',
    status: 'Status',
    frozenLine: '❄️ Frozen for {time} more.',
    frozenNone: 'Not frozen.',
    effectLine: '😄 Effect: {title} ({time} left)',
    effectNone: 'No silly effect.',
    xpLabel: 'Season XP',
    rankLabel: 'Rank',
    rankPlayer: 'Player',
    energyLabel: 'Energy',
    energyHint: 'Energy counts freezes with new effects (1 per new effect).',
    visibility: 'Fortress visibility',
    visibilityVisible: 'Visible: others can see your fortress.',
    visibilityHidden: 'Hidden: others cannot see your fortress.',
    visibilityShow: 'Make visible',
    visibilityHide: 'Hide the fortress',
    buildings: 'Buildings',
    buildingsHint: 'Buildings and upgrades come in the next stage. Plates only for now.',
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
    eventEnergy: '+{n} ⚡',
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
  },
};

const ERROR_KEYS = {
  module_disabled: 'moduleDisabled',
  rate_limited: 'rateLimited',
  manual_craft_active: 'craftAlready',
  warehouse_full: 'warehouseFull',
  season_closed: 'seasonClosed',
};

function normalizeLang(raw) {
  return String(raw || '').toLowerCase().startsWith('en') ? 'en' : 'ru';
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

function displayName(entry, fallback) {
  if (!entry) return fallback;
  if (entry.display_name) return entry.display_name;
  if (entry.username) return '@' + entry.username;
  return fallback;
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
      : t.stockProgressFull;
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
  const effect = state.effect;
  if (effect && effect.id) {
    const title = state.effect_title || effect.title || effect.id;
    const until = Number(effect.until || 0);
    const left = until ? Math.max(0, until - now) : 0;
    result.effect = true;
    result.effectText = left > 0
      ? formatTemplate(t.effectLine, { title, time: formatDuration(left, lang) })
      : formatTemplate(t.effectLine, { title, time: formatDuration(0, lang) });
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

function renderBuildings(container, doc) {
  clearNode(container);
  PLATE_KEYS.forEach((key) => {
    const plate = doc.createElement('div');
    plate.className = 'plate';
    plate.dataset.branch = key;
    const icon = doc.createElement('span');
    icon.textContent = PLATE_ICONS[key] || '🏗️';
    const label = doc.createElement('b');
    label.textContent = key;
    plate.appendChild(icon);
    plate.appendChild(label);
    container.appendChild(plate);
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
  const $ = (id) => doc.getElementById(id);

  let state = null;
  let lang = 'ru';
  let journal = [];
  let journalNames = {};
  let top = { chat_id: null, entries: [] };
  let busy = false;
  let ticker = null;
  let loadedAtMs = Date.now();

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
    if (err && err.code && ERROR_KEYS[err.code]) return t(ERROR_KEYS[err.code]);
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
        effect_title: null, seasonal_xp: 40, energy: 2, rank: 'player', upgrades: {},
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

  function applyLanguage(next, persist) {
    lang = normalizeLang(next);
    doc.documentElement.setAttribute('data-snowball-lang', lang);
    doc.documentElement.style && (doc.documentElement.lang = lang);
    try { win.localStorage && win.localStorage.setItem(LANG_KEY, lang); } catch (_) { /* ignore */ }
    if (tg && typeof tg.setHeaderColor === 'function') {
      try { tg.setHeaderColor('#0b2239'); } catch (_) { /* ignore */ }
    }
    const ru = $('lang-ru');
    const en = $('lang-en');
    if (ru) ru.setAttribute('aria-pressed', String(lang === 'ru'));
    if (en) en.setAttribute('aria-pressed', String(lang === 'en'));
    renderStaticTexts();
    if (state) renderState();
    renderJournal();
    renderTop();
    if (persist && !demo) {
      const body = JSON.stringify({ language: lang });
      call('/language', { method: 'POST', body }).then((next) => {
        if (next && next.ok) {
          state = next;
          renderState();
        }
      }).catch(() => { /* язык останется на клиенте */ });
    }
  }

  function renderStaticTexts() {
    if (doc.title !== undefined) doc.title = t('title');
    const brand = $('brand-title');
    if (brand) brand.textContent = t('title');
    const sub = $('brand-sub');
    if (sub && state) {
      sub.textContent = displayName(state, '') || '';
    }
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
      'storage-title': 'storage', 'status-title': 'status', 'xp-label': 'xpLabel',
      'rank-label': 'rankLabel', 'energy-label': 'energyLabel', 'energy-hint': 'energyHint',
      'visibility-title': 'visibility', 'buildings-title': 'buildings',
      'buildings-hint': 'buildingsHint', 'journal-title': 'journal', 'journal-empty': 'journalEmpty',
      'top-title': 'top', 'top-empty': 'topEmpty', 'refresh-btn': 'refresh',
      'demo-notice': 'demoNotice',
    };
    Object.keys(ids).forEach((id) => {
      const el = $(id);
      if (el) el.textContent = t(ids[id]);
    });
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
    const sub = $('brand-sub');
    if (sub) sub.textContent = displayName(state, '');

    const stockBig = $('stock-big');
    if (stockBig) stockBig.textContent = String(state.stock ?? 0);
    const stockOf = $('stock-of');
    if (stockOf) stockOf.textContent = t('stockOf', { cap: state.capacity ?? 0 });
    const barWrap = $('stock-bar-wrap');
    if (barWrap) barWrap.setAttribute('aria-valuenow', String(view.stockPercent));
    const bar = $('stock-bar');
    if (bar) bar.style.width = view.stockPercent + '%';
    const progress = $('stock-progress');
    if (progress) progress.textContent = view.stockText;
    const produ = $('production-hint');
    if (produ) {
      const rate = Number(state.production_rate || 0);
      const perHour = rate > 0 ? Math.round(rate * 3600) : 0;
      const period = rate > 0 ? 1 / rate : 3600;
      produ.textContent = t('productionHint', {
        time: formatDuration(period, lang), perHour: perHour + ' ' + t('perHourUnit'),
      });
    }

    const craftBtn = $('craft-btn');
    if (craftBtn) {
      craftBtn.textContent = view.craftLabel;
      craftBtn.disabled = busy || !view.craftAvailable || !!state.is_frozen;
    }
    const craftHint = $('craft-hint');
    if (craftHint) {
      const craft = state.manual_craft;
      const durationMs = craft ? Number(craft.duration_ms) : 900000;
      const warm = durationMs && durationMs < 900000;
      craftHint.textContent = warm ? t('craftHintWarm') : t('craftHintBase', {
        time: formatDuration(durationMs / 1000, lang),
      });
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

    const xp = $('xp-value');
    if (xp) xp.textContent = String(state.seasonal_xp ?? 0);
    const rank = $('rank-value');
    if (rank) {
      const rk = state.rank || 'player';
      rank.textContent = rk === 'player' ? t('rankPlayer') : rk;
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
    if (plates) renderBuildings(plates, doc);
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
      title.textContent = '🎯 ' + target;
      const sub = doc.createElement('div');
      sub.className = 'row-sub';
      sub.textContent = eventSummary(event, lang);
      main.appendChild(title);
      main.appendChild(sub);
      li.appendChild(main);
      const extra = doc.createElement('div');
      extra.className = 'row-extra';
      const extras = [];
      if (event.effect) extras.push('😄');
      if (event.energy_granted) extras.push(formatTemplate(t.eventEnergy, { n: event.energy_granted }));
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

  async function refreshAll(initial, persistLanguage) {
    if (initial) showOnly('screen-loading');
    try {
      const next = await call('/state?language=' + encodeURIComponent(lang), { method: 'GET' });
      state = next;
      loadedAtMs = Date.now();
      // GET /state сам по себе не сохраняет язык (только создаёт профиль):
      // если язык профиля разошёлся с выбранным, сохраняем выбор после загрузки.
      if (state.ok && state.season_active && normalizeLang(state.language) !== lang) {
        persistLanguage = true;
      }
      if (persistLanguage && state.ok && state.season_active) {
        call('/language', { method: 'POST', body: JSON.stringify({ language: lang }) })
          .then((saved) => { if (saved && saved.ok) { state = saved; loadedAtMs = Date.now(); } })
          .catch(() => { /* язык сохранится при следующем переключении */ });
      }
      const serverLang = normalizeLang(state.language);
      if (serverLang !== lang) {
        // Язык профиля — источник правды после первого входа.
        try { win.localStorage && win.localStorage.setItem(LANG_KEY, serverLang); } catch (_) { /* ignore */ }
        lang = serverLang;
        doc.documentElement.setAttribute('data-snowball-lang', lang);
        if (doc.documentElement.style) doc.documentElement.lang = lang;
        const ru = $('lang-ru');
        const en = $('lang-en');
        if (ru) ru.setAttribute('aria-pressed', String(lang === 'ru'));
        if (en) en.setAttribute('aria-pressed', String(lang === 'en'));
      }
      if (!state.season_active) {
        renderStaticTexts();
        showOnly('screen-offseason');
        return;
      }
      renderStaticTexts();
      renderState();
      const [journalResp, topResp] = await Promise.all([
        call('/journal?limit=20', { method: 'GET' }).catch(() => ({ events: [], names: {} })),
        call('/top/latest?limit=10', { method: 'GET' }).catch(() => ({ chat_id: null, entries: [] })),
      ]);
      journal = Array.isArray(journalResp.events) ? journalResp.events : [];
      journalNames = journalResp.names || {};
      top = {
        chat_id: topResp.chat_id ?? null,
        entries: Array.isArray(topResp.entries) ? topResp.entries : [],
      };
      renderJournal();
      renderTop();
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
    try {
      const craft = state.manual_craft;
      if (craft && Number(craft.ends_at) > effectiveNow()) {
        // Лепка ещё идёт: кнопка неактивна, запрос не отправляем.
        return;
      }
      if (craft) {
        state = await call('/craft/collect', { method: 'POST', body: JSON.stringify({ language: lang }) });
      } else {
        state = await call('/craft/start', {
          method: 'POST',
          body: JSON.stringify({ request_id: makeRequestId(), language: lang }),
        });
      }
    } catch (err) {
      toast(errorMessage(err));
      try {
        state = await call('/state?language=' + encodeURIComponent(lang), { method: 'GET' });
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
      state = await call('/fortress', {
        method: 'POST',
        body: JSON.stringify({
          visible: !state.fortress_visible,
          request_id: makeRequestId(),
          language: lang,
        }),
      });
      toast(state.fortress_visible ? t('visibilityVisible') : t('visibilityHidden'));
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      busy = false;
      if (state) renderState();
    }
  }

  function bind() {
    const on = (id, fn) => {
      const el = $(id);
      if (el) el.addEventListener('click', fn);
    };
    on('lang-ru', () => applyLanguage('ru', true));
    on('lang-en', () => applyLanguage('en', true));
    on('retry-btn', () => refreshAll(true));
    on('offseason-refresh-btn', () => refreshAll(true));
    on('refresh-btn', () => refreshAll(false));
    on('craft-btn', () => craftAction());
    on('visibility-btn', () => toggleVisibility());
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
    applyLanguage(lang, false);
    showOnly('screen-loading');
    // Первый вход без выбора пользователя: стартовый язык из Telegram
    // сохраняется на профиль (решение владельца 2026-12-16).
    refreshAll(true, !saved && !!deviceLang);
    if (!demo) {
      ticker = setInterval(() => {
        if (state && state.season_active) renderState();
      }, 1000);
      // В node --test таймер не должен держать процесс живым.
      if (ticker && typeof ticker.unref === 'function') ticker.unref();
    }
  }

  function stop() {
    if (ticker) clearInterval(ticker);
    ticker = null;
  }

  return {
    start,
    stop,
    refreshAll,
    applyLanguage,
    craftAction,
    toggleVisibility,
    showOnly,
    getState: () => state,
    getLang: () => lang,
    getApiBase: () => apiBase,
    setState: (next) => { state = next; },
    _internal: { describeTimer, eventSummary, buildApiBase, formatDuration, makeRequestId },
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
  PLATE_KEYS,
  normalizeLang,
  formatDuration,
  buildApiBase,
  makeRequestId,
  describeTimer,
  eventSummary,
  createApp,
};
