// Тесты клиента «Снежки · Крепость» (node --test, без внешних зависимостей).
// Импортируют исходный app.js напрямую: модуль экспортирует чистые функции
// и фабрику приложения, поэтому DOM нужен только для интеграционных сценариев.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  STRINGS,
  GAME_TIPS,
  TIP_INTERVAL_MS,
  PLATE_KEYS,
  normalizeLang,
  LOCALE_PACKS,
  LOCALE_EFFECT_IDS,
  LOCALE_ACHIEVEMENT_IDS,
  validateLocalePayload,
  registerLocalePayload,
  resetLocalePayload,
  localeDirection,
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
} from './app.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

function fakeElement(tag = 'div') {
  const el = {
    tagName: tag.toUpperCase(),
    className: '',
    hidden: false,
    disabled: false,
    textContent: '',
    style: {},
    dataset: {},
    attrs: {},
    children: [],
    listeners: {},
    classList: {
      _set: new Set(),
      add(c) { this._set.add(c); },
      toggle(c, on) { if (on) this._set.add(c); else this._set.delete(c); },
      contains(c) { return this._set.has(c); },
    },
    appendChild(child) { this.children.push(child); return child; },
    replaceChildren() { this.children = []; this.textContent = ''; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return this.attrs[k]; },
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    click() { (this.listeners.click || []).forEach((fn) => fn()); },
  };
  return el;
}

function fakeDocument(ids) {
  const nodes = {};
  for (const id of ids) nodes[id] = fakeElement();
  return {
    title: '',
    documentElement: Object.assign(fakeElement('html'), { lang: 'ru' }),
    getElementById(id) { return nodes[id] || null; },
    createElement(tag) { return fakeElement(tag); },
    createTextNode(text) { return { nodeType: 3, textContent: text }; },
    _nodes: nodes,
  };
}

const ALL_IDS = [
  'app', 'brand-avatar', 'brand-title', 'lang-btn', 'lang-picker', 'lang-ru', 'lang-en', 'lang-uk',
  'lang-fa', 'lang-it', 'lang-es', 'lang-notice', 'main',
  'screen-loading', 'loading-text', 'screen-login', 'login-text', 'login-title', 'screen-error',
  'error-text', 'retry-btn', 'screen-offseason', 'offseason-title', 'offseason-body',
  'offseason-hint', 'offseason-refresh-btn', 'screens-fortress', 'storage-title',
  'frozen-pill', 'stock-big', 'stock-of', 'stock-bar-wrap', 'stock-bar',
  'stock-progress', 'production-hint', 'craft-btn', 'craft-hint', 'status-title',
  'frozen-line', 'effect-line',
  'energy-label', 'energy-value', 'energy-hint', 'visibility-title',
  'visibility-state', 'visibility-btn', 'buildings-plates',
  'build-banner', 'journal-title', 'journal-rows', 'journal-empty', 'top-title',
  'top-chat', 'top-rows', 'top-empty', 'demo-notice', 'refresh-btn', 'toast',
  'stats-band', 'stock-count', 'stock-mini-bar', 'craft-open',
  'btn-top', 'btn-journal', 'btn-status', 'btn-achievements', 'hint-box',
  'tiles-view',
  'card-storage', 'card-status', 'card-journal', 'card-achievements', 'card-top',
  'achievements-title', 'achievements-summary', 'achievement-rows',
  'achievements-empty', 'close-achievements',
  'close-storage', 'close-status', 'close-journal', 'close-top',
  'card-scene', 'view-toggle', 'view-ico', 'view-cap', 'scene-stage', 'scene-bg',
  'scene-layers', 'scene-hits', 'scene-loading', 'scene-selected', 'scene-close',
  'scene-card', 'scene-hint',
];

const ART_MANIFEST = JSON.parse(
  readFileSync(join(ROOT, 'snowball_art', 'manifest.json'), 'utf-8'),
);

const NOW = 1_765_000_000;

function activeState(extra = {}) {
  return {
    ok: true,
    season_active: true,
    season_id: 2026,
    season_start: NOW - 100,
    season_end: NOW + 100_000,
    server_now: NOW,
    next_season_start: NOW + 500_000,
    tg_id: 1,
    language: 'ru',
    display_name: 'Тестер',
    username: 'tester',
    stock: 3,
    capacity: 5,
    production_rate: 1 / 3600,
    last_production_at: NOW - 100,
    seconds_to_next_snowball: 3500,
    next_snowball_at: NOW + 3500,
    manual_craft: null,
    frozen_until: null,
    is_frozen: false,
    effect: null,
    effect_title: null,
    effects: [],
    seasonal_xp: 12,
    energy: 1,
    rank: 'player',
    upgrades: {},
    seen_effects: [],
    achievements_unlocked: [],
    achievements_total: 24,
    fortress_visible: true,
    ...extra,
  };
}

function fakeStorage() {
  const data = {};
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
  };
}

function createFakeWindow(search = '') {
  return {
    location: { search, protocol: 'https:' },
    localStorage: fakeStorage(),
    sessionStorage: fakeStorage(),
    Telegram: { WebApp: { initData: 'query_id=1&user=%7B%7D&hash=abc', initDataUnsafe: { user: { language_code: 'ru' } }, ready() {}, expand() {} } },
  };
}

// ---------------------------------------------------------------------------
// Строки и форматирование
// ---------------------------------------------------------------------------

test('RU and EN string tables have the same keys', () => {
  assert.deepEqual(Object.keys(STRINGS.ru).sort(), Object.keys(STRINGS.en).sort());
});

test('no leftover placeholder text in either language', () => {
  for (const lang of ['ru', 'en']) {
    for (const [key, value] of Object.entries(STRINGS[lang])) {
      assert.ok(value.length > 0, `${lang}.${key} is empty`);
    }
  }
});

test('normalizeLang accepts Telegram language codes', () => {
  assert.equal(normalizeLang('en'), 'en');
  assert.equal(normalizeLang('en-US'), 'en');
  assert.equal(normalizeLang('ru'), 'ru');
  assert.equal(normalizeLang('de'), 'ru');
  assert.equal(normalizeLang(undefined), 'ru');
});

test('formatDuration renders sec/min/hours/days in both languages', () => {
  assert.equal(formatDuration(45, 'ru'), '45 с');
  assert.equal(formatDuration(45, 'en'), '45 s');
  assert.equal(formatDuration(60, 'ru'), '1 мин');
  assert.equal(formatDuration(3720, 'ru'), '1 ч 2 мин');
  assert.equal(formatDuration(90000, 'en'), '1 d 1 h');
  assert.equal(formatDuration(-5, 'ru'), '0 с');
});

test('buildApiBase keeps the default for remote servers but allows local previews', () => {
  assert.equal(buildApiBase('', null), 'https://expertbot-mgiw.onrender.com');
  assert.equal(buildApiBase('?api=https://evil.example.com', null), 'https://expertbot-mgiw.onrender.com');
  assert.equal(buildApiBase('?api=http://localhost:8080', { protocol: 'http:' }), 'http://localhost:8080');
  assert.equal(buildApiBase('?api=https://1234-ab.e2b.app/x', null), 'https://1234-ab.e2b.app');
  assert.equal(buildApiBase('?api=not a url', null), 'https://expertbot-mgiw.onrender.com');
  assert.equal(buildApiBase('?api=http://localhost:8080', { protocol: 'https:' }), 'https://expertbot-mgiw.onrender.com');
});

test('makeRequestId produces valid ids accepted by the API regex', () => {
  const id = makeRequestId();
  assert.match(id, /^[A-Za-z0-9_-]{8,64}$/);
  assert.notEqual(id, makeRequestId());
});

// ---------------------------------------------------------------------------
// Чистые расчёты экрана
// ---------------------------------------------------------------------------

test('describeTimer shows stock progress and next snowball timer', () => {
  const view = describeTimer(activeState(), 'ru', NOW);
  assert.equal(view.stockPercent, 60);
  assert.match(view.stockText, /До следующего снежка: 59 мин/);
  assert.equal(view.frozen, false);
  assert.equal(view.frozenText, STRINGS.ru.frozenNone);
  assert.equal(view.effect, false);
  assert.equal(view.craftAvailable, true);
  assert.equal(view.craftLabel, STRINGS.ru.craftStart);
});

test('full warehouse says there is nothing left to wait for', () => {
  const view = describeTimer(activeState({ stock: 5, next_snowball_at: null }), 'ru', NOW);
  assert.equal(view.stockPercent, 100);
  assert.equal(view.stockText, STRINGS.ru.stockProgressFull);
});

test('expired production timer never claims an empty warehouse is full', () => {
  for (const lang of ['ru', 'en']) {
    const view = describeTimer(activeState({ stock: 0, next_snowball_at: NOW - 1 }), lang, NOW);
    assert.equal(view.stockText, STRINGS[lang].stockProgressUpdating);
    assert.notEqual(view.stockText, STRINGS[lang].stockProgressFull);
    const unknown = describeTimer(activeState({ stock: 0, next_snowball_at: null }), lang, NOW);
    assert.equal(unknown.stockText, STRINGS[lang].stockProgressUnknown);
  }
});

test('manual craft transitions from busy to ready at ends_at', () => {
  const craft = { started_at: NOW - 100, duration_ms: 900000, ends_at: NOW + 800 };
  const busy = describeTimer(activeState({ manual_craft: craft }), 'ru', NOW);
  assert.equal(busy.craftAvailable, false);
  assert.match(busy.craftLabel, /Лепится/);
  const ready = describeTimer(activeState({ manual_craft: craft }), 'ru', NOW + 900);
  assert.equal(ready.craftAvailable, true);
  assert.equal(ready.craftLabel, STRINGS.ru.craftCollect);
});

test('freeze and effect lines are rendered when active', () => {
  const state = activeState({
    is_frozen: true, frozen_until: NOW + 20,
    effect: { id: 'sneeze', since: NOW, until: NOW + 6 * 3600 },
    effect_title: 'Чихает',
  });
  const view = describeTimer(state, 'ru', NOW);
  assert.equal(view.frozen, true);
  assert.equal(view.frozenUntilSeconds, 20);
  assert.match(view.frozenText, /Заморозка ещё 20 с/);
  assert.equal(view.effect, true);
  assert.match(view.effectText, /Чихает/);
  assert.match(view.effectText, /6 ч/);
});

test('effect stack from the server is joined into one line', () => {
  const state = activeState({
    is_frozen: true, frozen_until: NOW + 20,
    effect: { id: 'shiver', since: NOW + 5, until: NOW + 6 * 3600 },
    effect_title: 'Дрожь',
    // Сервер шлёт стак свежим первым (решение владельца 2026-12-20).
    effects: [
      { id: 'shiver', until: NOW + 6 * 3600 },
      { id: 'sneeze', until: NOW + 3600 },
    ],
  });
  const view = describeTimer(state, 'ru', NOW);
  assert.equal(view.effect, true);
  assert.match(view.effectText, /Дрожь · /);
  // «ещё» считается по самому раннему истечению из стака.
  assert.match(view.effectText, /1 ч/);
});

test('journal labels are translated in all nine UI languages', () => {
  const labels = {
    ru: STRINGS.ru,
    en: STRINGS.en,
  };
  for (const lang of ['uk', 'fa', 'it', 'es', 'pt', 'fr', 'de']) {
    const pack = JSON.parse(readFileSync(join(HERE, 'locales', `${lang}.json`), 'utf8'));
    labels[lang] = pack.strings;
  }
  assert.deepEqual(Object.keys(labels).sort(),
    ['de', 'en', 'es', 'fa', 'fr', 'it', 'pt', 'ru', 'uk']);
  for (const [lang, strings] of Object.entries(labels)) {
    assert.equal(typeof strings.someone, 'string', `${lang} missing-name fallback`);
    assert.ok(strings.someone.trim(), `${lang} empty missing-name fallback`);
    assert.ok(!/^(?:undefined|null|none)$/i.test(strings.someone.trim()), `${lang} invalid fallback`);
    assert.equal(typeof strings.eventEnergy, 'string', `${lang} energy label`);
    assert.ok(strings.eventEnergy.includes('{n}'), `${lang} energy interpolation`);
  }
});

test('journal names never expose missing or stringified-null values', () => {
  assert.equal(displayName({ display_name: 'undefined', username: 'real_name' }, 'игрок'), '@real_name');
  assert.equal(displayName({ display_name: '  NULL  ', username: null }, 'игрок'), 'игрок');
  assert.equal(displayName({ display_name: '  Игрок  ' }, 'игрок'), 'Игрок');
  assert.equal(displayName(null, 'player'), 'player');
});

test('eventSummary lists outcome and salvo size', () => {
  const event = { kind: 'salvo', outcomes: ['miss', 'hit', 'freeze'] };
  assert.equal(eventSummary(event, 'ru'), 'заморозил ×3');
  assert.equal(eventSummary(event, 'en'), 'froze ×3');
  assert.equal(eventSummary({ kind: 'mass_chat', outcomes: ['hit'] }, 'ru'), 'по чату · попал');
  assert.equal(eventSummary({ kind: 'single', outcomes: [] }, 'en'), '');
});

// ---------------------------------------------------------------------------
// Приложение целиком на фейковом DOM
// ---------------------------------------------------------------------------

function buildApp({ search = '', fetch, demo = false, navigator: navigatorLike } = {}) {
  const win = createFakeWindow(search);
  if (navigatorLike) win.navigator = navigatorLike;
  if (demo) delete win.Telegram;
  const doc = fakeDocument(ALL_IDS);
  const app = createApp({
    document: doc, window: win, demo,
    fetch: fetch || (async () => ({ ok: true, json: async () => ({}) })),
  });
  return { app, doc, win };
}

test('start renders the fortress screen and all panels from state', async () => {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push([url, init]);
    if (url.includes('/state')) return { ok: true, json: async () => activeState() };
    if (url.includes('/journal')) {
      return {
        ok: true,
        json: async () => ({
          events: [{ kind: 'salvo', outcomes: ['miss', 'freeze'], target_tg_id: 2, effect: 'sneeze', energy_granted: 1 }],
          names: { '2': { display_name: 'Сосед' } },
        }),
      };
    }
    if (url.includes('/top')) {
      return {
        ok: true,
        json: async () => ({
          chat_id: -1001,
          entries: [
            { tg_id: 2, display_name: 'Сосед', seasonal_xp: 80 },
            { tg_id: 1, display_name: 'Тестер', seasonal_xp: 12 },
          ],
        }),
      };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };
  const { app, doc } = buildApp({ fetch });
  app.start();
  await app.refreshAll(true);

  assert.equal(doc._nodes.app.dataset.screen, 'screens-fortress');
  assert.equal(doc._nodes['stock-big'].textContent, '3');
  assert.equal(doc._nodes['stock-of'].textContent, 'из 5 на складе');
  assert.equal(doc._nodes['stock-bar'].style.width, '60%');
  assert.equal(doc._nodes['stock-count'].textContent, '3/5');
  assert.equal(doc._nodes['brand-title'].textContent, 'Тестер');
  assert.equal(doc._nodes['brand-avatar'].textContent, 'Т');
  assert.equal(doc._nodes['energy-value'].textContent, '1');
  assert.equal(doc._nodes['buildings-plates'].children.length, PLATE_KEYS.length);
  assert.equal(doc._nodes['journal-rows'].children.length, 1);
  assert.equal(doc._nodes['journal-rows'].children[0].children[1].textContent, 'энергия +1');
  assert.equal(doc._nodes['top-rows'].children.length, 2);
  assert.equal(doc._nodes['top-chat'].textContent, 'Беседа: -1001');
  assert.equal(doc._nodes['journal-empty'].hidden, true);
  assert.equal(doc._nodes['top-empty'].hidden, true);

  const stateCall = calls.find(([url]) => url.includes('/state'));
  assert.ok(stateCall[1].headers['X-Telegram-Init-Data'].startsWith('query_id='));
  assert.match(stateCall[0], /\/api\/snowball\/state\?language=ru$/);
});

test('journal uses a safe fallback when a profile name is the string undefined', async () => {
  const fetch = async (url) => {
    if (url.includes('/state')) return { ok: true, json: async () => activeState() };
    if (url.includes('/journal')) {
      return {
        ok: true,
        json: async () => ({
          events: [{ kind: 'single', outcomes: ['freeze'], target_tg_id: 2, energy_granted: 'undefined' }],
          names: { '2': { display_name: 'undefined', username: null } },
        }),
      };
    }
    if (url.includes('/top')) return { ok: true, json: async () => ({ entries: [] }) };
    return { ok: true, json: async () => ({ ok: true }) };
  };
  const { app, doc } = buildApp({ fetch });
  await app.refreshAll(true);
  const title = doc._nodes['journal-rows'].children[0].children[0].children[0];
  assert.equal(title.textContent, 'игрок');
  assert.notEqual(title.textContent, 'undefined');
  const extra = doc._nodes['journal-rows'].children[0].children[1];
  assert.equal(extra.textContent, '');
});

test('game tips rotate slowly, survive rerenders and translate without resetting', async () => {
  assert.equal(TIP_INTERVAL_MS, 20000);
  assert.equal(GAME_TIPS.ru.length, GAME_TIPS.en.length);
  assert.ok(GAME_TIPS.ru.length >= 10);
  assert.ok(GAME_TIPS.ru.every((tip) => tip.length <= 110));
  assert.ok(GAME_TIPS.en.every((tip) => tip.length <= 110));
  const { app, doc } = buildApp({ demo: true });
  await app.refreshAll(true);
  assert.equal(doc._nodes['scene-hint'].textContent, GAME_TIPS.ru[0]);
  app._internal.advanceTip();
  assert.equal(doc._nodes['scene-hint'].textContent, GAME_TIPS.ru[1]);
  app.setViewMode('list');
  assert.equal(doc._nodes['scene-hint'].textContent, GAME_TIPS.ru[1]);
  app.applyLanguage('en', false);
  assert.equal(doc._nodes['scene-hint'].textContent, GAME_TIPS.en[1]);
  for (let i = 1; i < GAME_TIPS.en.length; i += 1) app._internal.advanceTip();
  assert.equal(doc._nodes['scene-hint'].textContent, GAME_TIPS.en[0]);
  app.stop();
});

test('tip timer starts once and is cleared when the app stops', async () => {
  const oldSet = globalThis.setInterval;
  const oldClear = globalThis.clearInterval;
  const timers = [];
  const cleared = [];
  globalThis.setInterval = (fn, delay) => {
    const handle = { fn, delay, unref() {} };
    timers.push(handle);
    return handle;
  };
  globalThis.clearInterval = (handle) => cleared.push(handle);
  try {
    const { app, doc } = buildApp({ demo: true });
    app.start();
    await app.refreshAll(true);
    assert.equal(timers.length, 1);
    assert.equal(timers[0].delay, 20000);
    timers[0].fn();
    assert.equal(doc._nodes['scene-hint'].textContent, GAME_TIPS.ru[1]);
    app.stop();
    assert.deepEqual(cleared, timers);
  } finally {
    globalThis.setInterval = oldSet;
    globalThis.clearInterval = oldClear;
  }
});

test('offseason state shows the closed-season screen instead of the fortress', async () => {
  const fetch = async () => ({
    ok: true,
    json: async () => ({
      ok: true, season_active: false, season_id: null, language: 'en',
      server_now: NOW, next_season_start: NOW + 3 * 86400,
    }),
  });
  const { app, doc } = buildApp({ fetch });
  const win = createFakeWindow();
  app.applyLanguage('en', false);
  await app.refreshAll(true);
  assert.equal(doc._nodes.app.dataset.screen, 'screen-offseason');
  assert.equal(doc._nodes['offseason-title'].textContent, STRINGS.en.offseasonTitle);
  assert.match(doc._nodes['offseason-body'].textContent, /opens 3 d/);
  assert.equal(doc._nodes['screens-fortress'].hidden, true);
});

test('missing Telegram initData leads to the login screen', async () => {
  const fetch = async (url, init) => {
    if (!init.headers['X-Telegram-Init-Data']) throw new Error('unauthorized');
    return { ok: true, json: async () => activeState() };
  };
  const { app, doc, win } = buildApp({ fetch });
  win.Telegram.WebApp.initData = '';
  win.sessionStorage = fakeStorage();
  await app.refreshAll(true);
  assert.equal(doc._nodes.app.dataset.screen, 'screen-login');
});

test('language switch persists to the server and re-renders texts', async () => {
  const posted = [];
  const fetch = async (url, init) => {
    if (url.includes('/language')) {
      posted.push(JSON.parse(init.body));
      return { ok: true, json: async () => activeState({ language: 'en' }) };
    }
    if (url.includes('/state')) return { ok: true, json: async () => activeState() };
    if (url.includes('/journal')) return { ok: true, json: async () => ({ events: [], names: {} }) };
    return { ok: true, json: async () => ({ chat_id: null, entries: [] }) };
  };
  const { app, doc, win } = buildApp({ fetch });
  await app.refreshAll(true);
  app.applyLanguage('en', true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(posted, [{ language: 'en' }]);
  assert.equal(app.getLang(), 'en');
  assert.equal(doc.documentElement.attrs['data-snowball-lang'], 'en');
  assert.equal(doc._nodes['storage-title'].textContent, STRINGS.en.storage);
  assert.equal(win.localStorage.getItem('snowball_lang'), 'en');
});

test('language switch in offseason still posts and renders English', async () => {
  const posted = [];
  const fetch = async (url, init) => {
    if (url.includes('/language')) {
      posted.push(JSON.parse(init.body));
      return {
        ok: true, json: async () => ({
          ok: true, season_active: false, language: 'en',
          server_now: NOW, next_season_start: NOW + 10 * 86400,
        }),
      };
    }
    return {
      ok: true, json: async () => ({
        ok: true, season_active: false, language: 'ru',
        server_now: NOW, next_season_start: NOW + 10 * 86400,
      }),
    };
  };
  const { app, doc } = buildApp({ fetch });
  await app.refreshAll(true);
  assert.equal(doc._nodes.app.dataset.screen, 'screen-offseason');
  app.applyLanguage('en', true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(posted, [{ language: 'en' }]);
  assert.equal(doc._nodes['offseason-title'].textContent, STRINGS.en.offseasonTitle);
});

test('craft button starts manual crafting with a one-time request_id', async () => {
  const bodies = [];
  let current = activeState();
  const fetch = async (url, init) => {
    if (url.endsWith('/craft/start')) {
      const body = JSON.parse(init.body);
      bodies.push(body);
      assert.match(body.request_id, /^[A-Za-z0-9_-]{8,64}$/);
      current = activeState({
        manual_craft: { started_at: NOW, duration_ms: 900000, ends_at: NOW + 900 },
      });
      return { ok: true, json: async () => current };
    }
    if (url.includes('/state')) return { ok: true, json: async () => current };
    if (url.includes('/journal')) return { ok: true, json: async () => ({ events: [], names: {} }) };
    return { ok: true, json: async () => ({ chat_id: null, entries: [] }) };
  };
  const { app, doc } = buildApp({ fetch });
  await app.refreshAll(true);
  await app.craftAction();
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].language, 'ru');
  assert.match(doc._nodes['craft-btn'].textContent, /Лепится/);
  assert.equal(doc._nodes['craft-btn'].disabled, true);

  await app.craftAction();
  // Пока лепка идёт — повторный тап не отправляет /craft/start.
  assert.equal(bodies.length, 1);
});

test('manual craft is available while frozen and shows actual production rate', async () => {
  let started = false;
  const current = activeState({ stock: 0, production_rate: 1 / 2040,
    frozen_until: NOW + 20, is_frozen: true });
  const fetch = async (url) => {
    if (url.includes('/craft/start')) { started = true; return { ok: true, json: async () => current }; }
    if (url.includes('/state')) return { ok: true, json: async () => current };
    if (url.includes('/journal')) return { ok: true, json: async () => ({ events: [] }) };
    return { ok: true, json: async () => ({ entries: [] }) };
  };
  const { app, doc } = buildApp({ fetch });
  await app.refreshAll(true);
  assert.equal(doc._nodes['craft-btn'].disabled, false);
  assert.match(doc._nodes['production-hint'].textContent, /1\.76 шт\/ч/);
  assert.doesNotMatch(doc._nodes['production-hint'].textContent, /шт\/ч в час/);
  assert.match(doc._nodes['craft-hint'].textContent, /заморозку на 10 с/);
  await app.craftAction();
  assert.equal(started, true);
});

test('expired production or craft timer refreshes from server once', async () => {
  let calls = 0;
  const fetch = async (url) => {
    if (url.includes('/state')) calls += 1;
    return { ok: true, json: async () => activeState({ stock: 1 }) };
  };
  const { app, doc } = buildApp({ fetch });
  app.setState(activeState({ stock: 0, next_snowball_at: NOW - 1,
    manual_craft: { started_at: NOW - 901, duration_ms: 900000, ends_at: NOW - 1 } }));
  await Promise.all([app.syncDue(), app.syncDue()]);
  assert.equal(calls, 1);
  assert.equal(app.getState().stock, 1);
  assert.equal(doc._nodes['stock-big'].textContent, '1');
});

test('craft button collects a finished snowball', async () => {
  const finished = {
    started_at: NOW - 1000, duration_ms: 900000, ends_at: NOW - 100,
  };
  let current = activeState({ manual_craft: finished });
  let collected = 0;
  const fetch = async (url) => {
    if (url.endsWith('/craft/collect')) {
      collected += 1;
      current = activeState({ stock: 4 });
      return { ok: true, json: async () => current };
    }
    if (url.includes('/state')) return { ok: true, json: async () => current };
    if (url.includes('/journal')) return { ok: true, json: async () => ({ events: [], names: {} }) };
    return { ok: true, json: async () => ({ chat_id: null, entries: [] }) };
  };
  const { app, doc } = buildApp({ fetch });
  await app.refreshAll(true);
  assert.equal(doc._nodes['craft-btn'].textContent, STRINGS.ru.craftCollect);
  await app.craftAction();
  assert.equal(collected, 1);
  assert.equal(doc._nodes['stock-big'].textContent, '4');
});

test('craft errors are shown as a toast and state is reloaded', async () => {
  const fetch = async (url) => {
    if (url.endsWith('/craft/start')) {
      return { ok: false, status: 409, json: async () => ({ error: 'warehouse_full' }) };
    }
    if (url.includes('/state')) return { ok: true, json: async () => activeState() };
    if (url.includes('/journal')) return { ok: true, json: async () => ({ events: [], names: {} }) };
    return { ok: true, json: async () => ({ chat_id: null, entries: [] }) };
  };
  const { app, doc } = buildApp({ fetch });
  await app.refreshAll(true);
  await app.craftAction();
  assert.equal(doc._nodes.toast.hidden, false);
  assert.equal(doc._nodes.toast.textContent, STRINGS.ru.warehouseFull);
});

test('fortress visibility toggle posts the inverted flag', async () => {
  let posted = null;
  let current = activeState({ fortress_visible: true });
  const fetch = async (url, init) => {
    if (url.endsWith('/fortress')) {
      posted = JSON.parse(init.body);
      current = activeState({ fortress_visible: false });
      return { ok: true, json: async () => current };
    }
    if (url.includes('/state')) return { ok: true, json: async () => current };
    if (url.includes('/journal')) return { ok: true, json: async () => ({ events: [], names: {} }) };
    return { ok: true, json: async () => ({ chat_id: null, entries: [] }) };
  };
  const { app, doc } = buildApp({ fetch });
  await app.refreshAll(true);
  assert.equal(doc._nodes['visibility-btn'].textContent, STRINGS.ru.visibilityHide);
  await app.toggleVisibility();
  assert.equal(posted.visible, false);
  assert.equal(doc._nodes['visibility-state'].textContent, STRINGS.ru.visibilityHidden);
  assert.equal(doc._nodes['visibility-btn'].textContent, STRINGS.ru.visibilityShow);
});

test('branch cards describe level, step, current and next effect in both languages', () => {
  const state = activeState({
    energy: 12,
    branches: [
      { key: 'warehouse', step: 3, max_step: 25, level: 1, effect: 11, next_step: 4, next_price: 6,
        next_gain: 3, next_is_jump: false, next_build_hours: 0 },
      { key: 'workshop', step: 3, max_step: 25, level: 1, effect: 190, next_step: 4, next_price: 6,
        next_gain: 35, next_is_jump: false, next_build_hours: 0,
        building: true, build_ends_at: NOW + 3600 },
      { key: 'polygon', step: 1, max_step: 25, level: 0, effect: 1, next_step: 2, next_price: 4,
        next_gain: 1, next_effect_title: 'Замлевшие уши', next_is_jump: false, next_build_hours: 0 },
      { key: 'press', step: 2, max_step: 25, level: 0, effect: 60, next_step: 3, next_price: 5,
        next_gain: 29, next_is_jump: true, next_build_hours: 2 },
      { key: 'walls', step: 25, max_step: 25, level: 5, effect: 25, next_step: null,
        next_price: null, next_gain: null, next_is_jump: false, next_build_hours: 0 },
    ],
  });
  const ru = describeBranches(state, 'ru', NOW);
  assert.equal(ru.length, PLATE_KEYS.length);
  const byKey = Object.fromEntries(ru.map((item) => [item.key, item]));
  assert.equal(byKey.warehouse.title, 'Склад');
  assert.equal(byKey.warehouse.levelText, 'Ур. I');
  assert.equal(byKey.warehouse.stepText, 'шаг 3/25');
  assert.equal(byKey.warehouse.currentText, '11 мест на складе');
  assert.equal(byKey.warehouse.nextText, '+3 мест');
  assert.equal(byKey.warehouse.label, 'Улучшить · 6');
  assert.equal(byKey.workshop.building, true);
  assert.match(byKey.workshop.label, /Строится/);
  assert.equal(byKey.workshop.disabled, true);
  assert.equal(byKey.polygon.nextText, 'новый эффект: Замлевшие уши');
  assert.match(byKey.press.jumpHint, /^скачок уровня: 2 ч/);
  assert.equal(byKey.press.levelText, 'Ур. —');
  assert.equal(byKey.walls.label, STRINGS.ru.nextNone);
  assert.equal(byKey.walls.disabled, true);
  // Нехватка Энергии: кнопка неактивна, когда цена выше остатка.
  const poor = describeBranches(activeState({ energy: 2, branches: state.branches }), 'ru', NOW);
  const poorWarehouse = poor.find((item) => item.key === 'warehouse');
  assert.equal(poorWarehouse.affordable, false);
  assert.equal(poorWarehouse.disabled, true);

  const en = describeBranches(state, 'en', NOW);
  const enByKey = Object.fromEntries(en.map((item) => [item.key, item]));
  assert.equal(enByKey.warehouse.title, 'Warehouse');
  assert.equal(enByKey.workshop.currentText, '+190% production');
  assert.equal(enByKey.warehouse.label, 'Upgrade · 6');
  assert.match(enByKey.press.jumpHint, /^level jump: 2 h/);
});

test('build banner is shown only while a level jump is under construction', () => {
  const state = activeState({
    build: { branch: 'press', step: 3, started_at: NOW - 100, ends_at: NOW + 7000 },
  });
  const text = describeBuild(state, 'ru', NOW);
  assert.match(text, /Робот строит: Пресс до уровня I/);
  assert.match(text, /осталось/);
  assert.equal(describeBuild(state, 'ru', NOW + 8000), '');
  assert.equal(describeBuild(activeState({ build: null }), 'ru', NOW), '');
});

test('buildings render seven branches with buy buttons and post /upgrade', async () => {
  let current = activeState({
    energy: 10,
    branches: [
      { key: 'warehouse', step: 0, max_step: 25, level: 0, effect: 0, next_step: 1,
        next_price: 3, next_gain: 4, next_is_jump: false, next_build_hours: 0 },
      { key: 'workshop', step: 0, max_step: 25, level: 0, effect: 0, next_step: 1,
        next_price: 3, next_gain: 80, next_is_jump: false, next_build_hours: 0 },
      { key: 'range', step: 0, max_step: 25, level: 0, effect: 0, next_step: 1,
        next_price: 3, next_gain: 4, next_is_jump: false, next_build_hours: 0 },
      { key: 'polygon', step: 0, max_step: 25, level: 0, effect: 0, next_step: 1,
        next_price: 3, next_gain: 1, next_effect_title: 'Сопля-сосулька',
        next_is_jump: false, next_build_hours: 0 },
      { key: 'press', step: 0, max_step: 25, level: 0, effect: 0, next_step: 1,
        next_price: 3, next_gain: 30, next_is_jump: false, next_build_hours: 0 },
      { key: 'heater', step: 0, max_step: 25, level: 0, effect: 0, next_step: 1,
        next_price: 3, next_gain: 18, next_is_jump: false, next_build_hours: 0 },
      { key: 'walls', step: 0, max_step: 25, level: 0, effect: 0, next_step: 1,
        next_price: 3, next_gain: 4, next_is_jump: false, next_build_hours: 0 },
    ],
  });
  const posted = [];
  const fetch = async (url, init) => {
    if (url.endsWith('/upgrade')) {
      const body = JSON.parse(init.body);
      posted.push(body);
      assert.match(body.request_id, /^[A-Za-z0-9_-]{8,64}$/);
      current = activeState({
        energy: 7,
        upgrades: { [body.branch]: { level: 1, energy_spent: 3 } },
        branches: current.branches.map((item) => (item.key === body.branch
          ? { ...item, step: 1, effect: item.next_gain, next_step: 2, next_price: 4 }
          : item)),
      });
      return { ok: true, json: async () => current };
    }
    if (url.includes('/state')) return { ok: true, json: async () => current };
    if (url.includes('/journal')) return { ok: true, json: async () => ({ events: [], names: {} }) };
    return { ok: true, json: async () => ({ chat_id: null, entries: [] }) };
  };
  const { app, doc } = buildApp({ fetch });
  await app.refreshAll(true);
  const plates = doc._nodes['buildings-plates'];
  assert.equal(plates.children.length, PLATE_KEYS.length);
  const cards = plates.children;
  const keys = cards.map((card) => card.dataset.branch);
  assert.deepEqual(keys, PLATE_KEYS);
  const first = cards[0];
  assert.equal(first.dataset.branch, 'warehouse');
  const button = first.children.find((child) => child.tagName === 'BUTTON');
  assert.ok(button, 'у карточки есть кнопка «Улучшить»');
  assert.equal(button.disabled, false);
  await button.listeners.click[0]();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(posted.length, 1);
  assert.equal(posted[0].branch, 'warehouse');
  assert.equal(posted[0].language, 'ru');
  assert.equal(doc._nodes['energy-value'].textContent, '7');
});

test('tile refresh preserves nodes until displayed building data changes', async () => {
  let current = activeState({ energy: 1, branches: [{
    key: 'warehouse', step: 0, max_step: 25, next_step: 1, next_price: 3,
    next_gain: 1, effect: 0, level: 0,
  }] });
  const fetch = async (url) => {
    if (url.includes('/state')) return { ok: true, json: async () => current };
    if (url.includes('/journal')) return { ok: true, json: async () => ({ events: [], names: {} }) };
    return { ok: true, json: async () => ({ chat_id: null, entries: [] }) };
  };
  const { app, doc } = buildApp({ fetch });
  await app.refreshAll(true);
  const grid = doc._nodes['buildings-plates'];
  const first = grid.children[0];
  assert.equal(first.children.find((node) => node.tagName === 'BUTTON').disabled, true);
  await app.refreshAll(false);
  assert.equal(grid.children[0], first, 'unchanged refresh must preserve scroll and focus');
  current = { ...current, energy: 5 };
  await app.refreshAll(false);
  assert.notEqual(grid.children[0], first);
  assert.equal(grid.children[0].children.find((node) => node.tagName === 'BUTTON').disabled, false);
});

test('tile styles allow scrolling and readable unclipped cards', () => {
  const css = readFileSync(join(HERE, 'snowball.css'), 'utf8');
  const rule = (selector) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = css.match(new RegExp(escaped + '\\s*\\{([^}]*)\\}'));
    assert.ok(match, `missing ${selector}`);
    return match[1];
  };
  assert.match(rule('.tiles-view'), /overflow-y:\s*auto/);
  assert.match(rule('.tiles-grid'), /grid-auto-rows:\s*auto/);
  assert.match(rule('.tiles-grid .plate'), /background:\s*#102c45/);
  assert.match(rule('.tiles-grid .plate'), /overflow:\s*visible/);
  assert.match(css, /@media\s*\(max-width:\s*300px\)/);
});

test('upgrade error is shown as a toast with price details', async () => {
  const fetch = async (url) => {
    if (url.endsWith('/upgrade')) {
      return { ok: false, status: 409, json: async () => ({ ok: false, error: 'not_enough_energy', price: 5, energy: 1 }) };
    }
    if (url.includes('/state')) return { ok: true, json: async () => activeState({ energy: 1 }) };
    if (url.includes('/journal')) return { ok: true, json: async () => ({ events: [], names: {} }) };
    return { ok: true, json: async () => ({ chat_id: null, entries: [] }) };
  };
  const { app, doc } = buildApp({ fetch });
  await app.refreshAll(true);
  await app.buyUpgrade('press');
  assert.equal(doc._nodes.toast.hidden, false);
  assert.match(doc._nodes.toast.textContent, /Не хватает Энергии/);
  assert.match(doc._nodes.toast.textContent, /нужно 5/);
});

test('demo preview mode works without Telegram or network', async () => {
  const { app, doc } = buildApp({ demo: true });
  await app.refreshAll(true);
  assert.equal(doc._nodes.app.dataset.screen, 'screens-fortress');
  assert.equal(doc._nodes['stock-big'].textContent, '3');
  assert.equal(doc._nodes['journal-rows'].children.length, 1);
  assert.equal(doc._nodes['top-rows'].children.length, 2);
  assert.equal(doc._nodes['buildings-plates'].children.length, PLATE_KEYS.length);
});

// ---------------------------------------------------------------------------
// Сцена крепости (Этап G): раскладка слоёв и интеграция без DOM-картинок
// ---------------------------------------------------------------------------

test('sceneStage maps branch levels to I/III/V stages', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((lvl) => sceneStage(lvl)),
    [1, 1, 1, 3, 3, 5]);
  assert.deepEqual(ART_MANIFEST.level_to_stage, [1, 1, 1, 3, 3, 5, 5]);
  assert.equal(sceneStage(99), 5);
  assert.equal(sceneStage(-3), 1);
});

test('sceneSpriteSpec falls back to the nearest lower ready stage', () => {
  const layer = ART_MANIFEST.layers.find((item) => item.branch === 'warehouse');
  assert.equal(sceneSpriteSpec(layer, 0).file, 'sprites/warehouse_1.webp');
  assert.equal(sceneSpriteSpec(layer, 3).file, 'sprites/warehouse_3.webp');
  assert.equal(sceneSpriteSpec(layer, 5).file, 'sprites/warehouse_5.webp');
  const onlyFirst = { kind: 'building', branch: 'x', sprites: { '1': { file: 'sprites/x_1.webp', w: 0.1, h: 0.1 } } };
  assert.equal(sceneSpriteSpec(onlyFirst, 5).file, 'sprites/x_1.webp');
  const robot = ART_MANIFEST.layers.find((item) => item.kind === 'character');
  assert.equal(sceneSpriteSpec(robot, 5).file, 'sprites/robot.webp');
});

test('sceneLayers uses the real manifest layout in draw order', () => {
  const branches = PLATE_KEYS.map((key) => ({
    key, level: key === 'warehouse' ? 5 : key === 'workshop' ? 3 : 0,
  }));
  const layers = sceneLayers(ART_MANIFEST, branches);
  assert.equal(layers.length, ART_MANIFEST.layers.length);
  assert.equal(layers[0].id, 'walls');
  assert.equal(layers[layers.length - 1].id, 'robot');
  const warehouse = layers.find((layer) => layer.branch === 'warehouse');
  assert.equal(warehouse.file, 'snowball_art/sprites/warehouse_5.webp');
  assert.equal(warehouse.stage, 5);
  const spec = ART_MANIFEST.layers.find((item) => item.branch === 'warehouse').sprites['5'];
  assert.equal(warehouse.w, spec.w);
  assert.equal(warehouse.h, spec.h);
  const workshop = layers.find((layer) => layer.branch === 'workshop');
  assert.equal(workshop.file, 'snowball_art/sprites/workshop_3.webp');
  const walls = layers.find((layer) => layer.branch === 'walls');
  assert.equal(walls.file, 'snowball_art/sprites/walls_1.webp');
  const robot = layers.find((layer) => layer.kind === 'character');
  assert.equal(robot.branch, null);
  assert.equal(robot.file, 'snowball_art/sprites/robot.webp');
  assert.equal(sceneLayers(ART_MANIFEST, []).length, ART_MANIFEST.layers.length);
  assert.deepEqual(sceneLayers(null, branches), []);
});

test('sceneHitBoxes keeps building touch areas separate, in frame and over sprites', () => {
  for (const level of [0, 1, 2, 3, 4, 5]) {
    const branches = PLATE_KEYS.map((key) => ({ key, level }));
    const layers = sceneLayers(ART_MANIFEST, branches);
    const boxes = sceneHitBoxes(layers);
    assert.equal(boxes.length, PLATE_KEYS.length);
    for (const box of boxes) {
      const layer = layers.find((item) => item.branch === box.branch);
      assert.ok(box.w >= 0.2 - 1e-9, box.branch);
      assert.ok(box.h >= 0.1 - 1e-9, box.branch);
      assert.ok(box.left >= 0 && box.left + box.w <= 1 + 1e-9, box.branch);
      assert.ok(box.top >= 0 && box.top + box.h <= 1 + 1e-9, box.branch);
      // Touch area must not lose the top of a large stage-V sprite.
      assert.ok(box.top <= layer.base - layer.h + 1e-9,
        `${box.branch} misses its sprite at level ${level}`);
    }
    // Рамки соседних построек не должны пересекаться ни по вертикали,
    // ни по горизонтали — в том числе на самых больших стадиях V.
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i];
        const b = boxes[j];
        const overlapX = Math.min(a.left + a.w, b.left + b.w) - Math.max(a.left, b.left);
        const overlapY = Math.min(a.top + a.h, b.top + b.h) - Math.max(a.top, b.top);
        assert.ok(overlapX <= 1e-9 || overlapY <= 1e-9,
          `${a.branch} and ${b.branch} overlap at level ${level}`);
      }
    }
    // Ближние к камере постройки идут последними — их тап получает первым.
    const bases = boxes.map((box) => box.base);
    assert.deepEqual(bases, [...bases].sort((a, b) => a - b));
  }
  const boxes = sceneHitBoxes(sceneLayers(ART_MANIFEST, []));
  const polygon = boxes.find((box) => box.branch === 'polygon');
  assert.equal(polygon.w, 0.2);
  assert.ok(polygon.left + polygon.w <= 1);
  const hitLabel = sceneHitLabel({ title: 'Склад', level: 3, building: false });
  assert.equal(hitLabel, 'Склад III');
  // Подписи зон — только текст: без иконок-эмодзи и значка стройки.
  assert.equal(sceneHitLabel({ title: 'Мастерская', level: 3, building: true }), 'Мастерская III');
  assert.equal(sceneHitLabel({ title: 'Тир', level: 0, building: false }), 'Тир');
  assert.equal(sceneHitLabel(null), '');
});

test('robot scale shrinks toward back rows and stand spot sits beside a building', () => {
  assert.equal(robotScaleForBase(0.855, 0.855), 1);
  assert.ok(Math.abs(robotScaleForBase(0.36, 0.855) - 0.68) < 1e-9);
  const mid = robotScaleForBase(0.65, 0.855);
  assert.ok(mid > 0.68 && mid < 1, 'middle rows are between back and home scale');
  const warehouse = { cx: 0.19, base: 0.65, w: 0.3762 };
  const robot = { cx: 0.5, base: 0.855, w: 0.1691, h: 0.15 };
  // С центра робот подходит к левой постройке справа от неё, чуть впереди.
  const spot = robotStandSpot(warehouse, robot, 0.5);
  assert.ok(spot.cx > warehouse.cx, 'stands on the near side of a left building');
  assert.ok(Math.abs(spot.base - 0.665) < 1e-9);
  assert.ok(spot.cx + (robot.w * spot.scale) / 2 <= 1, 'fits inside the frame');
  assert.ok(Math.abs(spot.scale - mid) < 1e-9);
  // Центральная стена: подход с той стороны, откуда идём.
  const walls = { cx: 0.5, base: 0.36, w: 0.5769 };
  assert.ok(robotStandSpot(walls, robot, 0.2).cx < 0.5);
  assert.ok(robotStandSpot(walls, robot, 0.8).cx > 0.5);
});

test('snowball flight arcs upward and grows toward the screen', () => {
  const from = { x: 0.55, y: 0.78 };
  const to = { x: 0.5, y: 0.4 };
  const a = snowballFlightPoint(from, to, 0);
  const b = snowballFlightPoint(from, to, 1);
  const m = snowballFlightPoint(from, to, 0.5);
  assert.deepEqual([a.x, a.y], [from.x, from.y]);
  assert.deepEqual([b.x, b.y], [to.x, to.y]);
  assert.ok(Math.abs(a.size - 0.045) < 1e-9);
  assert.ok(Math.abs(b.size - 0.3) < 1e-9);
  assert.ok(m.y < (from.y + to.y) / 2, 'arc rises above the straight line');
  assert.ok(m.size > a.size && m.size < b.size);
  assert.equal(easeInOutCubic(0), 0);
  assert.equal(easeInOutCubic(1), 1);
  assert.ok(Math.abs(easeInOutCubic(0.5) - 0.5) < 1e-9);
});

test('scene card reserves room so the close button cannot cover the level badge', () => {
  const css = readFileSync(join(HERE, 'snowball.css'), 'utf8');
  const head = css.match(/#scene-card \.branch-head\s*\{([^}]*)\}/);
  assert.ok(head, 'missing scene-card header spacing');
  assert.match(head[1], /padding-right:\s*44px/);
});

test('scene labels stay outside sprites and wrap without clipping', () => {
  const css = readFileSync(join(HERE, 'snowball.css'), 'utf8');
  const label = css.match(/\.scene-hit-label\s*\{([^}]*)\}/);
  assert.ok(label, 'missing scene hit label rule');
  assert.match(label[1], /--scene-label-gap:\s*3px/);
  assert.match(label[1], /top:\s*calc\(100% \+ var\(--scene-label-gap\)\)/);
  assert.match(label[1], /max-width:\s*min\(40vw, 220px\)/);
  assert.match(label[1], /overflow:\s*visible/);
  assert.match(label[1], /white-space:\s*normal/);
  assert.match(label[1], /overflow-wrap:\s*anywhere/);
  assert.match(label[1], /pointer-events:\s*auto/);
  assert.doesNotMatch(label[1], /overflow:\s*hidden/);
  assert.doesNotMatch(label[1], /text-overflow:\s*ellipsis/);
  assert.doesNotMatch(label[1], /white-space:\s*nowrap/);
  const walls = css.match(/\.scene-hit\[data-branch="walls"\] \.scene-hit-label\s*\{([^}]*)\}/);
  assert.ok(walls, 'missing walls label rule');
  assert.match(walls[1], /bottom:\s*calc\(100% \+ var\(--scene-label-gap\)\)/);
  assert.doesNotMatch(css, /scene-hit-label::before/, 'labels must remain text-only');
  const focus = css.match(/\.scene-hit:focus-visible\s*\{([^}]*)\}/);
  assert.ok(focus, 'missing scene focus rule');
  assert.match(focus[1], /outline-offset:\s*-2px/);
});

test('deviceLite detects weak hardware and data saving, but not a normal phone', () => {
  assert.equal(deviceLite({ navigator: { hardwareConcurrency: 8, deviceMemory: 8, connection: { effectiveType: '4g' } } }), false);
  assert.equal(deviceLite({}), false);
  assert.equal(deviceLite(null), false);
  assert.equal(deviceLite({ navigator: { hardwareConcurrency: 2 } }), true);
  assert.equal(deviceLite({ navigator: { deviceMemory: 2 } }), true);
  assert.equal(deviceLite({ navigator: { hardwareConcurrency: 4, deviceMemory: 4 } }), false);
  assert.equal(deviceLite({ navigator: { connection: { saveData: true } } }), true);
  assert.equal(deviceLite({ navigator: { connection: { effectiveType: '2g' } } }), true);
  assert.equal(deviceLite({ navigator: { connection: { effectiveType: '3g' } } }), false);
  assert.equal(deviceLite({ navigator: { mozConnection: { saveData: true } } }), true);
});

test('initialViewMode prefers an explicit choice and only then the device', () => {
  const weak = { navigator: { hardwareConcurrency: 2 }, localStorage: fakeStorage() };
  assert.equal(initialViewMode(weak, false), 'list');
  assert.equal(initialViewMode({ navigator: { hardwareConcurrency: 8 }, localStorage: fakeStorage() }, false), 'scene');
  weak.localStorage.setItem('snowball_view', 'scene');
  assert.equal(initialViewMode(weak, false), 'scene', 'выбор игрока важнее устройства');
  const strong = { navigator: { hardwareConcurrency: 8 }, localStorage: fakeStorage() };
  strong.localStorage.setItem('snowball_view', 'list');
  assert.equal(initialViewMode(strong, false), 'list');
  assert.equal(initialViewMode(strong, true), 'list', '?lite=1 — всегда список');
  assert.equal(initialViewMode({ navigator: { hardwareConcurrency: 8 } }, true), 'list');
});

test('a weak device starts without the scene and skips art until asked', async () => {
  const calls = [];
  const { app, doc } = buildApp({
    fetch: sceneFetch(calls), navigator: { hardwareConcurrency: 2 },
  });
  app.start();
  await app.refreshAll(true);
  await flushAsync();
  assert.equal(app.getViewMode(), 'list');
  assert.equal(calls.filter((call) => call.url.includes('snowball_art')).length, 0);
  assert.equal(doc._nodes['tiles-view'].hidden, false);
  assert.equal(doc._nodes['buildings-plates'].children.length, PLATE_KEYS.length);
  // Игрок может сам включить сцену: тогда арт грузится лениво.
  doc._nodes['view-toggle'].click();
  await flushAsync(3);
  assert.equal(app.getViewMode(), 'scene');
  assert.equal(calls.filter((call) => call.url.endsWith('snowball_art/manifest.json')).length, 1);
});

test('a normal phone starts with the scene and loads the art', async () => {
  const calls = [];
  const { app } = buildApp({
    fetch: sceneFetch(calls),
    navigator: { hardwareConcurrency: 8, deviceMemory: 8, connection: { effectiveType: '4g' } },
  });
  app.start();
  await app.refreshAll(true);
  await flushAsync();
  assert.equal(app.getViewMode(), 'scene');
  assert.equal(calls.filter((call) => call.url.endsWith('snowball_art/manifest.json')).length, 1);
});

test('artBaseUrl resolves the page directory on GitHub Pages', () => {
  assert.equal(artBaseUrl({ href: 'https://boozygrimm.github.io/Expertbot/snowball.html?v=abc' }),
    'https://boozygrimm.github.io/Expertbot/');
  assert.equal(artBaseUrl({ pathname: '/Expertbot/snowball.html' }),
    '/Expertbot/');
  assert.equal(artBaseUrl({ origin: 'https://example.test' }), 'https://example.test/');
  assert.equal(artBaseUrl({ href: 'https://example.test/snowball.html' }), 'https://example.test/');
  assert.equal(artBaseUrl(null), '');
});

function sceneFetch(calls, { manifest = ART_MANIFEST, current = activeState() } = {}) {
  return async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('snowball_art/manifest.json')) {
      return { ok: true, json: async () => manifest };
    }
    if (url.endsWith('/upgrade')) {
      return { ok: true, json: async () => current };
    }
    if (url.includes('/state') || url.endsWith('/language')) {
      return { ok: true, json: async () => current };
    }
    if (url.includes('/journal')) return { ok: true, json: async () => ({ events: [], names: {} }) };
    if (url.includes('/top')) return { ok: true, json: async () => ({ chat_id: null, entries: [] }) };
    return { ok: true, json: async () => ({ ok: true }) };
  };
}

async function flushAsync(rounds = 4) {
  for (let i = 0; i < rounds; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

test('scene loads lazily, renders layers and hit areas, and falls back to the panel', async () => {
  const calls = [];
  const { app, doc } = buildApp({ fetch: sceneFetch(calls) });
  app.start();
  await app.refreshAll(true);
  await flushAsync();
  const artCalls = calls.filter((call) => call.url.endsWith('snowball_art/manifest.json'));
  assert.equal(artCalls.length, 1, 'манифест сцены запрашивается один раз');
  // Пока фон не загрузился — карточка сцены показывает заглушку; панели
  // в любом режиме живут шторками и открываются только с рельса.
  assert.equal(doc._nodes['card-scene'].hidden, false);
  assert.equal(doc._nodes['scene-loading'].hidden, false);
  assert.equal(doc._nodes['scene-loading'].textContent, STRINGS.ru.sceneLoading);
  assert.equal(doc._nodes['tiles-view'].hidden, true);

  const bg = doc._nodes['scene-bg'];
  assert.equal(bg.src, 'snowball_art/bg.webp');
  assert.ok(bg.listeners.load && bg.listeners.load.length === 1, 'ждём загрузку фона');
  bg.listeners.load.forEach((fn) => fn());
  await flushAsync(1);

  assert.equal(doc._nodes['card-scene'].hidden, false);
  assert.equal(doc._nodes['tiles-view'].hidden, true, 'плитки скрыты за сценой');
  assert.equal(doc._nodes['scene-stage'].hidden, false);
  assert.equal(doc._nodes['view-toggle'].hidden, false);
  assert.equal(doc._nodes['view-ico'].textContent, '☰');
  assert.equal(doc._nodes['view-cap'].textContent, STRINGS.ru.viewCap);
  assert.equal(doc._nodes['scene-layers'].children.length, ART_MANIFEST.layers.length);
  // Постройки + отдельная зона робота (бросок снежка по клику на него).
  assert.equal(doc._nodes['scene-hits'].children.length, PLATE_KEYS.length + 1);
  const hitKeys = doc._nodes['scene-hits'].children
    .map((node) => node.dataset.branch).filter(Boolean);
  assert.deepEqual([...hitKeys].sort(), [...PLATE_KEYS].sort());
  const warehouseLayer = doc._nodes['scene-layers'].children
    .find((node) => node.dataset.layer === 'warehouse');
  assert.equal(warehouseLayer.src, 'snowball_art/sprites/warehouse_1.webp');
  const warehouseSpec = ART_MANIFEST.layers.find((layer) => layer.branch === 'warehouse');
  const warehouseLeft = ((warehouseSpec.cx - warehouseSpec.sprites['1'].w / 2) * 100).toFixed(2);
  assert.equal(warehouseLayer.style.left, warehouseLeft + '%');

  // Тап по зоне открывает карточку этой постройки.
  const hit = doc._nodes['scene-hits'].children.find((node) => node.dataset.branch === 'press');
  hit.click();
  assert.equal(doc._nodes['scene-selected'].hidden, false);
  assert.equal(doc._nodes['scene-card'].children.length, 1);
  assert.equal(doc._nodes['scene-card'].children[0].dataset.branch, 'press');
  assert.equal(hit.attrs['aria-pressed'], 'true');
  assert.match(hit.attrs['aria-label'], /^Пресс · /);
  assert.ok(hit.classList.contains('scene-hit-selected'));
  assert.equal(doc._nodes['scene-close'].hidden, false);

  // Повторный тап закрывает карточку.
  hit.click();
  assert.equal(doc._nodes['scene-selected'].hidden, true);
  assert.equal(doc._nodes['scene-card'].children.length, 0);
  hit.click();
  assert.equal(doc._nodes['scene-card'].children.length, 1, 'same scene card reopens after closing');
  hit.click();

  // Переключатель возвращает плитки: сцена и зоны скрыты, плитки видны,
  // кнопка вида остаётся в шапке.
  doc._nodes['view-toggle'].click();
  assert.equal(doc._nodes['scene-stage'].hidden, true);
  assert.equal(doc._nodes['scene-loading'].hidden, true);
  assert.equal(doc._nodes['tiles-view'].hidden, false);
  assert.equal(doc._nodes['view-toggle'].hidden, false);
  assert.equal(doc._nodes['view-ico'].textContent, '🏔');
  assert.equal(doc._nodes['view-cap'].textContent, STRINGS.ru.viewCap);
});

test('scene sprite follows the branch level and upgrades the layer image', async () => {
  const calls = [];
  const initial = activeState({
    energy: 20,
    branches: [
      { key: 'warehouse', step: 3, max_step: 25, level: 1, effect: 5, next_step: 4,
        next_price: 4, next_gain: 3, next_is_jump: false, next_build_hours: 0 },
    ],
  });
  const upgraded = activeState({
    energy: 16,
    branches: [
      { key: 'warehouse', step: 12, max_step: 25, level: 3, effect: 12, next_step: 13,
        next_price: 6, next_gain: 3, next_is_jump: false, next_build_hours: 0 },
    ],
  });
  let current = initial;
  const fetch = async (url) => {
    calls.push(url);
    if (url.endsWith('snowball_art/manifest.json')) {
      return { ok: true, json: async () => ART_MANIFEST };
    }
    if (url.endsWith('/upgrade')) { current = upgraded; return { ok: true, json: async () => current }; }
    if (url.includes('/state')) return { ok: true, json: async () => current };
    if (url.includes('/journal')) return { ok: true, json: async () => ({ events: [], names: {} }) };
    return { ok: true, json: async () => ({ chat_id: null, entries: [] }) };
  };
  const { app, doc } = buildApp({ fetch });
  app.start();
  await app.refreshAll(true);
  await flushAsync();
  doc._nodes['scene-bg'].listeners.load.forEach((fn) => fn());
  await flushAsync(1);
  const warehouseLayer = () => doc._nodes['scene-layers'].children
    .find((node) => node.dataset.layer === 'warehouse');
  assert.equal(warehouseLayer().src, 'snowball_art/sprites/warehouse_1.webp');
  assert.equal(warehouseLayer().dataset.stage, '1');
  const hit = doc._nodes['scene-hits'].children.find((node) => node.dataset.branch === 'warehouse');
  assert.equal(hit.children[0].textContent, 'Склад I');

  // Прокачка до III уровня меняет спрайт и подпись зоны без перезагрузки страницы.
  await app.buyUpgrade('warehouse');
  await flushAsync(1);
  assert.equal(warehouseLayer().src, 'snowball_art/sprites/warehouse_3.webp');
  assert.equal(warehouseLayer().dataset.stage, '3');
  assert.equal(hit.children[0].textContent, 'Склад III');
});

test('robot walks to the tapped building and throws a snowball at the screen', async () => {
  const calls = [];
  const { app, doc } = buildApp({ fetch: sceneFetch(calls) });
  app.start();
  await app.refreshAll(true);
  await flushAsync();
  doc._nodes['scene-bg'].listeners.load.forEach((fn) => fn());
  await flushAsync(1);

  const robotImg = () => doc._nodes['scene-layers'].children
    .find((node) => node.dataset.layer === 'robot');
  assert.ok(String(robotImg().className).includes('scene-character'));
  const robotHit = doc._nodes['scene-hits'].children
    .find((node) => node.dataset.robot === '1');
  assert.ok(robotHit, 'у робота есть своя зона нажатия поверх построек');
  assert.equal(robotHit.attrs['aria-label'], STRINGS.ru.sceneRobot);
  const homeLeft = robotImg().style.left;

  // Тап по складу: карточка открыта, робот сразу идёт к постройке.
  const hit = doc._nodes['scene-hits'].children
    .find((node) => node.dataset.branch === 'warehouse');
  hit.click();
  assert.equal(doc._nodes['scene-card'].children[0].dataset.branch, 'warehouse');
  assert.ok(robotImg().classList.contains('scene-robot-walking'),
    'робот стартует к выбранной постройке');
  await new Promise((resolve) => setTimeout(resolve, 1900));
  assert.ok(!robotImg().classList.contains('scene-robot-walking'), 'ходьба завершена');
  assert.notEqual(robotImg().style.left, homeLeft, 'робот стоит у постройки, не дома');

  // Клик по роботу: замах и снежок в полёте к «экрану».
  robotHit.click();
  assert.ok(robotImg().classList.contains('scene-robot-throw'));
  const ball = doc._nodes['scene-stage'].children
    .find((node) => node.className === 'scene-snowball');
  assert.ok(ball && ball.hidden === false, 'снежок летит');
  await new Promise((resolve) => setTimeout(resolve, 850));
  const splat = doc._nodes['scene-stage'].children
    .find((node) => node.className === 'scene-splat');
  assert.ok(splat && splat.hidden === false, 'всплеск на экране показан');
  assert.ok(splat.classList.contains('scene-splat-show'));
  assert.ok(!robotImg().classList.contains('scene-robot-throw'), 'замах завершён');
  app.stop();
});

test('broken art keeps the simple panel and does not retry the manifest', async () => {
  const calls = [];
  const fetch = async (url) => {
    calls.push(url);
    if (url.endsWith('snowball_art/manifest.json')) throw new Error('offline');
    if (url.includes('/state')) return { ok: true, json: async () => activeState() };
    if (url.includes('/journal')) return { ok: true, json: async () => ({ events: [], names: {} }) };
    return { ok: true, json: async () => ({ chat_id: null, entries: [] }) };
  };
  const { app, doc } = buildApp({ fetch });
  app.start();
  await app.refreshAll(true);
  await flushAsync();
  assert.equal(calls.filter((url) => url.endsWith('manifest.json')).length, 1);
  assert.equal(doc._nodes['card-scene'].hidden, true);
  assert.equal(doc._nodes['tiles-view'].hidden, false);
  assert.equal(doc._nodes['view-toggle'].hidden, true, 'без арта переключателя вида нет');
  assert.equal(doc._nodes['buildings-plates'].children.length, PLATE_KEYS.length);
  await app.refreshAll(false);
  await flushAsync();
  assert.equal(calls.filter((url) => url.endsWith('manifest.json')).length, 1, 'без повторов');
});

test('cheap mode (?lite=1) skips scene art until the scene is chosen by hand', async () => {
  const calls = [];
  const { app, doc } = buildApp({ search: '?lite=1', fetch: sceneFetch(calls) });
  app.start();
  await app.refreshAll(true);
  await flushAsync();
  assert.equal(app.getViewMode(), 'list');
  assert.equal(calls.filter((call) => call.url.includes('snowball_art')).length, 0);
  // В дешёвом режиме сцена спрятана целиком, но переключатель «Сценой»
  // остаётся видимым (он в шапке экрана) — ручной выбор включает ленивую
  // загрузку арта.
  assert.equal(doc._nodes['card-scene'].hidden, true);
  assert.equal(doc._nodes['tiles-view'].hidden, false);
  assert.equal(doc._nodes['buildings-plates'].children.length, PLATE_KEYS.length);
  assert.equal(doc._nodes['view-toggle'].hidden, false);
  assert.equal(doc._nodes['view-ico'].textContent, '🏔');
  assert.equal(doc._nodes['view-cap'].textContent, STRINGS.ru.viewCap);
  doc._nodes['view-toggle'].click();
  await flushAsync(3);
  assert.equal(app.getViewMode(), 'scene');
  const artCalls = calls.filter((call) => call.url.endsWith('snowball_art/manifest.json'));
  assert.equal(artCalls.length, 1);
  doc._nodes['scene-bg'].listeners.load.forEach((fn) => fn());
  await flushAsync(1);
  assert.equal(doc._nodes['card-scene'].hidden, false);
  assert.equal(doc._nodes['scene-stage'].hidden, false);
  assert.equal(doc._nodes['scene-layers'].children.length, ART_MANIFEST.layers.length);
  assert.equal(doc._nodes['tiles-view'].hidden, true);
});

test('default API base is the production bot host', () => {
  const { app } = buildApp();
  assert.equal(app.getApiBase(), 'https://expertbot-mgiw.onrender.com');
});

test('page template keeps both placeholders and the build meta', () => {
  const html = readFileSync(join(HERE, 'snowball.html'), 'utf-8');
  assert.match(html, /<meta name="snowball-build" content="__SNOWBALL_BUILD__">/);
  assert.ok(html.includes('/*__STYLE__*/'));
  assert.ok(html.includes('/*__SCRIPT__*/'));
  assert.ok(html.includes('telegram-web-app.js'));
  for (const id of ['stock-big', 'craft-btn', 'visibility-btn', 'buildings-plates', 'journal-rows', 'top-rows',
    'card-scene', 'scene-stage', 'scene-layers', 'scene-hits', 'scene-selected', 'scene-card', 'view-toggle',
    'view-ico', 'view-cap', 'lang-btn', 'refresh-btn', 'stats-band', 'stock-count', 'stock-mini-bar',
    'craft-open', 'btn-top', 'btn-journal', 'btn-status', 'tiles-view', 'hint-box',
    'brand-avatar', 'energy-hint', 'demo-notice']) {
    assert.ok(html.includes(`id="${id}"`), `missing #${id}`);
  }
});

test('built snowball.html at the repo root is reproducible from sources', () => {
  const html = readFileSync(join(ROOT, 'snowball.html'), 'utf-8');
  assert.match(html, /<meta name="snowball-build" content="[0-9a-f]{8,16}">/);
  assert.ok(!html.includes('__SNOWBALL_BUILD__'));
  assert.ok(!html.includes('/*__STYLE__*/'));
  assert.ok(!html.includes('/*__SCRIPT__*/'));
  assert.ok(html.length < 400_000, 'bundle must stay small');
});

test('future locale packs require complete keys, correct placeholders and RTL direction', async () => {
  const { makeLocaleTemplate, validateLocalePack, NEW_LANGUAGES } = await import('./locale_tools.mjs');
  for (const lang of NEW_LANGUAGES) {
    const empty = makeLocaleTemplate(lang);
    assert.ok(validateLocalePack(empty).some(e => e.startsWith('missing string:')));
    assert.ok(validateLocalePack(empty).some(e => e.startsWith('missing tip:')));
    assert.ok(validateLocalePack(empty).some(e => e.startsWith('missing effect:')));
    assert.ok(validateLocalePack(empty).some(e => e.startsWith('missing achievement')));
    const pack = { ...empty, strings: { ...STRINGS.en }, tips: [...GAME_TIPS.en],
      effects: Object.fromEntries(LOCALE_EFFECT_IDS.map(id => [id, id])),
      achievements: Object.fromEntries(LOCALE_ACHIEVEMENT_IDS.map(
        id => [id, { title: id, desc: id }])) };
    assert.deepEqual(validateLocalePack(pack), []);
    pack.strings.effectLine = 'Effect: {missing}';
    pack.strings.unexpected = 'extra';
    pack.tips.pop();
    assert.ok(validateLocalePack(pack).includes('incorrect placeholders: effectLine'));
    assert.ok(validateLocalePack(pack).includes('unknown string: unexpected'));
    assert.ok(validateLocalePack(pack).some(e => e.startsWith('tips must contain')));
  }
  assert.throws(() => makeLocaleTemplate('ru'));
  const persian = makeLocaleTemplate('fa');
  persian.direction = 'ltr';
  assert.ok(validateLocalePack(persian).includes('invalid direction'));
});


test('Ukrainian draft has complete client strings and keeps working chat commands', async () => {
  const { validateLocalePack } = await import('./locale_tools.mjs');
  const pack = JSON.parse(readFileSync(join(HERE, 'locales', 'uk.json'), 'utf8'));
  assert.deepEqual(validateLocalePack(pack), []);
  assert.equal(pack.language, 'uk');
  assert.equal(pack.direction, 'ltr');
  assert.match(pack.strings.loginBody, /\/крепость/);
  assert.match(pack.tips[0], /снежок/);
  assert.match(pack.tips[1], /снежок рандом/);
  assert.match(pack.tips[2], /снежок в чат 3/);
  assert.match(pack.tips[12], /-форт/);
});


test('locale loader is lazy, same-origin, versioned and coalesces requests', async () => {
  const pack = JSON.parse(readFileSync(join(HERE, 'locales', 'uk.json'), 'utf8'));
  const raw = readFileSync(join(HERE, 'locales', 'uk.json'));
  assert.equal(LOCALE_PACKS.uk.version, createHash('sha256').update(raw).digest('hex').slice(0, 12));
  let calls = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const load = createLocaleLoader(async (url, options) => {
    calls++;
    assert.equal(url, 'https://example.test/Expertbot/snowball_miniapp/locales/uk.json?v=' + LOCALE_PACKS.uk.version);
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'same-origin');
    await gate;
    return { ok: true, json: async () => pack };
  }, { href: 'https://example.test/Expertbot/snowball.html?demo=1' });
  assert.equal(calls, 0);
  const first = load('uk');
  const second = load('uk');
  assert.equal(calls, 1);
  release();
  assert.deepEqual(await first, pack);
  assert.deepEqual(await second, pack);
  assert.deepEqual(await load('uk'), pack);
  assert.equal(calls, 1);
  for (const code of ['ru', '../uk', '__proto__', 'https://elsewhere/pack.json']) {
    await assert.rejects(load(code), /Locale unavailable/);
  }
  assert.equal(calls, 1);
});

test('locale loader rejects broken packs and can retry after network failure', async () => {
  const pack = JSON.parse(readFileSync(join(HERE, 'locales', 'uk.json'), 'utf8'));
  let calls = 0;
  const load = createLocaleLoader(async () => {
    calls++;
    if (calls === 1) throw new Error('network');
    if (calls === 2) return { ok: false };
    if (calls === 3) return { ok: true, json: async () => ({ ...pack, strings: {} }) };
    if (calls === 4) return { ok: true, json: async () => null };
    return { ok: true, json: async () => pack };
  }, { href: 'https://example.test/Expertbot/snowball.html' });
  await assert.rejects(load('uk'), /network/);
  await assert.rejects(load('uk'), /Locale download failed/);
  await assert.rejects(load('uk'), /Invalid locale pack/);
  await assert.rejects(load('uk'), /Invalid locale pack/);
  assert.equal((await load('uk')).language, 'uk');
  assert.equal(calls, 5);
});

test('app startup does not fetch draft locale even with a Ukrainian Telegram language', async () => {
  const calls = [];
  const { app, win } = buildApp({
    search: '?lite=1',
    fetch: async (url) => {
      calls.push(String(url));
      if (String(url).includes('/state')) return { ok: true, json: async () => activeState() };
      return { ok: true, json: async () => ({}) };
    },
  });
  win.Telegram.WebApp.initDataUnsafe.user.language_code = 'uk';
  app.start();
  await flushAsync();
  assert.equal(calls.some(url => url.includes('/locales/')), false);
  assert.equal(win.localStorage.getItem('snowball_lang'), 'ru');
  app.stop();
});


test('registered locale uses effect ids for active and upcoming effects without changing RU/EN', () => {
  const pack = JSON.parse(readFileSync(join(HERE, 'locales', 'uk.json'), 'utf8'));
  registerLocalePayload(pack);
  try {
    const state = activeState({
      effect: { id: 'sneeze', until: NOW + 100 }, effect_title: 'Sneezing',
      branches: [{ key: 'polygon', next_effect_id: 'snowman',
                   next_effect_title: 'Snowman', next_price: 3 }],
    });
    assert.match(describeTimer(state, 'uk', NOW).effectText, /Чхання/);
    assert.match(describeBranches(state, 'uk', NOW).find(x => x.key === 'polygon').nextText, /Сніговик/);
    assert.match(describeTimer(state, 'en', NOW).effectText, /Sneezing/);
    assert.match(describeBranches(state, 'en', NOW).find(x => x.key === 'polygon').nextText, /Snowman/);
    state.effect.id = 'unknown';
    state.effect_title = 'Unknown effect';
    assert.match(describeTimer(state, 'uk', NOW).effectText, /Unknown effect/);
    const polygon = state.branches[0];
    polygon.next_effect_id = 'unknown';
    polygon.next_effect_title = 'Custom effect';
    assert.match(describeBranches(state, 'uk', NOW).find(x => x.key === 'polygon').nextText, /Custom effect/);
  } finally {
    resetLocalePayload('uk');
  }
});


test('Ukrainian is explicitly selected, downloaded and saved', async () => {
  resetLocalePayload('uk');
  const pack = JSON.parse(readFileSync(join(HERE, 'locales', 'uk.json'), 'utf8'));
  const calls = [];
  const fetch = async (url, init) => {
    calls.push([String(url), init]);
    if (String(url).includes('/locales/')) return { ok: true, json: async () => pack };
    if (String(url).includes('/language')) return { ok: true, json: async () => activeState({ language: JSON.parse(init.body).language }) };
    if (String(url).includes('/state')) return { ok: true, json: async () => activeState() };
    return { ok: true, json: async () => ({ events: [], names: {}, entries: [] }) };
  };
  const { app, doc, win } = buildApp({ search: '?lite=1', fetch });
  win.location.href = 'https://example.test/Expertbot/snowball.html';
  win.Telegram.WebApp.initDataUnsafe.user.language_code = 'uk';
  app.start(); await flushAsync();
  assert.equal(app.getLang(), 'ru');
  assert.equal(calls.some(([url]) => url.includes('/locales/')), false);
  doc._nodes['lang-btn'].click();
  assert.equal(doc._nodes['lang-picker'].hidden, false);
  doc._nodes['lang-uk'].click(); await flushAsync();
  assert.equal(app.getLang(), 'uk');
  assert.equal(doc._nodes['storage-title'].textContent, pack.strings.storage);
  assert.equal(win.localStorage.getItem('snowball_lang'), 'uk');
  assert.equal(calls.filter(([url]) => url.includes('/locales/')).length, 1);
  assert.deepEqual(JSON.parse(calls.find(([url]) => url.includes('/language'))[1].body), { language: 'uk' });
  app.stop(); resetLocalePayload('uk');
});

test('Ukrainian restores server choice without overwriting and handles download failure', async () => {
  resetLocalePayload('uk');
  const pack = JSON.parse(readFileSync(join(HERE, 'locales', 'uk.json'), 'utf8'));
  const calls = [];
  let fail = true;
  const fetch = async (url, init) => {
    calls.push([String(url), init]);
    if (String(url).includes('/locales/')) {
      if (fail) throw new Error('offline');
      return { ok: true, json: async () => pack };
    }
    if (String(url).includes('/state')) return { ok: true, json: async () => activeState({ language: 'uk' }) };
    return { ok: true, json: async () => ({ events: [], names: {}, entries: [] }) };
  };
  const { app, win } = buildApp({ search: '?lite=1', fetch });
  win.location.href = 'https://example.test/Expertbot/snowball.html';
  app.start(); await flushAsync();
  assert.equal(app.getLang(), 'ru');
  assert.equal(calls.some(([url]) => url.includes('/language')), false);
  fail = false;
  await app.refreshAll(true);
  assert.equal(app.getLang(), 'uk');
  assert.equal(calls.some(([url]) => url.includes('/language')), false);
  app.stop(); resetLocalePayload('uk');
});

test('Ukrainian keeps current language on failure to save', async () => {
  resetLocalePayload('uk');
  const pack = JSON.parse(readFileSync(join(HERE, 'locales', 'uk.json'), 'utf8'));
  const fetch = async (url) => {
    if (String(url).includes('/locales/')) return { ok: true, json: async () => pack };
    if (String(url).includes('/language')) return { ok: false, status: 503, json: async () => ({ error: 'unavailable' }) };
    if (String(url).includes('/state')) return { ok: true, json: async () => activeState() };
    return { ok: true, json: async () => ({ events: [], names: {}, entries: [] }) };
  };
  const { app, win, doc } = buildApp({ search: '?lite=1', fetch });
  win.location.href = 'https://example.test/Expertbot/snowball.html';
  app.start(); await flushAsync();
  assert.equal(await app.selectLanguage('uk'), false);
  assert.equal(app.getLang(), 'ru');
  assert.equal(win.localStorage.getItem('snowball_lang'), 'ru');
  assert.match(doc._nodes.toast.textContent, /Не удалось/);
  app.stop(); resetLocalePayload('uk');
});

test('saved Ukrainian choice survives temporary failure and is restored on retry', async () => {
  resetLocalePayload('uk');
  const pack = JSON.parse(readFileSync(join(HERE, 'locales', 'uk.json'), 'utf8'));
  let fail = true;
  const fetch = async (url) => {
    if (String(url).includes('/locales/')) {
      if (fail) throw new Error('offline');
      return { ok: true, json: async () => pack };
    }
    if (String(url).includes('/state')) return { ok: true, json: async () => activeState({ language: 'uk' }) };
    return { ok: true, json: async () => ({ events: [], names: {}, entries: [] }) };
  };
  const { app, win } = buildApp({ search: '?lite=1', fetch });
  win.location.href = 'https://example.test/Expertbot/snowball.html';
  win.localStorage.setItem('snowball_lang', 'uk');
  app.start(); await flushAsync();
  assert.equal(app.getLang(), 'ru');
  assert.equal(win.localStorage.getItem('snowball_lang'), 'uk');
  fail = false;
  await app.refreshAll(true);
  assert.equal(app.getLang(), 'uk');
  assert.equal(win.localStorage.getItem('snowball_lang'), 'uk');
  app.stop(); resetLocalePayload('uk');
});

test('first device visit restores the server language without overwriting it', async () => {
  resetLocalePayload('uk');
  const pack = JSON.parse(readFileSync(join(HERE, 'locales', 'uk.json'), 'utf8'));
  const posts = [];
  const fetch = async (url, init) => {
    if (String(url).includes('/locales/')) return { ok: true, json: async () => pack };
    if (String(url).includes('/language')) posts.push(JSON.parse(init.body));
    if (String(url).includes('/state')) return { ok: true, json: async () => activeState({ language: 'uk' }) };
    return { ok: true, json: async () => ({ events: [], names: {}, entries: [] }) };
  };
  const { app, win } = buildApp({ search: '?lite=1', fetch });
  win.location.href = 'https://example.test/Expertbot/snowball.html';
  win.Telegram.WebApp.initDataUnsafe.user.language_code = 'en';
  app.start(); await flushAsync();
  assert.equal(app.getLang(), 'uk');
  assert.deepEqual(posts, []);
  app.stop(); resetLocalePayload('uk');
});

test('a late state refresh cannot undo a successful explicit language choice', async () => {
  resetLocalePayload('uk');
  const pack = JSON.parse(readFileSync(join(HERE, 'locales', 'uk.json'), 'utf8'));
  let resolveState;
  const pendingState = new Promise(resolve => { resolveState = resolve; });
  const fetch = async (url, init) => {
    if (String(url).includes('/locales/')) return { ok: true, json: async () => pack };
    if (String(url).includes('/language')) return { ok: true, json: async () => activeState({ language: 'uk', energy: 9 }) };
    if (String(url).includes('/state')) return pendingState;
    return { ok: true, json: async () => ({ events: [], names: {}, entries: [] }) };
  };
  const { app, doc, win } = buildApp({ search: '?lite=1', fetch });
  win.location.href = 'https://example.test/Expertbot/snowball.html';
  app.start();
  assert.equal(await app.selectLanguage('uk'), true);
  resolveState({ ok: true, json: async () => activeState({ language: 'ru', energy: 1 }) });
  await flushAsync();
  assert.equal(app.getLang(), 'uk');
  assert.equal(doc._nodes['energy-value'].textContent, '9');
  assert.equal(win.localStorage.getItem('snowball_lang'), 'uk');
  app.stop(); resetLocalePayload('uk');
});

test('language selections are serialized while a save is pending', async () => {
  resetLocalePayload('uk');
  const pack = JSON.parse(readFileSync(join(HERE, 'locales', 'uk.json'), 'utf8'));
  let resolveSave;
  const pendingSave = new Promise(resolve => { resolveSave = resolve; });
  const posts = [];
  const fetch = async (url, init) => {
    if (String(url).includes('/locales/')) return { ok: true, json: async () => pack };
    if (String(url).includes('/language')) { posts.push(JSON.parse(init.body)); return pendingSave; }
    if (String(url).includes('/state')) return { ok: true, json: async () => activeState() };
    return { ok: true, json: async () => ({ events: [], names: {}, entries: [] }) };
  };
  const { app, win, doc } = buildApp({ search: '?lite=1', fetch });
  win.location.href = 'https://example.test/Expertbot/snowball.html';
  app.start(); await flushAsync();
  const first = app.selectLanguage('uk');
  await flushAsync();
  assert.equal(doc._nodes['lang-ru'].disabled, true);
  assert.equal(await app.selectLanguage('en'), false);
  resolveSave({ ok: true, json: async () => activeState({ language: 'uk' }) });
  assert.equal(await first, true);
  assert.deepEqual(posts, [{ language: 'uk' }]);
  assert.equal(app.getLang(), 'uk');
  assert.equal(doc._nodes['lang-en'].disabled, false);
  app.stop(); resetLocalePayload('uk');
});

test('switching to English refetches achievements so the sheet leaves the old language', async () => {
  // Регрессия к запросу владельца 2026-12-21: на английском в шторке
  // оставались русские названия — списки не перезапрашивались после смены.
  const base = { id: 'first_throw', icon: '🥌', tier: 'bronze',
    unlocked: true, unlocked_at: NOW, current: 1, goal: 1 };
  const ruItem = { ...base, title: 'Сезон открыт',
    desc: 'Первый снежок улетел в чат.' };
  const enItem = { ...base, title: 'Season opener',
    desc: 'First throw landed in chat.' };
  const seen = [];
  const fetch = async (url) => {
    const u = String(url);
    seen.push(u);
    if (u.includes('/language')) {
      return { ok: true, json: async () => activeState({ language: 'en' }) };
    }
    if (u.includes('/state')) {
      return { ok: true, json: async () => activeState({ language: 'ru' }) };
    }
    if (u.includes('/achievements')) {
      const english = u.includes('language=en');
      return { ok: true, json: async () => ({
        ok: true, unlocked_count: 1, total: 1,
        achievements: [english ? enItem : ruItem],
      }) };
    }
    return { ok: true, json: async () => ({ events: [], names: {}, entries: [] }) };
  };
  const { app, doc } = buildApp({ search: '?lite=1', fetch });
  app.start(); await flushAsync();
  // Стартовая загрузка — на языке по умолчанию (ru).
  assert.ok(seen.some((u) => u.includes('/achievements?language=ru')));
  // li > .row-main > .row-title (в фейковом DOM текст не агрегируется вверх).
  const firstTitle = () => doc._nodes['achievement-rows']
    .children[0].children[0].children[0].textContent;
  assert.match(firstTitle(), /Сезон открыт/);
  seen.length = 0;
  assert.equal(await app.selectLanguage('en'), true);
  assert.ok(seen.some((u) => u.includes('/achievements?language=en')),
    'achievements must be refetched in the new language');
  assert.match(firstTitle(), /Season opener/);
  app.stop();
});

test('stale list response does not overwrite lists after a language switch', async () => {
  // Гонка: refreshAll на старом языке ещё ждёт /achievements, а владелец
  // уже сменил язык (selectLanguage перечитал списки на новом). Поздний
  // ответ старого запроса не должен вернуть шторку на прежний язык.
  const base = { id: 'first_throw', icon: '🥌', tier: 'bronze',
    unlocked: true, unlocked_at: NOW, current: 1, goal: 1 };
  const ruItem = { ...base, title: 'Сезон открыт',
    desc: 'Первый снежок улетел в чат.' };
  const enItem = { ...base, title: 'Season opener',
    desc: 'First throw landed in chat.' };
  let releaseStale = null;
  let holdStale = false;
  const fetch = async (url) => {
    const u = String(url);
    if (u.includes('/language')) {
      return { ok: true, json: async () => activeState({ language: 'en' }) };
    }
    if (u.includes('/state')) {
      return { ok: true, json: async () => activeState({ language: 'ru' }) };
    }
    if (u.includes('/achievements')) {
      const english = u.includes('language=en');
      const payload = { ok: true, unlocked_count: 1, total: 1,
        achievements: [english ? enItem : ruItem] };
      if (holdStale && !english) {
        // Этот ответ придёт только по releaseStale() — после смены языка.
        return new Promise((resolve) => {
          releaseStale = () => resolve({ ok: true, json: async () => payload });
        });
      }
      return { ok: true, json: async () => payload };
    }
    return { ok: true, json: async () => ({ events: [], names: {}, entries: [] }) };
  };
  const { app, doc } = buildApp({ search: '?lite=1', fetch });
  app.start(); await flushAsync();
  const firstTitle = () => doc._nodes['achievement-rows']
    .children[0].children[0].children[0].textContent;
  assert.match(firstTitle(), /Сезон открыт/);
  // Ручное обновление на ru зависает на /achievements; пока оно в полёте,
  // меняем язык — selectLanguage сам перечитает списки на en.
  holdStale = true;
  const refreshing = app.refreshAll(false);
  await flushAsync(8);
  assert.ok(releaseStale, 'stale achievements request must be in flight');
  assert.equal(await app.selectLanguage('en'), true);
  assert.match(firstTitle(), /Season opener/);
  releaseStale();
  await refreshing;
  await flushAsync();
  assert.match(firstTitle(), /Season opener/,
    'stale ru response must not overwrite the en list');
  app.stop();
});

test('disclaimer explains how to report translation mistakes', async () => {
  resetLocalePayload('uk');
  const fetch = async (url, init) => {
    if (String(url).includes('/locales/')) {
      const file = String(url).split('/locales/')[1].split('?')[0];
      const payload = JSON.parse(readFileSync(join(HERE, 'locales', file), 'utf8'));
      return { ok: true, json: async () => payload };
    }
    if (String(url).includes('/language')) return { ok: true, json: async () => activeState({ language: JSON.parse(init.body).language }) };
    if (String(url).includes('/state')) return { ok: true, json: async () => activeState() };
    return { ok: true, json: async () => ({ events: [], names: {}, entries: [] }) };
  };
  const { app, doc, win } = buildApp({ search: '?lite=1', fetch });
  win.location.href = 'https://example.test/Expertbot/snowball.html';
  app.start(); await flushAsync();
  assert.match(doc._nodes['lang-notice'].textContent, /переводы тестируются.*\/feedback/);
  await app.selectLanguage('en');
  assert.match(doc._nodes['lang-notice'].textContent, /translations are being tested.*\/feedback/);
  await app.selectLanguage('uk');
  assert.match(doc._nodes['lang-notice'].textContent, /переклади тестуються.*\/feedback/);
  await app.selectLanguage('fa');
  assert.match(doc._nodes['lang-notice'].textContent, /در حال آزمایش هستند.*\/feedback/);
  await app.selectLanguage('it');
  assert.match(doc._nodes['lang-notice'].textContent, /in fase di test.*\/feedback/);
  await app.selectLanguage('es');
  assert.match(doc._nodes['lang-notice'].textContent, /en prueba.*\/feedback/);
  await app.selectLanguage('pt');
  assert.match(doc._nodes['lang-notice'].textContent, /em teste.*\/feedback/);
  await app.selectLanguage('fr');
  assert.match(doc._nodes['lang-notice'].textContent, /sont en test.*\/feedback/);
  await app.selectLanguage('de');
  assert.match(doc._nodes['lang-notice'].textContent, /im Test.*\/feedback/);
  app.stop();
  ['uk', 'fa', 'it', 'es', 'pt', 'fr', 'de'].forEach((code) => resetLocalePayload(code));
});

test('all nine languages are selectable without a preview flag and Persian sets RTL', async () => {
  resetLocalePayload('fa');
  const pack = JSON.parse(readFileSync(join(HERE, 'locales', 'fa.json'), 'utf8'));
  const fetch = async (url, init) => {
    if (String(url).includes('/locales/')) return { ok: true, json: async () => pack };
    if (String(url).includes('/language')) return { ok: true, json: async () => activeState({ language: JSON.parse(init.body).language }) };
    if (String(url).includes('/state')) return { ok: true, json: async () => activeState() };
    return { ok: true, json: async () => ({ events: [], names: {}, entries: [] }) };
  };
  const { app, doc, win } = buildApp({ search: '?lite=1', fetch });
  win.location.href = 'https://example.test/Expertbot/snowball.html';
  app.start(); await flushAsync();
  doc._nodes['lang-btn'].click();
  assert.equal(doc._nodes['lang-picker'].hidden, false);
  doc._nodes['lang-fa'].click(); await flushAsync();
  assert.equal(app.getLang(), 'fa');
  assert.equal(doc.documentElement.getAttribute('dir'), 'rtl');
  assert.equal(doc._nodes['lang-btn'].textContent, '🌐 FA');
  app.stop(); resetLocalePayload('fa');
});

test('built page keeps the language picker above the stats bar', () => {
  const html = readFileSync(join(ROOT, 'snowball.html'), 'utf8');
  const style = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] || '';
  const zIndex = (selector) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rule = style.match(new RegExp(escaped + '\\s*\\{([^}]*)\\}'))?.[1] || '';
    return Number(rule.match(/z-index\s*:\s*(\d+)/)?.[1]);
  };
  assert.ok(html.includes('id="lang-picker" hidden'));
  assert.ok(html.includes('id="lang-notice"'));
  for (const code of ['ru', 'en', 'uk', 'fa', 'it', 'es', 'pt', 'fr', 'de']) {
    assert.ok(html.includes('id="lang-' + code + '"'), code);
  }
  assert.ok(zIndex('.topbar') > zIndex('.stats-band'));
});

test('draft packs are complete and versioned without automatic loading', async () => {
  for (const code of ['fa', 'it', 'es', 'pt', 'fr', 'de']) {
    const raw = readFileSync(join(HERE, 'locales', code + '.json'));
    const pack = JSON.parse(raw);
    assert.deepEqual(validateLocalePayload(pack), []);
    assert.equal(pack.language, code);
    assert.equal(pack.direction, code === 'fa' ? 'rtl' : 'ltr');
    assert.equal(LOCALE_PACKS[code].version, createHash('sha256').update(raw).digest('hex').slice(0, 12));
    assert.match(pack.strings.loginBody, /\/крепость/);
    assert.match(pack.tips[1], /\/snowball random/);
    assert.match(pack.tips[12], /-форт/);
    let calls = 0;
    const load = createLocaleLoader(async (url) => {
      calls++;
      assert.equal(url, 'https://example.test/Expertbot/snowball_miniapp/locales/' + code + '.json?v=' + LOCALE_PACKS[code].version);
      return { ok: true, json: async () => pack };
    }, { href: 'https://example.test/Expertbot/snowball.html' });
    assert.equal(calls, 0);
    assert.deepEqual(await load(code), pack);
    assert.equal(calls, 1);
  }
});

// Ревизия 2026-12-24 нашла в черновиках голые английские слова вместо
// перевода (de «Warehouse», fr/pt «icicle(s)»): визуальная проверка без
// знания языка их не ловит, поэтому стережём регуляркой по значениям пакетов.
test('draft packs contain no bare English warehouse/icicle leftovers', () => {
  const leftover = /\b(?:warehouse|icicles?)\b/i;
  for (const code of ['uk', 'fa', 'it', 'es', 'pt', 'fr', 'de']) {
    const pack = JSON.parse(readFileSync(join(HERE, 'locales', code + '.json'), 'utf8'));
    const values = [
      ...Object.values(pack.strings),
      ...pack.tips,
      ...Object.values(pack.effects),
      ...Object.values(pack.achievements).flatMap((entry) => [entry.title, entry.desc]),
    ];
    for (const value of values) {
      assert.doesNotMatch(value, leftover, `${code}: ${value}`);
    }
  }
});

test('Persian draft declares RTL without changing the Russian and English defaults', () => {
  const pack = JSON.parse(readFileSync(join(HERE, 'locales', 'fa.json'), 'utf8'));
  assert.equal(localeDirection('fa'), 'ltr');
  registerLocalePayload(pack);
  assert.equal(localeDirection('fa'), 'rtl');
  assert.equal(localeDirection('ru'), 'ltr');
  assert.equal(localeDirection('en'), 'ltr');
  resetLocalePayload('fa');
});

// ---------------------------------------------------------------------------
// Достижения
// ---------------------------------------------------------------------------

function sampleAchievements() {
  return [
    { id: 'first_throw', icon: '🥌', tier: 'bronze', title: 'Первый снежок',
      desc: 'Брось свой первый снежок в чате.', unlocked: true, unlocked_at: NOW - 50,
      current: 1, goal: 1 },
    { id: 'first_upgrade', icon: '🔨', tier: 'bronze', title: 'Первый кирпич',
      desc: 'Купи первый подуровень постройки.', unlocked: false, unlocked_at: null,
      current: 0, goal: 1 },
    { id: 'throws_250', icon: '🎯', tier: 'gold', title: 'Снежный снайпер',
      desc: 'Соверши 250 бросков.', unlocked: false, unlocked_at: null,
      current: 12, goal: 250 },
  ];
}

test('achievementRow prefers pack translations for titles and descriptions', () => {
  const app = createApp({
    document: fakeDocument(ALL_IDS), window: createFakeWindow(),
    fetch: async () => ({ ok: true, json: async () => ({}) }),
  });
  const row = app._internal.achievementRow;
  const pack = JSON.parse(readFileSync(join(HERE, 'locales', 'pt.json'), 'utf8'));
  const item = sampleAchievements()[0]; // first_throw
  const plain = row(item);
  assert.equal(plain.title, '🥌 Первый снежок');
  const translated = row(item, pack.achievements);
  assert.equal(translated.title, '🥌 ' + pack.achievements.first_throw.title);
  assert.equal(translated.sub, pack.achievements.first_throw.desc);
  // Незнакомый id пакета не ломает строку — остаётся серверный текст.
  const unknown = row({ ...item, id: 'nope' }, pack.achievements);
  assert.equal(unknown.title, '🥌 Первый снежок');
});

test('achievementRow shows a checkmark for unlocked and progress for locked', () => {
  const app = createApp({
    document: fakeDocument(ALL_IDS), window: createFakeWindow(),
    fetch: async () => ({ ok: true, json: async () => ({}) }),
  });
  const row = app._internal.achievementRow;
  const done = row(sampleAchievements()[0]);
  assert.equal(done.unlocked, true);
  assert.equal(done.extra, '✓');
  assert.equal(done.title, '🥌 Первый снежок');
  assert.equal(done.tier, 'bronze');
  const locked = row(sampleAchievements()[2]);
  assert.equal(locked.unlocked, false);
  assert.equal(locked.extra, '12/250');
  assert.equal(locked.tier, 'gold');
  assert.equal(locked.sub, 'Соверши 250 бросков.');
});

test('start fetches achievements and renders the sheet with summary', async () => {
  const fetch = async (url) => {
    if (url.includes('/state')) return { ok: true, json: async () => activeState() };
    if (url.includes('/journal')) return { ok: true, json: async () => ({ events: [], names: {} }) };
    if (url.includes('/achievements')) {
      return { ok: true, json: async () => ({ ok: true, unlocked_count: 1, total: 3, achievements: sampleAchievements() }) };
    }
    return { ok: true, json: async () => ({ chat_id: null, entries: [] }) };
  };
  const { app, doc } = buildApp({ fetch });
  app.start(); // bind() вешает обработчики кнопок шторок
  await app.refreshAll(true);
  assert.equal(doc._nodes['achievement-rows'].children.length, 3);
  assert.equal(doc._nodes['achievements-summary'].textContent, 'Получено 1 из 3');
  assert.equal(doc._nodes['achievements-summary'].hidden, false);
  assert.equal(doc._nodes['achievements-empty'].hidden, true);
  assert.match(doc._nodes['achievement-rows'].children[0].className, /ach-done/);
  assert.match(doc._nodes['achievement-rows'].children[1].className, /ach-locked/);
  // Полоса рельса: кнопка достижений подписана и открывает свою шторку.
  assert.equal(doc._nodes['btn-achievements'].textContent, 'Достижения');
  doc._nodes['btn-achievements'].click();
  assert.equal(doc._nodes['card-achievements'].hidden, false);
  assert.equal(doc._nodes['card-journal'].hidden, true);
});

test('new achievements after an upgrade are toasted without a refetch', async () => {
  const fetch = async (url) => {
    if (url.endsWith('/upgrade')) {
      return { ok: true, json: async () => activeState({
        achievements_unlocked: ['first_upgrade'], energy: 0,
      }) };
    }
    if (url.includes('/state')) return { ok: true, json: async () => activeState() };
    if (url.includes('/journal')) return { ok: true, json: async () => ({ events: [], names: {} }) };
    if (url.includes('/achievements')) {
      return { ok: true, json: async () => ({ ok: true, unlocked_count: 1, total: 3, achievements: sampleAchievements() }) };
    }
    return { ok: true, json: async () => ({ chat_id: null, entries: [] }) };
  };
  const { app, doc } = buildApp({ fetch });
  await app.refreshAll(true);
  // В фейковом DOM тост стартует видимым (в HTML атрибут hidden не моделируется).
  doc._nodes.toast.hidden = true;
  await app.buyUpgrade('warehouse');
  assert.equal(doc._nodes.toast.hidden, false);
  assert.match(doc._nodes.toast.textContent, /Новое достижение/);
  assert.match(doc._nodes.toast.textContent, /Первый кирпич/);
  // Повторное состояние с тем же списком — без повторного тоста.
  doc._nodes.toast.hidden = true;
  await app.buyUpgrade('warehouse');
  assert.equal(doc._nodes.toast.hidden, true);
});
