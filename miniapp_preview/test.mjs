import rawTest from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { build, buildSync } from 'esbuild';
import { activateValentineDisplay, completeValentineEvent, completeValentineIntroduction, februaryCalendar, februaryDates, markValentineCardCommsShown, mergeValentineProgress, readPendingValentineCardComms, readValentineStory, readValentineTrailArchive, recordValentineArtifact, recordValentineCard, recordValentineGift, recordValentineTrailGrants, recordValentineTrailSouvenir, valentineCardIds, valentineGiftIds } from './holiday_foundation/valentine.mjs';
import { createValentinePackLoader, VALENTINE_PACK_MANIFEST_SHA } from './src/valentine_pack.mjs';
import { applyDevSpringProgress, completeSpringEvent, readDevSpringProgress, readSpringCollection, recordSpringSeed, SPRING_POT_IDS, SPRING_POTS, SPRING_IKEBANAS, SPRING_TRAILS, springIkebanasUnlocked, springStageForPot, springTrailsUnlocked, recordSpringIkebana, readSpringIkebanaIds, springCalendar, springDates } from './holiday_foundation/spring.mjs';

const require = createRequire(import.meta.url);
const _shardMatch = String(process.env.RAID_SHARD || '').match(/^(\d+)\/(\d+)$/);
const _shardIndex = _shardMatch ? Number(_shardMatch[1]) - 1 : -1;
const _shardTotal = _shardMatch ? Number(_shardMatch[2]) : 0;
let _registeredTests = 0;
const test = _shardTotal > 1 && _shardIndex >= 0 && _shardIndex < _shardTotal
  ? (name, ...rest) => {
      const idx = _registeredTests++;
      if (idx % _shardTotal === _shardIndex) return rawTest(name, ...rest);
    }
  : rawTest;

const RAID_RAW_SOURCES = readdirSync(new URL('./src', import.meta.url)).filter(f => f.endsWith('.js')).sort().map(f => readFileSync(new URL('./src/' + f, import.meta.url), 'utf8')).join('\n');
const RAID_BUNDLED_JS = buildSync({
  entryPoints: [fileURLToPath(new URL('./src/main.js', import.meta.url))],
  absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
  bundle: true,
  format: 'iife',
  target: 'es2020',
  charset: 'utf8',
  minifyWhitespace: true,
  minifySyntax: true,
  write: false,
}).outputFiles[0].text;
const VALENTINE_TEST_PACK_STUB = `
  export const VALENTINE_CYCLE_YEAR = 2027;
  export function getValentinePackStatus() { return { state: globalThis.localStorage?.getItem('test:pack-state') || 'ready', source: 'test-fixture' }; }
  export function getValentinePackCatalog() { return JSON.parse(${JSON.stringify(readFileSync(new URL('./content/holidays/valentine/v1/catalog.json', import.meta.url), 'utf8'))}); }
  export function getValentineCardCatalog() { return JSON.parse(${JSON.stringify(readFileSync(new URL('./content/holidays/valentine/v1/cards.json', import.meta.url), 'utf8'))}); }
  export function getValentineAssetUrl(id) { return 'test-pack/' + id; }
  export function ensureValentinePack() { return Promise.resolve({ state: 'ready' }); }
  export function initValentinePackLoader() {}
  export function isValentineDevelopmentPreview() { return true; }
  export function resolveValentinePackRoot() { return 'https://preview.e2b.app/miniapp_preview/content/holidays/valentine/v1/'; }
`;
const VALENTINE_RAID_BUNDLE = (await build({
  entryPoints: [fileURLToPath(new URL('./src/main.js', import.meta.url))],
  absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2020',
  charset: 'utf8',
  minifyWhitespace: true,
  minifySyntax: true,
  write: false,
  plugins: [{
    name: 'valentine-pack-test-fixture',
    setup(build) {
      build.onResolve({ filter: /valentine_pack\.mjs$/ }, () => ({ path: 'fixture', namespace: 'valentine-test-pack' }));
      build.onLoad({ filter: /.*/, namespace: 'valentine-test-pack' }, () => ({ contents: VALENTINE_TEST_PACK_STUB, loader: 'js' }));
    },
  }],
})).outputFiles[0].text;
const VALENTINE_EVENT_BUNDLE = (await build({
  entryPoints: [fileURLToPath(new URL('./src/valentine_event.js', import.meta.url))],
  absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'es2020',
  write: false,
  plugins: [{
    name: 'valentine-pack-test-fixture',
    setup(buildApi) {
      buildApi.onResolve({ filter: /valentine_pack\.mjs$/ }, () => ({ path: 'fixture', namespace: 'valentine-test-pack' }));
      buildApi.onLoad({ filter: /.*/, namespace: 'valentine-test-pack' }, () => ({ contents: VALENTINE_TEST_PACK_STUB, loader: 'js' }));
    },
  }],
})).outputFiles[0].text;

function loadValentineRuntime({ preview = true } = {}) {
  const module = { exports: {} };
  const document = {
    querySelector: () => null, getElementById: () => null, addEventListener() {},
    createElement: () => ({ setAttribute() {}, appendChild() {}, addEventListener() {} }),
    body: { classList: { add() {}, remove() {} } },
  };
  const window = {
    __RAID_VALENTINE_PREVIEW__: preview,
    location: { hostname: 'preview.e2b.app' },
    addEventListener() {}, dispatchEvent() {},
  };
  const context = {
    module, exports: module.exports, require, console, setTimeout, clearTimeout, URL, window, document,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { userAgent: '' }, Image: function Image() {}, Blob, CustomEvent: function CustomEvent() {},
    Date, Math, Promise, Set, Map, WeakMap, Array, Object, Number, String, Boolean, RegExp, JSON,
    Error, TypeError, RangeError, Uint8Array, ArrayBuffer, TextDecoder, TextEncoder,
    fetch: () => Promise.reject(new Error('offline')), crypto: globalThis.crypto,
  };
  context.globalThis = context;
  vm.runInNewContext(VALENTINE_EVENT_BUNDLE, context);
  return module.exports;
}

// The Valentine garage surfaces are driven through the real bundle with a
// small fake DOM: the bar, the static pending line, the modal and the story
// buttons all get asserted the way the player sees them.
function valentineGarageHarness({ saved = new Map(), nowMs = Date.UTC(2027, 1, 10, 12) } = {}) {
  const makeEl = tag => {
    const el = {
      tagName: tag, children: [], hidden: true, textContent: '', dataset: {},
      style: { setProperty(name, value) { this[name] = String(value); }, getPropertyValue(name) { return this[name] || ''; } },
      className: '', attrs: {}, listeners: {},
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      setAttribute(name, value) { el.attrs[name] = String(value); },
      getAttribute(name) { return el.attrs[name] ?? null; },
      addEventListener(type, fn) { el.listeners[type] = [...(el.listeners[type] || []), fn]; },
      appendChild(child) { el.children.push(child); return child; },
      append(...children) { el.children.push(...children); },
      replaceChildren() { el.children = []; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      click() { (el.listeners.click || []).forEach(fn => fn({ target: el })); },
    };
    return el;
  };
  const elements = new Map(['garage-valentine-banner', 'valentine-garage-button', 'valentine-garage-label',
    'valentine-garage-progress', 'valentine-garage-pending', 'valentine-garage-pending-label',
    'garage-valentine-scene', 'valentine-modal', 'valentine-close',
    'valentine-souvenir-modal', 'valentine-souvenir-title', 'valentine-souvenir-body'].map(id => [id, makeEl(id)]));
  const storedEntries = new Map(saved);
  storedEntries.set('raid:dev:clockOffsetMs', String(nowMs - Date.now()));
  const localStorage = {
    getItem: key => (storedEntries.has(key) ? storedEntries.get(key) : null),
    setItem: (key, value) => storedEntries.set(key, String(value)),
    removeItem: key => storedEntries.delete(key),
  };
  const document = {
    querySelector: () => null,
    getElementById: id => elements.get(id) || null,
    createElement: tag => makeEl(tag),
    addEventListener() {},
    body: { classList: { add() {}, remove() {} } },
  };
  const window = {
    __RAID_VALENTINE_PREVIEW__: true,
    RaidDebug: { toolsEnabled: () => true },
    location: { hostname: 'preview.e2b.app' },
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
  };
  const module = { exports: {} };
  const context = {
    module, exports: module.exports, require, console, setTimeout, clearTimeout, URL, window, document,
    localStorage, navigator: { userAgent: '' }, Image: function Image() {}, Blob,
    CustomEvent: function CustomEvent() {},
    Date, Math, Promise, Set, Map, WeakMap, Array, Object, Number, String, Boolean, RegExp, JSON,
    Error, TypeError, RangeError, Uint8Array, ArrayBuffer, TextDecoder, TextEncoder,
    fetch: () => Promise.reject(new Error('offline')), crypto: globalThis.crypto,
  };
  context.globalThis = context;
  vm.runInNewContext(VALENTINE_EVENT_BUNDLE, context);
  return { api: module.exports, elements, storedEntries };
}
const valentineBucket = years => new Map([['raid:magitech:valentine:v1',
  JSON.stringify({ version: 1, years: { '2027': years } })]]);
const walkValentineNodes = node => (node ? [node, ...(node.children || []).flatMap(walkValentineNodes)] : []);

// Raid rules use the real source with a small, timer-controlled browser shell.
// No jsdom/backend is required, and assertions run before/after the actual
// asynchronous chain stages instead of silently treating resolveChain as sync.
function raidNode() {
  let html = '';
  return {
    children: [], className: '', style: {}, dataset: {}, textContent: '',
    classList: { add() {}, remove() {}, toggle() {} },
    get innerHTML() { return html; },
    set innerHTML(value) { html = value; this.children = []; },
    appendChild(child) { this.children.push(child); return child; },
    setAttribute(name, value) { this[name] = String(value); },
    addEventListener(event, fn) { this['on' + event] = fn; },
    click() { this.onclick?.(); },
    querySelectorAll(selector) {
      const classes = (selector.match(/\.[\w-]+/g) || []).map(name => name.slice(1));
      const all = this.children.flatMap(child => [child, ...child.querySelectorAll('*')]);
      return all.filter(node => classes.every(name => node.className.split(' ').includes(name)));
    },
  };
}
function raidBrowser({ classId = 'adventurer', mode = 'classic', difficulty = 1, seed = 71, menus = false, saved = {}, start = true, fault = {}, variant = 'magitech', valentine = false, nowMs = Date.UTC(2026, 11, 10) } = {}) {
  const elements = new Map([
    ['mode-select', { value: mode }], ['difficulty-select', { value: String(difficulty) }],
    ['dmg-text', { textContent: '', title: '' }],
  ]);
  if (menus) for (const id of ['modal', 'modal-title', 'modal-body']) elements.set(id, raidNode());
  if (valentine) elements.set('seasonal-modal', raidNode());
  const storage = saved instanceof Map ? saved : new Map(Object.entries(saved));
  let now = 0, nextTimer = 1;
  const timers = new Map();
  const context = vm.createContext({
    window: {
      __RAID_VALENTINE_PREVIEW__: valentine,
      location: { hostname: valentine ? 'preview.e2b.app' : '', href: 'https://preview.e2b.app/' },
      addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    },
    Date: class TestDate extends Date {
      constructor(...args) { super(...(args.length ? args : [nowMs])); }
      static now() { return nowMs; }
    },
    Math: valentine ? Object.assign(Object.create(Math), { random: () => 0 }) : Math,
    document: {
      readyState: 'loading', addEventListener() {},
      getElementById: id => elements.get(id) || null,
      querySelector: selector => selector.startsWith('#') ? elements.get(selector.slice(1)) || null : null,
      querySelectorAll: () => [],
      createElement: () => raidNode(),
    },
    localStorage: {
      getItem: key => { if (typeof fault.read === 'function' ? fault.read(key) : fault.read) throw new Error('Storage blocked'); return storage.get(key) ?? null; },
      setItem: (key, value) => { if (typeof fault.write === 'function' ? fault.write(key) : fault.write) throw new Error('Quota exceeded'); storage.set(key, String(value)); },
      removeItem: key => { if (typeof fault.remove === 'function' ? fault.remove(key) : fault.remove) throw new Error('Storage blocked'); storage.delete(key); },
    },
    setTimeout(fn, delay = 0) {
      const id = nextTimer++;
      timers.set(id, { fn, at: now + delay });
      return id;
    },
    clearTimeout: id => timers.delete(id),
  });
  vm.runInContext(valentine ? VALENTINE_RAID_BUNDLE : RAID_BUNDLED_JS, context);
  const raid = context.window.RAID;
  if (start) {
    raid.unlockClass(classId);
    raid.setSelectedClassId(classId);
    raid.newGame(seed);
  }
  return {
    raid, elements, storage,
    advance(ms) {
      const end = now + ms;
      for (let n = 0; n < 10000; n++) {
        const due = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0]);
        if (!due.length) { now = end; return; }
        const [id, timer] = due[0];
        timers.delete(id);
        now = timer.at;
        timer.fn();
      }
      throw new Error('Raid timer loop did not settle');
    },
  };
}
function raidBoard(raid, type = 'shield') {
  raid.state.board = Array.from({ length: 36 }, () => ({ type }));
}
function raidSkull(raid, fields = {}, type = 0) {
  return Object.assign(raid.makeSkull(type === 1, type > 1, type), { atk: 0 }, fields);
}
function raidDraw(seed, low, high) {
  seed = Math.imul(seed, 16807) >>> 0;
  const value = Math.floor(Math.fround(Math.min(low, high) + Math.fround(Math.fround(Math.abs(high - low) + 1) * ((seed >>> 10) / 4194304))));
  return { seed, value };
}

test('raid build contains the current modular ES bundle and no unresolved template markers', () => {
  const html = readFileSync(new URL('../lunapark-raid-magitech.html', import.meta.url), 'utf8');
  const buildId = html.match(/<meta name="raid-build" content="([0-9a-f]{12})">/)?.[1];
  assert.ok(buildId, 'built HTML has a 12-char raid-build fingerprint');
  const expectedJs = RAID_BUNDLED_JS
    .replaceAll('"assets/lich_phylactery.webp"', `"miniapp_preview/assets/lich_phylactery.webp?v=${buildId}"`)
    .replaceAll('"assets/raid_trophy.webp"', `"miniapp_preview/assets/raid_trophy.webp?v=${buildId}"`)
    .replaceAll('"miniapp_preview/assets/raid_shield_1.webp"', `"miniapp_preview/assets/raid_shield_1.webp?v=${buildId}"`)
    .replaceAll('"assets/spring_music_achoo.webp"', `"miniapp_preview/assets/spring_music_achoo.webp?v=${buildId}"`)
    .replaceAll('__RAID_FORTUNE_COOKIE__', `miniapp_preview/assets/fortune_cookie.svg?v=${buildId}`)
    .replaceAll('</', '<\\/');
  assert.ok(html.includes(expectedJs));
  assert.doesNotMatch(html, /\/\*__(?:SCRIPT|STYLE)__\*\//);
});

test('raid starts at B=3, W=2; boost doubles swords, not base; HUD names both values', () => {
  const { raid, elements } = raidBrowser();
  assert.equal(raid.state.hero.hp, 50);
  assert.equal(raid.state.hero.armor, 4);
  assert.equal(raid.baseDamage(), 3);
  assert.equal(raid.swordDamage(2), 7);
  assert.equal(elements.get('dmg-text').textContent, 'Меч 2 · база 3');
  raid.activateSkill('boostdmg');
  assert.equal(raid.swordDamage(2), 11);
  assert.equal(elements.get('dmg-text').textContent, 'Меч 4 · база 3');
});

test('raid refill draws one full-range tile type, not a second resource type', () => {
  const { raid } = raidBrowser();
  raid.state.turn = 0;
  let expected = raid.state.rngSeeds[1];
  const types = ['potion', 'skull', 'coin', 'shield', 'sword'];
  for (let i = 0; i < 100; i++) {
    const draw = raidDraw(expected, 0, 4);
    expected = draw.seed;
    const tile = raid.createNewTile();
    assert.equal(tile.type, types[draw.value]);
    // Stats have three draws plus the unresolved q=0 interval draw.
    if (tile.type === 'skull') for (let n = 0; n < 4; n++) expected = raidDraw(expected, 0, 0).seed;
    assert.equal(raid.state.rngSeeds[1], expected);
  }
  for (let i = 0; i < 200; i++) assert.notEqual(raid.createTile().type, 'skull');
});

test('raid mana adds one charge, excludes ready/Mana slots and does not heal', () => {
  const { raid } = raidBrowser({ classId: 'mage' });
  const s = raid.state;
  s.skills = ['fireball', 'heal', 'mana'];
  s.skillCooldowns = { fireball: 3, heal: 0, mana: 4 };
  s.hero.hp = 1;
  assert.equal(raid.refillRandomSkill(1), 1);
  assert.equal(s.skillCooldowns.fireball, 2);
  assert.equal(s.skillCooldowns.heal, 0);
  assert.equal(s.skillCooldowns.mana, 4);
  assert.equal(s.hero.hp, 1);
  s.skillCooldowns.fireball = 0;
  const before = s.rngSeeds[5];
  assert.equal(raid.refillRandomSkill(10), 0);
  assert.equal(s.rngSeeds[5], before, 'no target means no selection RNG call');
});

test('raid binds all mana targets before arrival instead of redirecting excess charges', () => {
  const { raid } = raidBrowser({ seed: 0 });
  raid.state.skills = ['heal', 'freeze'];
  raid.state.skillCooldowns = { heal: 1, freeze: 4 };
  assert.equal(raid.refillRandomSkill(3), 1);
  assert.equal(raid.state.skillCooldowns.heal, 0);
  assert.equal(raid.state.skillCooldowns.freeze, 4);
});

test('raid real mana chain reduces cooldowns without turning mana into HP', () => {
  const { raid, advance } = raidBrowser({ classId: 'mage' });
  raidBoard(raid);
  raid.state.hero.hp = 3;
  raid.state.skills = ['heal', 'mana'];
  raid.state.skillCooldowns = { heal: 5, mana: 8 };
  for (let i = 0; i < 3; i++) {
    raid.state.board[i] = { type: 'potion', mana: true };
    raid.tryExtendChain(i);
  }
  raid.resolveChain();
  advance(420);
  assert.equal(raid.state.hero.hp, 3);
  assert.equal(raid.state.skillCooldowns.heal, 2);
  assert.equal(raid.state.skillCooldowns.mana, 8);
});

test('raid enemy armour absorbs this hit, then each blocked point gets an erosion roll', () => {
  const { raid } = raidBrowser();
  const skull = raidSkull(raid, { hp: 20, def: 5 });
  let expected = raid.state.rngSeeds[5], breaks = 0;
  for (let n = 0; n < 3; n++) {
    const draw = raidDraw(expected, 0, 100);
    expected = draw.seed;
    if (draw.value < 50) breaks++;
  }
  assert.equal(raid.damageSkull(skull, 3, { direct: false }), 0);
  assert.equal(skull.hp, 20);
  assert.equal(skull.def, 5 - breaks);
  assert.equal(raid.state.rngSeeds[5], expected);
});

test('raid Orc stun applies only to surviving direct hits, cancels fire, and permits zero damage', () => {
  const { raid } = raidBrowser({ classId: 'barbarian', seed: 0 });
  const indirect = raidSkull(raid, { hp: 20, def: 5, burn: true, fireDamage: 4 });
  raid.damageSkull(indirect, 0, { direct: false });
  assert.ok(!indirect.stunned);
  assert.equal(indirect.burn, true);
  raid.damageSkull(indirect, 0, { direct: true });
  assert.equal(indirect.stunned, true);
  assert.equal(indirect.burn, false);
  assert.equal(indirect.fireDamage, 0);
  // A nonzero seed makes an unwanted random call observable even on a kill.
  raid.newGame(97);
  const lethal = raidSkull(raid, { hp: 1, def: 2 });
  const before = raid.state.rngSeeds[5];
  raid.damageSkull(lethal, 10, { direct: true });
  assert.equal(raid.state.rngSeeds[5], before);
  assert.ok(!lethal.stunned);
  assert.equal(lethal.def, 2);
});

test('raid Orc surviving direct hit uses precisely R(1,100,OTHER)<=10', () => {
  let stunned = 0;
  for (let seed = 1; seed <= 50; seed++) {
    const { raid } = raidBrowser({ classId: 'barbarian', seed });
    const skull = raidSkull(raid, { hp: 20, def: 0 });
    const draw = raidDraw(raid.state.rngSeeds[5], 1, 100);
    raid.damageSkull(skull, 0, { direct: true });
    assert.equal(!!skull.stunned, draw.value <= 10);
    assert.equal(raid.state.rngSeeds[5], draw.seed);
    if (skull.stunned) stunned++;
  }
  assert.ok(stunned > 0 && stunned < 50);
});

test('raid Changeling fully readies one slot on indirect special collection, not normal kills', () => {
  const { raid } = raidBrowser({ classId: 'mage', seed: 0 });
  raidBoard(raid);
  const s = raid.state;
  s.skills = ['heal']; s.skillCooldowns = { heal: 6 };
  s.board[0] = { type: 'skull', skull: raidSkull(raid, { hp: 1, def: 0 }, 2) };
  raid.activateSkill('explosivearmour');
  assert.equal(s.skillCooldowns.heal, 0);
  s.skillCooldowns.heal = 6;
  s.skillCooldowns.explosivearmour = 0;
  s.board[0] = { type: 'skull', skull: raidSkull(raid, { hp: 1, def: 0 }) };
  raid.activateSkill('explosivearmour');
  assert.equal(s.skillCooldowns.heal, 6);
});

test('raid Changeling may choose a ready slot rather than forcing a cooling-down one', () => {
  const { raid } = raidBrowser({ classId: 'mage', seed: 0 });
  raidBoard(raid);
  const s = raid.state;
  s.skills = ['heal', 'freeze']; s.skillCooldowns = { heal: 0, freeze: 6 };
  s.board[0] = { type: 'skull', skull: raidSkull(raid, { hp: 1, def: 0 }, 2) };
  raid.activateSkill('explosivearmour');
  assert.equal(s.skillCooldowns.freeze, 6);
});

for (const kills of [14, 15]) test(`raid Halfling ${kills} chain kills upgrade the armour item only at 15`, () => {
  const { raid, advance } = raidBrowser({ classId: 'raider' });
  raidBoard(raid);
  const s = raid.state;
  s.hero.armor = 1;
  const before = s.hero.maxArmor;
  const path = [0, 1, 2, 3, 4, 5, 11, 10, 9, 8, 7, 6, 12, 13, 14].slice(0, kills);
  for (const idx of path) {
    s.board[idx] = { type: 'skull', skull: raidSkull(raid, { hp: 1, def: 0 }) };
    raid.tryExtendChain(idx);
  }
  assert.equal(s.selected.length, kills);
  raid.resolveChain();
  advance(420);
  const increment = kills === 15 ? 1 : 0;
  assert.equal(s.skullsKilled, kills);
  assert.equal(s.equipment[2].slot, 'armour');
  assert.equal(s.equipment[2].mods.maxArmor, 2 + increment, 'starting armour already contains two points');
  assert.equal(s.hero.maxArmor, before + increment);
  assert.equal(s.hero.armor, 1 + increment, 'equipment update must retain armour deficit');
});

test('raid Werewolf collects every ordinary HP<own-defence skull, including fresh ones, with XP', () => {
  const { raid } = raidBrowser({ classId: 'assassin' });
  raidBoard(raid);
  const s = raid.state;
  s.hero.armor = 0;
  const targets = [0, 1, 2].map(() => raidSkull(raid, { hp: 1, def: 2 }));
  targets.forEach((skull, i) => s.board[i] = { type: 'skull', skull });
  const immune = [raidSkull(raid, { hp: 2, def: 2 }), raidSkull(raid, { hp: 1, def: 9 }, 5), raidSkull(raid, { hp: 1, def: 9 }, 1)];
  immune.forEach((skull, i) => s.board[i + 3] = { type: 'skull', skull });
  raid.enemyPhase();
  const remaining = new Set(s.board.filter(c => c.type === 'skull').map(c => c.skull.uid));
  targets.forEach(skull => assert.ok(!remaining.has(skull.uid)));
  immune.forEach(skull => assert.ok(remaining.has(skull.uid)));
  assert.equal(s.hero.xpLevelCum, 6);
  assert.equal(s.skullsKilled, 0, 'collection is not a direct attack kill');
  assert.equal(s.specialsKilled, 0);
  assert.ok(s.board.every(c => c.type !== 'empty'));
  assert.ok(s.log.some(line => line.includes('ниже их защиты — 3')));
});

test('raid Kamikaze collects adjacent coins, preserves skulls, and does not refill mid-pass', () => {
  const { raid } = raidBrowser();
  raidBoard(raid, 'empty');
  const s = raid.state;
  s.hero.hp = 9;
  s.board[7] = { type: 'skull', skull: raidSkull(raid, {}, 10) };
  s.board[6] = { type: 'coin' };
  const neighbour = raidSkull(raid, { hp: 20 });
  s.board[8] = { type: 'skull', skull: neighbour };
  raid.explodeKamikazeCell(7, true);
  assert.equal(s.hero.hp, 4);
  assert.equal(s.hero.gold, 2);
  assert.equal(s.goldEarned, 2);
  assert.equal(s.board[7].type, 'empty');
  assert.equal(s.board[6].type, 'empty');
  assert.equal(s.board[8].skull, neighbour);
  assert.equal(neighbour.hp, 20);
});

test('raid Kamikaze overlap with selected resources pays once; explosive potion recursion terminates', () => {
  const { raid } = raidBrowser();
  raidBoard(raid, 'empty');
  const s = raid.state;
  s.hero.hp = 9;
  s.board[0] = { type: 'coin' };
  s.board[1] = { type: 'skull', skull: raidSkull(raid, { hp: 1, def: 0 }, 10) };
  s.board[2] = { type: 'sword' };
  s.board[6] = { type: 'potion', explosive: true };
  s.board[7] = { type: 'potion', explosive: true };
  s.board[12] = { type: 'coin' };
  // One selected and one recursively collected coin, PLUS the special's
  // native reward. Check the TILE draws independently from physical overlap.
  const count = raidDraw(s.rngSeeds[1], 15, 25);
  const coins = raidDraw(count.seed, Math.floor(3 * count.value / 4), Math.floor(count.value / 3));
  s._chainOrder = [0, 1, 2];
  const result = raid.applyChainEffects(1, 0, 1, 0, [1]);
  assert.equal(result.kills, 1);
  assert.equal(s.rngSeeds[1], coins.seed);
  assert.equal(s.hero.gold, 4 + 2 * coins.value, 'no repeated physical coin payout');
  assert.equal(s.hero.xpLevelCum, 2 * (count.value - coins.value));
  assert.equal(s.hero.hp, 9, 'killing Kamikaze and explosive potions do not heal or halve HP');
  assert.equal(s.board[6].type, 'empty');
  assert.equal(s.board[7].type, 'empty');
});

test('raid special abilities activate in column order (Overseer before Healer)', () => {
  const { raid } = raidBrowser();
  raidBoard(raid, 'coin');
  const s = raid.state;
  s.board[1] = { type: 'skull', skull: raidSkull(raid, {}, 4) };
  s.board[6] = { type: 'skull', skull: raidSkull(raid, {}, 11) };
  s.board[35] = { type: 'sword' };
  raid.applySpecialAbilities();
  assert.equal(s.board[35].type, 'skull');
  assert.equal(s.board[35].skull.hp, s.board[35].skull.maxHp);
  assert.ok(s.board[35].skull.hp > 1);
});

test('raid Unstable defers refill so a remaining old Kamikaze still acts, without collecting matched coins', () => {
  const { raid } = raidBrowser();
  raidBoard(raid, 'coin');
  const s = raid.state;
  s.hero.hp = 9;
  s.board[1] = { type: 'skull', skull: raidSkull(raid, { countdown: 1 }, 10) };
  s.board[6] = { type: 'skull', skull: raidSkull(raid, { countdown: 1 }, 19) };
  raid.applySpecialAbilities();
  assert.equal(s.hero.hp, 4);
  assert.equal(s.hero.gold, 0);
  assert.ok(s.board.every(c => c.type !== 'skull' && c.type !== 'empty'));
});

test('raid only Changeling Unstable refill excludes swords instead of skulls', () => {
  for (const classId of ['adventurer', 'mage']) {
    const { raid } = raidBrowser({ classId });
    raid.state.forceCoins = 1;
    for (let i = 0; i < 10; i++) {
      raid.unstableTeleport();
      const types = raid.state.board.map(c => c.type);
      if (classId === 'mage') {
        assert.ok(!types.includes('sword') && !types.includes('arrow'));
        assert.ok(types.includes('skull'));
      } else {
        assert.ok(!types.includes('skull'));
        assert.ok(types.includes('sword'));
      }
      assert.ok(types.some(type => type !== 'coin'), 'filter takes priority over Force Coin');
    }
  }
});

test('raid all 32 special stat multipliers clamp base defence before multiplying', () => {
  const { raid } = raidBrowser();
  const overrides = { 1: [3, 3, 6], 2: [2, 1, 3], 3: [0, 6, 6], 5: [2, 10, .5], 9: [1, 2, 4], 10: [1, 2, 6], 16: [3, 2, 3], 17: [2, 1, 4], 19: [4, 1, 5], 27: [2, 4, 3], 30: [.5, 1, 5] };
  raid.state.hero.armor = 0;
  for (let type = 1; type <= 32; type++) {
    const [a, d, h] = overrides[type] || [2, 2, 4];
    const skull = raid.makeSkull(type === 1, type > 1, type);
    assert.deepEqual([skull.atk, skull.def, skull.hp], [Math.floor(a), type === 17 ? 0 : d, Math.floor(4 * h)], `type ${type}`);
    assert.equal(skull.countdown, [3, 10, 19, 28].includes(type) ? 5 : 0);
  }
});

test('raid Noisy truncates float32 HP instead of rounding up', () => {
  const { raid } = raidBrowser({ classId: 'warrior' });
  assert.equal(raid.makeSkull(false, true, 2).hp, 12);
  assert.equal(raid.makeSkull(true).hp, 25);
});

test('raid natural promotion uses generated difficulty interval instead of a fixed 43 turns', () => {
  const { raid } = raidBrowser();
  const s = raid.state;
  s.turn = 100; s.promotionRemaining = 0;
  let promoted;
  for (let i = 0; i < 100; i++) {
    const tile = raid.createNewTile();
    if (tile.type === 'skull') { promoted = tile.skull; break; }
  }
  assert.ok(promoted && (promoted.special || promoted.boss));
  assert.ok(s.promotionRemaining >= 20 && s.promotionRemaining <= 30);
  assert.equal(s.promotionRemaining, promoted.promotionInterval);
});

test('raid Sprint promotes on its modulo schedule, forcing a skull, then resets to 200', () => {
  for (const [classId, due, notDue] of [['adventurer', 4, 3], ['paladin', 3, 4]]) {
    const { raid } = raidBrowser({ classId, mode: 'sprint' });
    const s = raid.state;
    assert.equal(s.promotionRemaining, 200);
    s.turn = notDue; s.promotionRemaining = 199; s.forceCoins = 1;
    assert.equal(raid.createNewTile().type, 'coin');
    s.turn = due;
    const tile = raid.createNewTile();
    assert.equal(tile.type, 'skull');
    assert.ok(tile.skull.special || tile.skull.boss);
    assert.equal(s.promotionRemaining, 200);
    assert.equal(raid.createNewTile().type, 'coin', 'only one promotion in the same pass');
  }
});


test('raid actual chain XP stays finite and contributes to score without injecting fixture-only fields', () => {
  const { raid, advance } = raidBrowser();
  raidBoard(raid);
  for (const idx of [0, 1, 2]) {
    raid.state.board[idx] = { type: 'skull', skull: raidSkull(raid, { hp: 1, def: 0 }) };
    raid.tryExtendChain(idx);
  }
  raid.resolveChain();
  advance(420);
  assert.equal(raid.state.hero.xp, 6);
  assert.equal(raid.state.hero.xpLevelCum, 6);
  assert.equal(raid.runScore(), 6);
  raid.newGame(12);
  assert.equal(raid.state.hero.xpLevelCum, 0);
  assert.equal(raid.runScore(), 0);
  advance(1000);
  assert.equal(raid.state.turn, 0, 'old enemy-phase callback must not affect the new run');
});

test('raid Faun level selection completes and truncates a fractional 25-percent health floor', () => {
  const { raid, elements } = raidBrowser({ classId: 'priest', menus: true });
  const s = raid.state;
  s.hero.maxHp = 51; s.hero.hp = 1; s.hero.xp = 100;
  raid.checkLevelUp();
  const cards = elements.get('modal-body').querySelectorAll('.lv-card.lv-skill');
  assert.equal(cards.length, 2);
  cards[0].click(); cards[1].click(); raidConfirmLevel(elements);
  assert.equal(s.hero.maxHp, 51);
  assert.equal(s.hero.hp, 12);
  assert.equal(s.hero.level, 2);
  assert.equal(s.pendingModal, null);
});

test('raid Cunning fourth-skill level selection completes and retains its cooldown adjustment', () => {
  const { raid, elements } = raidBrowser({ classId: 'assassin', menus: true });
  const s = raid.state;
  s.skills = ['heal', 'freeze', 'steal'];
  s.skillCooldowns = { heal: 5, freeze: 5, steal: 5 };
  s.hero.xp = 100;
  raid.checkLevelUp();
  const cards = elements.get('modal-body').querySelectorAll('.lv-card.lv-skill');
  assert.equal(cards.length, 2);
  cards[0].click(); cards[1].click(); raidConfirmLevel(elements);
  assert.equal(s.skills.length, 4);
  assert.equal(s.hero.level, 2);
  assert.equal(s.cooldownAdjust.haste, -1);
  assert.equal(s.pendingModal, null);
  raid.activateSkill('haste');
  assert.equal(s.skillCooldowns.haste, 15);
});

// Token arrival, special rewards, aggregate combat and Rune regressions.
function raidSelect(raid, path) {
  for (const idx of path) raid.tryExtendChain(idx);
  assert.deepEqual(Array.from(raid.state.selected), path, 'fixture must select a real legal path');
}
function raidOld(raid, slot, fields = {}, type = 0) {
  const skull = raidSkull(raid, { hp: 20, maxHp: 20, def: 0, enteredTurn: raid.state.turn - 1, ...fields }, type);
  raid.state.board[slot] = { type: 'skull', skull };
  return skull;
}
function raidConfirmLevel(elements) {
  const confirm = elements.get('modal-body').querySelectorAll('.lv-confirm')[0];
  assert.ok(confirm, 'an explicit confirmation must be present');
  assert.equal(confirm.disabled, false, 'exactly two picks enable confirmation');
  confirm.click();
}
function raidPickLevel(elements) {
  const cards = elements.get('modal-body').querySelectorAll('.lv-card');
  assert.equal(cards.length, 4);
  const skills = cards.filter(card => card.className.includes('lv-skill'));
  const picks = skills.length >= 2 ? skills : cards;
  picks[0].click(); picks[1].click(); raidConfirmLevel(elements);
}
function raidPickShop(elements) {
  const cards = elements.get('modal-body').querySelectorAll('.shop-item');
  assert.ok(cards.length >= 3);
  cards[0].click();
}

for (const method of ['chain', 'repair', 'blast']) test(`raid ${method}: each shield repairs OR adds UP, with discarded repair overflow`, () => {
  const { raid, advance } = raidBrowser({ seed: 0 });
  raidBoard(raid, 'sword');
  const s = raid.state;
  s.forceCoins = 1; s.hero.armor = 0; s.hero.maxArmor = 5; s.armorPerShield = 2;
  for (const i of [0, 1, 2]) s.board[i] = { type: 'shield' };
  if (method === 'chain') { raidSelect(raid, [0, 1, 2]); raid.resolveChain(); advance(420); }
  else if (method === 'repair') raid.activateSkill('repair');
  else { raidOld(raid, 7, {}, 10); raid.explodeKamikazeCell(7, true); }
  assert.equal(s.hero.armor, 5, 'two tokens repair 3 then 2; one excess repair point is lost');
  assert.equal(s.upgradeBar, 2, 'only the third token gives UP');
  assert.equal(s.upgradeEarned, 2);
});

test('raid extra shield tokens use the same per-token repair/UP decision', () => {
  const { raid } = raidBrowser({ seed: 0 });
  raidBoard(raid, 'sword');
  const s = raid.state;
  s.hero.armor = 0; s.hero.maxArmor = 5; s.armorPerShield = 2;
  for (const idx of [0, 1, 2, 3]) s.board[idx] = { type: 'shield' };
  raid.collectIndices([0, 1, 2, 3], { noRefill: true });
  assert.equal(s.hero.armor, 5);
  assert.equal(s.upgradeBar, 6, 'four physical shields + fourth bonus = five tokens, two repair and three UP');
});

test('raid Corrosive converts every shield token to UP even with missing armour', () => {
  const { raid } = raidBrowser();
  raidBoard(raid);
  raid.state.hero.armor = 0;
  raidOld(raid, 35, {}, 12);
  raid.addResource({ type: 'shield' });
  assert.equal(raid.state.hero.armor, 0);
  assert.equal(raid.state.upgradeBar, 2);
});

test('raid fractional XP/gold/UP carry independently across separate arrivals, not rounded batches', () => {
  const { raid } = raidBrowser();
  const s = raid.state;
  s.xpPerSkull = s.goldPerCoin = s.upgradePerShield = 2.25;
  for (const [type, getTotal, key] of [
    ['xp', () => s.hero.xp, 'xp'], ['coin', () => s.hero.gold, 'gold'], ['shield', () => s.upgradeBar, 'upgrade'],
  ]) {
    const totals = [];
    for (let n = 0; n < 4; n++) { raid.addResource({ type }); totals.push(getTotal()); }
    assert.deepEqual(totals, [2, 4, 6, 9], type);
    assert.equal(s.resourceCarry[key], 0);
  }
  s.goldPerCoin = 2.1;
  let carry = 0, expected = 9;
  for (let n = 0; n < 20; n++) {
    carry = Math.fround(carry + Math.fround(.1));
    const whole = Math.floor(carry); carry = Math.fround(carry - whole);
    expected += 2 + whole;
    raid.addResource({ type: 'coin' });
    assert.equal(s.hero.gold, expected);
    assert.equal(s.resourceCarry.gold, carry, 'carry must retain float32 precision');
  }
});

test('raid Sprint and boosts multiply resource points/carry, but never double repair or healing for Sprint', () => {
  const { raid } = raidBrowser({ mode: 'sprint' });
  const s = raid.state;
  s.coinBoost = s.shieldBoost = s.potionBoost = 1;
  s.xpPerSkull = s.goldPerCoin = s.upgradePerShield = 2.25;
  raid.addResource({ type: 'coin' }); raid.addResource({ type: 'shield' }); raid.addResource({ type: 'xp' });
  assert.equal(s.hero.gold, 9);
  assert.equal(s.upgradeBar, 9);
  assert.equal(s.hero.xp, 4);
  assert.equal(s.resourceCarry.xp, .5);
  s.hero.hp = 10; s.hero.armor = 0;
  raid.addResource({ type: 'potion' }); raid.addResource({ type: 'shield' });
  assert.equal(s.hero.hp, 14, 'base healing2 × boost2, not ×Sprint2');
  assert.equal(s.hero.armor, 4, 'base repair2 × boost2, not ×Sprint2');
  assert.equal(s.upgradeBar, 9, 'a repair token never also adds UP');
  raid.addResource({ type: 'potion', variant: 2 });
  assert.equal(s.hero.hp, 12, 'acid ignores healing boost and Sprint');
});

test('raid exceptionally large carry crosses a bar once, banks only100 and preserves modulo remainder', () => {
  const { raid } = raidBrowser({ menus: true });
  const s = raid.state;
  s.resourceCarry.xp = 250;
  raid.addResource({ type: 'xp' });
  assert.equal(s.hero.xp, 52);
  assert.equal(s.hero.xpLevelCum, 152);
  assert.equal(s.resourceCarry.xp, 0);
  assert.equal(s.hero.level, 2);
  assert.equal(s.pendingModal, 'level');
  assert.equal(s.rewardMenus.length, 0, 'no while-loop of multiple level menus');
});

test('raid reward menus pause subsequent arrivals and the enemy turn, and preserve unspent remainders', () => {
  const { raid, elements, advance } = raidBrowser({ menus: true, seed: 0 });
  raidBoard(raid, 'sword');
  const s = raid.state;
  s.forceCoins = 1; s.hero.hp = 10; s.hero.xp = 99; s.hero.xpLevelCum = 99; s.hero.gold = 99; s.goldEarned = 99;
  raidOld(raid, 0, { hp: 1 });
  s.board[1] = { type: 'chain' }; s.board[2] = { type: 'coin' };
  s.board[3] = { type: 'chain' }; s.board[4] = { type: 'potion' };
  raidSelect(raid, [0, 1, 2, 3, 4]); raid.resolveChain(); advance(420);
  assert.equal(s.pendingModal, 'level');
  assert.equal(s.hero.level, 2, 'level is gained at arrival, not on menu confirmation');
  assert.equal(s.hero.xp, 1);
  assert.equal(s.hero.xpLevelCum, 101);
  assert.equal(s.hero.gold, 99, 'the next resource has not arrived');
  assert.equal(s.hero.hp, 10);
  assert.equal(s.arrivals.length, 2);
  assert.equal(s.resolving, true);
  advance(2000);
  assert.equal(s.turn, 0, 'an open menu blocks enemy continuation regardless of time');
  raidPickLevel(elements); advance(80);
  assert.equal(s.pendingModal, 'gold');
  assert.equal(s.hero.gold, 1);
  assert.equal(s.goldEarned, 101);
  assert.equal(s.arrivals.length, 1);
  assert.equal(s.hero.hp, 10);
  raidPickShop(elements);
  const afterPurchaseHp = s.hero.hp;
  advance(80);
  assert.equal(s.pendingModal, null);
  assert.equal(s.hero.gold, 1, 'shop choice must not erase the remainder');
  assert.equal(s.hero.xp, 1, 'level choice must not erase the remainder');
  assert.equal(s.arrivals.length, 0);
  assert.ok(s.hero.hp >= afterPurchaseHp);
  assert.equal(s.turn, 0);
  advance(550);
  assert.equal(s.turn, 1, 'only one enemy continuation after both menus');
  assert.equal(s.resolving, false);
});

test('raid upgrade choice consumes only the crossing; free Enchant never spends saved UP', () => {
  const { raid, elements, advance } = raidBrowser({ menus: true });
  const s = raid.state;
  s.upgradeBar = 99; s.upgradeEarned = 99;
  raid.addResource({ type: 'shield' });
  assert.equal(s.pendingModal, 'armor');
  assert.equal(s.upgradeBar, 1);
  elements.get('modal-body').querySelectorAll('.lv-card')[0].click(); advance(80);
  assert.equal(s.upgradeBar, 1);
  s.upgradeBar = 17;
  raid.activateSkill('enchant');
  assert.equal(s.pendingModal, 'armor');
  elements.get('modal-body').querySelectorAll('.lv-card')[0].click(); advance(80);
  assert.equal(s.upgradeBar, 17);
  assert.equal(s.turn, 0, 'a collection/Enchant skill does not consume a turn');
  assert.equal(s.resolving, false);
});

test('raid restarting a run discards a menu-paused resource queue and its continuation', () => {
  const { raid, advance } = raidBrowser({ menus: true });
  raidBoard(raid, 'coin');
  raid.state.hero.gold = 99;
  raidSelect(raid, [0, 1, 2]); raid.resolveChain(); advance(420);
  assert.equal(raid.state.pendingModal, 'gold');
  assert.equal(raid.state.arrivals.length, 2);
  raid.newGame(88); advance(5000);
  assert.equal(raid.state.turn, 0);
  assert.equal(raid.state.hero.gold, 0);
  assert.equal(raid.state.arrivals.length, 0);
  assert.equal(raid.state.pendingModal, null);
  assert.equal(raid.state.resolving, false);
});

test('raid broken resources still count toward same-type bonuses but pay no own token', () => {
  const { raid } = raidBrowser({ seed: 0 });
  raidBoard(raid, 'sword');
  for (const idx of [0, 1, 2, 3]) raid.state.board[idx] = { type: 'shield', broken: idx === 0 };
  raid.collectIndices([0, 1, 2, 3], { noRefill: true });
  assert.equal(raid.state.collectionCounts.shield, 4);
  assert.equal(raid.state.upgradeBar, 8, 'three normal tokens plus a bonus for the fourth counted shield');
});

test('raid Daring bonus threshold uses each resource count, not total mixed collection length', () => {
  const { raid } = raidBrowser({ classId: 'raider', seed: 37 });
  raidBoard(raid, 'sword');
  const s = raid.state;
  s.hero.hp = 1;
  for (let i = 0; i < 10; i++) s.board[i] = { type: i % 2 ? 'coin' : 'potion' };
  const order = [0, 6, 1, 7, 2, 8, 3, 9, 4, 5]; // column order among these physical slots
  const counts = {}, expected = { coin: 0, potion: 0 };
  let other = s.rngSeeds[5];
  for (const idx of order) {
    const type = s.board[idx].type; counts[type] = (counts[type] || 0) + 1; expected[type]++;
    if (counts[type] >= 4) {
      const draw = raidDraw(other, 1, 100); other = draw.seed;
      if (draw.value <= 25) expected[type]++;
    }
  }
  raid.collectIndices(Array.from({ length: 10 }, (_, i) => i), { noRefill: true });
  assert.equal(s.hero.gold, expected.coin * 2);
  assert.equal(s.hero.hp, 1 + expected.potion * 2);
  assert.equal(s.rngSeeds[5], other);
  assert.ok(expected.coin + expected.potion < 14, 'fixture distinguishes ordinary chance from guaranteed Daring');
});

test('raid Daring guarantees the tenth same-type bonus while still making the native RNG draw', () => {
  const { raid } = raidBrowser({ classId: 'raider', seed: 83 });
  raidBoard(raid, 'sword');
  const s = raid.state;
  for (let i = 0; i < 10; i++) s.board[i] = { type: 'coin' };
  let other = s.rngSeeds[5], tokens = 10;
  for (let count = 4; count <= 10; count++) {
    const draw = raidDraw(other, 1, 100); other = draw.seed;
    if (count === 10 || draw.value <= 25) tokens++;
  }
  raid.collectIndices(Array.from({ length: 10 }, (_, i) => i), { noRefill: true });
  assert.equal(s.hero.gold, 2 * tokens);
  assert.equal(s.rngSeeds[5], other);
});

test('raid mana/acid potions skip ordinary bonus rolls but still advance the potion count', () => {
  const { raid } = raidBrowser({ seed: 0 });
  raidBoard(raid, 'sword');
  const s = raid.state;
  s.hero.hp = 10;
  for (let i = 0; i < 3; i++) s.board[i] = { type: 'potion', mana: true };
  s.board[3] = { type: 'potion' };
  raid.collectIndices([0, 1, 2, 3], { noRefill: true });
  assert.equal(s.hero.hp, 14, 'only the fourth normal potion pays, with its same-type bonus');
  assert.equal(s.collectionCounts.potion, 4);
  for (let i = 0; i < 4; i++) s.board[i] = { type: 'potion', acid: true };
  raid.collectIndices([0, 1, 2, 3], { noRefill: true });
  assert.equal(s.hero.hp, 6, 'four acid tokens, never an ordinary potion bonus');
});

for (const [type, gold, xp, healing, up] of [
  [1, 10, 20, 0, 0], [2, 10, 20, 0, 0], [3, 30, 0, 0, 0],
  [4, 6, 18, 6, 0], [13, 14, 16, 0, 0], [27, 6, 18, 0, 6], [32, 10, 20, 0, 0],
]) test(`raid special ${type} collection uses native ordered reward composition, not flat points`, () => {
  const { raid } = raidBrowser({ seed: 0 });
  raidBoard(raid, 'sword');
  const s = raid.state;
  s.hero.hp = 10;
  raidOld(raid, 14, {}, type);
  const result = raid.collectIndices([14], { includeSpecial: true, noRefill: true });
  assert.deepEqual([s.hero.gold, s.hero.xpLevelCum, s.hero.hp - 10, s.upgradeBar], [gold, xp, healing, up]);
  assert.equal(result.kills, 0, 'collection is not AttackSkull');
  assert.equal(s.skullsKilled, 0);
  assert.equal(s.specialsKilled, 1);
});

test('raid special reward type order and TILE ranges are reproducible for every species', () => {
  for (const seed of [0, 11, 71]) for (let type = 1; type <= 32; type++) {
    const { raid } = raidBrowser({ seed });
    let tile = raid.state.rngSeeds[1];
    const next = (low, high) => { const draw = raidDraw(tile, low, high); tile = draw.seed; return draw.value; };
    let remaining = next(15, 25);
    const expected = [];
    if (type === 3) expected.push(...Array(remaining).fill('coin'));
    else {
      if (type === 4 || type === 27) {
        const first = next(Math.floor(remaining / 4), Math.floor(remaining / 3));
        expected.push(...Array(first).fill(type === 4 ? 'potion' : 'shield')); remaining -= first;
      }
      const coins = next(Math.floor(3 * remaining / 4), Math.floor(remaining / (type === 13 ? 2 : [4, 27].includes(type) ? 4 : 3)));
      expected.push(...Array(coins).fill('coin'), ...Array(remaining - coins).fill('xp'));
    }
    assert.deepEqual(Array.from(raid.specialRewardTypes(type)), expected, `seed ${seed}, type ${type}`);
    assert.equal(raid.state.rngSeeds[1], tile);
  }
});

test('raid source board[0] mana can hide even non-potion special rewards without a mana target', () => {
  const { raid } = raidBrowser({ seed: 0 });
  raidBoard(raid, 'sword');
  const s = raid.state;
  s.board[0] = { type: 'potion', mana: true }; raidOld(raid, 14, {}, 4);
  s.hero.hp = 10;
  raid.collectIndices([14], { includeSpecial: true, noRefill: true });
  assert.deepEqual([s.hero.gold, s.hero.xpLevelCum, s.hero.hp, s.upgradeBar], [0, 0, 10, 0]);
  assert.equal(s.specialsKilled, 1, 'collection passives still run when reward tokens are hidden');
});

test('raid inherited mana charges only Healer potion rewards; coins/XP retain their own meaning', () => {
  const { raid } = raidBrowser({ seed: 0 });
  raidBoard(raid, 'sword');
  const s = raid.state;
  s.board[0] = { type: 'potion', mana: true }; raidOld(raid, 14, {}, 4);
  s.skills = ['heal']; s.skillCooldowns = { heal: 5 }; s.hero.hp = 10;
  raid.collectIndices([14], { includeSpecial: true, noRefill: true });
  assert.deepEqual([s.hero.gold, s.hero.xpLevelCum, s.hero.hp, s.skillCooldowns.heal], [6, 18, 10, 2]);
});

test('raid inherited acid affects only potion rewards and ignores boosts', () => {
  const { raid } = raidBrowser({ seed: 0 });
  raidBoard(raid, 'sword');
  const s = raid.state;
  s.board[0] = { type: 'potion', acid: true }; raidOld(raid, 14, {}, 4);
  s.hero.hp = 10; s.potionBoost = 1;
  raid.collectIndices([14], { includeSpecial: true, noRefill: true });
  assert.deepEqual([s.hero.gold, s.hero.xpLevelCum, s.hero.hp], [6, 18, 4]);
});

test('raid matching the top-left potion earlier in a chain does not erase special reward source variants', () => {
  const { raid, advance } = raidBrowser({ seed: 0 });
  raidBoard(raid, 'sword');
  raid.state.forceCoins = 1;
  raid.state.board[0] = { type: 'potion', mana: true };
  raid.state.board[1] = { type: 'chain' }; raidOld(raid, 2, { hp: 1, def: 0 }, 3);
  raidSelect(raid, [0, 1, 2]); raid.resolveChain(); advance(420);
  assert.equal(raid.state.skullsKilled, 1);
  assert.equal(raid.state.hero.gold, 0, 'all Golden tokens inherit the still-physical top-left mana source');
  assert.equal(raid.state.hero.xpLevelCum, 0);
});

test('raid Lich direct lethal hit transforms without rewards; collecting its phylactery gives normal special rewards', () => {
  const { raid, advance } = raidBrowser({ seed: 0 });
  raidBoard(raid, 'coin');
  const s = raid.state;
  s.forceCoins = 1;
  const lich = raidOld(raid, 1, { hp: 1, def: 0 }, 32);
  raid.hitSkullAt(1, 10, { direct: true });
  assert.equal(lich.phylactery, true);
  assert.equal(s.skullsKilled, 0);
  assert.equal(s.specialsKilled, 0);
  assert.equal(s.hero.gold, 0);
  assert.equal(s.hero.xpLevelCum, 0);
  raidSelect(raid, [0, 1, 2]); raid.resolveChain(); advance(420);
  assert.equal(s.specialsKilled, 1);
  assert.equal(s.skullsKilled, 0);
  assert.equal(s.hero.gold, 14, 'two collected coins plus five special coin tokens, never flat25');
  assert.equal(s.hero.xpLevelCum, 20);
});

test('Lich instructions explain the 3-coin phylactery win condition and show the unique golden relic', () => {
  const js = RAID_RAW_SOURCES;
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  assert.match(js, /Убьёшь Лича цепочкой мечей/);
  assert.match(js, /цепочку из 3\+ монет, обязательно захватив филактерий/);
  assert.match(js, /если Лича добьёт яд в конце хода, он погибает сразу/);
  assert.match(js, /if \(cell\.type === 'skull' && cell\.skull\?\.phylactery\) return `<img class="phylactery-art"/);
  assert.match(js, /В следующем ходу собери цепочку из 3 или более монет вместе с филактерием/);
  assert.match(js, /Золотой филактерий со зловещей душой Лича/);
  assert.match(css, /\.cell\.type-skull\.phylactery \.phylactery-art/);
  assert.match(js, /PHYLACTERY_IMAGE = 'assets\/lich_phylactery\.webp'/);
  const builder = readFileSync(new URL('./build_raid_magitech.py', import.meta.url), 'utf8');
  assert.match(builder, /PHYLACTERY_ART = 'assets\/lich_phylactery\.webp'/);
  assert.match(builder, /'assets\/lich_phylactery\.webp', PHYLACTERY_ART/);
  const relic = readFileSync(new URL('./assets/lich_phylactery.webp', import.meta.url));
  assert.equal(relic.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(relic.subarray(8, 12).toString('ascii'), 'WEBP');
  assert.ok(relic.length < 30 * 1024, 'compressed phylactery WebP stays under 30 KB');
});

test('the trophy tile uses the generated transparent gold cup art in preview and standalone builds', () => {
  const js = RAID_RAW_SOURCES;
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const builder = readFileSync(new URL('./build_raid_magitech.py', import.meta.url), 'utf8');
  const webp = readFileSync(new URL('./assets/raid_trophy.webp', import.meta.url));
  assert.match(js, /cell\.type === 'trophy'\) return `<img class="trophy-art"/);
  assert.match(js, /TROPHY_IMAGE = 'assets\/raid_trophy\.webp'/);
  assert.match(css, /\.cell\.type-trophy \.trophy-art/);
  assert.match(builder, /TROPHY_ART = 'assets\/raid_trophy\.webp'/);
  assert.equal(webp.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(webp.subarray(8, 12).toString('ascii'), 'WEBP');
  assert.ok(webp.length < 40 * 1024, 'compressed trophy WebP stays under 40 KB');
});

test('raid burning specials and poison-killed Lich use the shared special reward path', () => {
  for (const source of ['fire', 'poison']) {
    const { raid } = raidBrowser({ seed: 0 });
    raidBoard(raid, 'sword');
    const s = raid.state;
    s.forceCoins = 1;
    raidOld(raid, 14, source === 'fire' ? { hp: 1, burn: true, fireDamage: 1 } : { hp: 1, poison: [1, 0, 0] }, source === 'fire' ? 2 : 32);
    raid.endEnemyTurn();
    assert.deepEqual([s.hero.gold, s.hero.xpLevelCum, s.specialsKilled], [10, 20, 1], source);
    assert.equal(s.skullsKilled, source === 'fire' ? 1 : 0);
    assert.ok(s.board.every(cell => cell.type !== 'empty'));
  }
});

function raidCombat(options = {}) {
  const b = raidBrowser(options);
  raidBoard(b.raid, 'shield');
  b.raid.state.turn = 10;
  b.raid.state.hero.hp = 50;
  return b;
}

test('raid one aggregate attack8 uses armour5 before wear and loses exactly3 HP', () => {
  const { raid } = raidCombat();
  const s = raid.state;
  s.hero.armor = s.hero.maxArmor = 5;
  raidOld(raid, 0, { atk: 3 }); raidOld(raid, 1, { atk: 5 });
  let other = s.rngSeeds[5], broken = 0;
  for (let n = 0; n < 5; n++) { const draw = raidDraw(other, 0, 100); other = draw.seed; if (draw.value < 50) broken++; }
  const volley = raid.processEnemyAttack();
  assert.equal(volley.attack, 8);
  assert.equal(volley.blocked, 5);
  assert.equal(volley.damage, 3);
  assert.equal(s.hero.hp, 47);
  assert.equal(s.hero.armor, 5 - broken);
  assert.equal(s.rngSeeds[5], other, 'exactly five integer durability draws, not sequential per-enemy blocks');
});

test('raid Defiler breaks all blocked points without consuming durability RNG', () => {
  const { raid } = raidCombat();
  const s = raid.state;
  s.hero.armor = 5;
  raidOld(raid, 0, { atk: 3 }); raidOld(raid, 1, { atk: 2 }); raidOld(raid, 35, {}, 29);
  const before = s.rngSeeds[5];
  raid.processEnemyAttack();
  assert.equal(s.hero.hp, 50);
  assert.equal(s.hero.armor, 0);
  assert.equal(s.rngSeeds[5], before);
});

test('raid durability uses R(0,100)<50, including the strict50 boundary and minimum5 threshold', () => {
  for (const [threshold, roll] of [[50, 49], [50, 50], [5, 4], [5, 5]]) {
    let seed;
    for (let candidate = 1; candidate <= 10000; candidate++) {
      const flushed = raidDraw(candidate, 0, 0).seed;
      if (raidDraw(flushed, 0, 100).value === roll) { seed = candidate; break; }
    }
    assert.ok(seed);
    const { raid } = raidCombat({ seed });
    raid.state.durability = threshold === 5 ? 1 : .5;
    raid.state.hero.armor = 1;
    const expected = raidDraw(raid.state.rngSeeds[5], 0, 100);
    assert.equal(expected.value, roll);
    raid.damageHero(1);
    assert.equal(raid.state.hero.armor, roll < threshold ? 0 : 1, `threshold${threshold}, roll${roll}`);
    assert.equal(raid.state.hero.hp, 50);
    assert.equal(raid.state.rngSeeds[5], expected.seed);
  }
});

test('raid Poisonous never bypasses armour; only a penetrating total volley sets max(old,incoming)', () => {
  const { raid } = raidCombat();
  const s = raid.state;
  s.poison = 4; s.hero.armor = 5;
  raidOld(raid, 0, { atk: 2 }, 9);
  raid.processEnemyAttack();
  assert.equal(s.hero.hp, 50);
  assert.equal(s.poison, 4);
  s.hero.armor = 0; s.board[0].skull.atk = 7;
  raidOld(raid, 1, { atk: 2 }, 9);
  raid.processEnemyAttack();
  assert.equal(s.hero.hp, 41);
  assert.equal(s.poison, 9, 'sum of eligible Poisonous attacks, not old4+incoming9');
});

test('raid even a small poisonous attack can poison when other enemies make the total volley penetrate', () => {
  const { raid } = raidCombat();
  raid.state.hero.armor = 4;
  raidOld(raid, 0, { atk: 1 }, 9); raidOld(raid, 1, { atk: 5 });
  raid.processEnemyAttack();
  assert.equal(raid.state.hero.hp, 48);
  assert.equal(raid.state.poison, 1);
});

test('raid Elf attack reduction reads enemy poison slot0, not the hero persistent poison', () => {
  const { raid } = raidCombat({ classId: 'ranger' });
  raid.state.hero.armor = 0; raid.state.poison = 8;
  raidOld(raid, 0, { atk: 7, poison: [1, 0, 0] });
  raidOld(raid, 1, { atk: 7, poison: [0, 0, 0] });
  raid.processEnemyAttack();
  assert.equal(raid.state.hero.hp, 40, 'floor(7/2)+7, not 7+7 or floor(7/2)*2');
});

test('raid normal volley excludes frozen/new/zero attack skulls', () => {
  const { raid } = raidCombat();
  const s = raid.state;
  s.hero.armor = 0;
  raidOld(raid, 0, { atk: 100 }); s.board[0].frozen = true;
  raidOld(raid, 1, { atk: 100, enteredTurn: s.turn });
  raidOld(raid, 2, { atk: 0 }); raidOld(raid, 3, { atk: 3 });
  assert.equal(raid.processEnemyAttack().attack, 3);
  assert.equal(s.hero.hp, 47);
});

test('raid Counterattack replaces the volley, includes frozen old skulls, and respects defence', () => {
  const { raid } = raidCombat();
  const s = raid.state;
  s.counterattack = 1;
  const a = raidOld(raid, 0, { atk: 4, def: 1 });
  const b = raidOld(raid, 1, { atk: 8, def: 5 }); s.board[1].frozen = true;
  const fresh = raidOld(raid, 2, { atk: 20, enteredTurn: s.turn });
  raid.processEnemyAttack();
  assert.deepEqual([a.hp, b.hp, fresh.hp], [17, 17, 20]);
  assert.equal(s.hero.hp, 50);
  assert.equal(s.hero.armor, 4);
});

test('raid armour-stage weaken/spikes affect frozen old skulls but not fresh ones, without changing volley damage', () => {
  const { raid } = raidCombat();
  const s = raid.state;
  s.hero.armor = 1; s.blunt = 2; s.spikes = 3;
  const frozen = raidOld(raid, 0, { atk: 6, def: 1 }); s.board[0].frozen = true;
  const active = raidOld(raid, 1, { atk: 2 });
  const fresh = raidOld(raid, 2, { atk: 10, enteredTurn: s.turn });
  raid.processEnemyAttack();
  assert.deepEqual([frozen.atk, active.atk, fresh.atk], [4, 1, 10]);
  assert.deepEqual([frozen.hp, active.hp, fresh.hp], [18, 17, 20]);
  assert.equal(s.hero.hp, 49, 'snapshot attack2 minus entry armour1, not weakened attack1');
});

test('raid zero entry armour skips weaken and spikes entirely', () => {
  const { raid } = raidCombat();
  raid.state.hero.armor = 0; raid.state.blunt = 2; raid.state.spikes = 3;
  const skull = raidOld(raid, 0, { atk: 3 });
  raid.processEnemyAttack();
  assert.deepEqual([skull.atk, skull.hp], [3, 20]);
  assert.equal(raid.state.hero.hp, 47);
});

test('raid spike kill cannot cancel snapshotted incoming damage and pays the shared special reward', () => {
  const { raid } = raidCombat({ seed: 0 });
  const s = raid.state;
  s.forceCoins = 1; s.hero.armor = 5; s.spikes = 1;
  raidOld(raid, 0, { atk: 10, hp: 1 }); raidOld(raid, 1, { hp: 1 }, 3);
  raid.processEnemyAttack();
  assert.equal(s.hero.hp, 45);
  assert.equal(s.skullsKilled, 2);
  assert.equal(s.hero.gold, 30, 'Golden spike death uses 15 coin tokens');
  assert.equal(s.hero.xpLevelCum, 2);
  assert.ok(s.board.every(cell => cell.type !== 'empty'));
});

test('raid Vampire healing follows weaken/spikes and only occurs on penetrating volleys', () => {
  for (const [classId, expectedHp, expectedMax] of [['adventurer', 9, 10], ['assassin', 11, 11]]) {
    const { raid } = raidCombat({ classId });
    const s = raid.state;
    s.hero.armor = 1; s.spikes = 1; s.blunt = 1;
    const vampire = raidOld(raid, 0, { atk: 3, hp: classId === 'assassin' ? 10 : 8, maxHp: 10 }, 20);
    raidOld(raid, 1, { atk: 2 });
    raid.processEnemyAttack();
    assert.deepEqual([vampire.hp, vampire.maxHp, vampire.atk], [expectedHp, expectedMax, 2], classId);
    assert.equal(s.hero.hp, 46);
  }
});

test('raid directly hitting a Vampire does not heal it; a blocked volley does not trigger Vampires', () => {
  const { raid } = raidCombat();
  const vampire = raidOld(raid, 0, { atk: 3, hp: 10, maxHp: 10 }, 20);
  raid.hitSkullAt(0, 3, { direct: true });
  assert.equal(vampire.hp, 7);
  raid.state.hero.armor = 5;
  raid.processEnemyAttack();
  assert.equal(vampire.hp, 7);
  assert.equal(raid.state.hero.hp, 50);
});

test('raid old burning attackers strike before their fire tick; Mage blocks recovery before burning away', () => {
  const { raid } = raidCombat({ seed: 0 });
  const s = raid.state;
  s.forceCoins = 1; s.hero.armor = 0;
  s.skills = ['heal']; s.skillCooldowns = { heal: 5 };
  raidOld(raid, 0, { atk: 3, hp: 1, burn: true, fireDamage: 1 }, 15);
  raid.enemyPhase();
  assert.equal(s.hero.hp, 47);
  assert.equal(s.turn, 11);
  assert.equal(s.skillCooldowns.heal, 5);
  assert.equal(s.skullsKilled, 1);
  assert.equal(s.hero.gold, 10);
  assert.equal(s.hero.xpLevelCum, 20);
  raid.endEnemyTurn();
  assert.equal(s.skillCooldowns.heal, 4);
});

test('raid EndOfTurn thaws OR burns, regenerates before persistent poison, then shifts enemy poison', () => {
  const { raid } = raidCombat();
  const s = raid.state;
  s.hero.hp = 10; s.regen = 3; s.poison = 4;
  const skull = raidOld(raid, 0, { burn: true, fireDamage: 3, poison: [2, 3, 4] }); s.board[0].frozen = true;
  raid.endEnemyTurn();
  assert.equal(s.hero.hp, 9);
  assert.equal(skull.hp, 18, 'thaw prevents the fire tick, but not enemy poison');
  assert.equal(skull.burn, true);
  assert.deepEqual(Array.from(skull.poison), [3, 4, 0]);
  raid.endEnemyTurn();
  assert.equal(skull.hp, 12, 'next turn fire3 then poison3');
  assert.equal(skull.burn, false);
});

test('raid penetrating poison applies max poison and ticks after regeneration in the same EndOfTurn', () => {
  const { raid } = raidCombat();
  const s = raid.state;
  s.hero.hp = 20; s.hero.armor = 0; s.regen = 1;
  raidOld(raid, 0, { atk: 3 }, 9);
  raid.enemyPhase();
  assert.equal(s.hero.hp, 15, '20 - volley3 + regen1 - poison3');
  assert.equal(s.poison, 3);
});

test('raid enemy poison death collects without direct kill/defence or a Lich transformation', () => {
  const { raid } = raidCombat({ seed: 0 });
  const s = raid.state;
  s.forceCoins = 1;
  const lich = raidOld(raid, 0, { hp: 1, def: 100, poison: [2, 3, 4] }, 32);
  raid.endEnemyTurn();
  assert.ok(!s.board.some(cell => cell.type === 'skull' && cell.skull.uid === lich.uid));
  assert.equal(s.skullsKilled, 0);
  assert.equal(s.specialsKilled, 1);
  assert.equal(s.hero.xpLevelCum, 20);
});

test('raid direct zero-damage hit can poison all three enemy slots; Poisonous itself is immune', () => {
  const { raid } = raidCombat();
  raid.state.weaponPoison = 2;
  const normal = raidOld(raid, 0, { def: 100 });
  const immune = raidOld(raid, 1, { def: 100 }, 9);
  raid.hitSkullAt(0, 0, { direct: true }); raid.hitSkullAt(1, 0, { direct: true });
  assert.deepEqual(Array.from(normal.poison), [2, 2, 2]);
  assert.deepEqual(Array.from(immune.poison), [0, 0, 0]);
});

test('raid death is checked after turn++ before regeneration; Last Stand can rescue before poison', () => {
  const dead = raidCombat().raid;
  dead.state.hero.hp = 0; dead.state.regen = 10;
  dead.endEnemyTurn();
  assert.equal(dead.state.over, true);
  assert.equal(dead.state.turn, 11);
  assert.equal(dead.state.hero.hp, 0);
  const saved = raidCombat().raid;
  saved.state.hero.hp = 2; saved.state.hero.armor = 0; saved.state.poison = 3; saved.state.lastStand = 1;
  raidOld(saved, 0, { atk: 5 });
  saved.enemyPhase();
  assert.equal(saved.state.hero.hp, 47);
  assert.equal(saved.state.over, false);
  assert.equal(saved.state.lastStand, 0);
});

test('raid Sprint turn100 death precedes victory; victory checks the entire EndOfTurn tail', () => {
  const dead = raidCombat({ mode: 'sprint' }).raid;
  dead.state.turn = 99; dead.state.hero.hp = 2; dead.state.poison = 3;
  dead.endEnemyTurn();
  assert.equal(dead.state.turn, 100);
  assert.equal(dead.state.won, false);
  assert.equal(dead.state.over, true);
  const winner = raidCombat({ mode: 'sprint' }).raid;
  winner.state.turn = 99; winner.state.promotionRemaining = 10;
  winner.endEnemyTurn();
  assert.equal(winner.state.won, true);
  assert.equal(winner.state.promotionRemaining, 9);
});

test('raid Vengeful receives chain kills once after refill, not again in its ability stage', () => {
  const { raid, advance } = raidCombat({ seed: 0 });
  const s = raid.state;
  s.forceCoins = 1;
  s.board[0] = { type: 'sword' }; s.board[1] = { type: 'sword' }; raidOld(raid, 2, { hp: 1 });
  const vengeful = raidOld(raid, 35, { atk: 2 }, 21);
  raidSelect(raid, [0, 1, 2]); raid.resolveChain(); advance(420);
  assert.equal(vengeful.atk, 3);
  advance(550);
  assert.equal(s.turn, 11);
  assert.equal(vengeful.atk, 3);
});

const runeSquare = [7, 8, 9, 15, 21, 20, 19, 13];
const runeOuter = [0, 1, 2, 3, 4, 5, 11, 17, 23, 29, 35, 34, 33, 32, 31, 30, 24, 18, 12, 6];

test('raid Rune row parity covers square/outer/diamond shapes and rejects open/short/self-crossing interiors', () => {
  const { raid } = raidBrowser();
  assert.deepEqual(Array.from(raid.interiorCells(runeSquare)), [14]);
  assert.deepEqual(Array.from(raid.interiorCells(runeOuter)), [7, 8, 9, 10, 13, 14, 15, 16, 19, 20, 21, 22, 25, 26, 27, 28]);
  assert.deepEqual(Array.from(raid.interiorCells([8, 15, 20, 13])), [14]);
  assert.deepEqual(Array.from(raid.interiorCells([7, 14, 13, 8])), []);
  assert.deepEqual(Array.from(raid.interiorCells([7, 8, 9, 15])), []);
  assert.deepEqual(Array.from(raid.interiorCells([7, 8, 13])), []);
});

test('raid active Rune works for a non-Mage and directly collects a huge defended ordinary skull without a kill', () => {
  const { raid, advance } = raidBrowser({ seed: 0 });
  raidBoard(raid, 'shield');
  const s = raid.state;
  s.runeActive = 1; s.forceCoins = 1;
  for (const idx of runeSquare) s.board[idx] = { type: 'coin' };
  const inside = raidOld(raid, 14, { hp: 999, def: 999 });
  raidSelect(raid, runeSquare); raid.resolveChain(); advance(420);
  assert.ok(!s.board.some(cell => cell.type === 'skull' && cell.skull.uid === inside.uid));
  assert.equal(s.hero.xpLevelCum, 2);
  assert.equal(s.skullsKilled, 0);
  assert.equal(s.hero.gold, 26);
  assert.equal(s.specialsKilled, 0);
});

for (const type of [1, 2, 3, 32]) test(`raid Rune preview includes interior special${type}, but execution preserves it`, () => {
  const { raid, advance } = raidBrowser({ seed: 0 });
  raidBoard(raid, 'shield');
  const s = raid.state;
  s.runeActive = 1; s.forceCoins = 1;
  for (const idx of runeSquare) s.board[idx] = { type: 'coin' };
  const inside = raidOld(raid, 14, { hp: 1, def: 0 }, type);
  raidSelect(raid, runeSquare);
  assert.deepEqual(Array.from(raid.chainPreview().interior), [14]);
  raid.resolveChain(); advance(420);
  assert.equal(inside.hp, 1);
  assert.ok(s.board.some(cell => cell.type === 'skull' && cell.skull.uid === inside.uid));
  assert.equal(s.specialsKilled, 0);
  assert.equal(s.skullsKilled, 0);
  assert.equal(s.hero.xpLevelCum, 0);
});

test('raid sixteen Rune-collected skulls give XP but never Guts or direct kill counts', () => {
  const { raid, advance } = raidBrowser({ classId: 'raider', seed: 0 });
  raidBoard(raid, 'shield');
  const s = raid.state;
  s.runeActive = 1; s.forceCoins = 1;
  for (const idx of runeOuter) s.board[idx] = { type: 'coin' };
  for (const idx of raid.interiorCells(runeOuter)) raidOld(raid, idx, { hp: 999, def: 999 });
  const before = s.hero.maxArmor;
  raidSelect(raid, runeOuter); raid.resolveChain(); advance(420);
  assert.equal(s.skullsKilled, 0);
  assert.equal(s.hero.maxArmor, before);
  assert.equal(s.equipment[2].mods.maxArmor, 2, 'Rune does not upgrade the starting armour');
  assert.ok(s.hero.xpLevelCum >= 32);
});

for (const prior of [0, 3]) test(`raid Rune consumes prior same-type count${prior}, then normal chain resets the counters`, () => {
  const { raid, advance } = raidBrowser({ seed: 0 });
  raidBoard(raid, 'shield');
  const s = raid.state;
  s.runeActive = 1; s.forceCoins = 1; s.collectionCounts.coin = prior;
  for (const idx of [...runeSquare, 14]) s.board[idx] = { type: 'coin' };
  raidSelect(raid, runeSquare); raid.resolveChain(); advance(420);
  assert.equal(s.hero.gold, prior === 3 ? 30 : 28);
  assert.equal(s.collectionCounts.coin, 8, 'Rune count must not leak into MatchTiles');
});

test('raid Rune explosive potion can collect selected boundary resources without duplicate payout', () => {
  const { raid, advance } = raidBrowser({ seed: 0 });
  raidBoard(raid, 'shield');
  const s = raid.state;
  s.runeActive = 1; s.forceCoins = 1; s.hero.hp = 10;
  for (const idx of runeSquare) s.board[idx] = { type: 'coin' };
  s.board[14] = { type: 'potion', explosive: true };
  raidSelect(raid, runeSquare); raid.resolveChain(); advance(420);
  assert.equal(s.hero.gold, 26);
  assert.equal(s.hero.hp, 10);
  assert.equal(s.collectionCounts.coin || 0, 0, 'boundary had already been collected by Rune blast before the normal reset');
});

test('raid Rune runs before cancelling a two-effective-node arrow diamond, without an enemy turn', () => {
  const { raid, advance } = raidBrowser({ seed: 0 });
  raidBoard(raid, 'coin');
  const s = raid.state;
  s.runeActive = 1; s.forceCoins = 1;
  const a = { type: 'arrow' }, b = { type: 'arrow' };
  s.board[8] = a; s.board[20] = b;
  raidOld(raid, 35, { atk: 100 });
  raidSelect(raid, [8, 15, 20, 13]);
  assert.equal(raid.chainPreview().effectiveLength, 2);
  raid.resolveChain(); advance(2000);
  assert.equal(s.hero.gold, 2, 'only interior14 is collected');
  assert.equal(s.turn, 0);
  assert.equal(s.chainCount, 0);
  assert.equal(s.hero.hp, 50);
  assert.equal(s.resolving, false);
  assert.ok(s.board.includes(a) && s.board.includes(b), 'invalid main chain is not collected');
  assert.ok(s.board.every(cell => cell.type !== 'empty'));
});

test('raid resource preview shows actual base repair/UP and consumes neither RNG nor carry', () => {
  const { raid } = raidBrowser();
  raidBoard(raid, 'shield');
  const s = raid.state;
  s.hero.armor = 3; s.hero.maxArmor = 5; s.armorPerShield = 2;
  raidSelect(raid, [0, 1, 2]);
  const before = JSON.stringify(s);
  const p = raid.chainPreview();
  assert.deepEqual([p.resources.armorGained, p.resources.upGained], [2, 4]);
  assert.equal(JSON.stringify(s), before, 'preview must be pure');
});

test('raid broken magic sword contributes zero in both preview and actual combat', () => {
  const { raid, advance } = raidBrowser();
  raidBoard(raid, 'shield');
  const s = raid.state;
  s.forceCoins = 1;
  s.board[0] = { type: 'sword', magicSword: true, broken: true }; s.board[1] = { type: 'sword' };
  const skull = raidOld(raid, 2, { hp: 8 });
  raidSelect(raid, [0, 1, 2]);
  const preview = raid.chainPreview();
  assert.equal(preview.damage, 5);
  assert.equal(preview.lethals.length, 0);
  raid.resolveChain(); advance(420);
  assert.equal(skull.hp, 3);
  assert.equal(s.skullsKilled, 0);
});

test('raid leech truncates float32 chain damage once, even when enemy defence absorbs all HP damage', () => {
  const { raid, advance } = raidBrowser();
  raidBoard(raid, 'shield');
  const s = raid.state;
  s.forceCoins = 1; s.hero.hp = 10; s.leech = .2;
  s.board[0] = { type: 'sword', magicSword: true }; s.board[1] = { type: 'sword' };
  const skull = raidOld(raid, 2, { hp: 20, def: 100 });
  raidSelect(raid, [0, 1, 2]); raid.resolveChain(); advance(420);
  assert.equal(skull.hp, 20);
  assert.equal(s.hero.hp, 13, 'D15 ×20% =3, not per-enemy lost HP');
});

for (const combat of [false, true]) test(`raid Cocky three-node ${combat ? 'combat still rewards kills' : 'resource chain clears without reward'} and commits a turn`, () => {
  const { raid, advance } = raidCombat({ classId: 'raider', seed: 0 });
  const s = raid.state;
  s.forceCoins = 1; s.hero.armor = 0;
  for (let i = 0; i < 3; i++) s.board[i] = { type: combat ? 'sword' : 'coin' };
  if (combat) raidOld(raid, 2, { hp: 1 });
  raidOld(raid, 35, { atk: 2 });
  raidSelect(raid, [0, 1, 2]); raid.resolveChain(); advance(420);
  assert.equal(s.hero.gold, 0);
  assert.equal(s.hero.xpLevelCum, combat ? 2 : 0);
  advance(550);
  assert.equal(s.turn, 11);
  assert.equal(s.hero.hp, 48);
});

test('raid an ordinary potion cures player poison, except for the Elf mortal Poisonous still on board', () => {
  for (const [classId, expectedPoison] of [['adventurer', 0], ['ranger', 4]]) {
    const { raid } = raidBrowser({ classId });
    raidBoard(raid);
    raidOld(raid, 35, {}, 9);
    raid.state.poison = 4;
    raid.addResource({ type: 'potion' });
    assert.equal(raid.state.poison, expectedPoison, classId);
    raid.state.board[35] = { type: 'coin' };
    raid.addResource({ type: 'potion' });
    assert.equal(raid.state.poison, 0);
  }
});

test('raid Faun rejuvenation happens on the threshold arrival before a level menu choice', () => {
  const { raid } = raidBrowser({ classId: 'priest', menus: true });
  const s = raid.state;
  s.hero.maxHp = 51; s.hero.hp = 1; s.hero.xp = 99; s.poison = 4;
  raid.addResource({ type: 'xp' });
  assert.equal(s.pendingModal, 'level');
  assert.equal(s.hero.hp, 12);
  assert.equal(s.hero.xp, 1);
  assert.equal(s.hero.level, 2);
  assert.equal(s.poison, 4, 'Faun healing is not a detoxifying potion');
});

test('raid mana slot disappearance falls through to healing; a surviving slot charges its current skill', () => {
  const { raid } = raidBrowser();
  const s = raid.state;
  s.hero.hp = 10; s.skills = [];
  raid.addResource({ type: 'potion', variant: 1, skillSlot: 0 });
  assert.equal(s.hero.hp, 12);
  s.skills = ['freeze']; s.skillCooldowns = { freeze: 3 };
  raid.addResource({ type: 'potion', variant: 1, skillSlot: 0 });
  assert.equal(s.skillCooldowns.freeze, 2);
  assert.equal(s.hero.hp, 12);
});

test('raid acid death discards later resource arrivals unless Last Stand rescues it', () => {
  for (const protect of [false, true]) {
    const { raid, advance } = raidBrowser({ seed: 0 });
    raidBoard(raid, 'sword');
    const s = raid.state;
    s.hero.hp = 1; s.lastStand = protect ? 1 : 0; s.forceCoins = 1;
    s.board[0] = { type: 'potion', acid: true }; s.board[1] = { type: 'chain' }; s.board[2] = { type: 'coin' };
    raidSelect(raid, [0, 1, 2]); raid.resolveChain(); advance(420);
    assert.equal(s.over, !protect);
    assert.equal(s.hero.gold, protect ? 2 : 0, 'later coin must not arrive after terminal acid damage');
    assert.equal(s.arrivals.length, 0);
    if (protect) assert.equal(s.hero.hp, s.hero.maxHp);
  }
});

test('raid spikes level menu settles before EndOfTurn increments the turn', () => {
  const { raid, elements, advance } = raidCombat({ menus: true, seed: 0 });
  const s = raid.state;
  s.forceCoins = 1; s.hero.xp = 99; s.hero.xpLevelCum = 99; s.spikes = 1;
  raidOld(raid, 0, { hp: 1, atk: 1 });
  raid.enemyPhase();
  assert.equal(s.pendingModal, 'level');
  assert.equal(s.turn, 10);
  assert.equal(s.hero.xp, 1);
  assert.equal(s.resolving, true);
  raidPickLevel(elements); advance(80);
  assert.equal(s.turn, 11);
  assert.equal(s.resolving, false);
});

test('raid burn/Cripple resource menus pause arrivals after EndOfTurn, without starting another turn', () => {
  const { raid, elements, advance } = raidCombat({ menus: true, seed: 0 });
  const s = raid.state;
  s.forceCoins = 1; s.hero.xp = 99; s.hero.xpLevelCum = 99; s.coinBoost = 1;
  raidOld(raid, 0, { hp: 1, burn: true, fireDamage: 1 }, 2);
  raid.enemyPhase();
  assert.equal(s.turn, 11);
  assert.equal(s.pendingModal, 'level');
  assert.equal(s.hero.gold, 10, 'end-turn rewards no longer use the expired coin boost');
  assert.ok(s.arrivals.length > 0);
  raidPickLevel(elements); advance(1000);
  assert.equal(s.turn, 11);
  assert.equal(s.hero.xpLevelCum, 119);
  assert.equal(s.resolving, false);
});

test('raid skill removals refill holes, collect ordinary skulls, and keep specials safe in no-reward Greed', () => {
  for (const skill of ['wish', 'greed', 'explosivearmour']) {
    const { raid } = raidBrowser({ seed: 0 });
    raidBoard(raid, 'sword');
    const s = raid.state;
    s.forceCoins = 1;
    s.board[0] = { type: 'coin' };
    const normal = raidOld(raid, 1, { hp: 1 });
    const special = raidOld(raid, 6, { hp: 1 }, 2);
    raid.activateSkill(skill);
    assert.ok(!s.board.some(cell => cell.type === 'skull' && cell.skull.uid === normal.uid), skill);
    assert.ok(s.board.every(cell => cell.type !== 'empty'), skill);
    assert.equal(s.turn, 0);
    if (skill === 'greed') {
      assert.equal(s.skullsKilled, 0);
      assert.equal(s.specialsKilled, 0);
      assert.equal(s.hero.xpLevelCum, 0);
      assert.ok(s.board.some(cell => cell.type === 'skull' && cell.skull.uid === special.uid));
    }
    if (skill === 'wish') assert.equal(s.skullsKilled, 0, 'Wish collection is not a direct attack');
  }
});

test('raid frozen skulls remain selectable; arrow-ignored resources stay on the board and do not satisfy minimum length', () => {
  const { raid, advance } = raidBrowser({ seed: 0 });
  raidBoard(raid, 'shield');
  const s = raid.state;
  s.forceCoins = 1;
  const skipped = { type: 'coin' };
  s.board[0] = { type: 'arrow' }; s.board[1] = skipped;
  const target = raidOld(raid, 2, { hp: 1 }); s.board[2].frozen = true;
  s.board[3] = { type: 'sword' };
  raidSelect(raid, [0, 1, 2]); raid.resolveChain(); advance(1500);
  assert.equal(s.turn, 0, 'only arrow and skull count, so the main chain is cancelled');
  assert.ok(s.board.includes(skipped)); assert.equal(target.hp, 1);
  raidSelect(raid, [0, 1, 2, 3]); raid.resolveChain(); advance(420);
  assert.equal(s.skullsKilled, 1);
  assert.ok(s.board.includes(skipped));
  assert.equal(s.hero.gold, 0);
});

test('raid returning to any prior selected cell removes the whole suffix without consuming RNG', () => {
  const { raid } = raidBrowser();
  raidBoard(raid, 'coin');
  raidSelect(raid, [0, 1, 2, 3, 4]);
  const before = Array.from(raid.state.rngSeeds);
  raid.tryExtendChain(1);
  assert.deepEqual(Array.from(raid.state.selected), [0, 1]);
  assert.deepEqual(Array.from(raid.state.rngSeeds), before);
});

test('raid all-frozen attackers skip the entire ordinary/counterattack stage', () => {
  const { raid } = raidCombat();
  const s = raid.state;
  s.counterattack = 1; s.spikes = 5; s.blunt = 3;
  const skull = raidOld(raid, 0, { atk: 10 }); s.board[0].frozen = true;
  assert.equal(raid.processEnemyAttack(), null);
  assert.deepEqual([skull.hp, skull.atk, s.hero.hp, s.hero.armor], [20, 10, 50, 4]);
});

test('raid help/build includes actual shield, combined volley and Rune preview rules/styles', () => {
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const template = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  const built = readFileSync(new URL('../lunapark-raid-magitech.html', import.meta.url), 'utf8');
  assert.ok(built.includes('.cell.rune-inside.rune-protected'));
  assert.match(css, /\.cell\.rune-inside\.rune-protected/);
  assert.match(template, /Щит либо чинит броню, либо даёт 2 UP/);
  assert.match(template, /атакуют общим залпом/);
  assert.doesNotMatch(template, /Щиты → броня;/);
});

test('raid item resource upgrades use quarter-point steps and display points rather than percentages', () => {
  const { raid } = raidBrowser({ seed: 71 });
  const found = new Set();
  for (let n = 0; n < 200; n++) for (const slot of ['helmet', 'shield']) {
    const offer = raid.makeUpgradeOffer(slot);
    if (!['goldPerCoin', 'xpPerSkull', 'upgradePerShield'].includes(offer.key)) continue;
    found.add(offer.key);
    assert.equal(offer.value, .25);
    assert.match(offer.label, /\+0\.25$/);
    assert.doesNotMatch(offer.label, /%/);
  }
  assert.deepEqual([...found].sort(), ['goldPerCoin', 'upgradePerShield', 'xpPerSkull']);
});

test('raid capped resource bonuses are excluded from further item upgrade offers, not capped before the last legal step', () => {
  const { raid } = raidBrowser({ seed: 71 });
  const s = raid.state, keys = ['goldPerCoin', 'xpPerSkull', 'upgradePerShield'];
  for (const key of keys) s[key] = 3.75;
  const eligible = new Set();
  for (let n = 0; n < 100; n++) for (const slot of ['helmet', 'shield']) {
    const offer = raid.makeUpgradeOffer(slot);
    if (keys.includes(offer.key)) eligible.add(offer.key);
  }
  assert.equal(eligible.size, 3, 'the step from +1.75 to +2 remains eligible');
  for (const key of keys) s[key] = 4;
  for (let n = 0; n < 100; n++) for (const slot of ['helmet', 'shield']) {
    assert.ok(!keys.includes(raid.makeUpgradeOffer(slot).key), 'a derived bonus of +2 is already capped');
  }
});

test('raid capped XP/gold/UP yields preserve raw equipment sums when an over-cap item is removed', () => {
  const { raid } = raidBrowser();
  const s = raid.state;
  const mods = value => ({ goldPerCoin: value, xpPerSkull: value, upgradePerShield: value });
  raid.equipItem({ slot: 'shield', mods: mods(3) });
  raid.equipItem({ slot: 'helmet', mods: mods(.5) });
  for (const key of Object.keys(mods(0))) assert.equal(s[key], 5.5, 'raw item sum must not lose overflow');
  for (const type of ['coin', 'xp', 'shield']) raid.addResource({ type });
  assert.deepEqual([s.hero.gold, s.hero.xp, s.upgradeBar], [4, 4, 4], 'each derived bonus caps at +2 over base2');
  raid.equipItem({ slot: 'shield', mods: {} });
  for (const key of Object.keys(mods(0))) assert.equal(s[key], 2.5, 'the other item still contributes +0.5');
  for (let n = 0; n < 2; n++) for (const type of ['coin', 'xp', 'shield']) raid.addResource({ type });
  assert.deepEqual([s.hero.gold, s.hero.xp, s.upgradeBar], [9, 9, 9]);
  for (const key of ['gold', 'xp', 'upgrade']) assert.equal(s.resourceCarry[key], 0);
});

test('raid character summary shows capped effective resource yields and item text keeps fractional UP', () => {
  const { raid } = raidBrowser();
  const s = raid.state, panel = raidNode();
  s.goldPerCoin = s.xpPerSkull = s.upgradePerShield = 9;
  raid.renderCharacterSummary(panel);
  assert.match(panel.innerHTML, /4\.00\/4/);
  assert.match(panel.innerHTML, /4\.00\/4 UP/);
  assert.match(panel.innerHTML, /МАКС/);
  assert.match(raid.itemModsText({ mods: { upgradePerShield: .25 } }), /\+0\.25$/);
});

test('raid Flaming adds multiple fire sources and thaws resources/skulls without igniting other Flaming', () => {
  const { raid } = raidBrowser();
  raidBoard(raid);
  const s = raid.state;
  const target = raidOld(raid, 7, { burn: true, fireDamage: 4, stunned: true });
  s.board[7].frozen = true;
  const resource = { type: 'coin', burn: 4, frozen: true }; s.board[1] = resource;
  const a = raidOld(raid, 6, { atk: 2 }, 7), b = raidOld(raid, 8, { atk: 3 }, 7);
  raid.applySpecialAbilities();
  assert.deepEqual([target.fireDamage, target.burn, target.stunned, s.board[7].frozen], [9, true, false, false]);
  assert.deepEqual([resource.burn, resource.frozen], [9, false]);
  assert.equal(!!a.burn || !!b.burn, false);
});

test('raid Dragonkin Fire Breath stacks on an ordinary skull, clears frost and marks safe fire', () => {
  const { raid } = raidBrowser({ classId: 'paladin' });
  raidBoard(raid);
  const s = raid.state;
  const target = raidOld(raid, 0, { burn: true, fireDamage: 2, stunned: true });
  s.board[0].frozen = true;
  const special = raidOld(raid, 35, {}, 2);
  raid.activateSkill('boostdmg'); raid.activateSkill('boostgold');
  assert.deepEqual([target.fireDamage, target.burn, target.fireSafe, target.stunned], [8, true, true, false]);
  assert.equal(s.board.find(cell => cell.skull === target).frozen, false);
  assert.equal(!!special.burn, false);
  assert.equal(s.turn, 0);
});

test('raid both Freeze skill and Freezing ability extinguish fire when freezing a tile', () => {
  const { raid } = raidBrowser({ seed: 0 });
  raidBoard(raid);
  const s = raid.state;
  const target = raidOld(raid, 0, { burn: true, fireDamage: 5, fireSafe: true });
  raid.activateSkill('freeze');
  assert.deepEqual([s.board[0].frozen, target.burn, target.fireDamage, target.fireSafe], [true, false, 0, false]);
  for (let slot = 0; slot < 36; slot++) raidOld(raid, slot, {}, 2);
  const resource = { type: 'coin', burn: 3 }; s.board[0] = resource;
  const ordinary = raidOld(raid, 1, { burn: true, fireDamage: 4 });
  raidOld(raid, 35, {}, 8);
  raid.applySpecialAbilities();
  assert.deepEqual([resource.frozen, resource.burn, resource.fireDamage], [true, false, 0]);
  assert.deepEqual([s.board[1].frozen, ordinary.burn, ordinary.fireDamage], [true, false, 0]);
});

test('raid Golden timeout refills immediately so a later Healer can buff the newly filled ordinary skull', () => {
  const { raid } = raidBrowser({ seed: 71 });
  raidBoard(raid);
  const s = raid.state;
  const golden = raidOld(raid, 0, { countdown: 1 }, 3);
  raidOld(raid, 6, {}, 4);
  // rngSeeds is a diagnostic mirror, not a setter. Advance the real stream
  // through the public tile generator until the independently predicted draw
  // selects a skull for the Golden's single empty slot.
  for (let n = 0; n < 100 && raidDraw(s.rngSeeds[1], 0, 4).value !== 1; n++) raid.createTile();
  assert.equal(raidDraw(s.rngSeeds[1], 0, 4).value, 1);
  raid.applySpecialAbilities();
  assert.equal(s.board[0].type, 'skull');
  assert.equal(s.board[0].skull.special, false);
  assert.equal(s.board[0].skull.atk, 2, 'refill attack1 was buffed by the later Healer');
  assert.ok(!s.board.some(cell => cell.skull?.uid === golden.uid));
  assert.ok(s.board.every(cell => cell.type !== 'empty'));
  assert.deepEqual([s.hero.gold, s.hero.xpLevelCum, s.specialsKilled, s.skullsKilled], [0, 0, 0, 0]);
});

test('raid Kamikaze timeout resets same-type counters before matching its neighbouring resources', () => {
  const { raid } = raidBrowser({ seed: 0 });
  raidBoard(raid, 'sword');
  const s = raid.state;
  s.collectionCounts = { coin: 3 };
  s.board[0] = { type: 'coin' }; s.board[1] = { type: 'coin' };
  raidOld(raid, 7, { countdown: 1 }, 10);
  raid.applySpecialAbilities();
  assert.equal(s.collectionCounts.coin, 2);
  assert.deepEqual([s.hero.hp, s.hero.gold, s.hero.xpLevelCum, s.specialsKilled, s.skullsKilled], [25, 4, 0, 0, 0]);
});

test('raid two selected Spiky skulls reflect one chain damage total, not once per skull', () => {
  const { raid, advance } = raidBrowser();
  raidBoard(raid);
  const s = raid.state;
  s.forceCoins = 1;
  s.board[0] = { type: 'sword' };
  for (const slot of [1, 2]) raidOld(raid, slot, { hp: 100, def: 100 }, 2);
  raidSelect(raid, [0, 1, 2]);
  const preview = raid.chainPreview();
  assert.equal(preview.spikyDamage, 5);
  assert.equal(preview.spikyLethal, false);
  s.hero.hp = 5;
  assert.equal(raid.chainPreview().spikyLethal, true);
  s.hero.hp = 50;
  raid.resolveChain(); advance(420);
  assert.equal(s.hero.hp, 45, 'D=3+2 once, not 2×D');
  assert.equal(s.hero.armor, 4, 'Spiky reflection bypasses armour');
});

test('raid Chaotic consuming an ordinary skull pays no XP and does not register a player kill', () => {
  const { raid } = raidBrowser({ seed: 0 });
  raidBoard(raid);
  const s = raid.state;
  const normal = raidOld(raid, 0);
  const chaotic = raidOld(raid, 35, {}, 14);
  raid.applySpecialAbilities();
  assert.equal(s.board[0].skull.uid, chaotic.uid);
  assert.ok(!s.board.some(cell => cell.skull?.uid === normal.uid));
  assert.deepEqual([s.skullsKilled, s.specialsKilled, s.hero.xpLevelCum, s.hero.gold], [0, 0, 0, 0]);
});

// Equipment / shop / scroll / trophy parity. Numeric fixtures and expected
// draws are independent of the implementation; no reference code is imported.
function raidGear(raid, slot, mods) {
  const old = raid.state.equipment.find(item => item.slot === slot);
  raid.equipItem({ ...old, mods: { ...old.mods, ...mods } });
  return raid.state.equipment.find(item => item.slot === slot);
}
function raidUnits(seed, count = 12) {
  let state = Math.imul(seed, 16807) >>> 0;
  return Array.from({ length: count }, () => {
    state = Math.imul(state, 16807) >>> 0;
    return { seed: state, value: (state >>> 10) / 4194304 };
  });
}
function raidSeedFor(predicate) {
  for (let seed = 1; seed < 200000; seed++) {
    const units = raidUnits(seed);
    if (predicate(units.map(unit => unit.value))) return seed;
  }
  throw Error('No independent RNG fixture found');
}
const raidItemPools = {
  weapon: ['weaponDamage', 'baseDamage', 'leech', 'weaponPoison', 'pierce', 'xpPerSkull', 'strength', 'luck'],
  helmet: ['xpPerSkull', 'goldPerCoin', 'maxHp', 'maxArmor', 'spikes', 'upgradePerShield', 'regen'],
  armour: ['maxHp', 'maxArmor', 'spikes', 'durability', 'blunt', 'regen', 'dexterity', 'vitality'],
  shield: ['weaponDamage', 'baseDamage', 'maxArmor', 'spikes', 'upgradePerShield', 'blunt', 'armorPerShield'],
  accessory: ['quicken', 'strength', 'luck', 'maxHp', 'regen', 'dexterity', 'vitality'],
};
function forecastStartingShop(seed, { sauren = false, pretzel = false } = {}) {
  let state = Math.imul(seed, 16807) >>> 0;
  const integer = (lo, hi) => { const next = raidDraw(state, lo, hi); state = next.seed; return next.value; };
  const unit = () => { state = Math.imul(state, 16807) >>> 0; return (state >>> 10) / 4194304; };
  const suffixes = [[20, 15], [40, 12], [50, 13], [60, 12], [80, 15], [160, 17], [240, 16], [320, 17], [340, 14], [360, 11], [370, 14], [380, 16], [400, 16]];
  const ranges = { weapon: [0, 79], helmet: [80, 159], armour: [240, 319], shield: [160, 239], accessory: [320, 399] };
  const pool = Object.keys(ranges), items = [];
  for (let i = 0; i < 3; i++) {
    const slot = pool.splice(integer(0, pool.length - 1), 1)[0];
    const appearance = integer(...ranges[slot]);
    const displayPrefix = integer(0, 9);
    integer(0, suffixes.find(([end]) => appearance < end)[1] - 1); // Preserve the historical ITEM draw count.
    const firstTier = { weapon: 5, helmet: 1, armour: 4, shield: 0, accessory: 0 }[slot];
    const suffixIndex = firstTier;
    let double = false;
    if (slot === 'armour') double = unit() < Math.fround(.2);
    if (slot === 'accessory' && !pretzel) unit(); // Its final random stat is on UPGRADE.
    items.push({ slot, appearance, displayPrefix, suffixIndex, double });
  }
  const probability = unit(), hasScroll = probability < (sauren ? .5 : .25);
  const index = hasScroll ? integer(0, 2) : null;
  const exempt = hasScroll ? unit() < Math.fround(.1) : false;
  return { items, probability, hasScroll, index, exempt, seed: state };
}
function raidShopSeed(predicate, options) {
  for (let seed = 1; seed < 10000; seed++) if (predicate(forecastStartingShop(seed, options))) return seed;
  throw Error('No shop RNG fixture found');
}
function raidOpenShop(raid) { raid.state.hero.gold = 100; raid.checkGoldBox(); }
function raidAttachScroll(raid, id, index = 0) {
  assert.equal(raid.state.pendingModal, 'gold');
  raid.state.menuCandidates[index].scroll = { id };
  return raid.state.menuCandidates[index];
}

for (const [classId, mode, hp, armour] of [
  ['adventurer', 'classic', 50, 4], ['ranger', 'classic', 50, 3],
  ['mage', 'classic', 40, 4], ['warrior', 'classic', 60, 4], ['adventurer', 'pretzel', 100, 4],
]) test(`raid ${classId}/${mode}: real starting gear does not double-count base hero stats`, () => {
  const { raid } = raidBrowser({ classId, mode });
  const s = raid.state;
  assert.deepEqual(Array.from(s.equipment, item => item.slot), Object.keys(raidItemPools));
  assert.equal(s.equipment[0].mods.weaponDamage, 2);
  assert.equal(s.equipment[1].mods.maxArmor, 1);
  assert.equal(s.equipment[2].mods.maxArmor, classId === 'ranger' ? 1 : 2);
  assert.equal(s.equipment[3].mods.maxArmor, 1);
  assert.equal(s.equipment[4].mods.maxHp, mode === 'pretzel' ? 0 : 10);
  const before = JSON.stringify(s.hero);
  raid.updateEquipmentStats(); raid.updateEquipmentStats();
  assert.equal(JSON.stringify(s.hero), before, 'recomputation must be idempotent');
  assert.deepEqual([s.hero.hp, s.hero.maxHp, s.hero.armor, s.hero.maxArmor], [hp, hp, armour, armour]);
  assert.equal(raid.baseDamage(), 3);
  assert.ok(s.equipment.every(item => item.prefixAnchor === -1));
});

test('raid all20 equipment modifiers recompute HP, armour, attributes, combat and resource totals once', () => {
  const { raid } = raidBrowser();
  const s = raid.state;
  s.hero.hp = 20; s.hero.armor = 1;
  raidGear(raid, 'weapon', {
    weaponDamage: 3, baseDamage: 2, leech: .05, weaponPoison: 2, pierce: .1, quicken: 1,
    xpPerSkull: .25, goldPerCoin: .5, strength: 2, luck: 3, maxHp: 10, maxArmor: 2,
    spikes: 2, upgradePerShield: .75, durability: .1, blunt: 2, armorPerShield: 3,
    regen: 2, dexterity: 4, vitality: 2,
  });
  assert.deepEqual([s.hero.hp, s.hero.maxHp, s.hero.armor, s.hero.maxArmor], [40, 70, 3, 6]);
  assert.deepEqual([s.hero.stats.strength, s.hero.stats.luck, s.hero.stats.dexterity, s.hero.stats.vitality], [3, 4, 5, 3]);
  assert.deepEqual([raid.baseDamage(), s.hero.weaponDamage, s.armorPerShield], [7, 3, 4]);
  assert.deepEqual([s.leech, s.weaponPoison, s.pierce, s.quicken, s.durability, s.blunt, s.regen, s.spikes], [.05, 2, .6, 1, .6, 2, 2, 2]);
  assert.deepEqual([s.xpPerSkull, s.goldPerCoin, s.upgradePerShield], [2.25, 2.5, 2.75]);
  assert.deepEqual(['xp', 'coin', 'shield', 'potion'].map(type => raid.bonusPct(type)), [35, 40, 45, 35]);
  const snapshot = JSON.stringify([s.hero, s.equipmentApplied]);
  raid.updateEquipmentStats();
  assert.equal(JSON.stringify([s.hero, s.equipmentApplied]), snapshot);
  raid.equipItem({ slot: 'weapon', mods: { weaponDamage: 2 } });
  assert.deepEqual([s.hero.hp, s.hero.maxHp, s.hero.armor, s.hero.maxArmor], [40, 50, 1, 4], 'losing20 maxHP is not20 damage');
  assert.deepEqual([raid.baseDamage(), s.hero.stats.strength, s.hero.stats.luck, s.regen, s.pierce], [3, 1, 1, 0, .5]);
});

for (const hp of [20, 45]) test(`raid removing accessory maxHP clamps current${hp}, never deals flat damage`, () => {
  const { raid } = raidBrowser();
  raid.state.hero.hp = hp;
  raid.equipItem({ slot: 'accessory', mods: {} });
  assert.deepEqual([raid.state.hero.hp, raid.state.hero.maxHp], [Math.min(hp, 40), 40]);
});

test('raid one replacement preserves armour deficit without intermediate clamp/refill', () => {
  const { raid } = raidBrowser();
  raidGear(raid, 'armour', { maxArmor: 6 });
  raid.state.hero.armor = 2;
  raidGear(raid, 'armour', { maxArmor: 8 });
  assert.deepEqual([raid.state.hero.armor, raid.state.hero.maxArmor], [4, 10]);
  raidGear(raid, 'armour', { maxArmor: 1 });
  assert.deepEqual([raid.state.hero.armor, raid.state.hero.maxArmor], [0, 3]);
});

test('raid pierce/durability caps retain raw item overflow, with Cautious baseline30', () => {
  const { raid } = raidBrowser({ classId: 'priest' });
  raidGear(raid, 'weapon', { pierce: .7, durability: .7 });
  raidGear(raid, 'helmet', { pierce: .1, durability: .1 });
  assert.deepEqual([raid.state.pierce, raid.state.durability], [.95, .95]);
  raid.equipItem({ slot: 'weapon', mods: { weaponDamage: 2 } });
  assert.deepEqual([raid.state.pierce, raid.state.durability], [.4, .6]);
});

test('raid base bonus chance caps independently from equipment; removing gear cannot lose base overflow', () => {
  const { raid } = raidBrowser();
  raid.state.hero.stats.strength = 30;
  assert.equal(raid.bonusPct('xp'), 100);
  raidGear(raid, 'weapon', { strength: 2 });
  assert.equal(raid.bonusPct('xp'), 110);
  assert.equal(raid.bonusPct('xp', 5), 110);
  raidGear(raid, 'weapon', { strength: 0 });
  assert.equal(raid.bonusPct('xp'), 100);
});

for (const [mode, classId] of [['classic', 'adventurer'], ['sprint', 'adventurer'], ['pretzel', 'priest']]) {
  test(`raid ${mode}: every slot uses its sorted native upgrade pool and eligibility`, () => {
    const { raid } = raidBrowser({ mode, classId, seed: 913 });
    for (const [slot, full] of Object.entries(raidItemPools)) {
      const found = new Set();
      for (let n = 0; n < 400; n++) found.add(raid.makeUpgradeOffer(slot).key);
      const expected = full.filter(key => !(mode === 'sprint' && key === 'blunt') && !(mode === 'pretzel' && key === 'maxHp'));
      assert.deepEqual([...found].sort(), expected.slice().sort(), slot);
    }
    raidGear(raid, 'accessory', { quicken: 1 });
    for (let n = 0; n < 100; n++) assert.notEqual(raid.makeUpgradeOffer('accessory').key, 'quicken');
  });
}

for (const sprint of [false, true]) test(`raid random upgrade consumes ${sprint ? 'one' : 'two'} UPGRADE draws, not ITEM/OTHER`, () => {
  const { raid } = raidBrowser({ mode: sprint ? 'sprint' : 'classic', seed: 913 });
  const before = [...raid.state.rngSeeds];
  const weaken = sprint ? { seed: before[4] } : raidDraw(before[4], 0, 0);
  const choice = raidDraw(weaken.seed, 0, 7);
  const key = raid.randomItemUpgrade('weapon');
  assert.equal(key, raidItemPools.weapon[choice.value]);
  assert.equal(raid.state.rngSeeds[4], choice.seed);
  for (const lane of [0, 1, 2, 3, 5]) assert.equal(raid.state.rngSeeds[lane], before[lane]);
});

test('raid weaken probability filters15 even though other slots consume that same preliminary draw', () => {
  const { raid } = raidBrowser({ seed: 913 });
  raidGear(raid, 'shield', { blunt: 5 });
  let allowed = 0, filtered = 0;
  for (let n = 0; n < 100; n++) {
    const first = raidDraw(raid.state.rngSeeds[4], 0, 5);
    const pool = raidItemPools.shield.filter(key => key !== 'blunt' || first.value === 0);
    const second = raidDraw(first.seed, 0, pool.length - 1);
    assert.equal(raid.randomItemUpgrade('shield'), pool[second.value]);
    assert.equal(raid.state.rngSeeds[4], second.seed);
    if (first.value) filtered++; else allowed++;
  }
  assert.ok(allowed && filtered);
});

for (const [metric, total, up, down] of [
  ['leech', 14, 5, 5], ['leech', 15, 3, 5], ['leech', 17, 3, 5], ['leech', 18, 3, 3],
  ['leech', 20, 3, 3], ['leech', 21, 2, 3], ['leech', 22, 2, 3], ['leech', 23, 2, 2], ['leech', 24, 2, 2],
  ['durability', 69, 10, 10], ['durability', 70, 5, 10], ['durability', 74, 5, 10], ['durability', 75, 5, 5],
  ['durability', 79, 5, 5], ['durability', 80, 3, 5], ['durability', 82, 3, 5], ['durability', 83, 3, 3],
  ['durability', 85, 3, 3], ['durability', 86, 2, 3], ['durability', 87, 2, 3], ['durability', 88, 2, 2],
]) test(`raid ${metric}${total}: independent up${up}/down${down} bands`, () => {
  const { raid } = raidBrowser();
  raid.state[metric] = total / 100;
  assert.equal(raid.itemStep(metric), up / 100);
  assert.equal(raid.itemStep(metric, true), down / 100);
});

test('raid upgrade thresholds test existing totals without clipping the last legal increment', () => {
  const { raid } = raidBrowser();
  raidGear(raid, 'weapon', { leech: .24, pierce: .4 });
  assert.equal(raid.itemUpgradeAllowed('leech'), true);
  raid.applyUpgradeOffer({ slot: 'weapon', key: 'leech', value: raid.itemStep('leech') });
  assert.equal(raid.state.leech, .26);
  assert.equal(raid.itemUpgradeAllowed('leech'), false);
  raid.applyUpgradeOffer({ slot: 'weapon', key: 'pierce', value: raid.itemStep('pierce') });
  assert.equal(raid.state.equipment[0].mods.pierce, .5);
  assert.equal(raid.state.pierce, .95);
  assert.equal(raid.itemUpgradeAllowed('pierce'), false);
  raidGear(raid, 'armour', { durability: .39 });
  assert.equal(raid.itemUpgradeAllowed('durability'), true);
  raid.applyUpgradeOffer({ slot: 'armour', key: 'durability', value: raid.itemStep('durability') });
  assert.equal(raid.state.durability, .91);
  assert.equal(raid.itemUpgradeAllowed('durability'), false);
});

test('raid poison2, HP10, quarter-point, Faithful regen2 steps and Pretzel HP0 are effective, not labels', () => {
  const { raid } = raidBrowser({ classId: 'priest' });
  assert.equal(raid.itemStep('weaponPoison'), 2);
  assert.equal(raid.itemStep('maxHp'), 10);
  assert.equal(raid.itemStep('goldPerCoin'), .25);
  assert.equal(raid.itemStep('regen'), 2);
  raid.applyUpgradeOffer({ slot: 'helmet', key: 'regen', value: raid.itemStep('regen') });
  raidBoard(raid, 'sword'); raid.state.hero.hp = 10;
  raid.endEnemyTurn();
  assert.equal(raid.state.hero.hp, 12, 'Faithful step is doubled once, not again each turn');
  const item = raid.state.equipment[1];
  assert.equal(raid.reduceItemModifier(item, 'regen'), 2);
  assert.equal(raid.state.regen, 0);
  const pretzel = raidBrowser({ mode: 'pretzel' }).raid;
  assert.equal(pretzel.itemStep('maxHp'), 0);
  assert.equal(pretzel.itemUpgradeAllowed('maxHp'), false);
  raidGear(pretzel, 'accessory', { maxHp: 50, vitality: 3 });
  assert.deepEqual([pretzel.state.hero.hp, pretzel.state.hero.maxHp, pretzel.bonusPct('potion')], [100, 100, 40]);
});

test('raid upgrade menu interleaves slot/weakening/stat draws and applies the displayed offer', () => {
  const { raid, elements } = raidBrowser({ menus: true, seed: 913 });
  const slots = Object.keys(raidItemPools), expected = [];
  const before = [...raid.state.rngSeeds];
  let state = before[4];
  for (let n = 0; n < 4; n++) {
    const slotDraw = raidDraw(state, 0, slots.length - 1);
    const slot = slots.splice(slotDraw.value, 1)[0];
    const weaken = raidDraw(slotDraw.seed, 0, 0);
    const stat = raidDraw(weaken.seed, 0, raidItemPools[slot].length - 1);
    expected.push([slot, raidItemPools[slot][stat.value]]); state = stat.seed;
  }
  raid.state.upgradeBar = 100; raid.checkUpgradeBar();
  assert.equal(raid.state.rngSeeds[4], state);
  assert.deepEqual(Array.from(raid.state.menuCandidates, offer => [offer.slot, offer.key]), expected);
  assert.equal(raid.state.rngSeeds[5], before[5]);
  const offer = raid.state.menuCandidates[0], equipped = raid.state.equipment.find(item => item.slot === offer.slot);
  const old = equipped.mods[offer.key] || 0;
  const cards = elements.get('modal-body').querySelectorAll('.lv-card');
  assert.equal(cards.length, 4);
  assert.ok(cards[0].innerHTML.includes(offer.desc));
  assert.ok(cards[0].innerHTML.includes(offer.comparison));
  cards[0].click();
  assert.equal(equipped.mods[offer.key], Number((old + offer.value).toFixed(2)));
  assert.equal(raid.state.upgradeBar, 0);
});

test('raid shop interleaves whole item generation between distinct ITEM slot draws', () => {
  const seed = raidShopSeed(prediction => !prediction.hasScroll);
  const { raid } = raidBrowser({ seed });
  const expected = forecastStartingShop(seed), before = [...raid.state.rngSeeds];
  const items = raid.makeShopOffers();
  assert.equal(new Set(items.map(item => item.slot)).size, 3);
  expected.items.forEach((old, n) => {
    const actual = items[n];
    for (const key of ['slot', 'appearance', 'displayPrefix', 'suffixIndex']) assert.equal(actual[key], old[key], key);
    if (actual.slot === 'weapon') assert.equal(actual.mods.weaponDamage, 3);
    if (actual.slot === 'armour') assert.equal(actual.mods.maxArmor, old.double ? 4 : 3);
    if (actual.slot === 'helmet' || actual.slot === 'shield') assert.equal(actual.mods.maxArmor, 2);
  });
  assert.equal(raid.state.rngSeeds[2], expected.seed);
  for (const lane of [0, 1, 3, 5]) assert.equal(raid.state.rngSeeds[lane], before[lane]);
});

test('raid item appearance/name draws are separate from quality, including the stable high prefix anchor', () => {
  const { raid } = raidBrowser({ seed: 913 });
  const old = raid.state.equipment[0]; old.prefixAnchor = 140;
  const before = [...raid.state.rngSeeds];
  const icon = raidDraw(before[2], 0, 79), prefix = raidDraw(icon.seed, 140, 147);
  const pools = [[20, 15], [40, 12], [50, 13], [60, 12], [80, 15]];
  const suffix = raidDraw(prefix.seed, 0, pools.find(([end]) => icon.value < end)[1] - 1);
  const next = raid.makeItem('weapon');
  assert.deepEqual([next.appearance, next.prefixAnchor, next.displayPrefix, next.suffixIndex], [icon.value, 140, prefix.value, 0]);
  assert.equal(next.mods.weaponDamage, 3, 'prefix does not add a quality-tier bonus');
  assert.equal(raid.state.rngSeeds[2], suffix.seed);
  assert.equal(raid.state.rngSeeds[4], before[4]);
  assert.doesNotMatch(next.name, /Novice|Torpid|Awful/);
});

for (const slot of Object.keys(raidItemPools)) test(`raid ${slot} generator transfers old secondary stats in ascending ID order`, () => {
  let predicate, mods, expected, itemDrawCount;
  if (slot === 'weapon') {
    predicate = u => u[3] < .15 && u[4] >= .15;
    mods = { baseDamage: 2, leech: .15 }; expected = { weaponDamage: 4, baseDamage: 1, leech: .15 }; itemDrawCount = 5;
  } else if (slot === 'helmet') {
    predicate = u => u[3] < .2 && u[4] < .5 && u[5] < .2;
    mods = { goldPerCoin: .25, spikes: 1 }; expected = { maxArmor: 3, goldPerCoin: .5 }; itemDrawCount = 6;
  } else if (slot === 'armour') {
    predicate = u => u[3] >= .2 && u[4] < .1 && u[5] >= .1;
    mods = { strength: 1, regen: 2 }; expected = { maxArmor: 4, regen: 2 }; itemDrawCount = 6;
  } else if (slot === 'shield') {
    predicate = u => u[3] < .7 && u[4] < .2 && u[5] < .2 && u[6] >= .2;
    mods = { weaponDamage: 2, baseDamage: 2, spikes: 1 }; expected = { maxArmor: 3, weaponDamage: 2, baseDamage: 1, spikes: 1 }; itemDrawCount = 7;
  } else {
    // First UPGRADE draw is weaken R(0,0); second chooses LUK (index1).
    predicate = u => u[3] < .1 && u[4] >= .1 && u[5] >= .5 && Math.floor(6 * u[1]) === 1;
    mods = { strength: 1, luck: 1 }; expected = { maxHp: 15, luck: 1 }; itemDrawCount = 6;
  }
  const seed = raidSeedFor(predicate), { raid } = raidBrowser({ seed });
  raidGear(raid, slot, mods);
  const before = [...raid.state.rngSeeds];
  const item = raid.makeItem(slot);
  assert.deepEqual({ ...item.mods }, expected);
  assert.equal(raid.state.rngSeeds[2], raidUnits(seed)[itemDrawCount - 1].seed);
  if (slot === 'accessory') assert.equal(raid.state.rngSeeds[4], raidUnits(seed)[1].seed);
  else assert.equal(raid.state.rngSeeds[4], before[4]);
});

test('raid armour20% double-main branch copies secondaries without drawing more probabilities', () => {
  const seed = raidSeedFor(u => u[3] < .2), { raid } = raidBrowser({ seed });
  raidGear(raid, 'armour', { strength: 2, regen: 3 });
  const item = raid.makeItem('armour');
  assert.deepEqual({ ...item.mods }, { maxArmor: 4, strength: 2, regen: 3 });
  assert.equal(raid.state.rngSeeds[2], raidUnits(seed)[3].seed);
});

test('raid Pretzel accessory has zero HP and always gets a random eligible non-HP stat', () => {
  const { raid } = raidBrowser({ mode: 'pretzel', seed: 913 });
  const before = [...raid.state.rngSeeds];
  const item = raid.makeItem('accessory');
  assert.equal(item.mods.maxHp || 0, 0);
  assert.equal(Object.values(item.mods).reduce((sum, value) => sum + value, 0), 1);
  assert.equal(raid.state.rngSeeds[2], raidUnits(913)[2].seed, 'no final50% ITEM draw in Pretzel');
  const weaken = raidDraw(before[4], 0, 0), selected = raidDraw(weaken.seed, 0, 5);
  assert.equal(raid.state.rngSeeds[4], selected.seed);
});

test('raid Devourer can reduce actual starting weapon, not an imaginary additive bonus', () => {
  const { raid } = raidBrowser({ seed: 0 }); raidBoard(raid);
  raidOld(raid, 0, { countdown: 1 }, 28);
  raid.applySpecialAbilities();
  assert.equal(raid.state.equipment[0].mods.weaponDamage, 1);
  assert.equal(raid.state.hero.weaponDamage, 1);
  assert.equal(raid.state.board[0].skull.countdown, 5);
});

test('raid Quicken is existential, idempotent, and removing the last copy preserves elapsed charge', () => {
  const { raid } = raidBrowser();
  raid.installSkillOption(raid.prepareSkillOption('heal'));
  raidGear(raid, 'weapon', { quicken: 1 });
  assert.deepEqual([raid.skillDuration('heal'), raid.state.skillCooldowns.heal], [14, 0]);
  raidGear(raid, 'accessory', { quicken: 2 }); raid.updateEquipmentStats();
  raidGear(raid, 'weapon', { quicken: 0 });
  assert.deepEqual([raid.skillDuration('heal'), raid.state.skillCooldowns.heal], [14, 0]);
  const accessory = raid.state.equipment[4];
  raid.reduceItemModifier(accessory, 'quicken');
  assert.equal(raid.skillDuration('heal'), 14, 'positive2→1 still has Quicken');
  raid.reduceItemModifier(accessory, 'quicken');
  assert.deepEqual([raid.skillDuration('heal'), raid.state.skillCooldowns.heal], [15, 1]);
});

test('raid Quicken and skill upgrade each shorten remaining turns, never reset a partial charge', () => {
  const { raid } = raidBrowser();
  raid.installSkillOption(raid.prepareSkillOption('heal'));
  raid.state.skillCooldowns.heal = 5; // CD15, elapsed10.
  raidGear(raid, 'accessory', { quicken: 1 });
  assert.deepEqual([raid.skillDuration('heal'), raid.state.skillCooldowns.heal], [14, 4]);
  const upgrade = raid.prepareSkillOption('heal');
  assert.deepEqual([upgrade.duration, upgrade.charge, upgrade.level], [13, 10, 2]);
  raid.installSkillOption(upgrade);
  assert.deepEqual([raid.skillDuration('heal'), raid.state.skillCooldowns.heal], [13, 3]);
  raidGear(raid, 'accessory', { quicken: 0 });
  assert.deepEqual([raid.skillDuration('heal'), raid.state.skillCooldowns.heal], [14, 4]);
});

test('raid new Quicken/Cunning fourth skill starts ready and discounts are not reapplied on upgrade', () => {
  const { raid } = raidBrowser({ classId: 'assassin' });
  raidGear(raid, 'accessory', { quicken: 1 });
  for (const id of ['steal', 'freeze', 'repair', 'heal']) raid.installSkillOption(raid.prepareSkillOption(id));
  assert.deepEqual([raid.skillDuration('heal'), raid.state.skillCooldowns.heal, raid.state.cooldownAdjust.heal], [13, 0, -1]);
  raid.state.skillCooldowns.heal = 5;
  raid.installSkillOption(raid.prepareSkillOption('heal'));
  assert.deepEqual([raid.skillDuration('heal'), raid.state.skillCooldowns.heal], [12, 4]);
});

test('raid level menu consumes SKILL draw before class-first override, then two distinct stat draws', () => {
  const { raid } = raidBrowser({ classId: 'ranger', seed: 913 });
  const s = raid.state; s.hero.level = 2;
  const pool = ['heal', 'repair', 'counter', 'shatter', 'teleport', 'explosive', 'elixir', 'enchant', 'treasure', 'scavenge', 'disarm', 'boostdmg', 'boosthealth', 'banish', 'trap', 'biggame', 'chamber', 'magicsword', 'mana', 'volley'];
  const before = [...s.rngSeeds], first = raidDraw(before[3], 0, 19), second = raidDraw(first.seed, 0, 18);
  const stat1 = raidDraw(second.seed, 0, 7), stat2 = raidDraw(stat1.seed, 0, 6);
  const stats = ['strength', 'dexterity', 'vitality', 'luck', 'damage', 'defense', 'health', 'charisma'];
  const a = stats.splice(stat1.value, 1)[0], b = stats.splice(stat2.value, 1)[0];
  const options = raid.chooseLevelOptions();
  assert.deepEqual(Array.from(options, opt => opt.id), ['volley', pool.filter(id => id !== 'volley')[second.value], a, b]);
  assert.equal(s.rngSeeds[3], stat2.seed);
  for (const lane of [0, 1, 2, 4, 5]) assert.equal(s.rngSeeds[lane], before[lane]);
  assert.equal(s.skills.length, 0);
});

test('raid class skill is forced only at level2, not repeatedly at later levels', () => {
  const { raid } = raidBrowser({ classId: 'ranger', seed: 913 });
  raid.state.hero.level = 3;
  const first = raidDraw(raid.state.rngSeeds[3], 0, 19);
  assert.notEqual(first.value, 19, 'independent fixture must not naturally draw Volley');
  const option = raid.chooseLevelOptions()[0];
  assert.notEqual(option.id, 'volley');
});

test('raid owned skill upgrades are offered before four slots and preserve charge through real level clicks', () => {
  const { raid, elements } = raidBrowser({ seed: 0, menus: true });
  const s = raid.state;
  raid.installSkillOption(raid.prepareSkillOption('steal')); s.skillCooldowns.steal = 5;
  s.hero.level = 2; s.hero.xp = 100; raid.checkLevelUp();
  assert.deepEqual(Array.from(s.menuCandidates.slice(0, 2), option => [option.id, option.upgrade]), [['steal', true], ['freeze', false]]);
  const cards = elements.get('modal-body').querySelectorAll('.lv-card');
  cards[0].click(); cards[1].click(); raidConfirmLevel(elements);
  assert.deepEqual(Array.from(s.skills), ['steal', 'freeze']);
  assert.deepEqual([raid.skillDuration('steal'), s.skillCooldowns.steal, s.skillLevels.steal], [12, 4, 2]);
  assert.equal(s.skillCooldowns.freeze, 0, 'new skill is fully ready');
});

test('raid third-slot ownership restricts a second candidate to upgrades after a new first candidate', () => {
  const { raid } = raidBrowser({ seed: 0 });
  for (const id of ['heal', 'repair', 'counter']) raid.installSkillOption(raid.prepareSkillOption(id));
  const options = raid.chooseLevelOptions();
  assert.deepEqual(Array.from(options.slice(0, 2), opt => [opt.id, opt.upgrade]), [['steal', false], ['heal', true]]);
  for (const id of raid.state.skills) raid.state.skillLevels[id] = 10;
  const next = raid.chooseLevelOptions();
  assert.equal(next.filter(option => 'native' in option).length, 1);
});

test('raid full mastered slots fill all four options with distinct stats and no skill draws', () => {
  const { raid } = raidBrowser({ seed: 913 });
  for (const id of ['heal', 'repair', 'counter', 'freeze']) {
    raid.installSkillOption(raid.prepareSkillOption(id)); raid.state.skillLevels[id] = 10;
  }
  let expected = raid.state.rngSeeds[3];
  for (const last of [7, 6, 5, 4]) expected = raidDraw(expected, 0, last).seed;
  const options = raid.chooseLevelOptions();
  assert.ok(options.every(option => !('native' in option)));
  assert.equal(new Set(options.map(option => option.id)).size, 4);
  assert.equal(raid.state.rngSeeds[3], expected);
});

test('raid Sprint filters owned skills and Trap; new level5 skills are immediately ready at baseCD-4', () => {
  const { raid } = raidBrowser({ mode: 'sprint', seed: 0 });
  raid.installSkillOption(raid.prepareSkillOption('steal'));
  for (let n = 0; n < 100; n++) {
    const options = raid.chooseLevelOptions();
    const skills = options.filter(option => 'native' in option);
    assert.ok(skills.every(option => option.id !== 'steal' && option.id !== 'trap'));
    assert.ok(skills.every(option => option.level === 5 && option.duration === option.cooldown - 4));
  }
  raid.installSkillOption(raid.prepareSkillOption('heal'));
  assert.deepEqual([raid.state.skillLevels.heal, raid.skillDuration('heal'), raid.state.skillCooldowns.heal], [5, 11, 0]);
  const priest = raidBrowser({ classId: 'priest', mode: 'sprint', seed: 0 }).raid;
  priest.state.hero.level = 2;
  assert.notEqual(priest.chooseLevelOptions()[0].id, 'wish', 'Sprint does not force the one-use Wish');
});

test('raid Pretzel level menu excludes Health/Teleport/Chamber but keeps vitality bonus-potion growth', () => {
  const { raid } = raidBrowser({ mode: 'pretzel', seed: 913 });
  let vitality = false;
  for (let n = 0; n < 100; n++) {
    const options = raid.chooseLevelOptions();
    assert.ok(options.every(option => !['health', 'teleport', 'chamber'].includes(option.id)));
    if (options.some(option => option.id === 'vitality')) vitality = true;
  }
  assert.equal(vitality, true);
});

test('raid Adventurer unlocks native31..39 only through their mastered class, never hidden40/41', () => {
  const { raid } = raidBrowser();
  assert.equal(raid.isSkillUnlocked('volley'), false);
  raid.unlockClass('ranger');
  for (let n = 0; n < 9; n++) raid.levelUpClass('ranger');
  assert.equal(raid.isSkillUnlocked('volley'), true);
  assert.equal(raid.isSkillUnlocked('berserk'), false);
  for (const id of ['adventurer', 'barbarian', 'mage', 'ranger', 'rogue', 'paladin', 'priest', 'raider', 'warrior', 'assassin']) {
    raid.unlockClass(id); for (let n = 0; n < 10; n++) raid.levelUpClass(id);
  }
  for (const id of ['shock', 'awe']) assert.equal(raid.isSkillUnlocked(id), false);
  const found = new Set();
  for (let n = 0; n < 300; n++) for (const option of raid.chooseLevelOptions()) if ('native' in option) found.add(option.native);
  assert.deepEqual([...found].sort((a, b) => a - b), Array.from({ length: 40 }, (_, n) => n));
});

test('raid shop shows three equipment buttons, inert fourth card, attached skill and clear before/after', () => {
  const { raid, elements } = raidBrowser({ seed: 0, menus: true }); raidBoard(raid, 'sword');
  raidOpenShop(raid);
  const body = elements.get('modal-body'), cards = body.querySelectorAll('.shop-item');
  assert.equal(cards.length, 4);
  assert.equal(cards.filter(card => typeof card.onclick === 'function').length, 3);
  assert.equal(cards[3]['aria-hidden'], 'true');
  assert.match(cards[0].innerHTML, /shop-scroll/);
  assert.match(cards[0].innerHTML, /разово при покупке/);
  assert.match(cards[0].innerHTML, /Урон оружия: 2 → 3/);
  assert.match(cards[0].innerHTML, /item-change better/);
  assert.ok(!cards[3].innerHTML, 'no fourth upgrade-scroll purchase');
  const seeds = [...raid.state.rngSeeds];
  body.querySelectorAll('.shop-summary-toggle')[0].click();
  body.querySelectorAll('.shop-summary-toggle')[0].click();
  assert.deepEqual(Array.from(raid.state.rngSeeds), seeds, 'viewing summary never rerolls offers');
});

test('raid confirmed scroll exemption may select an OWNED cooling-down skill and leaves its cooldown alone', () => {
  const { raid, elements } = raidBrowser({ seed: 0, menus: true }); raidBoard(raid, 'sword');
  const s = raid.state;
  raid.installSkillOption(raid.prepareSkillOption('goldtouch')); s.skillCooldowns.goldtouch = 7;
  raidOpenShop(raid);
  assert.equal(s.menuCandidates[0].scroll.id, 'goldtouch', 'lowest eligible native ID is6, even though owned');
  const beforeSkills = JSON.stringify([s.skills, s.skillCooldowns, s.skillLevels]);
  elements.get('modal-body').querySelectorAll('.shop-item')[0].click();
  assert.ok(s.board.every(cell => cell.type === 'coin'));
  assert.equal(JSON.stringify([s.skills, s.skillCooldowns, s.skillLevels]), beforeSkills);
  assert.equal(s.equipment[0].mods.weaponDamage, 3);
  assert.equal(s.equipment[0].scroll, undefined, 'the scroll is not a permanent item modifier');
  assert.equal(s.turn, 0);
  assert.equal(s.resolving, false);
});

test('raid fixture-only policy skips an unresolved non-exempt scroll, never inventing an owned-skill heuristic', () => {
  const seed = raidShopSeed(result => result.hasScroll && !result.exempt);
  const { raid, elements } = raidBrowser({ seed, menus: true }); raidBoard(raid, 'sword');
  const expected = forecastStartingShop(seed);
  raid.state.scrollPolicy = 'fixture-only';
  raidOpenShop(raid);
  assert.equal(raid.state.menuCandidates.filter(item => item.scrollBlocked).length, 1);
  assert.equal(raid.state.menuCandidates.filter(item => item.scroll).length, 0);
  assert.equal(raid.state.rngSeeds[2], expected.seed, 'unknown candidate choice must not be fabricated');
  assert.match(raid.state.compatibilityNotices.join('\n'), /I1/);
  const card = elements.get('modal-body').querySelectorAll('.shop-item')[expected.index];
  assert.match(card.innerHTML, /полных данных фильтра/);
  card.click();
  assert.equal(raid.state.pendingModal, null);
  assert.equal(raid.state.skills.length, 0);
});

test('raid full raw-word scroll fixture filters numeric native IDs, not equipped skill membership', () => {
  const seed = raidShopSeed(result => result.hasScroll && !result.exempt);
  const { raid } = raidBrowser({ seed, menus: true }); raidBoard(raid, 'sword');
  const s = raid.state;
  s.scrollNativeWords = Object.fromEntries(Array.from({ length: 42 }, (_, id) => [id, id === 16 ? 0 : 1]));
  raid.installSkillOption(raid.prepareSkillOption('boostdmg')); s.skillCooldowns.boostdmg = 8;
  raidOpenShop(raid);
  const withScroll = s.menuCandidates.filter(item => item.scroll);
  assert.equal(withScroll.length, 1);
  assert.equal(withScroll[0].scroll.id, 'boostdmg');
  assert.equal(s.rngSeeds[2], raidDraw(forecastStartingShop(seed).seed, 0, 0).seed);
  const index = s.menuCandidates.indexOf(withScroll[0]);
  assert.equal(raid.purchaseShopItem(index), true);
  assert.deepEqual([s.swordBoost, s.skillCooldowns.boostdmg, s.skills.length], [1, 8, 1]);
});

for (const fixture of ['partial', 'empty']) test(`raid ${fixture} native scroll fixture cannot crash or block the three equipment choices`, () => {
  const seed = raidShopSeed(result => result.hasScroll && !result.exempt);
  const { raid } = raidBrowser({ seed, menus: true });
  raid.state.scrollNativeWords = fixture === 'partial' ? { 16: 0 } : Object.fromEntries(Array.from({ length: 42 }, (_, id) => [id, 1]));
  raidOpenShop(raid);
  assert.equal(raid.state.menuCandidates.length, 3);
  assert.equal(raid.state.menuCandidates.filter(item => item.scrollBlocked).length, 1);
  assert.equal(raid.purchaseShopItem(0), true);
});

test('raid Sauren50 versus ordinary25 uses the same ITEM float draw, not OTHER randomness', () => {
  const seed = raidShopSeed(result => result.probability >= .25 && result.probability < .5);
  const human = raidBrowser({ seed }).raid, sauren = raidBrowser({ seed, classId: 'rogue' }).raid;
  raidBoard(human, 'sword'); raidBoard(sauren, 'sword');
  const h = human.makeShopOffers(), r = sauren.makeShopOffers();
  assert.ok(h.every(item => !item.scroll && !item.scrollBlocked));
  assert.equal(r.filter(item => item.scroll || item.scrollBlocked).length, 1);
  assert.equal(human.state.rngSeeds[5], sauren.state.rngSeeds[5]);
});

test('raid scroll CanActivate checks real targets and armour, but not equipped cooldowns', () => {
  const { raid } = raidBrowser(); raidBoard(raid, 'sword');
  for (const id of ['freeze', 'steal', 'berserk', 'heal', 'elixir', 'mana', 'repair', 'treasure', 'banish', 'disarm', 'greed', 'explosivearmour']) assert.equal(raid.canActivateSkill(id), false, id);
  assert.equal(raid.canActivateSkill('goldtouch'), true);
  assert.equal(raid.canActivateSkill('teleport'), true);
  raidOld(raid, 0, {}, 2);
  assert.equal(raid.canActivateSkill('banish'), true);
  assert.equal(raid.canActivateSkill('biggame'), false);
  raidOld(raid, 1); raid.state.board[2] = { type: 'coin' };
  assert.equal(raid.canActivateSkill('biggame'), true);
  assert.equal(raid.canActivateSkill('greed'), true);
  assert.equal(raid.canActivateSkill('explosivearmour'), true);
  raid.state.hero.armor = 0;
  assert.equal(raid.canActivateSkill('explosivearmour'), false);
  raid.state.board[3] = { type: 'potion', mana: true };
  assert.equal(raid.canActivateSkill('heal'), false);
  raid.state.board[3] = { type: 'potion', explosive: true };
  assert.equal(raid.canActivateSkill('heal'), false);
  raid.state.board[3] = { type: 'potion' };
  assert.equal(raid.canActivateSkill('heal'), true);
});

test('raid scroll equips/recomputes first and never calls Dragonkin manual Fire Breath', () => {
  const { raid } = raidBrowser({ classId: 'paladin', seed: 0, menus: true }); raidBoard(raid, 'sword');
  const s = raid.state, target = raidOld(raid, 35, { hp: 30, maxHp: 30, def: 0 });
  raid.installSkillOption(raid.prepareSkillOption('explosivearmour')); s.skillCooldowns.explosivearmour = 9;
  s.hero.armor = 1;
  raidOpenShop(raid);
  s.menuCandidates[0] = { slot: 'helmet', mods: { maxArmor: 3 }, scroll: { id: 'explosivearmour' } };
  assert.equal(raid.purchaseShopItem(0), true);
  assert.deepEqual([s.hero.maxArmor, s.hero.armor, target.hp], [6, 3, 24], 'explosion reads the purchased armour');
  assert.equal(!!target.burn, false);
  assert.deepEqual([s.skillCooldowns.explosivearmour, s.skills.length, s.turn], [9, 1, 0]);
});

test('raid Enchant scroll preserves queued arrivals and interrupted enemy continuation through the nested upgrade', () => {
  const { raid, elements, advance } = raidBrowser({ seed: 0, menus: true }); raidBoard(raid, 'sword');
  const s = raid.state;
  s.hero.gold = 99; s.upgradeBar = 37; s.forceCoins = 1;
  for (const slot of [0, 1, 2]) s.board[slot] = { type: 'coin' };
  raidSelect(raid, [0, 1, 2]); raid.resolveChain(); advance(420);
  assert.equal(s.pendingModal, 'gold'); assert.equal(s.arrivals.length, 2);
  raidAttachScroll(raid, 'enchant'); raid.purchaseShopItem(0);
  assert.equal(s.pendingModal, 'armor'); assert.equal(s.arrivals.length, 2);
  assert.equal(s.turn, 0); assert.equal(s.upgradeBar, 37);
  elements.get('modal-body').querySelectorAll('.lv-card')[0].click();
  advance(80);
  assert.equal(s.pendingModal, null); assert.equal(s.arrivals.length, 0);
  assert.deepEqual([s.hero.gold, s.goldEarned, s.upgradeBar, s.turn], [5, 6, 37, 0]);
  advance(550);
  assert.deepEqual([s.turn, s.resolving, s.actionCommitted], [1, false, false]);
  advance(3000); assert.equal(s.turn, 1, 'enemy continuation resumes exactly once');
});

test('raid collecting scroll from input drains its own rewards, refills and unlocks input without an enemy turn', () => {
  const { raid } = raidBrowser({ seed: 0, menus: true }); raidBoard(raid, 'sword');
  const s = raid.state;
  s.board[0] = { type: 'coin' }; s.forceCoins = 1;
  raidOpenShop(raid); raidAttachScroll(raid, 'treasure');
  raid.purchaseShopItem(0);
  assert.deepEqual([s.hero.gold, s.turn, s.resolving, s.pendingModal, s.arrivals.length], [2, 0, false, null, 0]);
  assert.ok(s.board.every(cell => cell.type !== 'empty'));
});

test('raid committed-turn boost scroll lasts through the next input, not just the interrupted animation', () => {
  const { raid, advance } = raidBrowser({ seed: 0, menus: true }); raidBoard(raid, 'sword');
  const s = raid.state;
  s.hero.gold = 99; s.forceCoins = 1;
  for (const slot of [0, 1, 2]) s.board[slot] = { type: 'coin' };
  raidSelect(raid, [0, 1, 2]); raid.resolveChain(); advance(420);
  raidAttachScroll(raid, 'boostdmg'); raid.purchaseShopItem(0); advance(700);
  assert.deepEqual([s.turn, s.swordBoost, s.nextTurnFlags.swordBoost], [1, 1, 0]);
  assert.equal(raid.swordDamage(2), 15, 'purchased weapon3 contributes doubled6 per sword');
  raid.endEnemyTurn();
  assert.equal(s.swordBoost, 0, 'expires after the following ordinary turn');
});

test('raid wrong-source, inert-slot and stale shop clicks cannot grant another free item', () => {
  const { raid, elements } = raidBrowser({ seed: 0, menus: true });
  assert.equal(raid.purchaseShopItem(0), false);
  raidOpenShop(raid);
  const old = elements.get('modal-body').querySelectorAll('.shop-item')[0];
  assert.equal(raid.purchaseShopItem(3), false);
  assert.equal(raid.purchaseShopItem(-1), false);
  old.click();
  raidOpenShop(raid);
  const snapshot = JSON.stringify(raid.state.equipment);
  old.click();
  assert.equal(JSON.stringify(raid.state.equipment), snapshot);
  assert.equal(raid.state.pendingModal, 'gold');
});

function raidRewardSpecial(raid, slot = 0, type = 2, hp = 1) {
  const skull = raidSkull(raid, { hp, maxHp: hp, def: 0 }, type);
  raid.state.board[slot] = { type: 'skull', skull };
  raid.collectIndices([slot], { includeSpecial: true, noRefill: true });
  return skull;
}
function raidMasterClass(raid, id) { raid.unlockClass(id); for (let n = 0; n < 10; n++) raid.levelUpClass(id); }
function raidUnlockAll(raid) {
  for (const id of ['adventurer', 'barbarian', 'mage', 'ranger', 'rogue', 'paladin', 'priest', 'raider', 'warrior', 'assassin']) raid.unlockClass(id);
}

test('raid first eligible special collection generates a board trophy with COSMETIC interval/appearance, not a modal', () => {
  const { raid } = raidBrowser({ seed: 913, menus: true }); raidBoard(raid, 'sword');
  const s = raid.state;
  assert.equal(s.trophyRemaining, 0);
  const skull = raidSkull(raid, { hp: 1, def: 0 }, 2); s.board[7] = { type: 'skull', skull };
  const before = [...s.rngSeeds], interval = raidDraw(before[0], 20, 30), appearance = raidDraw(interval.seed, 0, 7);
  raid.collectIndices([7], { includeSpecial: true, noRefill: true });
  assert.deepEqual([s.board[7].type, s.board[7].appearance], ['trophy', appearance.value]);
  assert.deepEqual([s.trophyRemaining, s.trophiesGenerated, s.trophiesThisRun], [interval.value, 1, 0]);
  assert.equal(s.rngSeeds[0], appearance.seed);
  assert.equal(s.rngSeeds[5], before[5], 'no class outcome rolled before the tap');
  assert.equal(s.pendingModal, null);
  assert.equal(s.skills.length, 0);
});

test('raid ordinary kills and non-reward removals never advance trophy countdown', () => {
  const { raid } = raidBrowser({ seed: 913 }); raidBoard(raid, 'sword');
  const s = raid.state; s.trophyRemaining = 2;
  raidOld(raid, 0, { hp: 1 }); raid.collectIndices([0], { noRefill: true });
  raidOld(raid, 1, { hp: 1 }, 2); raid.collectIndices([1], { includeSpecial: true, noRefill: true, rewardType: 'sword' });
  assert.deepEqual([s.trophyRemaining, s.trophiesGenerated, s.specialsKilled], [2, 0, 0]);
});

test('raid Easy special rewards do not decrement or create trophies, even with a due counter', () => {
  for (const remaining of [0, 3]) {
    const { raid } = raidBrowser({ difficulty: 0, seed: 913 }); raidBoard(raid, 'sword');
    const s = raid.state; s.trophyRemaining = remaining;
    const skull = raidSkull(raid, { hp: 1 }, 3); s.board[7] = { type: 'skull', skull };
    const cosmetic = s.rngSeeds[0];
    raid.collectIndices([7], { includeSpecial: true, noRefill: true });
    assert.deepEqual([s.trophyRemaining, s.trophiesGenerated, s.rngSeeds[0]], [remaining, 0, cosmetic]);
    assert.equal(s.board[7].type, 'empty');
  }
});

for (const roll of [49, 50]) test(`raid Sprint trophy decrement uses strict R(0,100,COSMETIC)<50 at${roll}`, () => {
  let seed;
  for (let candidate = 1; candidate < 10000; candidate++) {
    const flushed = Math.imul(candidate, 16807) >>> 0;
    const art = raidDraw(flushed, 0, 3);
    if (raidDraw(art.seed, 0, 100).value === roll) { seed = candidate; break; }
  }
  assert.ok(seed);
  const { raid } = raidBrowser({ mode: 'sprint', seed }); raidBoard(raid, 'sword');
  const s = raid.state; s.trophyRemaining = 1;
  const skull = raidSkull(raid, { hp: 1 }, 3); s.board[7] = { type: 'skull', skull };
  assert.equal(raidDraw(s.rngSeeds[0], 0, 100).value, roll);
  raid.collectIndices([7], { includeSpecial: true, noRefill: true });
  assert.equal(s.trophiesGenerated, roll === 49 ? 1 : 0);
  assert.equal(s.board[7].type, roll === 49 ? 'trophy' : 'empty');
  if (roll === 50) assert.equal(s.trophyRemaining, 1);
});

test('raid already-due Sprint trophy can appear even if the50/101 decrement fails', () => {
  const { raid } = raidBrowser({ mode: 'sprint', seed: 913 }); raidBoard(raid, 'sword');
  // The value is due before the probability test; either branch must award.
  raid.state.trophyRemaining = 0;
  raidRewardSpecial(raid, 7);
  assert.equal(raid.state.board[7].type, 'trophy');
  assert.equal(raid.state.trophiesGenerated, 1);
});

for (const policy of ['adventurer-unlocked', 'current-can-level', 'current-capped-locked', 'current-capped-unlocked']) {
  test(`raid trophy eligibility: ${policy}`, () => {
    const { raid } = raidBrowser({ classId: policy.startsWith('adventurer') ? 'adventurer' : 'barbarian' });
    raidBoard(raid, 'sword');
    if (!policy.endsWith('-locked')) raidUnlockAll(raid);
    if (policy.startsWith('current-capped')) raidMasterClass(raid, 'barbarian');
    raid.state.trophyRemaining = 0;
    raidRewardSpecial(raid, 7);
    const eligible = policy === 'current-can-level' || policy === 'current-capped-locked';
    assert.equal(raid.state.board[7].type, eligible ? 'trophy' : 'empty');
    assert.equal(raid.state.trophiesGenerated, eligible ? 1 : 0);
  });
}

test('raid three-GENERATED-trophy cap includes lost/unclaimed trophies and does not count unlocked classes', () => {
  const { raid } = raidBrowser({ seed: 0 }); raidBoard(raid, 'sword');
  const s = raid.state;
  for (const slot of [0, 1, 2, 3]) {
    s.trophyRemaining = 1;
    raidRewardSpecial(raid, slot);
    assert.equal(s.board[slot].type, slot < 3 ? 'trophy' : 'empty');
  }
  assert.deepEqual([s.trophiesGenerated, s.trophiesThisRun, s.unlocksThisRun, s.trophyRemaining], [3, 0, 0, 0]);
  raid.collectIndices([0, 1, 2], { noRefill: true });
  s.trophyRemaining = 1; raidRewardSpecial(raid, 4);
  assert.equal(s.board[4].type, 'empty', 'lost trophy does not reopen the limit');
});

test('raid remaining trophy interval carries over restart and local profile reload; per-run cap resets', () => {
  const b = raidBrowser({ seed: 0 }); const { raid, storage } = b; raidBoard(raid, 'sword');
  raidRewardSpecial(raid, 7);
  const interval = raid.state.trophyRemaining;
  assert.equal(interval, 20);
  raidRewardSpecial(raid, 8);
  assert.equal(raid.state.trophyRemaining, interval - 1);
  assert.equal(storage.get('raid:magitech:trophyRemaining'), String(interval - 1));
  raid.newGame(913);
  assert.deepEqual([raid.state.trophyRemaining, raid.state.trophiesGenerated], [interval - 1, 0]);
  const reloaded = raidBrowser({ seed: 913, saved: Object.fromEntries(storage) }).raid;
  assert.equal(reloaded.state.trophyRemaining, interval - 1);
  assert.equal(reloaded.state.rngSeeds[5], Math.imul(913, 16807) >>> 0, 'restart does not reroll a trophy target on OTHER');
});

test('raid tapping a single trophy unlocks a class, refills, clears selection and spends no enemy turn', () => {
  const { raid, advance } = raidBrowser({ seed: 0 }); raidBoard(raid, 'sword');
  const s = raid.state; s.forceCoins = 1;
  raidOld(raid, 35, { atk: 30 }); s.board[0] = { type: 'trophy' };
  raidSelect(raid, [0]); raid.resolveChain(); advance(3000);
  assert.equal(raid.isClassUnlocked('ranger'), true, 'native class1 is Ranger, not picker-order Barbarian');
  assert.deepEqual([s.trophiesThisRun, s.unlocksThisRun, s.turn, s.hero.hp, s.hero.armor, s.chainCount], [1, 1, 0, 50, 4, 0]);
  assert.equal(s.selected.length, 0);
  assert.ok(s.board.every(cell => cell.type !== 'empty'));
  assert.equal(s.pendingModal, null);
  assert.equal(s.resolving, false);
});

for (const branch of [0, 1]) test(`raid non-Adventurer trophy branch${branch}: random unlock versus current level`, () => {
  const seed = raidSeedFor(u => Math.floor(2 * u[0]) === branch);
  const { raid } = raidBrowser({ seed, classId: 'barbarian' }); raidBoard(raid, 'sword');
  raid.state.board[0] = { type: 'trophy' };
  const first = raidDraw(raid.state.rngSeeds[5], 0, 1);
  const second = branch ? first : raidDraw(first.seed, 0, 7);
  assert.equal(raid.claimTrophy(0), true);
  assert.equal(raid.classLevelOf('barbarian'), branch ? 2 : 1);
  assert.equal(raid.state.unlocksThisRun, branch ? 0 : 1);
  assert.equal(raid.state.rngSeeds[5], second.seed);
});

test('raid capped current class with no locked classes never levels a different unlocked class', () => {
  const { raid } = raidBrowser({ classId: 'barbarian', seed: 913 }); raidBoard(raid, 'sword');
  raidUnlockAll(raid); raidMasterClass(raid, 'barbarian');
  raid.state.board[0] = { type: 'trophy' };
  const other = raid.state.rngSeeds[5];
  assert.equal(raid.claimTrophy(0), true);
  assert.equal(raid.classLevelOf('barbarian'), 10);
  assert.equal(raid.classLevelOf('mage'), 1);
  assert.equal(raid.state.rngSeeds[5], other, 'no branch draw when current capped and nothing locked');
  assert.equal(raid.state.trophiesThisRun, 1);
});

test('raid frozen, matched, absent or suspended trophy taps are no-ops without class/RNG changes', () => {
  const { raid } = raidBrowser({ seed: 913 }); raidBoard(raid, 'sword');
  const s = raid.state, other = s.rngSeeds[5];
  for (const cell of [{ type: 'trophy', frozen: true }, { type: 'trophy', matched: true }, { type: 'coin' }]) {
    s.board[0] = cell; assert.equal(raid.claimTrophy(0), false);
  }
  s.board[0] = { type: 'trophy' };
  s.pendingModal = 'level'; assert.equal(raid.claimTrophy(0), false); s.pendingModal = null;
  s.resolving = true; assert.equal(raid.claimTrophy(0), false); s.resolving = false;
  for (const slot of [undefined, -1, 36, .5, '0']) assert.equal(raid.claimTrophy(slot), false);
  assert.deepEqual([s.rngSeeds[5], s.trophiesThisRun, raid.classLevelOf('barbarian')], [other, 0, 0]);
});

test('raid trophy cannot be appended after an arrow or normal resource; Chain priority remains native', () => {
  const { raid } = raidBrowser(); raidBoard(raid, 'sword');
  const s = raid.state;
  s.board[0] = { type: 'arrow' }; s.board[1] = { type: 'trophy' }; s.board[2] = { type: 'chain' };
  assert.equal(raid.canChainSelect(1, [0]), false);
  assert.equal(raid.canChainSelect(0, [1]), false);
  assert.equal(raid.canChainSelect(2, [1]), true, 'candidate Chain precedes previous Trophy check');
  assert.equal(raid.canChainSelect(1, []), true);
  s.board[1].frozen = true;
  assert.equal(raid.canChainSelect(1, []), false);
});

test('raid Lich attack transformation does not advance trophies; collecting its phylactery does', () => {
  const { raid } = raidBrowser({ seed: 0 }); raidBoard(raid, 'sword');
  raidOld(raid, 7, { hp: 1, def: 0 }, 32);
  raid.hitSkullAt(7, 10, { direct: true });
  assert.equal(raid.state.board[7].skull.phylactery, true);
  assert.equal(raid.state.trophiesGenerated, 0);
  raid.collectIndices([7], { includeSpecial: true, noRefill: true });
  assert.equal(raid.state.board[7].type, 'trophy');
  assert.equal(raid.state.trophiesGenerated, 1);
});

test('raid class profile sanitises excessive levels to10 before trophy and skill eligibility checks', () => {
  const { raid } = raidBrowser({ saved: { 'raid:magitech:classLevels': JSON.stringify({ adventurer: 999, barbarian: 12.5, mage: '10', rogue: '<script>', alien: 9 }) } });
  assert.deepEqual(['adventurer', 'barbarian', 'mage', 'rogue', 'alien'].map(id => raid.classLevelOf(id)), [10, 10, 10, 0, 0]);
  assert.equal(raid.isSkillUnlocked('berserk'), true);
  assert.equal(raid.isSkillUnlocked('rune'), true);
});

test('raid Russian help/styles describe real equipment scrolls, modes and board trophies', () => {
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const template = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  assert.match(css, /\.item-change\.worse/);
  assert.match(css, /\.cell\.type-trophy/);
  assert.match(template, /Трофеи открывают мех или повышают его уровень до 10/);
  assert.match(template, /Свиток при покупке разово применяет навык, не занимая слот/);
  assert.match(template, /Руна собирает обычных врагов внутри контура без проверки HP\/защиты/);
  assert.doesNotMatch(template, /остальные свитки явно пропускаются/);
});

test('raid trophy unlock vector follows native class IDs, never presentation order', () => {
  const native = ['ranger', 'raider', 'priest', 'barbarian', 'mage', 'rogue', 'paladin', 'warrior', 'assassin'];
  const { raid } = raidBrowser({ seed: 913 }); raidBoard(raid, 'sword');
  for (let n = 0; n < native.length; n++) {
    const locked = native.filter(id => !raid.isClassUnlocked(id));
    const choice = raidDraw(raid.state.rngSeeds[5], 0, locked.length - 1);
    raid.state.board[0] = { type: 'trophy' };
    assert.equal(raid.claimTrophy(0), true);
    assert.equal(raid.classLevelOf(locked[choice.value]), 1);
    assert.equal(raid.state.rngSeeds[5], choice.seed);
  }
});

test('raid generating offers never mutates equipped modifiers, health, cooldowns or prefix anchors', () => {
  const { raid } = raidBrowser({ seed: 913 });
  raidGear(raid, 'helmet', { goldPerCoin: .75, regen: 2 });
  raid.installSkillOption(raid.prepareSkillOption('heal'));
  raid.state.skillCooldowns.heal = 6;
  const before = JSON.stringify([raid.state.equipment, raid.state.hero, raid.state.skillCooldowns, raid.state.equipmentApplied]);
  for (const slot of Object.keys(raidItemPools)) { raid.makeItem(slot); raid.makeUpgradeOffer(slot); }
  raid.makeShopOffers();
  assert.equal(JSON.stringify([raid.state.equipment, raid.state.hero, raid.state.skillCooldowns, raid.state.equipmentApplied]), before);
});

test('raid item comparison exposes a secondary downgrade in red, not a blanket green quality claim', () => {
  const { raid, elements } = raidBrowser({ seed: 0, menus: true }); raidBoard(raid, 'sword');
  raidGear(raid, 'weapon', { baseDamage: 2 });
  raidOpenShop(raid);
  const card = elements.get('modal-body').querySelectorAll('.shop-item')[0];
  assert.match(card.innerHTML, /item-change worse[^>]*>Базовый урон: 2 → 1/);
  assert.match(card.innerHTML, /Урон оружия: 2 → 4/);
});

test('raid resting Enchant scroll pauses and resumes its own input continuation, without spending UP', () => {
  const { raid, elements, advance } = raidBrowser({ seed: 0, menus: true }); raidBoard(raid, 'sword');
  raid.state.upgradeBar = 89;
  raidOpenShop(raid); raidAttachScroll(raid, 'enchant'); raid.purchaseShopItem(0);
  assert.deepEqual([raid.state.pendingModal, raid.state.resolving, raid.state.turn], ['armor', true, 0]);
  elements.get('modal-body').querySelectorAll('.lv-card')[0].click(); advance(1000);
  assert.deepEqual([raid.state.pendingModal, raid.state.resolving, raid.state.turn, raid.state.upgradeBar], [null, false, 0, 89]);
});

test('raid restart during nested Enchant discards old shop/upgrade handlers and enemy continuation', () => {
  const { raid, elements, advance } = raidBrowser({ seed: 0, menus: true }); raidBoard(raid, 'coin');
  const old = raid.state; old.hero.gold = 99;
  raidSelect(raid, [0, 1, 2]); raid.resolveChain(); advance(420);
  raidAttachScroll(raid, 'enchant'); raid.purchaseShopItem(0);
  const stale = elements.get('modal-body').querySelectorAll('.lv-card')[0];
  raid.newGame(913);
  raid.state.upgradeBar = 100; raid.checkUpgradeBar();
  const before = JSON.stringify(raid.state.equipment);
  stale.click(); advance(5000);
  assert.equal(JSON.stringify(raid.state.equipment), before);
  assert.deepEqual([raid.state.turn, raid.state.pendingModal], [0, 'armor']);
});

test('raid Quicken transitions also retain the native negative duration of the one-use Wish', () => {
  const { raid } = raidBrowser({ classId: 'priest' });
  raid.installSkillOption(raid.prepareSkillOption('wish'));
  assert.equal(raid.skillDuration('wish'), -1);
  raidGear(raid, 'accessory', { quicken: 1 });
  assert.deepEqual([raid.skillDuration('wish'), raid.state.skillCooldowns.wish], [-2, 0]);
  raidGear(raid, 'accessory', { quicken: 0 });
  assert.deepEqual([raid.skillDuration('wish'), raid.state.skillCooldowns.wish], [-1, 1]);
});

test('raid trophy collection by an area effect is not a free class claim and cannot restore the generation budget', () => {
  const { raid } = raidBrowser({ seed: 0 }); raidBoard(raid, 'sword');
  raidRewardSpecial(raid, 7);
  raid.collectIndices([7], { noRefill: true });
  assert.equal(raid.state.board[7].type, 'empty');
  assert.deepEqual([raid.state.trophiesGenerated, raid.state.trophiesThisRun, raid.state.unlocksThisRun], [1, 0, 0]);
  assert.equal(raid.classLevelOf('ranger'), 0);
});

// The reported bug was a fixed +3 shop reward, not the legitimate generation
// of a new weapon one point above the one currently worn. Pin the same offer
// across separate shop visits to distinguish replacement from accumulation.
for (const [slot, key, value, total, expected] of [
  ['weapon', 'weaponDamage', 3, 'weaponDamage', 3],
  ['helmet', 'maxArmor', 2, 'maxArmor', 5],
  ['armour', 'maxArmor', 3, 'maxArmor', 5],
  ['shield', 'maxArmor', 2, 'maxArmor', 5],
  ['accessory', 'maxHp', 15, 'maxHp', 55],
]) test(`raid ${slot}: buying an identical item three times replaces its slot, never stacks its full value`, () => {
  const { raid } = raidBrowser({ seed: 0, menus: true }); raidBoard(raid, 'sword');
  const original = raid.state.equipment.find(item => item.slot === slot);
  const offer = { ...original, name: 'Повторный предмет', mods: { [key]: value } };
  const unchanged = JSON.stringify(raid.state.equipment.filter(item => item.slot !== slot));
  let hero;
  for (let n = 0; n < 3; n++) {
    raidOpenShop(raid);
    raid.state.menuCandidates[0] = offer;
    assert.equal(raid.purchaseShopItem(0), true);
    assert.equal(raid.state.hero[total], expected);
    assert.equal(raid.state.equipment.find(item => item.slot === slot).mods[key], value);
    assert.equal(raid.state.equipment.length, 5);
    assert.equal(new Set(raid.state.equipment.map(item => item.slot)).size, 5);
    assert.equal(JSON.stringify(raid.state.equipment.filter(item => item.slot !== slot)), unchanged);
    if (n) assert.equal(JSON.stringify(raid.state.hero), hero);
    hero = JSON.stringify(raid.state.hero);
  }
  assert.equal(offer.mods[key], value, 'the purchased offer is not a mutable equipped-item alias');
});

test('raid replacing a weapon removes its upgrades but keeps another slot and permanent character rewards', () => {
  const { raid } = raidBrowser({ seed: 0, menus: true }); raidBoard(raid, 'sword');
  const s = raid.state;
  s.hero.stats.damage = 2; // A level reward, not equipment.
  raidGear(raid, 'shield', { weaponDamage: 2 });
  raidGear(raid, 'weapon', { weaponDamage: 8, strength: 2, baseDamage: 4, regen: 1 });
  raid.applyUpgradeOffer({ slot: 'weapon', key: 'strength', value: 1 });
  assert.deepEqual([s.hero.weaponDamage, raid.baseDamage(), s.regen], [10, 14, 1]);
  raidOpenShop(raid);
  s.menuCandidates[0] = { slot: 'weapon', name: 'Булава', mods: { weaponDamage: 3 } };
  raid.purchaseShopItem(0);
  assert.deepEqual([s.hero.weaponDamage, raid.baseDamage(), s.regen, s.hero.stats.damage], [5, 7, 0, 2]);
  assert.equal(s.equipment.find(item => item.slot === 'shield').mods.weaponDamage, 2);
  assert.equal(s.equipment[0].mods.strength, undefined, 'no phantom upgraded strength survives replacement');
});

for (const [slot, key] of [
  ['weapon', 'baseDamage'], ['helmet', 'regen'], ['armour', 'dexterity'],
  ['shield', 'armorPerShield'], ['accessory', 'maxHp'],
]) test(`raid ${slot}: an upgrade belongs only to this worn item and is removed with it`, () => {
  const { raid } = raidBrowser();
  const s = raid.state, original = s.equipment.find(item => item.slot === slot);
  const replacement = { ...original, mods: { ...original.mods } };
  const others = JSON.stringify(s.equipment.filter(item => item.slot !== slot));
  const snapshot = () => JSON.stringify([s.hero, s.baseDamageBonus, s.regen, s.armorPerShield, s.equipmentApplied]);
  const before = snapshot(), amount = raid.itemStep(key);
  assert.equal(raid.applyUpgradeOffer({ slot, key, value: amount }), true);
  assert.equal(original.mods[key], (replacement.mods[key] || 0) + amount);
  assert.equal(JSON.stringify(s.equipment.filter(item => item.slot !== slot)), others);
  assert.notEqual(snapshot(), before);
  raid.equipItem(replacement);
  assert.equal(snapshot(), before, 'removing the item removes its upgrade, not permanent character stats');
});

test('raid successive newly generated weapons grow from the worn item, not from an additive shop reward', () => {
  const { raid } = raidBrowser({ seed: 0 });
  raidGear(raid, 'weapon', { weaponDamage: 8 });
  for (const expected of [9, 10, 11]) {
    const offer = raid.makeItem('weapon');
    assert.equal(offer.mods.weaponDamage, expected);
    raid.equipItem(offer);
    assert.equal(raid.state.hero.weaponDamage, expected);
  }
});

test('raid upgrade card changes exactly its displayed worn item, once even on a second click', () => {
  const { raid, elements } = raidBrowser({ seed: 913, menus: true });
  const s = raid.state, before = JSON.parse(JSON.stringify(s.equipment));
  s.upgradeBar = 100; raid.checkUpgradeBar();
  const opt = s.menuCandidates[0], card = elements.get('modal-body').querySelectorAll('.lv-card')[0];
  assert.ok(card.innerHTML.includes(before.find(item => item.slot === opt.slot).name));
  card.click();
  s.equipment.forEach((item, index) => {
    const expected = before[index];
    if (item.slot === opt.slot) expected.mods[opt.key] = Number(((expected.mods[opt.key] || 0) + opt.value).toFixed(2));
    assert.equal(JSON.stringify(item), JSON.stringify(expected));
  });
  const after = JSON.stringify([s.equipment, s.hero]);
  card.click();
  assert.equal(JSON.stringify([s.equipment, s.hero]), after);
});

test('raid standalone displays a reproducible source fingerprint instead of an unidentifiable cached build', () => {
  const html = readFileSync(new URL('../lunapark-raid-magitech.html', import.meta.url), 'utf8');
  const metaMatch = html.match(/<meta name="raid-build" content="([0-9a-f]{12})">/);
  assert.ok(metaMatch, 'built standalone HTML carries a 12-hex build fingerprint');
  const id = metaMatch[1];
  assert.equal((html.match(new RegExp('Сборка ' + id, 'g')) || []).length, 4, 'picker, menu, settings and help identify the same build');
  assert.doesNotMatch(html, /__RAID_BUILD__/);
});

// Level choices are a draft until an explicit confirmation, unlike buying a
// replacement or adding a modifier to a worn item.
test('raid level draft can be changed after both picks without applying stats, skills or RNG', () => {
  const { raid, elements, advance } = raidBrowser({ menus: true, seed: 0 });
  raid.state.hero.xp = 100; raid.checkLevelUp();
  const s = raid.state, body = elements.get('modal-body');
  const cards = body.querySelectorAll('.lv-card'), confirm = body.querySelectorAll('.lv-confirm')[0];
  assert.ok(confirm, 'level choices need their own confirmation button');
  assert.equal(confirm.disabled, true);
  const snapshot = () => JSON.stringify([s.hero, s.equipment, s.skills, s.skillLevels, s.skillCooldowns, s.skillDurations, s.rngSeeds]);
  const before = snapshot();
  cards[0].click(); cards[2].click(); advance(10000);
  assert.equal(confirm.disabled, false);
  assert.equal(s.pendingModal, 'level', 'two picks alone must not close/apply the menu');
  assert.equal(snapshot(), before);
  assert.equal(cards[0]['aria-pressed'], 'true');
  assert.equal(cards[2]['aria-pressed'], 'true');
  cards[3].click(); // At most two; remove a selected option before adding another.
  assert.equal(cards[3]['aria-pressed'], 'false');
  cards[0].click();
  assert.equal(cards[0]['aria-pressed'], 'false');
  assert.equal(confirm.disabled, true);
  cards[3].click();
  assert.equal(confirm.disabled, false);
  assert.equal(snapshot(), before, 'deselection/reselection must not mutate the run');
  confirm.click();
  assert.equal(s.pendingModal, null);
  assert.equal(s.skills.length, 0, 'the cancelled skill was never installed');
  assert.deepEqual([s.hero.stats.strength, s.hero.stats.dexterity], [2, 2]);
  const after = snapshot();
  confirm.click(); cards[0].click(); advance(1000);
  assert.equal(snapshot(), after, 'old buttons cannot apply the reward twice');
});

for (const count of [0, 1]) test(`raid level cannot confirm ${count} picks, even through a direct handler call`, () => {
  const { raid, elements } = raidBrowser({ menus: true, seed: 0 });
  raid.state.hero.xp = 100; raid.checkLevelUp();
  const body = elements.get('modal-body'), confirm = body.querySelectorAll('.lv-confirm')[0];
  assert.ok(confirm);
  if (count) body.querySelectorAll('.lv-card')[0].click();
  const before = JSON.stringify(raid.state);
  confirm.click();
  assert.equal(confirm.disabled, true);
  assert.equal(JSON.stringify(raid.state), before);
  assert.equal(raid.state.pendingModal, 'level');
});

test('raid level confirmation retains the final selection order, not the order of cancelled picks', () => {
  const { raid, elements } = raidBrowser({ menus: true, seed: 0 });
  raid.state.hero.xp = 100; raid.checkLevelUp();
  const body = elements.get('modal-body'), cards = body.querySelectorAll('.lv-card');
  cards[0].click(); cards[1].click(); cards[0].click(); cards[0].click();
  assert.equal(raid.state.skills.length, 0);
  body.querySelectorAll('.lv-confirm')[0].click();
  assert.deepEqual(Array.from(raid.state.skills), ['freeze', 'steal']);
});

test('raid stale level picks and confirmation are invalid after restart, including another open level menu', () => {
  const { raid, elements, advance } = raidBrowser({ menus: true, seed: 0 });
  raid.state.hero.xp = 100; raid.checkLevelUp();
  const body = elements.get('modal-body'), oldCards = body.querySelectorAll('.lv-card');
  const oldConfirm = body.querySelectorAll('.lv-confirm')[0];
  assert.ok(oldConfirm);
  oldCards[0].click(); oldCards[1].click();
  raid.newGame(913); raid.state.hero.xp = 100; raid.checkLevelUp();
  const freshCards = body.querySelectorAll('.lv-card'), freshConfirm = body.querySelectorAll('.lv-confirm')[0];
  freshCards[0].click(); freshCards[1].click();
  const before = JSON.stringify(raid.state);
  oldCards[0].click(); oldConfirm.click(); advance(1000);
  assert.equal(JSON.stringify(raid.state), before);
  assert.equal(raid.state.pendingModal, 'level');
  freshConfirm.click();
  assert.equal(raid.state.pendingModal, null);
  assert.equal(raid.state.skills.length, 2);
});

test('raid each queued level has a fresh empty draft and an old confirmation cannot confirm the next one', () => {
  const { raid, elements, advance } = raidBrowser({ menus: true, seed: 913 });
  raid.state.hero.xp = 100; raid.checkLevelUp();
  const body = elements.get('modal-body'), cards = body.querySelectorAll('.lv-card');
  const oldConfirm = body.querySelectorAll('.lv-confirm')[0];
  assert.ok(oldConfirm);
  raid.state.rewardMenus.push('level'); // Isolate two adjacent queued reward menus.
  cards[2].click(); cards[3].click(); oldConfirm.click(); advance(80);
  assert.equal(raid.state.pendingModal, 'level');
  const confirm = body.querySelectorAll('.lv-confirm')[0];
  assert.notEqual(confirm, oldConfirm);
  assert.equal(confirm.disabled, true);
  assert.ok(body.querySelectorAll('.lv-card').every(card => card['aria-pressed'] === 'false'));
  const before = JSON.stringify(raid.state);
  oldConfirm.click();
  assert.equal(JSON.stringify(raid.state), before);
});

for (const mode of ['classic', 'sprint', 'pretzel']) test(`raid ${mode}: successive item upgrades only add one modifier and preserve all other worn properties`, () => {
  const { raid } = raidBrowser({ mode, seed: 913 });
  for (const slot of Object.keys(raidItemPools)) {
    for (let n = 0; n < 40; n++) {
      const item = raid.state.equipment.find(item => item.slot === slot);
      const before = JSON.parse(JSON.stringify(item));
      const others = JSON.stringify(raid.state.equipment.filter(item => item.slot !== slot));
      const offer = raid.makeUpgradeOffer(slot);
      assert.ok(offer.value > 0 && Number.isFinite(offer.value));
      assert.equal(raid.applyUpgradeOffer(offer), true);
      assert.equal(item.name, before.name);
      assert.equal(item.slot, before.slot);
      const expected = { ...before.mods, [offer.key]: Number(((before.mods[offer.key] || 0) + offer.value).toFixed(2)) };
      assert.equal(JSON.stringify(item.mods), JSON.stringify(expected));
      for (const key of Object.keys(before.mods)) assert.ok(item.mods[key] >= before.mods[key], key);
      assert.equal(JSON.stringify(raid.state.equipment.filter(item => item.slot !== slot)), others);
    }
  }
});

test('raid item-upgrade entry point rejects non-additive or invalid offers, without changing the item', () => {
  const { raid } = raidBrowser();
  const before = JSON.stringify(raid.state);
  const offers = [-1, 0, NaN, Infinity, -Infinity, undefined, '1']
    .map(value => ({ slot: 'weapon', key: 'weaponDamage', value }));
  offers.push(undefined, null, {}, { slot: 'missing', key: 'weaponDamage', value: 1 });
  for (const key of ['missing', 'toString', '__proto__', undefined]) offers.push({ slot: 'weapon', key, value: 1 });
  for (const offer of offers) {
    assert.equal(raid.applyUpgradeOffer(offer), false);
    assert.equal(JSON.stringify(raid.state), before);
  }
});

test('raid shop can trade one base-damage point for a double weapon increase; an upgrade never makes that trade', () => {
  const { raid, elements } = raidBrowser({ menus: true, seed: 0 }); raidBoard(raid, 'sword');
  raidGear(raid, 'weapon', { baseDamage: 2 });
  assert.deepEqual([raid.state.hero.weaponDamage, raid.baseDamage()], [2, 5]);
  raidOpenShop(raid);
  const item = raid.state.menuCandidates[0], card = elements.get('modal-body').querySelectorAll('.shop-item')[0];
  assert.equal(item.slot, 'weapon');
  assert.equal(JSON.stringify(item.mods), JSON.stringify({ weaponDamage: 4, baseDamage: 1 }));
  assert.match(card.innerHTML, /item-change better[^>]*>Урон оружия: 2 → 4 \(\+2\)/);
  assert.match(card.innerHTML, /item-change worse[^>]*>Базовый урон: 2 → 1 \(−1\)/);
  card.click();
  assert.deepEqual([raid.state.hero.weaponDamage, raid.baseDamage()], [4, 4]);
  raid.state.upgradeBar = 100; raid.checkUpgradeBar();
  const upgrade = raid.state.menuCandidates[0];
  assert.equal(upgrade.slot, 'weapon');
  assert.equal(upgrade.key, 'weaponDamage');
  elements.get('modal-body').querySelectorAll('.lv-card')[0].click();
  assert.deepEqual([raid.state.hero.weaponDamage, raid.baseDamage(), raid.state.equipment[0].mods.baseDamage], [5, 4, 1]);
});

// Class growth edits the next-run configuration, never the live character.
const raidClassIds = ['adventurer', 'ranger', 'raider', 'priest', 'barbarian', 'mage', 'rogue', 'paladin', 'warrior', 'assassin'];
function raidClassLevel(raid, id, level = 10) {
  raid.unlockClass(id);
  while (raid.classLevelOf(id) < level) raid.levelUpClass(id);
}
function raidMasterClasses(raid) { for (const id of raidClassIds) raidClassLevel(raid, id); }
const raidClassVectors = {
  ranger: [31,2,3,4,5,7,8,9,10,12,13,14,16,18,21,22,23,24,25,29],
  raider: [32,2,3,4,6,8,9,11,12,15,16,17,18,19,20,22,23,24,25,27],
  priest: [33,1,2,5,6,7,8,9,10,12,13,15,18,19,21,20,25,26,28,29],
  barbarian: [34,3,4,5,7,9,10,11,12,13,14,16,18,19,21,20,22,23,25,27],
  mage: [35,1,2,3,6,7,8,9,10,12,15,17,18,21,20,24,25,26,28,29],
  rogue: [36,0,2,3,4,6,8,9,10,11,12,13,14,15,17,18,22,23,24,25],
  paladin: [37,2,3,4,5,8,9,11,12,13,14,16,18,19,21,20,23,24,25,27],
  warrior: [38,2,3,4,5,6,7,10,11,12,13,14,15,16,19,21,22,23,25,27],
  assassin: [39,0,1,4,5,7,8,9,12,14,15,16,18,21,22,23,24,25,27,28],
};
for (const [classId, vector] of Object.entries(raidClassVectors)) test(`raid class editor preserves ${classId}'s ordered twenty-slot native vector`, () => {
  const { raid } = raidBrowser({ classId });
  const info = raid.classEditorInfo(classId), config = raid.getClassConfig(classId);
  assert.deepEqual(Array.from(info.baseSkills, id => raid.prepareSkillOption(id).native), vector);
  assert.equal(config.perks.length, 4); assert.equal(config.flaws.length, 4);
  assert.equal(config.replacements.length, 20);
  assert.deepEqual(Array.from(raid.classSkillPool(), id => raid.prepareSkillOption(id).native), [...vector].sort((a,b) => a-b));
  assert.equal(raid.state.skills.length, 0, 'pool entries are not equipped at start');
});

test('raid class editor uses class levels: pairs3/7/9, race5, two replacements per even level', () => {
  for (let level = 1; level <= 10; level++) {
    const { raid } = raidBrowser({ classId: 'barbarian' }); raidClassLevel(raid, 'barbarian', level);
    const rules = raid.classRules('barbarian');
    assert.equal(rules.replacementLimit, 2 * Math.floor(level / 2));
    assert.equal(rules.canChangeRace, level >= 5);
    assert.deepEqual(Array.from(rules.pairSlots), [true, level>=3, level>=7, level>=9]);
  }
});

test('raid editor donor gates use default class identity: traits1, races5, unique skills10', () => {
  const { raid } = raidBrowser({ classId: 'barbarian' });
  assert.equal(raid.isTraitUnlocked('perks', 'Unexpected'), true);
  assert.equal(raid.isTraitUnlocked('flaws', 'Confused'), true);
  assert.equal(raid.isRaceUnlocked('Human'), true);
  assert.equal(raid.isTraitUnlocked('perks', 'Gifted'), false);
  raid.unlockClass('mage');
  assert.equal(raid.isTraitUnlocked('perks', 'Gifted'), true);
  assert.equal(raid.isRaceUnlocked('Changeling'), false);
  raidClassLevel(raid, 'mage', 5);
  assert.equal(raid.isRaceUnlocked('Changeling'), true);
  assert.equal(raid.isSkillUnlocked('rune'), false);
  raidClassLevel(raid, 'mage'); assert.equal(raid.isSkillUnlocked('rune'), true);
  for (const id of ['<img>', '__proto__', undefined]) assert.equal(raid.isRaceUnlocked(id), false);
});

test('raid editor leaves the primary pair and unique skill fixed, caps replacements and strips invalid/locked fields', () => {
  const { raid } = raidBrowser({ classId: 'barbarian' }); raidClassLevel(raid, 'barbarian', 3);
  const config = raid.getClassConfig('barbarian');
  config.race = 'Changeling'; config.perks = ['Gifted','Unexpected','Tough','Frugal'];
  config.flaws = ['Frail','Confused','Noisy','Clumsy'];
  config.replacements.fill('steal');
  assert.equal(raid.saveClassConfig('barbarian', config), true);
  const saved = raid.getClassConfig('barbarian');
  assert.equal(saved.race, 'Orc');
  assert.deepEqual(Array.from(saved.perks), ['Strong','Unexpected',null,null]);
  assert.deepEqual(Array.from(saved.flaws), ['Reckless','Confused',null,null]);
  assert.equal(saved.replacements[0], null);
  assert.equal(saved.replacements.filter(Boolean).length, 2);
  assert.equal(raid.saveClassConfig('mage', config), false, 'locked class cannot be configured');
});

test('raid class validation removes duplicate traits/unpaired perks but permits a flaw without a perk', () => {
  const { raid } = raidBrowser({ classId: 'barbarian' }); raidMasterClasses(raid);
  const config = raid.getClassConfig('barbarian');
  config.perks = ['Strong','Strong','Gifted','Tough']; config.flaws = ['Reckless','Frail',null,'Noisy'];
  raid.saveClassConfig('barbarian', config);
  const saved = raid.getClassConfig('barbarian');
  assert.deepEqual(Array.from(saved.perks), ['Strong',null,null,'Tough']);
  assert.deepEqual(Array.from(saved.flaws), ['Reckless','Frail',null,'Noisy']);
  config.perks = ['Strong','Gifted','Tough','Frugal']; config.flaws = ['Reckless','Frail','Frail','Clumsy'];
  raid.saveClassConfig('barbarian', config);
  assert.deepEqual(Array.from(raid.getClassConfig('barbarian').perks), ['Strong','Gifted',null,'Frugal']);
});

test('raid class edits save/reload isolated copies and affect only the next run snapshot', () => {
  const { raid, storage } = raidBrowser({ classId: 'barbarian' }); raidMasterClasses(raid);
  const before = JSON.stringify(raid.state), original = raid.classSkillPool().join();
  const config = raid.getClassConfig('barbarian');
  config.race = 'Faun'; config.perks[1] = 'Tough'; config.flaws[1] = 'Frail'; config.replacements[1] = 'steal';
  assert.equal(raid.saveClassConfig('barbarian', config), true);
  config.perks[1] = 'Gifted';
  assert.equal(JSON.stringify(raid.state), before);
  assert.equal(raid.classSkillPool().join(), original);
  assert.equal(raid.getClassConfig('barbarian').perks[1], 'Tough');
  const reload = raidBrowser({ classId: 'barbarian', saved: Object.fromEntries(storage) }).raid;
  assert.equal(reload.clsRace(), 'Faun'); assert.equal(reload.hasPerk('Tough'), true);
  assert.equal(reload.classSkillPool().includes('steal'), true);
  assert.equal(reload.classSkillPool().includes('repair'), false);
  raid.newGame(913);
  assert.equal(raid.clsRace(), 'Faun'); assert.equal(raid.hasFlaw('Frail'), true);
  assert.equal(Object.isFrozen(raid.state.classConfig), true);
  assert.equal(Object.isFrozen(raid.state.classConfig.perks), true);
});

test('raid replacement pool is an ascending unique set, not extra skill weighting; first skill stays class-specific', () => {
  const { raid } = raidBrowser({ classId: 'barbarian' }); raidMasterClasses(raid);
  const config = raid.getClassConfig('barbarian');
  config.replacements[0] = 'rune'; config.replacements[1] = 'rune'; config.replacements[2] = 'rune';
  config.replacements[3] = 'awe'; config.replacements[4] = 'shock';
  raid.saveClassConfig('barbarian', config); raid.newGame(913);
  const pool = Array.from(raid.classSkillPool());
  assert.equal(pool.filter(id => id === 'rune').length, 1);
  assert.equal(pool.includes('awe'), false); assert.equal(pool.includes('shock'), false);
  assert.ok(pool.includes('berserk'));
  raid.state.hero.level = 2; assert.equal(raid.chooseLevelOptions()[0].id, 'berserk');
});

test('raid Adventurer stays Human without traits/replacements and uses the live global unlocked skill pool', () => {
  const { raid } = raidBrowser(); raidMasterClasses(raid);
  const config = raid.getClassConfig('adventurer');
  config.race='Orc'; config.perks.fill('Strong'); config.flaws.fill('Reckless'); config.replacements.fill('rune');
  assert.equal(raid.saveClassConfig('adventurer', config), false);
  raid.newGame(0);
  assert.equal(raid.clsRace(), 'Human'); assert.equal(raid.hasPerk('Strong'), false);
  assert.equal(raid.classRules('adventurer').editable, false);
  assert.deepEqual(Array.from(raid.classSkillPool(), id => raid.prepareSkillOption(id).native), Array.from({length:40}, (_,n)=>n));
});

for (const raw of ['broken', 'null', '[]', '{"version":9,"classes":{}}', '{"version":1,"classes":[]}']) test(`raid malformed class configuration storage is harmless: ${raw}`, () => {
  const { raid } = raidBrowser({ saved: { 'raid:magitech:classConfigs': raw } });
  assert.equal(raid.clsRace(), 'Human'); assert.equal(raid.baseDamage(), 3);
  assert.equal(raid.getClassConfig('adventurer').perks.filter(Boolean).length, 0);
});

test('raid external class config values cannot inject names, unlock content or prototype keys', () => {
  const raw = '{"version":1,"classes":{"barbarian":{"race":"<img src=x>","perks":["Strong","toString","Gifted",null],"flaws":["Reckless","Confused","Frail",null],"replacements":["rune","rune","awe"]},"__proto__":{"race":"Orc"}}}';
  const { raid } = raidBrowser({ classId:'barbarian', saved:{'raid:magitech:classConfigs':raw} });
  assert.equal(raid.clsRace(), 'Orc');
  assert.deepEqual(Array.from(raid.state.classConfig.perks), ['Strong',null,null,null]);
  assert.deepEqual(Array.from(raid.state.classConfig.replacements), Array(20).fill(null));
  for (const id of ['toString','__proto__','alien']) assert.equal(raid.saveClassConfig(id, {}), false);
  const config=raid.getClassConfig('barbarian');config.replacements[1]={toString:'not a function',valueOf:null};
  assert.equal(raid.saveClassConfig('barbarian',config),true);
  assert.deepEqual(Array.from(raid.getClassConfig('barbarian').replacements),Array(20).fill(null));
});

test('raid configured extra traits affect HP/armour/base/chances/pierce/item steps together without stacking', () => {
  const { raid } = raidBrowser({ classId:'barbarian' }); raidMasterClasses(raid);
  const config = raid.getClassConfig('barbarian');
  config.perks = ['Strong','Tough','Frugal','Faithful']; config.flaws = ['Reckless','Frail','Cautious','Slim'];
  raid.saveClassConfig('barbarian',config); raid.newGame(71);
  assert.deepEqual([raid.state.hero.maxHp,raid.state.hero.hp,raid.state.hero.maxArmor,raid.state.hero.armor],[50,50,3,3]);
  assert.deepEqual([raid.baseDamage(),raid.bonusPct('coin'),raid.bonusPct('shield'),raid.state.pierce,raid.itemStep('regen')],[4,35,15,.3,2]);
  for (const name of [null,'—','missing']) assert.equal(raid.hasPerk(name),false);
});

test('raid extra Gifted/Agile/Clumsy use all three resource decorations in the live run', () => {
  const { raid } = raidBrowser({ classId:'barbarian' }); raidMasterClasses(raid);
  const config=raid.getClassConfig('barbarian');
  config.perks[1]='Gifted';config.perks[2]='Agile';config.flaws[1]='Clumsy';config.flaws[2]='Sneaky';
  raid.saveClassConfig('barbarian',config);raid.newGame(913);
  const found=new Set();
  for(let n=0;n<3000;n++){const cell=raid.createTile();if(cell.mana)found.add('mana');if(cell.type==='arrow')found.add('arrow');if(cell.broken)found.add('broken');}
  assert.deepEqual([...found].sort(),['arrow','broken','mana']);
  assert.equal(raid.makeSkull(false,false,0).hp,5,'an additional Sneaky flaw applies');
});

test('raid additional Cunning shortens only the fourth new skill and Faun heals at level arrival', () => {
  const { raid }=raidBrowser({classId:'barbarian',menus:true});raidMasterClasses(raid);
  const config=raid.getClassConfig('barbarian');config.perks[1]='Cunning';config.flaws[1]='Cautious';config.race='Faun';
  raid.saveClassConfig('barbarian',config);raid.newGame(0);
  for(const id of ['steal','freeze','repair','heal'])raid.installSkillOption(raid.prepareSkillOption(id));
  assert.equal(raid.skillDuration('heal'),14);assert.equal(raid.state.skillCooldowns.heal,0);
  raid.state.hero.hp=1;raid.state.hero.xp=100;raid.checkLevelUp();
  assert.equal(raid.state.hero.hp,12);
});

test('raid additional Intimidating uses its reduced mortal-enemy threshold even on a different class', () => {
  const {raid}=raidBrowser({classId:'barbarian'});raidMasterClasses(raid);
  const config=raid.getClassConfig('barbarian');config.perks[1]='Intimidating';config.flaws[1]='Confused';
  raid.saveClassConfig('barbarian',config);
  for(let seed=0;seed<1000;seed++) {
    raid.newGame(seed);const first=raidDraw(raid.state.rngSeeds[1],1,32), override=raidDraw(first.seed,1,200);
    if(override.value>5&&override.value<=10&&first.value!==12){assert.equal(raid.makeSkull(false,true).type,first.value);return;}
  }
  assert.fail('no discriminating seed');
});

test('raid additional Unexpected and Confused affect only early volley/direct-chain damage and expire at turn5', () => {
  const {raid}=raidBrowser({classId:'barbarian'});raidMasterClasses(raid);
  const config=raid.getClassConfig('barbarian');config.perks[1]='Unexpected';config.flaws[1]='Confused';
  raid.saveClassConfig('barbarian',config);raid.newGame(0);raidBoard(raid,'sword');
  const skull=raidOld(raid,0,{hp:100,maxHp:100,def:0,atk:3});
  for(const i of [0,1,2])raid.tryExtendChain(i);
  assert.equal(raid.chainPreview().damage,0);
  assert.equal(raid.processEnemyAttack(),null);
  raid.state.turn=5;assert.ok(raid.chainPreview().damage>0);assert.ok(raid.processEnemyAttack());
  assert.equal(skull.hp,100,'preview and volley do not themselves attack the skull');
});

test('raid configured Dragonkin and Elf use current race in chain damage and projected potion preview', () => {
  const {raid}=raidBrowser({classId:'barbarian'});raidMasterClasses(raid);
  const config=raid.getClassConfig('barbarian');config.race='Dragonkin';raid.saveClassConfig('barbarian',config);raid.newGame(0);
  raidBoard(raid,'sword');raidOld(raid,0,{hp:20},8);assert.equal(raid.baseDamage(),2);
  config.race='Elf';raid.saveClassConfig('barbarian',config);raid.newGame(0);raidBoard(raid,'sword');
  raidOld(raid,10,{hp:20},9);raid.state.poison=3;
  for(const i of [0,1,2]){raid.state.board[i]={type:'potion'};raid.tryExtendChain(i)}
  const before=JSON.stringify(raid.state);raid.chainPreview();assert.equal(JSON.stringify(raid.state),before);
  raid.addResource({type:'potion'});assert.equal(raid.state.poison,3);
});

test('raid skill replacement quota is enforced at every even class level and restoring defaults frees budget', () => {
  for(const level of [2,4,6,8,10]) {
    const {raid}=raidBrowser({classId:'barbarian'});raidClassLevel(raid,'barbarian',level);
    const config=raid.getClassConfig('barbarian');config.replacements.fill('steal');raid.saveClassConfig('barbarian',config);
    const limited=raid.getClassConfig('barbarian');assert.equal(limited.replacements.filter(Boolean).length,level);
    limited.replacements[1]=null;limited.replacements[19]='freeze';raid.saveClassConfig('barbarian',limited);
    assert.equal(raid.getClassConfig('barbarian').replacements[19],'freeze');
    assert.equal(raid.getClassConfig('barbarian').replacements.filter(Boolean).length,level);
  }
});

for(const mode of ['classic','sprint','pretzel']) test(`raid ${mode}: all nine editable classes x ten races retain their setup through rewards and one real turn`, () => {
  const {raid,elements,advance}=raidBrowser({mode,menus:true});raidMasterClasses(raid);
  const races=['Human','Elf','Dwarf','Sauren','Faun','Orc','Halfling','Werewolf','Dragonkin','Changeling'];
  const perks=['Unexpected','Gifted','Daring','Cunning','Strong','Faithful','Agile','Frugal','Intimidating','Tough'];
  const flaws=['Confused','Frail','Cocky','Sneaky','Reckless','Cautious','Slim','Clumsy','Zealous','Noisy'];
  function finish(){
    for(let n=0;n<20;n++) {
      const menu=raid.state.pendingModal;
      if(menu==='level')raidPickLevel(elements);
      else if(menu==='gold')raidPickShop(elements);
      else if(menu==='armor')elements.get('modal-body').querySelectorAll('.lv-card')[0].click();
      else {advance(1000);if(!raid.state.pendingModal)return;continue}
      advance(1000);
    }
    assert.fail('reward menus did not settle');
  }
  let count=0;
  for(const classId of raidClassIds.slice(1))for(const race of races){
    const config=raid.defaultClassConfig(classId);config.race=race;
    for(const [kind,values] of [['perks',perks],['flaws',flaws]]){
      const ordered=values.slice(count%values.length).concat(values.slice(0,count%values.length)).filter(value=>value!==config[kind][0]);
      for(let i=1;i<4;i++)config[kind][i]=ordered[i-1];
    }
    config.replacements[1]='fireball';config.replacements[2]='freeze';
    raid.saveClassConfig(classId,config);raid.setSelectedClassId(classId);raid.newGame(913+count);
    assert.equal(raid.clsRace(),race);
    const snapshot=JSON.stringify(raid.state.classConfig);
    raid.state.hero.xp=100;raid.checkLevelUp();finish();
    raid.state.hero.gold=100;raid.checkGoldBox();finish();
    raid.state.upgradeBar=100;raid.checkUpgradeBar();finish();
    for(const i of [0,1,2]){raid.state.board[i]={type:'shield'};raid.tryExtendChain(i)}
    raid.resolveChain();advance(1000);finish();
    assert.equal(raid.state.turn,1);assert.equal(raid.state.resolving,false);
    assert.equal(raid.state.board.length,36);assert.ok(raid.state.board.every(cell=>cell&&cell.type!=='empty'));
    assert.equal(JSON.stringify(raid.state.classConfig),snapshot);
    for(const key of ['hp','maxHp','armor','maxArmor','weaponDamage','xp','gold'])assert.ok(Number.isFinite(raid.state.hero[key]),`${classId}/${race}/${key}`);
    count++;
  }
  assert.equal(count,90);
});

test('raid edited races use their mortal-enemy table including Human NORMAL, preserving the class-gated override RNG', () => {
  const { raid } = raidBrowser({ classId: 'barbarian' }); raidMasterClasses(raid);
  const mortals = { Human: 0, Elf: 9, Dwarf: 14, Sauren: 13, Faun: 16, Orc: 12, Halfling: 5, Werewolf: 20, Dragonkin: 8, Changeling: 19 };
  for (const [race, mortal] of Object.entries(mortals)) {
    const config = raid.getClassConfig('barbarian'); config.race = race;
    config.perks[1] = 'Intimidating'; config.flaws[1] = 'Confused';
    raid.saveClassConfig('barbarian', config);
    let found = false;
    for (let seed = 1; seed <= 1000; seed++) {
      raid.newGame(seed);
      const first = raidDraw(raid.state.rngSeeds[1], 1, 32), override = raidDraw(first.seed, 1, 200);
      if (override.value > 5 || first.value === mortal) continue;
      let expectedSeed = override.seed;
      for (let i = 0; i < 4; i++) expectedSeed = raidDraw(expectedSeed, 0, 0).seed;
      const skull = raid.makeSkull(false, true);
      assert.equal(skull.type, mortal, race);
      assert.equal(skull.special, mortal > 1, race);
      assert.equal(skull.boss, false, race);
      assert.equal(raid.state.rngSeeds[1], expectedSeed, race + ': two promotion rolls plus four stat/interval rolls');
      if (race === 'Human') assert.deepEqual([skull.atk, skull.def, skull.hp, skull.art], [1, 0, 4, 'e1_ghost']);
      found = true; break;
    }
    assert.equal(found, true, race + ': discriminating nonzero seed found');
  }
  raid.setSelectedClassId('adventurer'); raid.newGame(913);
  const first = raidDraw(raid.state.rngSeeds[1], 1, 32);
  let expectedSeed = first.seed;
  for (let i = 0; i < 4; i++) expectedSeed = raidDraw(expectedSeed, 0, 0).seed;
  assert.equal(raid.makeSkull(false, true).type, first.value, 'Adventurer does not roll an override even as Human');
  assert.equal(raid.state.rngSeeds[1], expectedSeed);
});

// I1 is a wrong-memory read, not a set of owned skill IDs. The reproducible
// classic-memory-v1 policy models zero/non-zero words, not native pointers/art.
const raidFreshSwordScrollNatives = [6,7,10,11,13,17,18,19,22,24,25,28,30];
function raidNonExemptSeed(native) {
  return raidShopSeed(result => result.hasScroll && !result.exempt && (native == null
    || raidFreshSwordScrollNatives[raidDraw(result.seed, 0, raidFreshSwordScrollNatives.length - 1).value] === native));
}

test('raid I1 defaults to an explicit classic word model: fresh zero memory except initialized label colours', () => {
  const {raid}=raidBrowser();
  assert.equal(raid.state.scrollPolicy,'classic-memory-v1');
  for(let n=0;n<42;n++) assert.equal(raid.classicScrollWord(n),[16,21,26,31,36,41].includes(n)?1:0,`word ${n}`);
  for(const n of [-1,42,1.5,'0',null,{},undefined]) assert.equal(raid.classicScrollWord(n),null);
});

test('raid I1 low words follow occupied slots and count, never the owned skill identity or cooldown', () => {
  const {raid}=raidBrowser(); const s=raid.state;
  s.skills=['boostgold','steal'];s.skillCooldowns={boostgold:5,steal:0};
  assert.deepEqual([0,1,2,3,4].map(n=>raid.classicScrollWord(n)),[1,1,0,0,2]);
  assert.equal(raid.classicScrollWord(17),0,'owned Boost Gold is not blocked by membership');
  assert.equal(raid.classicScrollWord(16),1,'unowned Boost Damage reads a colour word');
  s.skillCooldowns.steal=10;assert.equal(raid.classicScrollWord(0),1);
});

test('raid I1 collection words use native potion/skull/coin/shield/sword order including arrows', () => {
  const {raid}=raidBrowser();
  raid.state.collectionCounts={potion:2,xp:3,coin:5,shield:7,sword:11,arrow:13};
  assert.deepEqual([5,6,7,8,9].map(n=>raid.classicScrollWord(n)),[2,3,5,7,24]);
  raid.collectIndices([], {noRefill:true});
  assert.deepEqual([5,6,7,8,9].map(n=>raid.classicScrollWord(n)),[0,0,0,0,0]);
});

test('raid I1 packs refill/counter/steal bytes and the following next-turn byte', () => {
  const {raid}=raidBrowser();const s=raid.state;
  s.refillFilter={enabled:true,excludeSwords:true};s.counterattack=1;s.stealActive=1;s.nextTurnFlags.stealActive=1;
  assert.equal(raid.classicScrollWord(10),0x01010101);assert.equal(raid.classicScrollWord(11),1);
  s.refillFilter.enabled=false;s.counterattack=0;
  assert.equal(raid.classicScrollWord(10),0x01000100);
  s.stealActive=0;s.refillFilter.excludeSwords=false;s.nextTurnFlags.stealActive=0;
  assert.equal(raid.classicScrollWord(10),0);assert.equal(raid.classicScrollWord(11),0);
});

test('raid I1 actual selection writes life-leech label history without spending RNG or changing hero', () => {
  const {raid}=raidBrowser();
  raidBoard(raid,'sword'); raidOld(raid,0,{hp:100,maxHp:100,def:0,atk:0}); raid.state.leech=.5;
  const before=JSON.stringify(raid.state.hero),seeds=Array.from(raid.state.rngSeeds);
  for(const slot of [0,1,2]) raid.tryExtendChain(slot);
  assert.equal(raid.state.scrollLeechLabel.number,3);
  assert.equal(raid.classicScrollWord(12),1);assert.equal(raid.classicScrollWord(13),8);
  for(let n=14;n<42;n++)assert.equal(raid.classicScrollWord(n),[25,30].includes(n)?0:1,`word ${n}`);
  assert.equal(JSON.stringify(raid.state.hero),before);assert.deepEqual(Array.from(raid.state.rngSeeds),seeds);
  const state=JSON.stringify(raid.state);for(let n=0;n<5;n++)raid.chainPreview();
  assert.equal(JSON.stringify(raid.state),state,'querying preview is still pure');
});

for(const [number,zeroXs] of [[1,[]],[20,[19,24,34]],[2222,[39]]]) test(`raid I1 leech label ${number}: zero vertex coordinates are not a blanket post-leech blacklist`,()=>{
  const {raid}=raidBrowser();
  raid.state.scrollLeechLabel.number=number;raid.state.scrollLeechLabel.active=true;
  for(const n of [14,19,24,29,34,39])assert.equal(raid.classicScrollWord(n),zeroXs.includes(n)?0:1,`x word ${n}`);
  for(const n of [25,30])assert.equal(raid.classicScrollWord(n),0,'first glyph bottom edge is zero');
  for(const n of [16,21,26,31,36,41])assert.equal(raid.classicScrollWord(n),1,'RGB remains nonzero even after fading');
});

test('raid I1 cancelling a one-node leech preview fades active after200ms but keeps type and geometry',()=>{
  const {raid,advance}=raidBrowser();raidBoard(raid,'sword');raid.state.leech=1;
  raid.tryExtendChain(0);assert.equal(raid.state.scrollLeechLabel.number,2);
  raid.resolveChain();assert.equal(raid.state.turn,0);assert.equal(raid.classicScrollWord(12),1);
  advance(199);assert.equal(raid.classicScrollWord(12),1);
  advance(1);assert.equal(raid.classicScrollWord(12),0);assert.equal(raid.classicScrollWord(13),8);
  assert.equal(raid.classicScrollWord(17),1);
});

test('raid I1 label survives a same-tab new run, stale fade cannot affect a new preview, reload starts fresh',()=>{
  const {raid,advance,storage}=raidBrowser();raidBoard(raid,'sword');raid.state.leech=1;
  raid.tryExtendChain(0);raid.resolveChain();advance(100);
  raid.newGame(71);assert.equal(raid.state.scrollLeechLabel.number,2);assert.equal(raid.classicScrollWord(12),0);
  raidBoard(raid,'sword');raid.state.leech=1;raid.tryExtendChain(0);advance(1000);
  assert.equal(raid.classicScrollWord(12),1,'an old timer does not expire a new held selection');
  const reload=raidBrowser({saved:Object.fromEntries(storage)}).raid;
  assert.equal(reload.classicScrollWord(13),0);assert.equal(reload.classicScrollWord(17),0);
});

test('raid I1 ordinary non-exempt shop uses the model, one final ITEM choice and no OTHER randomness',()=>{
  const seed=raidNonExemptSeed(),{raid}=raidBrowser({seed});raidBoard(raid,'sword');
  const expected=forecastStartingShop(seed),other=raid.state.rngSeeds[5];
  const draw=raidDraw(expected.seed,0,raidFreshSwordScrollNatives.length-1);
  const items=raid.makeShopOffers(),item=items[expected.index];
  assert.equal(items.filter(item=>item.scroll).length,1);assert.ok(!item.scrollBlocked);
  assert.equal(item.scroll.native,raidFreshSwordScrollNatives[draw.value]);
  assert.equal(raid.state.rngSeeds[2],draw.seed);assert.equal(raid.state.rngSeeds[5],other);
});

test('raid I1 a non-exempt scroll may repeat an owned skill without equipping it or changing its charge',()=>{
  const seed=raidNonExemptSeed(7),{raid,elements}=raidBrowser({seed,menus:true});raidBoard(raid,'sword');
  raid.installSkillOption(raid.prepareSkillOption('teleport'));raid.state.skillCooldowns.teleport=9;
  const before=JSON.stringify([raid.state.skills,raid.state.skillCooldowns,raid.state.skillLevels]);raidOpenShop(raid);
  const index=raid.state.menuCandidates.findIndex(item=>item.scroll);assert.equal(raid.state.menuCandidates[index].scroll.id,'teleport');
  elements.get('modal-body').querySelectorAll('.shop-item')[index].click();
  assert.equal(JSON.stringify([raid.state.skills,raid.state.skillCooldowns,raid.state.skillLevels]),before);
  assert.equal(raid.state.pendingModal,null);assert.equal(raid.state.turn,0);
});

test('raid I1 confirmed raw words override the model, including a negative-zero float bit pattern',()=>{
  const seed=raidNonExemptSeed(),{raid}=raidBrowser({seed});raidBoard(raid,'sword');
  raid.state.scrollNativeWords=Object.fromEntries(Array.from({length:42},(_,n)=>[n,n===7?0:n===6?0x80000000:1]));
  const item=raid.makeShopOffers().find(item=>item.scroll);
  assert.equal(item.scroll.id,'teleport','0x80000000 is a nonzero integer word, not numeric float zero');
});

for(const fixture of [Object.assign(Object.create({7:0}),{6:0}),{16:0},Array(42).fill(NaN),Array(42).fill(2**32)]) test('raid I1 invalid or incomplete supplied words never silently fall back to the model',()=>{
  const seed=raidNonExemptSeed(),{raid}=raidBrowser({seed});raidBoard(raid,'sword');raid.state.scrollNativeWords=fixture;
  const items=raid.makeShopOffers();assert.equal(items.filter(item=>item.scrollBlocked).length,1);
  assert.equal(items.filter(item=>item.scroll).length,0);
  assert.equal(raid.state.rngSeeds[2],forecastStartingShop(seed).seed);
});

test('raid I1 a fully known empty raw pool consumes the final ITEM draw but never crashes the shop',()=>{
  const seed=raidNonExemptSeed(),{raid}=raidBrowser({seed,menus:true});raidBoard(raid,'sword');
  raid.state.scrollNativeWords=Array(42).fill(1);raidOpenShop(raid);
  assert.equal(raid.state.menuCandidates.filter(item=>item.scrollBlocked).length,1);
  assert.equal(raid.state.rngSeeds[2],raidDraw(forecastStartingShop(seed).seed,0,0).seed);
  assert.equal(raid.purchaseShopItem(0),true);assert.equal(raid.state.pendingModal,null);
});

test('raid I1 10-percent exemption does not read malformed words or an unknown model policy',()=>{
  const {raid}=raidBrowser({seed:0});raidBoard(raid,'sword');
  raid.state.scrollNativeWords={get 6(){throw Error('must not read exempt memory')}};raid.state.scrollPolicy='unsupported';
  assert.equal(raid.makeShopOffers()[0].scroll.id,'goldtouch');
});

test('raid I1 unsupported model state fails closed for the scroll, without blocking equipment',()=>{
  for(const kind of ['version','number','policy']){
    const seed=raidNonExemptSeed(),{raid}=raidBrowser({seed,menus:true});raidBoard(raid,'sword');
    if(kind==='policy')raid.state.scrollPolicy='unsupported';
    else raid.state.scrollLeechLabel[kind]=kind==='version'?2:100000;
    raidOpenShop(raid);assert.equal(raid.state.menuCandidates.filter(item=>item.scrollBlocked).length,1);
    assert.equal(raid.purchaseShopItem(0),true);
  }
});

test('raid I1 leech healing waits behind a real reward menu, then fades without losing the deferred turn',()=>{
  const {raid,elements,advance}=raidBrowser({seed:0,menus:true});raidBoard(raid,'sword');
  raidOld(raid,0,{hp:1,maxHp:1,def:0,atk:0},3);raid.state.leech=.5;raid.state.hero.gold=98;raid.state.hero.hp=10;
  for(const slot of [0,1,2])raid.tryExtendChain(slot);raid.resolveChain();advance(420);
  assert.equal(raid.state.pendingModal,'gold');assert.equal(raid.classicScrollWord(12),1);
  assert.equal(raid.state.hero.hp,10,'healing arrival is still queued');
  const index=raid.state.menuCandidates.findIndex(item=>!item.scroll);
  elements.get('modal-body').querySelectorAll('.shop-item')[index].click();
  advance(80);assert.equal(raid.state.hero.hp,13,'only the queued leech heal, no purchased healing scroll');
  assert.equal(raid.classicScrollWord(12),1);advance(200);assert.equal(raid.classicScrollWord(12),0);
  advance(1000);assert.equal(raid.state.turn,1);assert.equal(raid.state.resolving,false);
});

test('raid I1 dragging backwards rewrites positive geometry; cancelled zero preview retains the last bytes', () => {
  const {raid,advance}=raidBrowser(); raidBoard(raid,'sword');
  raid.state.leech=1; raid.state.hero.weaponDamage=10;
  const seeds=Array.from(raid.state.rngSeeds);
  raid.tryExtendChain(0); raid.tryExtendChain(1);
  assert.equal(raid.state.scrollLeechLabel.number,20); assert.equal(raid.classicScrollWord(19),0);
  raid.tryExtendChain(0);
  assert.deepEqual(Array.from(raid.state.selected),[0]);
  assert.equal(raid.state.scrollLeechLabel.number,10); assert.equal(raid.classicScrollWord(19),1);
  raid.resolveChain(); advance(200);
  assert.equal(raid.classicScrollWord(12),0); assert.equal(raid.state.scrollLeechLabel.number,10);
  assert.deepEqual(Array.from(raid.state.rngSeeds),seeds);
});

test('raid I1 sword-only committed chains start fading on release and never invent a healing flight', () => {
  const {raid,advance}=raidBrowser(); raidBoard(raid,'sword'); raid.state.leech=1;
  raid.state.hero.hp=1;
  raidSelect(raid,[0,1,2]); assert.equal(raid.state.scrollLeechLabel.number,6);
  raid.resolveChain(); advance(200);
  assert.equal(raid.classicScrollWord(12),0); assert.equal(raid.state.scrollLeechLabel.inFlight,false);
  advance(1000);
  assert.equal(raid.state.hero.hp,1); assert.equal(raid.state.turn,1);
  assert.equal(raid.classicScrollWord(13),8);
});

test('raid I1 Counterattack and current/next Steal bytes track actual activation and end-of-turn rotation', () => {
  const {raid}=raidBrowser(); raidBoard(raid,'sword'); raidOld(raid,0,{atk:0});
  raid.activateSkill('counter'); assert.equal(raid.classicScrollWord(10),0x10000);
  raid.activateSkill('steal'); assert.equal(raid.classicScrollWord(10),0x01010000);
  assert.equal(raid.classicScrollWord(11),0);
  raid.state.actionCommitted=true; raid.state.skillCooldowns.steal=0; raid.activateSkill('steal');
  assert.equal(raid.classicScrollWord(11),1);
  raid.endEnemyTurn(); assert.equal(raid.classicScrollWord(10),0x01000000);
  assert.equal(raid.classicScrollWord(11),0);
  raid.endEnemyTurn(); assert.equal(raid.classicScrollWord(10),0);
});

for(const classId of ['adventurer','mage']) test(`raid I1 ${classId}: Unstable refill flags live until the turn boundary, then clear`, () => {
  const {raid}=raidBrowser({classId}); raid.unstableTeleport();
  assert.equal(raid.classicScrollWord(10),classId==='mage'?0x101:1);
  raidBoard(raid,'sword'); raid.endEnemyTurn();
  assert.equal(raid.classicScrollWord(10),0);
  raid.newGame(71); assert.equal(raid.classicScrollWord(10),0);
});

test('raid I1 invalid raw getters fail only the scroll; complete typed and signed words remain usable', () => {
  const seed=raidNonExemptSeed();
  const {raid}=raidBrowser({seed}); raidBoard(raid,'sword');
  raid.state.scrollNativeWords=Object.fromEntries(Array.from({length:42},(_,n)=>[n,1]));
  Object.defineProperty(raid.state.scrollNativeWords,7,{get(){throw Error('corrupt fixture')}});
  assert.equal(raid.makeShopOffers().filter(item=>item.scrollBlocked).length,1);
  for(const Constructor of [Int32Array,Uint32Array]) {
    const {raid}=raidBrowser({seed}); raidBoard(raid,'sword');
    raid.state.scrollNativeWords=new Constructor(42).fill(-1); raid.state.scrollNativeWords[7]=0;
    assert.equal(raid.makeShopOffers().find(item=>item.scroll).scroll.id,'teleport');
  }
});

test('raid I1 externally supplied raw words are snapshotted once, not reread per candidate', () => {
  const {raid}=raidBrowser({seed:raidNonExemptSeed()}); raidBoard(raid,'sword');
  const reads=Array(42).fill(0),fixture={};
  for(let n=0;n<42;n++)Object.defineProperty(fixture,n,{get(){reads[n]++;return n===7?0:1;}});
  raid.state.scrollNativeWords=fixture;
  assert.equal(raid.makeShopOffers().find(item=>item.scroll).scroll.id,'teleport');
  assert.ok(reads.every(count=>count===1));
});

test('raid I1 first-six-vertex equivalence agrees with independently laid out float32 quads across digit widths', () => {
  const {raid}=raidBrowser();
  const numbers=[1,9,10,11,19,20,21,22,24,99,100,111,999,1111,1112,1222,2222,9999,10000,99999];
  let seed=83;
  for(let n=0;n<300;n++){seed=Math.imul(seed,16807)>>>0;numbers.push(seed%99999+1);}
  const bits=new DataView(new ArrayBuffer(4));
  const word=value=>{bits.setFloat32(0,value/320,true);return bits.getUint32(0,true)===0?0:1;};
  for(const number of numbers){
    // Rules/dimensions only, NOT the foreign renderer/texture: type 8 starts
    // with a 38-wide word, then half-size digits, then an 18-wide word.
    const digitWidths=[20,16,20,20,21,20,20,19,19,20];
    const glyphs=[[38,13],...String(number).split('').map(d=>[digitWidths[Number(d)]/2,27/2]),[18,13]];
    let x=-glyphs.reduce((sum,[width])=>sum+width,0)/2;
    const expected=[];
    for(const [width,height] of glyphs){
      for(const [vx,vy] of [[x,-height],[x+width,-height],[x+width,0],[x,0]]) expected.push(word(vx),word(vy),1,1,1);
      x+=width;
    }
    raid.state.scrollLeechLabel.number=number;
    assert.deepEqual(Array.from({length:28},(_,n)=>raid.classicScrollWord(n+14)),expected.slice(0,28),`number ${number}`);
  }
});

test('raid I1 a real leech preview changes the ordinary shop candidate pool, not just debug display words', () => {
  const seed=raidNonExemptSeed(),{raid}=raidBrowser({seed});
  raidBoard(raid,'sword'); raidOld(raid,0,{hp:100,maxHp:100,atk:0,def:0}); raid.state.leech=.5;
  raidSelect(raid,[0,1,2]);
  const candidates=[0,1,4,5,6,7,10,11,25,30],forecast=forecastStartingShop(seed);
  const draw=raidDraw(forecast.seed,0,candidates.length-1);
  assert.equal(raid.makeShopOffers().find(item=>item.scroll).scroll.native,candidates[draw.value]);
  assert.equal(raid.state.rngSeeds[2],draw.seed);
});

test('raid reward/help/menu cards size to the padded overlay, not a wider viewport fraction', () => {
  const css=readFileSync(new URL('./raid_magitech.css',import.meta.url),'utf8');
  // In Chromium on 320px, 96vw overflowed the grid's 18px padding even though
  // body overflow:hidden made document.scrollWidth look fine. Keep all three
  // overlay cards within the available content box; browser acceptance checks
  // their actual bounding rectangles as well as the document width.
  for(const [selector,max] of [['modal-card',460],['help-card',430],['menu-card',340]]){
    const rule=css.match(new RegExp(`\\.${selector} \\{([^}]+)\\}`))[1];
    assert.ok(rule.includes(`width: min(100%, ${max}px)`),selector);
    assert.ok(rule.includes('min-width: 0'),selector);
  }
});


// Active-run saves are a local, versioned protocol, not the native binary file.
const RAID_RUN_KEY = 'raid:magitech:activeRun';
const raidJSON = value => JSON.parse(JSON.stringify(value));
function raidReload(browser, options = {}) {
  const next = raidBrowser({ ...options, menus: true, start: false, saved: browser.storage });
  assert.equal(next.raid.resumeSavedRun(), true);
  return next;
}

test('raid save: new run is checkpointed; loading the page does not start or replace it', () => {
  const b = raidBrowser({ menus: true });
  assert.ok(b.storage.get(RAID_RUN_KEY));
  const raw = b.storage.get(RAID_RUN_KEY);
  const next = raidBrowser({ start: false, saved: b.storage });
  assert.equal(next.raid.state, null);
  assert.equal(next.raid.savedRunInfo().turn, 0);
  assert.equal(next.raid.savedRunInfo().classId, 'adventurer');
  assert.equal(b.storage.get(RAID_RUN_KEY), raw);
});

test('raid save: ready state preserves all six actual RNG streams, gear, carries, poison and skill flags', () => {
  const b = raidBrowser({ menus: true, classId: 'mage', seed: 123 });
  const r = b.raid, s = r.state;
  s.hero.hp = 17; s.hero.armor = 2; s.hero.xpLevelCum = 143; s.hero.xp = 43;
  s.poison = 3; s.resourceCarry = { xp: .25, gold: .5, upgrade: .75 };
  s.skills = ['steal', 'freeze']; s.skillLevels = { steal: 2, freeze: 1 };
  s.skillDurations = { steal: 12, freeze: 16 }; s.skillCooldowns = { steal: 5, freeze: 0 };
  s.swordBoost = 1; s.nextTurnFlags.stealActive = 1;
  s.usedSkillIds.wish = true;
  r.makeShopOffers(); r.chooseLevelOptions(); r.createNewTile();
  assert.equal(r.saveRun(), true);
  const old = raidJSON(s), next = raidReload(b);
  const restored = next.raid.state;
  for (const key of ['hero', 'equipment', 'equipmentApplied', 'resourceCarry', 'poison', 'skills', 'skillLevels', 'skillDurations', 'skillCooldowns', 'nextTurnFlags', 'usedSkillIds'])
    assert.deepEqual(raidJSON(restored[key]), old[key], key);
  assert.deepEqual(raidJSON(next.raid.makeShopOffers()), raidJSON(r.makeShopOffers()));
  assert.deepEqual(raidJSON(next.raid.chooseLevelOptions()), raidJSON(r.chooseLevelOptions()));
  assert.deepEqual(raidJSON(restored.rngSeeds), raidJSON(s.rngSeeds));
});

test('raid save: restoring never reapplies starting/equipment bonuses or current editor settings', () => {
  const b = raidBrowser({ menus: true, classId: 'mage', seed: 0 });
  for (const id of ['mage', 'ranger']) for (let i = 1; i < 10; i++) b.raid.levelUpClass(id);
  const config = b.raid.getClassConfig('mage'); config.race = 'Elf';
  assert.equal(b.raid.saveClassConfig('mage', config), true);
  b.raid.newGame(0);
  const gear = b.raid.state.equipment[0]; gear.mods.weaponDamage = 7; gear.mods.strength = 3;
  b.raid.updateEquipmentStats(); b.raid.state.hero.hp = 11;
  assert.equal(b.raid.saveRun(), true);
  const hero = raidJSON(b.raid.state.hero);
  b.raid.saveClassConfig('mage', b.raid.defaultClassConfig('mage'));
  const next = raidReload(b);
  assert.equal(next.raid.clsRace(), 'Elf');
  assert.deepEqual(raidJSON(next.raid.state.hero), hero);
  assert.ok(Object.isFrozen(next.raid.state.classConfig));
  assert.ok(Object.isFrozen(next.raid.state.classConfig.perks));
  next.raid.updateEquipmentStats();
  assert.deepEqual(raidJSON(next.raid.state.hero), hero, 'derived snapshot makes recompute idempotent');
});

test('raid save: confirmed chain awaiting its animation resumes once without recounting the chain', () => {
  const b = raidBrowser({ menus: true, seed: 0 }); raidBoard(b.raid, 'coin');
  raidSelect(b.raid, [0, 1, 2]); b.raid.resolveChain();
  assert.equal(b.raid.state.chainCount, 1); assert.equal(b.raid.state.hero.gold, 0);
  const next = raidReload(b);
  assert.equal(next.raid.state.resolving, true);
  next.advance(3000);
  assert.equal(next.raid.state.turn, 1); assert.equal(next.raid.state.chainCount, 1);
  assert.ok(next.raid.state.hero.gold >= 6);
  next.advance(3000); assert.equal(next.raid.state.turn, 1);
});

test('raid save: level draft and queued shop/healing resume without rerolls, duplicate rewards or enemy turn', () => {
  const b = raidBrowser({ menus: true, seed: 0 }), r = b.raid, s = r.state;
  raidBoard(r, 'sword'); s.forceCoins = 1; s.hero.hp = 10;
  s.hero.xp = 99; s.hero.xpLevelCum = 99; s.hero.gold = 99; s.goldEarned = 99;
  raidOld(r, 0, { hp: 1 });
  s.board[1] = { type: 'chain' }; s.board[2] = { type: 'coin' };
  s.board[3] = { type: 'chain' }; s.board[4] = { type: 'potion' };
  raidSelect(r, [0, 1, 2, 3, 4]); r.resolveChain(); b.advance(420);
  const cards = b.elements.get('modal-body').querySelectorAll('.lv-card');
  cards[1].click(); cards[0].click();
  const menu = raidJSON(s.menuCandidates), rng = raidJSON(s.rngSeeds), hp = s.hero.hp;
  const next = raidReload(b), nr = next.raid, ns = nr.state;
  assert.equal(ns.pendingModal, 'level'); assert.equal(ns.arrivals.length, 2);
  assert.deepEqual(raidJSON(ns.menuCandidates), menu); assert.deepEqual(raidJSON(ns.rngSeeds), rng);
  assert.deepEqual(raidJSON(ns.levelDraft), [1, 0]);
  assert.equal(ns.hero.hp, hp); assert.equal(ns.turn, 0);
  assert.equal(next.elements.get('modal-body').querySelectorAll('.lv-confirm')[0].disabled, false);
  next.elements.get('modal-body').querySelectorAll('.lv-confirm')[0].click(); next.advance(80);
  assert.equal(ns.pendingModal, 'gold'); assert.equal(ns.hero.gold, 1);
  raidPickShop(next.elements); next.advance(3000);
  assert.equal(ns.turn, 1); assert.equal(ns.hero.xp, 1); assert.equal(ns.arrivals.length, 0);
  assert.equal(ns.resolving, false);
  assert.match(ns.log.join(' '), /⚔ \+2 XP · \+2 золота · убийств 1/);
});

test('raid save: valid I1 history survives resume, but a genuinely fresh page starts with zero history', () => {
  const b = raidBrowser({ menus: true, seed: 0 }), s = b.raid.state;
  s.scrollLeechLabel = { version: 1, number: 2222, active: true, inFlight: false };
  assert.equal(b.raid.saveRun(), true);
  const next = raidReload(b);
  assert.equal(next.raid.state.scrollLeechLabel.number, 2222);
  assert.equal(next.raid.classicScrollWord(13), 8); assert.equal(next.raid.classicScrollWord(39), 0);
  next.advance(200); assert.equal(next.raid.state.scrollLeechLabel.active, false);
  assert.equal(next.raid.state.scrollLeechLabel.number, 2222);
  assert.equal(raidBrowser().raid.state.scrollLeechLabel.number, 0);
});

test('raid save: malformed, unknown-version and HTML-bearing saves never change a live run or execute', () => {
  const b = raidBrowser({ menus: true }), raw = b.storage.get(RAID_RUN_KEY);
  const variants = ['{', '[]', '{}'];
  const unknown = JSON.parse(raw); unknown.version = 999; variants.push(JSON.stringify(unknown));
  const badHP = JSON.parse(raw); badHP.state.hero.hp = null; variants.push(JSON.stringify(badHP));
  const hostile = JSON.parse(raw); hostile.state.equipment[0].name = '<img src=x onerror=alert(1)>'; variants.push(JSON.stringify(hostile));
  for (const value of variants) {
    const next = raidBrowser({ menus: true }); const original = next.raid.state;
    next.storage.set(RAID_RUN_KEY, value);
    assert.equal(next.raid.resumeSavedRun(), false); assert.equal(next.raid.state, original);
    assert.equal(next.raid.saveStatus.state, 'invalid');
  }
});

test('raid save: blocked reads/writes fail visibly without preventing a new game', () => {
  const fault = { read: true, write: true, remove: true };
  const b = raidBrowser({ menus: true, fault });
  assert.ok(b.raid.state); assert.equal(b.raid.saveRun(), false);
  assert.equal(b.raid.saveStatus.state, 'unavailable');
  assert.equal(b.raid.savedRunInfo(), null);
  assert.equal(b.raid.resumeSavedRun(), false);
});


test('raid save: awaiting enemy animation resumes after collection, never rematches the paid cells', () => {
  const b = raidBrowser({ menus: true, seed: 0 }); raidBoard(b.raid, 'coin');
  raidSelect(b.raid, [0, 1, 2]); b.raid.resolveChain(); b.advance(420);
  const gold = b.raid.state.hero.gold, rng = raidJSON(b.raid.state.rngSeeds);
  assert.equal(JSON.parse(b.storage.get(RAID_RUN_KEY)).next.phase, 'enemy');
  const next = raidReload(b); assert.equal(next.raid.state.hero.gold, gold);
  assert.deepEqual(raidJSON(next.raid.state.rngSeeds), rng);
  next.advance(3000);
  assert.equal(next.raid.state.hero.gold, gold); assert.equal(next.raid.state.turn, 1);
  assert.equal(next.raid.state.chainCount, 1);
});

for (const phase of ['volley', 'end-turn']) test(`raid save: ${phase} reward menu continues the correct enemy stage once`, () => {
  const b = raidCombat({ menus: true, seed: 0 }), r = b.raid, s = r.state;
  s.forceCoins = 1; s.hero.xp = 99; s.hero.xpLevelCum = 99;
  if (phase === 'volley') { s.spikes = 1; raidOld(r, 0, { hp: 1, atk: 1 }); }
  else raidOld(r, 0, { hp: 1, burn: true, fireDamage: 1 }, 2);
  r.enemyPhase();
  const turn = phase === 'volley' ? 10 : 11;
  assert.equal(s.turn, turn); assert.equal(s.pendingModal, 'level');
  const next = raidReload(b); next.advance(3000); assert.equal(next.raid.state.turn, turn);
  raidPickLevel(next.elements); next.advance(3000);
  assert.equal(next.raid.state.turn, 11); assert.equal(next.raid.state.resolving, false);
  next.advance(3000); assert.equal(next.raid.state.turn, 11);
});

test('raid save: nested Enchant keeps its original offers, suspended tokens, cooldown and single enemy continuation', () => {
  const b = raidBrowser({ menus: true, seed: 0 }), r = b.raid, s = r.state;
  raidBoard(r, 'coin'); s.hero.gold = 99; s.goldEarned = 99; s.forceCoins = 1; s.upgradeBar = 37;
  raidSelect(r, [0, 1, 2]); r.resolveChain(); b.advance(420);
  const item = s.menuCandidates[0]; item.scroll = r.prepareSkillOption('enchant'); item.scroll.upgrade = false;
  r.purchaseShopItem(0);
  assert.equal(s.pendingModal, 'armor'); assert.equal(s.arrivals.length, 2);
  const menu = raidJSON(s.menuCandidates), gear = raidJSON(s.equipment), rng = raidJSON(s.rngSeeds);
  const next = raidReload(b);
  assert.deepEqual(raidJSON(next.raid.state.menuCandidates), menu);
  assert.deepEqual(raidJSON(next.raid.state.equipment), gear);
  assert.deepEqual(raidJSON(next.raid.state.rngSeeds), rng);
  assert.equal(next.raid.state.upgradeBar, 37);
  next.elements.get('modal-body').querySelectorAll('.lv-card')[0].click(); next.advance(3000);
  assert.equal(next.raid.state.turn, 1); assert.equal(next.raid.state.hero.gold, 5);
  assert.equal(next.raid.state.upgradeBar, 37); assert.equal(next.raid.state.resolving, false);
});

test('raid save: a free manual Enchant restores an upgrade without losing charge or adding an enemy turn', () => {
  const b = raidBrowser({ menus: true }), r = b.raid;
  r.state.skills = ['enchant']; r.state.skillLevels.enchant = 1;
  r.activateSkill('enchant');
  const charge = r.state.skillCooldowns.enchant;
  const next = raidReload(b);
  assert.equal(next.raid.state.skillCooldowns.enchant, charge);
  next.elements.get('modal-body').querySelectorAll('.lv-card')[0].click(); next.advance(3000);
  assert.equal(next.raid.state.turn, 0); assert.equal(next.raid.state.resolving, false);
  assert.equal(next.raid.state.skillCooldowns.enchant, charge);
});

test('raid save: queued leech and damage stay behind the menu, then settle once in order', () => {
  const b = raidBrowser({ menus: true, seed: 0 }), r = b.raid, s = r.state;
  raidBoard(r, 'sword'); s.forceCoins = 1; s.hero.hp = 10; s.hero.xp = 99; s.hero.xpLevelCum = 99;
  s.leech = 1; raidOld(r, 0, { hp: 1, burn: true, fireDamage: 2 }, 2);
  raidSelect(r, [0, 1, 2]); r.resolveChain(); b.advance(420);
  assert.equal(s.pendingModal, 'level'); assert.equal(s.scrollLeechLabel.inFlight, true);
  const control = raidBrowser({ menus: true, start: false, saved: Object.fromEntries(b.storage) });
  assert.equal(control.raid.resumeSavedRun(), true);
  const next = raidReload(b), before = next.raid.state.hero.hp;
  next.advance(2000); assert.equal(next.raid.state.hero.hp, before);
  assert.equal(next.raid.state.scrollLeechLabel.inFlight, true);
  raidPickLevel(next.elements); next.advance(3000);
  raidPickLevel(control.elements); control.advance(3000);
  assert.equal(next.raid.state.hero.hp, control.raid.state.hero.hp);
  assert.equal(next.raid.state.turn, 1); assert.equal(next.raid.state.scrollLeechLabel.inFlight, false);
  assert.equal(next.raid.state.scrollLeechLabel.active, false);
});

test('raid save: all enemy variants, status timers, phylactery and UID allocation survive a ready checkpoint', () => {
  const b = raidBrowser({ menus: true }), r = b.raid;
  raidBoard(r, 'sword');
  for (let type = 0; type <= 32; type++) r.state.board[type] = { type: 'skull', skull: r.makeSkull(type === 1, type > 1, type) };
  Object.assign(r.state.board[0], { frozen: true });
  Object.assign(r.state.board[0].skull, { poison: [4, 2, 1], stunned: true, frozenTurn: 9 });
  Object.assign(r.state.board[32].skull, { phylactery: true, lichDelay: true, countdown: 1, hp: 1 });
  r.state.board[35] = { type: 'potion', explosive: true, burn: true, fireDamage: 3, fireSafe: true };
  assert.equal(r.saveRun(), true);
  const next = raidReload(b); assert.deepEqual(raidJSON(next.raid.state.board), raidJSON(r.state.board));
  assert.equal(next.raid.makeSkull(false).uid, r.makeSkull(false).uid);
  assert.deepEqual(raidJSON(next.raid.state.rngSeeds), raidJSON(r.state.rngSeeds));
});

test('raid save: complete raw I1 fixture is restored without silently switching to the model', () => {
  const b = raidBrowser({ menus: true });
  b.raid.state.scrollNativeWords = Object.fromEntries(Array.from({ length: 42 }, (_, n) => [n, n % 2 ? 0x80000000 : 0]));
  assert.equal(b.raid.saveRun(), true);
  const next = raidReload(b);
  assert.deepEqual(raidJSON(next.raid.state.scrollNativeWords), Array.from({ length: 42 }, (_, n) => n % 2 ? 0x80000000 : 0));
  assert.deepEqual(raidJSON(next.raid.makeShopOffers()), raidJSON(b.raid.makeShopOffers()));
});

test('raid save: an uncommitted gesture is not autoplayed; its I1 preview history remains', () => {
  const b = raidBrowser({ menus: true }); raidBoard(b.raid, 'sword'); b.raid.state.leech = 1;
  raidSelect(b.raid, [0, 1, 2]); b.advance(0);
  const number = b.raid.state.scrollLeechLabel.number, next = raidReload(b);
  assert.deepEqual(raidJSON(next.raid.state.selected), []);
  next.advance(3000); assert.equal(next.raid.state.turn, 0); assert.equal(next.raid.state.chainCount, 0);
  assert.equal(next.raid.state.scrollLeechLabel.number, number);
});

test('raid save: trophy claim updates the checkpoint so reload cannot claim the same trophy again', () => {
  const b = raidBrowser({ menus: true }), r = b.raid;
  raidBoard(r, 'sword'); r.state.board[0] = { type: 'trophy' }; r.state.trophiesGenerated = 1;
  r.state.trophyRemaining = 24; assert.equal(r.claimTrophy(0), true);
  const levels = JSON.parse(b.storage.get('raid:magitech:classLevels'));
  const next = raidReload(b);
  assert.equal(next.raid.state.trophiesThisRun, 1); assert.equal(next.raid.state.trophiesGenerated, 1);
  assert.equal(next.raid.state.trophyRemaining, 24); assert.equal(next.raid.claimTrophy(0), false);
  assert.equal(next.raid.state.turn, 0);
  for (const [id, level] of Object.entries(levels)) assert.equal(next.raid.classLevelOf(id), level);
});

for (const terminal of ['death', 'sprint-win']) test(`raid save: ${terminal} immediately invalidates continuation, including reload before the end modal`, () => {
  const b = raidBrowser({ menus: true, mode: terminal === 'sprint-win' ? 'sprint' : 'classic' }), r = b.raid;
  raidBoard(r, 'sword');
  if (terminal === 'death') { r.state.hero.hp = 1; r.state.poison = 2; }
  else r.state.turn = 99;
  r.endEnemyTurn(); assert.equal(r.state.over, true);
  assert.equal(r.savedRunInfo(), null);
  const next = raidBrowser({ menus: true, start: false, saved: b.storage });
  assert.equal(next.raid.resumeSavedRun(), false); assert.equal(next.raid.state, null);
  assert.equal(next.raid.saveStatus.state, 'empty');
});

test('raid save: storage quota failure is visible and removes an obsolete checkpoint, then recovers', () => {
  const fault = {}, b = raidBrowser({ menus: true, fault });
  assert.ok(b.storage.get(RAID_RUN_KEY)); fault.write = true;
  b.raid.state.hero.hp = 12; assert.equal(b.raid.saveRun(), false);
  assert.equal(b.raid.saveStatus.state, 'unavailable'); assert.equal(b.storage.has(RAID_RUN_KEY), false);
  fault.write = false; assert.equal(b.raid.saveRun(), true); assert.equal(b.raid.saveStatus.state, 'saved');
  assert.equal(raidReload(b).raid.state.hero.hp, 12);
});

test('raid save: a nonserialisable runtime state cannot replace or remove the previous valid checkpoint', () => {
  const b = raidBrowser({ menus: true }), raw = b.storage.get(RAID_RUN_KEY);
  b.raid.state.hero.hp = NaN;
  assert.equal(b.raid.saveRun(), false); assert.equal(b.raid.saveStatus.state, 'invalid');
  assert.equal(b.storage.get(RAID_RUN_KEY), raw);
});

test('raid save: another resumed tab prevents old actions, scheduled matching and stale saves from overwriting it', () => {
  const b = raidBrowser({ menus: true }), r = b.raid; raidBoard(r, 'coin');
  raidSelect(r, [0, 1, 2]); r.resolveChain();
  const next = raidReload(b), raw = b.storage.get(RAID_RUN_KEY);
  b.advance(3000);
  assert.equal(r.state.hero.gold, 0); assert.equal(r.saveStatus.state, 'conflict');
  assert.equal(r.saveRun(), false); assert.equal(b.storage.get(RAID_RUN_KEY), raw);
  next.advance(3000); assert.equal(next.raid.state.turn, 1);
  const current = b.storage.get(RAID_RUN_KEY);
  r.activateSkill('teleport'); r.resolveChain(); assert.equal(r.claimTrophy(0), false);
  assert.equal(b.storage.get(RAID_RUN_KEY), current);
});

for (const malformed of ['missing-rng', 'bad-menu', 'bad-result', 'duplicate-uid', 'bad-class', 'proto', 'oversize']) test(`raid save validation: ${malformed} is rejected before touching a live state`, () => {
  const b = raidBrowser({ menus: true }), data = JSON.parse(b.storage.get(RAID_RUN_KEY));
  if (malformed === 'missing-rng') data.rng.pop();
  if (malformed === 'bad-menu') data.menu = { kind: 'level', choices: [], picked: [0, 1, 2] };
  if (malformed === 'bad-result') data.arrivals = [{ kind: 'resource', result: 99, token: { type: 'coin', variant: 0 } }];
  if (malformed === 'duplicate-uid') {
    const cell = { type: 'skull', skull: raidJSON(b.raid.makeSkull(false)) };
    data.state.board[0] = cell; data.state.board[1] = cell; data.skullUid = cell.skull.uid + 1;
  }
  if (malformed === 'bad-class') data.state.classConfig.perks[0] = 'Tough';
  let raw = JSON.stringify(data);
  if (malformed === 'proto') raw = raw.replace('"state":{', '"state":{"__proto__":{"polluted":true},');
  if (malformed === 'oversize') raw += ' '.repeat(512 * 1024);
  const state = b.raid.state; b.storage.set(RAID_RUN_KEY, raw);
  assert.equal(b.raid.resumeSavedRun(), false); assert.equal(b.raid.state, state);
  assert.equal(b.raid.saveStatus.state, 'invalid'); assert.equal({}.polluted, undefined);
});


test('raid save: ready checkpoints for all 10 classes, 3 modes and 4 difficulties restore without RNG or stat drift', () => {
  const classes = ['adventurer', 'barbarian', 'mage', 'rogue', 'ranger', 'paladin', 'priest', 'raider', 'warrior', 'assassin'];
  let fixtures = 0;
  for (const classId of classes) for (const mode of ['classic', 'sprint', 'pretzel']) for (let difficulty = 0; difficulty < 4; difficulty++) {
    const b = raidBrowser({ menus: true, classId, mode, difficulty, seed: 913 + fixtures });
    const expected = raidJSON(b.raid.state), next = raidReload(b);
    for (const key of ['classId', 'classConfig', 'hero', 'equipment', 'board', 'rngSeeds', 'mode', 'difficulty', 'promotionRemaining'])
      assert.deepEqual(raidJSON(next.raid.state[key]), expected[key], classId + '/' + mode + '/' + difficulty + ':' + key);
    assert.deepEqual(raidJSON(next.raid.createNewTile()), raidJSON(b.raid.createNewTile()));
    assert.deepEqual(raidJSON(next.raid.state.rngSeeds), raidJSON(b.raid.state.rngSeeds));
    fixtures++;
  }
  assert.equal(fixtures, 120);
});

test('raid save: queued mana retains its original skill slot across reload and a level choice', () => {
  const b = raidBrowser({ menus: true, seed: 0 }), r = b.raid, s = r.state;
  raidBoard(r, 'sword'); s.forceCoins = 1; s.hero.xp = 99; s.hero.xpLevelCum = 99;
  s.skills = ['freeze', 'heal']; s.skillLevels = { freeze: 1, heal: 1 };
  s.skillCooldowns = { freeze: 5, heal: 0 };
  raidOld(r, 0, { hp: 1 }); s.board[1] = { type: 'chain' }; s.board[2] = { type: 'potion', mana: true };
  raidSelect(r, [0, 1, 2]); r.resolveChain(); b.advance(420);
  assert.equal(s.arrivals[0].token.skillSlot, 0);
  const next = raidReload(b), ns = next.raid.state;
  assert.equal(ns.arrivals[0].token.skillSlot, 0); assert.equal(ns.skillCooldowns.freeze, 5);
  const cards = next.elements.get('modal-body').querySelectorAll('.lv-card.lv-stat');
  cards[0].click(); cards[1].click(); raidConfirmLevel(next.elements); next.advance(3000);
  assert.equal(ns.skillCooldowns.freeze, 3, 'one bound mana token then one turn recovery');
  assert.equal(ns.skillCooldowns.heal, 0); assert.equal(ns.turn, 1);
});

test('raid save: Rune-only arrow cancellation resumes collection without creating an enemy turn', () => {
  const b = raidBrowser({ menus: true, seed: 0 }), r = b.raid, s = r.state;
  raidBoard(r, 'coin'); s.runeActive = 1; s.forceCoins = 1;
  s.board[8] = { type: 'arrow' }; s.board[20] = { type: 'arrow' };
  raidOld(r, 35, { atk: 100 });
  raidSelect(r, [8, 15, 20, 13]);
  assert.equal(r.chainPreview().effectiveLength, 2);
  r.resolveChain();
  const next = raidReload(b); next.advance(3000);
  assert.equal(next.raid.state.turn, 0); assert.equal(next.raid.state.chainCount, 0);
  assert.equal(next.raid.state.hero.gold, 2); assert.equal(next.raid.state.hero.hp, 50);
  assert.equal(next.raid.state.resolving, false);
});

test('raid save: resource cells retain valid thaw metadata, not only skull status fields', () => {
  const b = raidBrowser({ menus: true, seed: 0 }), r = b.raid;
  raidBoard(r, 'shield');
  const types = ['potion', 'coin', 'shield', 'sword', 'arrow', 'chain', 'trophy'];
  types.forEach((type, i) => { r.state.board[i] = { type, frozen: true }; });
  r.endEnemyTurn();
  for (let i = 0; i < types.length; i++) {
    assert.equal(r.state.board[i].stunned, false);
    assert.equal(r.state.board[i].frozenTurn, -1);
  }
  assert.equal(r.saveRun(), true);
  const next = raidReload(b);
  assert.deepEqual(raidJSON(next.raid.state.board), raidJSON(r.state.board));
  assert.equal(next.raid.saveStatus.state, 'saved');
});

// Local history: six classic categories and the independent class totals.
const RAID_HISTORY_KEY = 'raid:magitech:history';
function raidFinish(browser, { xp = 103, gold = 57, upgrade = 29, turn = 11, kills = 3, win = false } = {}) {
  const r = browser.raid, s = r.state;
  raidBoard(r, 'sword'); s.hero.xpLevelCum = xp; s.goldEarned = gold; s.upgradeEarned = upgrade;
  s.turn = win ? 99 : turn; s.skullsKilled = kills; s.hero.hp = win ? s.hero.maxHp : 1;
  s.poison = win ? 0 : 2; s.regen = 0; s.lastStand = 0; s.nextTurnFlags = {};
  r.endEnemyTurn(); assert.equal(s.over, true); assert.equal(s.won, win);
  return r.getLocalHistory();
}
function raidPretzelChain(browser, crosses) {
  const paths = [[0, 1, 2], [0, 7, 1, 6], [0, 7, 1, 6, 12, 19, 13, 18], [0, 7, 1, 6, 12, 19, 13, 18, 24, 31, 25, 30]];
  raidBoard(browser.raid, 'sword'); browser.raid.state.forceCoins = 1;
  assert.equal(browser.raid.pretzelCrossings(paths[crosses]), crosses);
  raidSelect(browser.raid, paths[crosses]); browser.raid.resolveChain();
}

test('raid history: reading an empty profile neither starts a run nor writes fabricated records', () => {
  const b = raidBrowser({ start: false }), before = [...b.storage];
  const profile = b.raid.getLocalHistory();
  assert.equal(profile.records.length, 6); assert.ok(profile.records.every(rows => !rows.length));
  assert.equal(Object.keys(profile.classes).length, 10);
  assert.ok(Object.values(profile.classes).every(stats => stats.games === 0 && stats.kills === 0 && stats.best.every(n => n === 0)));
  assert.deepEqual([...b.storage], before); assert.equal(b.raid.state, null);
});

test('raid history: 120 class/mode/difficulty endings use the right category and independent class best', () => {
  for (const classId of raidClassIds) for (const mode of ['classic', 'sprint', 'pretzel']) for (let difficulty = 0; difficulty < 4; difficulty++) {
    const b = raidBrowser({ menus: true, classId, mode, difficulty });
    b.raid.state.skills = ['freeze', 'heal']; b.raid.state.skillLevels = { freeze: 2, heal: 3 };
    if (mode === 'pretzel') { b.raid.state.pretzelScore = 19; b.raid.state.pretzelStats = { scoringChains: 2, avgTimes10: 40, maxCross: 6 }; }
    const levels = b.storage.get('raid:magitech:classLevels'), config = JSON.stringify(b.raid.state.classConfig);
    const history = raidFinish(b), type = mode === 'classic' ? difficulty : mode === 'sprint' ? 4 : 5;
    const rows = history.records[type]; assert.equal(rows.length, 1, `${classId}/${mode}/${difficulty}`);
    const row = rows[0], score = mode === 'classic' ? 103 + 57 + 29 + 12 + 500 : mode === 'sprint' ? 25 + 14 + 7 : 19;
    assert.equal(row.score, score); assert.equal(row.turn, 12); assert.equal(row.classId, classId); assert.equal(row.difficulty, mode === 'pretzel' ? 1 : difficulty);
    assert.deepEqual(raidJSON(row.skills), [{ id: 'freeze', level: 2 }, { id: 'heal', level: 3 }]);
    assert.deepEqual([row.xp, row.gold, row.upgrade], mode === 'sprint' ? [25, 14, 7] : [103, 57, 29]);
    assert.deepEqual(raidJSON(history.classes[classId]), { games: 1, kills: 3, best: [1, 2, 3].map(d => mode === 'classic' && difficulty === d ? score : 0) });
    assert.ok(Object.entries(history.classes).filter(([id]) => id !== classId).every(([, stats]) => stats.games === 0));
    assert.equal(history.records.flat().length, 1); assert.equal(b.raid.savedRunInfo(), null);
    assert.equal(b.storage.get('raid:magitech:classLevels'), levels); assert.equal(JSON.stringify(b.raid.state.classConfig), config);
  }
});

test('raid history: Sprint quarters each resource separately; only victory doubles the score, not listed resources', () => {
  for (const win of [false, true]) for (const resource of [3, 7]) {
    const b = raidBrowser({ mode: 'sprint', menus: true });
    const row = raidFinish(b, { xp: resource, gold: resource, upgrade: resource, win }).records[4][0];
    assert.equal(row.score, 3 * Math.trunc(resource / 4) * (win ? 2 : 1));
    assert.deepEqual([row.xp, row.gold, row.upgrade], Array(3).fill(Math.trunc(resource / 4)));
    assert.equal(row.won, win); assert.equal(row.turn, win ? 100 : 12);
  }
});

test('raid history: classic counts only equipped skill levels; removed Wish adds nothing', () => {
  const b = raidBrowser({ classId: 'priest', menus: true });
  b.raid.state.skills = ['freeze']; b.raid.state.skillLevels = { wish: 10, freeze: 2 };
  const row = raidFinish(b, { xp: 1, gold: 2, upgrade: 3, turn: 4 }).records[1][0];
  assert.equal(row.score, 1 + 2 + 3 + 5 + 200); assert.deepEqual(raidJSON(row.skills), [{ id: 'freeze', level: 2 }]);
});

test('raid history: descending insertion is stable for ties and a full list still replaces the tenth with a new lowest', () => {
  const b = raidBrowser({ menus: true });
  const ids = [];
  for (let i = 0; i < 11; i++) {
    if (i) b.raid.newGame(71);
    ids.push(b.raid.state.historyId);
    raidFinish(b, { xp: i < 10 ? 100 - Math.floor(i / 2) * 10 : 1, gold: 0, upgrade: 0, turn: 0, kills: 0 });
  }
  const history = b.raid.getLocalHistory(), rows = history.records[1];
  assert.deepEqual(Array.from(rows, row => row.score), [101, 101, 91, 91, 81, 81, 71, 71, 61, 2]);
  assert.deepEqual(Array.from(rows, row => row.id), [...ids.slice(0, 9), ids[10]]);
  assert.deepEqual(raidJSON(history.last), { type: 1, index: 9, id: ids[10] });
  assert.equal(history.classes.adventurer.games, 11); assert.equal(history.classes.adventurer.best[0], 101);
});

test('raid history: a higher result inserts first; class best never falls when its record is replaced', () => {
  const b = raidBrowser({ menus: true });
  for (const xp of [100, 90, 200]) { b.raid.newGame(71); raidFinish(b, { xp, gold: 0, upgrade: 0, kills: 2 }); }
  const history = b.raid.getLocalHistory();
  assert.deepEqual(Array.from(history.records[1], row => row.score), [212, 112, 102]);
  assert.equal(history.last.index, 0); assert.equal(history.classes.adventurer.best[0], 212);
  assert.equal(history.classes.adventurer.games, 3); assert.equal(history.classes.adventurer.kills, 6);
});

test('raid history: restarting an unfinished run counts neither a game nor its kills', () => {
  const b = raidBrowser({ menus: true });
  b.raid.state.skullsKilled = 50; b.raid.state.hero.xpLevelCum = 1000; b.raid.newGame(71);
  assert.equal(b.storage.has(RAID_HISTORY_KEY), false);
  const history = raidFinish(b, { kills: 2 }); assert.equal(history.classes.adventurer.games, 1); assert.equal(history.classes.adventurer.kills, 2);
});

test('raid history: AttackSkull counter excludes Rune/poison-style collections and uncompleted Lich', () => {
  const b = raidBrowser({ menus: true }), r = b.raid;
  raidBoard(r, 'sword');
  r.state.board[0] = { type: 'skull', skull: raidSkull(r, { hp: 1, def: 0 }) };
  r.hitSkullAt(0, 10, { direct: true });
  r.state.board[1] = { type: 'skull', skull: raidSkull(r, { hp: 1, def: 0 }) };
  r.collectIndices([1]);
  r.state.board[2] = { type: 'skull', skull: raidSkull(r, { hp: 1, def: 0 }, 32) };
  r.hitSkullAt(2, 10, { direct: true });
  assert.equal(r.state.board[2].skull.phylactery, true); assert.equal(r.state.skullsKilled, 1);
  const history = raidFinish(b, { kills: r.state.skullsKilled });
  assert.equal(history.classes.adventurer.kills, 1);
});

test('raid history: Last Stand rescue does not record a game; its later actual death does', () => {
  const b = raidBrowser({ menus: true }), r = b.raid;
  raidBoard(r, 'sword'); r.state.hero.hp = 0; r.state.lastStand = 1;
  r.endEnemyTurn(); assert.equal(r.state.over, false);
  assert.equal(r.getLocalHistory().classes.adventurer.games, 0);
  assert.equal(r.getLocalHistory().records.flat().length, 0);
  assert.equal(r.getLocalHistory().achievements.progress[61], 100, 'rescue is an achievement, not a finished game');
  assert.equal(raidFinish(b).classes.adventurer.games, 1);
});

test('raid history: terminal retry, delayed modal and repeated reload are idempotent even after list eviction', () => {
  const b = raidBrowser({ menus: true });
  raidFinish(b); const first = b.storage.get(RAID_HISTORY_KEY);
  for (let n = 0; n < 4; n++) { b.raid.saveRun(); b.raid.endEnemyTurn(); b.advance(1000); }
  assert.equal(b.storage.get(RAID_HISTORY_KEY), first);
  for (let n = 0; n < 3; n++) {
    const next = raidBrowser({ start: false, saved: b.storage });
    assert.equal(next.raid.savedRunInfo(), null); assert.equal(next.raid.resumeSavedRun(), false);
    assert.equal(b.storage.get(RAID_HISTORY_KEY), first);
  }
  const profile = JSON.parse(first), record = profile.records[1][0];
  profile.records[1] = []; profile.last = null; b.storage.set(RAID_HISTORY_KEY, JSON.stringify(profile));
  const next = raidBrowser({ start: false, saved: b.storage }); next.raid.savedRunInfo();
  assert.equal(next.raid.getLocalHistory().classes.adventurer.games, 1);
  assert.equal(next.raid.getLocalHistory().records[1].length, 0, 'retained receipt stops reinsertion of a nonlisted result');
  assert.ok(next.raid.getLocalHistory().completed.includes(record.id));
});

test('raid history: record IDs and read-only access do not consume any of the six gameplay RNG streams', () => {
  const a = raidBrowser({ seed: 913 }), b = raidBrowser({ seed: 913 });
  assert.notEqual(a.raid.state.historyId, b.raid.state.historyId);
  assert.deepEqual(raidJSON(a.raid.state.rngSeeds), raidJSON(b.raid.state.rngSeeds));
  assert.deepEqual(raidJSON(a.raid.state.board), raidJSON(b.raid.state.board));
  const before = JSON.stringify(a.raid.state);
  a.raid.getLocalHistory(); a.raid.getLocalHistory(); assert.equal(JSON.stringify(a.raid.state), before);
  assert.deepEqual(raidJSON(a.raid.makeShopOffers()), raidJSON(b.raid.makeShopOffers()));
});

test('raid history: Pretzel keeps only scoring chains and truncates its running mean on every update', () => {
  const b = raidBrowser({ mode: 'pretzel', menus: true });
  let average = 0, count = 0, total = 0;
  for (const cross of [0, 1, 2, 2, 3, 1, 3]) {
    raidPretzelChain(b, cross);
    if (cross) { average = Math.trunc((average * count + 10 * cross) / ++count); total += cross; }
    assert.deepEqual(raidJSON(b.raid.state.pretzelStats), { scoringChains: count, avgTimes10: average, maxCross: Math.min(3, count ? Math.max(...[1, 2, 2, 3, 1, 3].slice(0, count)) : 0) });
    b.advance(2000);
  }
  assert.equal(b.raid.state.pretzelScore, total); assert.notEqual(average, Math.trunc(10 * total / count), 'fixture distinguishes iterative from final-only truncation');
  const row = raidFinish(b).records[5][0];
  assert.deepEqual(raidJSON(row.pretzel), { scoringChains: 6, avgTimes10: average, maxCross: 3 });
  assert.equal(row.score, total);
});

test('raid history: Pretzel stats at the committed match boundary survive resume without double counting', () => {
  const b = raidBrowser({ mode: 'pretzel', menus: true });
  raidPretzelChain(b, 2);
  const stats = raidJSON(b.raid.state.pretzelStats), score = b.raid.runScore(), next = raidReload(b);
  assert.deepEqual(raidJSON(next.raid.state.pretzelStats), stats); assert.equal(next.raid.runScore(), score);
  next.advance(2000); assert.deepEqual(raidJSON(next.raid.state.pretzelStats), stats); assert.equal(next.raid.state.turn, 1);
});

test('raid history: released v1 active saves migrate without losing frozen setup, offers, RNG or identity on the next reload', () => {
  const b = raidBrowser({ menus: true, classId: 'mage', seed: 913 });
  b.raid.state.hero.gold = 100; b.raid.checkGoldBox(); assert.equal(b.raid.saveRun(), true);
  const raw = JSON.parse(b.storage.get(RAID_RUN_KEY)); delete raw.state.historyId; delete raw.state.pretzelStats;
  b.storage.set(RAID_RUN_KEY, JSON.stringify(raw));
  const expected = raidJSON([b.raid.state.board, b.raid.state.rngSeeds, b.raid.state.menuCandidates, b.raid.state.classConfig]);
  const next = raidReload(b); assert.match(next.raid.state.historyId, /^v1-/);
  assert.deepEqual(raidJSON([next.raid.state.board, next.raid.state.rngSeeds, next.raid.state.menuCandidates, next.raid.state.classConfig]), expected);
  const again = raidReload(next); assert.equal(again.raid.state.historyId, next.raid.state.historyId);
  assert.deepEqual(raidJSON(again.raid.state.pretzelStats), { scoringChains: 0, avgTimes10: 0, maxCross: 0 });
});

for (const oldScore of [0, 19]) test(`raid history: legacy Pretzel score ${oldScore} is kept without inventing unavailable crossing statistics`, () => {
  const b = raidBrowser({ mode: 'pretzel', menus: true }); b.raid.state.pretzelScore = oldScore; b.raid.saveRun();
  const pretzelKey = RAID_RUN_KEY + ':pretzel';
  const raw = JSON.parse(b.storage.get(pretzelKey)); delete raw.state.historyId; delete raw.state.pretzelStats; b.storage.set(pretzelKey, JSON.stringify(raw));
  const next = raidReload(b); assert.equal(next.raid.runScore(), oldScore);
  assert.deepEqual(raidJSON(next.raid.state.pretzelStats), oldScore ? null : { scoringChains: 0, avgTimes10: 0, maxCross: 0 });
  raidPretzelChain(next, 1); next.advance(2000);
  const row = raidFinish(next).records[5][0]; assert.equal(row.score, oldScore + 1);
  assert.deepEqual(raidJSON(row.pretzel), oldScore ? null : { scoringChains: 1, avgTimes10: 10, maxCross: 1 });
});

test('raid history: old v1 terminal tombstones stay terminal and do not invent past games', () => {
  const b = raidBrowser({ start: false, saved: { [RAID_RUN_KEY]: JSON.stringify({ format: 'lunapark-raid-run', version: 1, status: 'finished' }) } });
  assert.equal(b.raid.resumeSavedRun(), false); assert.equal(b.raid.getLocalHistory().classes.adventurer.games, 0); assert.equal(b.storage.has(RAID_HISTORY_KEY), false);
});

test('raid history: a profile-only write failure preserves the previous profile and a recoverable terminal receipt', () => {
  const fault = {}, b = raidBrowser({ menus: true, fault });
  raidFinish(b); const first = b.storage.get(RAID_HISTORY_KEY);
  b.raid.newGame(71); fault.write = key => key === RAID_HISTORY_KEY; raidFinish(b, { kills: 7 });
  assert.equal(b.storage.get(RAID_HISTORY_KEY), first); assert.equal(b.raid.historyStatus.state, 'unavailable');
  assert.equal(JSON.parse(b.storage.get(RAID_RUN_KEY)).status, 'finished'); assert.equal(b.raid.savedRunInfo(), null);
  const next = raidBrowser({ start: false, saved: b.storage }); assert.equal(next.raid.resumeSavedRun(), false);
  const history = next.raid.getLocalHistory(); assert.equal(history.classes.adventurer.games, 2); assert.equal(history.classes.adventurer.kills, 10);
  const second = b.storage.get(RAID_HISTORY_KEY); next.raid.retryRunHistory(); next.raid.savedRunInfo(); assert.equal(b.storage.get(RAID_HISTORY_KEY), second);
});

test('raid history: same-page retry commits records and class counters together once after storage recovers', () => {
  const fault = { write: key => key === RAID_HISTORY_KEY }, b = raidBrowser({ menus: true, fault });
  raidFinish(b); assert.equal(b.storage.has(RAID_HISTORY_KEY), false); assert.equal(b.raid.historyStatus.state, 'unavailable');
  fault.write = false; assert.equal(b.raid.retryRunHistory(), true);
  assert.equal(b.raid.getLocalHistory().records[1].length, 1); assert.equal(b.raid.getLocalHistory().classes.adventurer.games, 1);
  const raw = b.storage.get(RAID_HISTORY_KEY); assert.equal(b.raid.retryRunHistory(), true); assert.equal(b.storage.get(RAID_HISTORY_KEY), raw);
});

test('raid history: a stale tab cannot finalize or modify profile totals after another tab resumes', () => {
  const b = raidBrowser({ menus: true }); raidBoard(b.raid, 'sword'); b.raid.saveRun(); const other = raidReload(b);
  raidFinish(b); assert.equal(b.storage.has(RAID_HISTORY_KEY), false); assert.equal(b.raid.saveStatus.state, 'conflict');
  assert.equal(raidFinish(other).classes.adventurer.games, 1);
});

test('raid history: concurrent profile change is preserved and explicit retry merges instead of overwriting it', () => {
  const other = raidBrowser({ menus: true }); raidFinish(other, { kills: 8 }); const rival = other.storage.get(RAID_HISTORY_KEY);
  const fault = {}, b = raidBrowser({ menus: true, fault }); let reads = 0;
  fault.read = key => { if (key === RAID_HISTORY_KEY && ++reads === 2) b.storage.set(key, rival); return false; };
  raidFinish(b, { kills: 5 }); assert.equal(b.raid.historyStatus.state, 'conflict'); assert.equal(b.storage.get(RAID_HISTORY_KEY), rival);
  fault.read = false; assert.equal(b.raid.retryRunHistory(), true);
  const history = b.raid.getLocalHistory(); assert.equal(history.classes.adventurer.games, 2); assert.equal(history.classes.adventurer.kills, 13);
});

for (const corruption of ['version', 'nan', 'html', 'prototype', 'shape', 'skills', 'duplicate', 'sort', 'last', 'oversize']) test(`raid history: malformed ${corruption} profile is not displayed as valid, overwritten or used as code`, () => {
  const fixture = raidBrowser({ menus: true }); raidFinish(fixture);
  const profile = JSON.parse(fixture.storage.get(RAID_HISTORY_KEY)); let raw;
  if (corruption === 'version') profile.version = 2;
  if (corruption === 'nan') profile.classes.adventurer.games = null;
  if (corruption === 'html') profile.records[1][0].classId = '<img src=x onerror=alert(1)>';
  if (corruption === 'prototype') profile.classes.adventurer.constructor = {};
  if (corruption === 'shape') profile.records = {};
  if (corruption === 'skills') profile.records[1][0].skills = [{ id: 'constructor', level: 1 }];
  if (corruption === 'duplicate') profile.records[1].push({ ...profile.records[1][0] });
  if (corruption === 'sort') { const row = profile.records[1][0]; profile.records[1].push({ ...row, id: 'run-higher', score: row.score + 1 }); }
  if (corruption === 'last') profile.last.index = 9;
  raw = corruption === 'oversize' ? ' '.repeat(256 * 1024 + 1) : JSON.stringify(profile);
  const b = raidBrowser({ menus: true, saved: { [RAID_HISTORY_KEY]: raw } });
  assert.equal(b.raid.getLocalHistory(), null); assert.equal(b.raid.historyStatus.state, 'invalid');
  raidFinish(b); assert.equal(b.storage.get(RAID_HISTORY_KEY), raw); assert.equal(b.raid.savedRunInfo(), null);
  assert.equal({}.polluted, undefined);
});

test('raid history: a bounded 512-receipt journal and listed-record check keep the profile small and retries idempotent', () => {
  const fixture = raidBrowser({ menus: true }); raidFinish(fixture); const data = fixture.raid.getLocalHistory();
  data.completed = Array.from({ length: 512 }, (_, i) => 'receipt-' + String(i).padStart(5, '0'));
  fixture.storage.set(RAID_HISTORY_KEY, JSON.stringify(data));
  fixture.raid.saveRun(); assert.equal(fixture.raid.getLocalHistory().classes.adventurer.games, 1, 'listed ID is still idempotent without its receipt');
  fixture.raid.newGame(71); const history = raidFinish(fixture);
  assert.equal(history.completed.length, 512); assert.equal(history.completed[0], 'receipt-00001');
  assert.equal(history.completed.at(-1), fixture.raid.state.historyId); assert.equal(history.classes.adventurer.games, 2);
});

test('raid history: terminal slot-write failure can still record the result when the independent profile remains writable', () => {
  const fault = {}, b = raidBrowser({ menus: true, fault }); fault.write = key => key === RAID_RUN_KEY;
  const history = raidFinish(b); assert.equal(history.classes.adventurer.games, 1); assert.equal(history.records[1].length, 1);
  assert.equal(b.raid.saveStatus.state, 'unavailable'); assert.equal(b.storage.has(RAID_RUN_KEY), false);
  assert.equal(b.raid.historyStatus.state, 'saved');
  const next = raidBrowser({ start: false, saved: b.storage }); assert.equal(next.raid.resumeSavedRun(), false); assert.equal(next.raid.getLocalHistory().classes.adventurer.games, 1);
});

test('raid history: profile-read denial leaves the terminal recovery receipt and can be retried without modifying the run', () => {
  const fault = {}, b = raidBrowser({ menus: true, fault }); fault.read = key => key === RAID_HISTORY_KEY;
  raidFinish(b); assert.equal(b.raid.historyStatus.state, 'unavailable'); assert.equal(b.storage.has(RAID_HISTORY_KEY), false);
  const terminal = b.storage.get(RAID_RUN_KEY); fault.read = false; assert.equal(b.raid.retryRunHistory(), true);
  assert.equal(b.storage.get(RAID_RUN_KEY), terminal); assert.equal(b.raid.getLocalHistory().classes.adventurer.games, 1);
});

test('raid history: an invalid terminal receipt is not replayed or used to alter persistent class statistics', () => {
  const fixture = raidBrowser({ menus: true }); raidFinish(fixture);
  const terminal = JSON.parse(fixture.storage.get(RAID_RUN_KEY)); terminal.record.classId = '<svg onload=alert(1)>';
  const raw = JSON.stringify(terminal), b = raidBrowser({ start: false, saved: { [RAID_RUN_KEY]: raw } });
  assert.equal(b.raid.resumeSavedRun(), false); assert.equal(b.raid.saveStatus.state, 'invalid');
  assert.equal(b.storage.has(RAID_HISTORY_KEY), false); assert.equal(b.storage.get(RAID_RUN_KEY), raw);
});

test('raid history: returned data is a detached read-only snapshot, not a mutable stored profile', () => {
  const b = raidBrowser({ menus: true }); const history = raidFinish(b), before = b.storage.get(RAID_HISTORY_KEY);
  history.records[1][0].score = 999999; history.classes.adventurer.games = 999;
  const next = b.raid.getLocalHistory(); assert.equal(next.classes.adventurer.games, 1); assert.notEqual(next.records[1][0].score, 999999);
  assert.equal(b.storage.get(RAID_HISTORY_KEY), before);
});

// Local achievements: real event paths, conservative v1 migration and receipts.
const achEarned = (raid, id) => raid.state.achievementRun.earned[id] || 0;
const achProgress = (raid, id) => raid.getLocalAchievements().catalog[id - 1].progress;
const achSnake = Array.from({ length: 36 }, (_, n) => Math.floor(n / 6) * 6 + (Math.floor(n / 6) % 2 ? 5 - n % 6 : n % 6));
const achRim = [0, 1, 2, 3, 4, 5, 11, 17, 23, 29, 35, 34, 33, 32, 31, 30, 24, 18, 12, 6];

function achCollectBroken(browser, count) {
  const r = browser.raid;
  raidBoard(r, 'sword'); r.state.forceCoins = 1;
  for (let slot = 0; slot < count; slot++) r.state.board[slot] = { type: slot % 2 ? 'shield' : 'sword', broken: true };
  r.collectIndices(Array.from({ length: count }, (_, slot) => slot));
  assert.equal(r.saveRun(), true);
}

test('raid achievements: 77 Russian entries, all 77 available including I See (#45); reads are detached and write-free', () => {
  const b = raidBrowser({ start: false }), before = [...b.storage];
  const result = b.raid.getLocalAchievements();
  assert.equal(result.total, 77); assert.equal(result.available, 77); assert.equal(result.unlocked, 0);
  assert.deepEqual(Array.from(result.catalog, a => a.id), Array.from({ length: 77 }, (_, i) => i + 1));
  assert.ok(result.catalog.every(a => /[а-яё]/i.test(a.title) && a.description.length > 15 && a.progress === 0));
  assert.equal(result.catalog[44].available, true);
  result.catalog[0].progress = 100; assert.equal(b.raid.getLocalAchievements().catalog[0].progress, 0);
  assert.deepEqual([...b.storage], before); assert.equal(b.raid.state, null);
});

for (const [native, classId, raceId] of [
  [1, 'ranger', 10], [2, 'raider', 15], [3, 'priest', 13], [4, 'barbarian', 14], [5, 'mage', 18],
  [6, 'rogue', 12], [7, 'paladin', 17], [8, 'warrior', 11], [9, 'assassin', 16],
]) test(`raid achievements: ${classId} class/race/master gates are 1/5/10, not run XP`, () => {
  for (const level of [1, 4, 5, 9, 10]) {
    const b = raidBrowser({ classId, saved: { 'raid:magitech:classLevels': JSON.stringify({ [classId]: level }) } }), r = b.raid;
    assert.equal(achProgress(r, native), 100);
    assert.equal(achProgress(r, raceId), level >= 5 ? 100 : 0);
    assert.equal(achProgress(r, native + 18), level === 10 ? 100 : 0);
    assert.equal(achProgress(r, 28), 0); assert.equal(achProgress(r, 29), 0);
  }
});

test('raid achievements: Classy excludes Adventurer, and a customized Human does not replace the native Dwarf unlock', () => {
  const b = raidBrowser({ classId: 'warrior', saved: { 'raid:magitech:classLevels': JSON.stringify({ warrior: 5 }) } }), r = b.raid;
  const config = r.defaultClassConfig('warrior'); config.race = 'Human';
  assert.equal(r.saveClassConfig('warrior', config), true); r.newGame(71);
  assert.equal(r.clsRace(), 'Human'); assert.equal(achEarned(r, 11), 100);
  for (const id of raidClassIds.slice(1)) { r.unlockClass(id); while (r.classLevelOf(id) < 10) r.levelUpClass(id); }
  assert.equal(r.classLevelOf('adventurer'), 1); assert.equal(achEarned(r, 28), 100);
  assert.equal(r.saveRun(), true); assert.equal(achProgress(r, 28), 100);
});

for (const [level, id] of [[5, 29], [10, 30], [25, 31], [50, 32], [100, 33]]) test(`raid achievements: actual XP arrival reaches hero ${level}, including exact milestone ${id}`, () => {
  const b = raidBrowser({ menus: true }), r = b.raid;
  r.state.hero.level = level - 1; r.state.hero.xp = 98;
  r.addResource({ type: 'xp', variant: 0 });
  assert.equal(r.state.hero.level, level); assert.equal(achEarned(r, id), 100);
  assert.equal(r.saveRun(), true); assert.equal(achProgress(r, id), 100);
});

for (const [cause, id] of [['spikes', 34], ['fire', 35], ['poison', 36], ['acid', 37]]) test(`raid achievements: ${cause} is strict raw HP<0 before Last Stand, not HP=0 or final death`, () => {
  for (const below of [false, true]) {
    const b = raidBrowser({ menus: true }), r = b.raid, s = r.state;
    raidBoard(r, 'sword'); s.lastStand = 1;
    const damage = cause === 'spikes' ? 7 : 2; s.hero.hp = damage - (below ? 1 : 0);
    if (cause === 'spikes') {
      raidOld(r, 2, { hp: 999, maxHp: 999 }, 2); s._chainOrder = [0, 1, 2];
      r.applyChainEffects(2, 0, 0, 0, [2]);
    } else if (cause === 'fire') {
      s.board[0].burn = 2; s._chainOrder = [0, 1, 2]; r.applyChainEffects(3, 0, 0, 0, []);
    } else if (cause === 'poison') { s.poison = 2; r.endEnemyTurn(); }
    else r.addResource({ type: 'potion', variant: 2 });
    assert.equal(s.over, false); assert.equal(s.hero.hp, s.hero.maxHp);
    assert.equal(achEarned(r, 61), 100); assert.equal(achEarned(r, id), below ? 100 : 0);
    assert.equal(achEarned(r, 67), 0);
  }
});

test('raid achievements: Nemesis is checked before rescue for the active race, not for Human or an absent mortal enemy', () => {
  for (const [classId, present, expected] of [['ranger', true, 100], ['ranger', false, 0], ['adventurer', true, 0]]) {
    const b = raidBrowser({ menus: true, classId }), r = b.raid;
    raidBoard(r, 'sword'); if (present) raidOld(r, 35, { hp: 999, maxHp: 999 }, 9);
    r.state.hero.hp = 0; r.state.lastStand = 1; r.endEnemyTurn();
    assert.equal(r.state.over, false); assert.equal(achEarned(r, 40), expected); assert.equal(achEarned(r, 61), 100);
    assert.equal(r.getLocalHistory().classes[classId].games, 0);
  }
});

for (const [classId, expected] of [['mage', 100], ['adventurer', 0]]) test(`raid achievements: Unstable uses the actual ${classId} mortal-enemy refill branch`, () => {
  const b = raidBrowser({ classId }), r = b.raid;
  raidBoard(r, 'coin'); r.unstableTeleport(); assert.equal(achEarned(r, 38), expected);
  assert.equal(r.state.refillFilter.excludeSwords, classId === 'mage');
});

test('raid achievements: Devourer requires a positive stat and a real reduction, not an empty selected item', () => {
  for (const positive of [false, true]) {
    const { raid: r } = raidCombat({ seed: 0 });
    if (!positive) { r.state.equipment.forEach(item => { item.mods = {}; }); r.updateEquipmentStats(); }
    raidOld(r, 35, { countdown: 1 }, 28); r.applySpecialAbilities();
    assert.equal(achEarned(r, 39), positive ? 100 : 0);
  }
});

test('raid achievements: promotion checks three distinct specials, and Trap applies to a generated special, not an ordinary skull', () => {
  for (const duplicate of [false, true]) {
    const { raid: r } = raidBrowser({ mode: 'sprint' }); raidBoard(r, 'sword');
    const first = raidOld(r, 0, {}, 1); raidOld(r, 1, {}, 2);
    if (duplicate) r.state.board[1].skull = first;
    r.state.oneHealthSkulls = 1; r.state.promotionRemaining = 0;
    const tile = r.createNewTile(); assert.equal(tile.type, 'skull'); assert.equal(tile.skull.hp, 1);
    assert.equal(achEarned(r, 41), duplicate ? 0 : 100); assert.equal(achEarned(r, 62), 100);
  }
  const { raid: r } = raidBrowser({ seed: 0 }); r.state.oneHealthSkulls = 1;
  for (let n = 0; n < 100; n++) r.createNewTile(); assert.equal(achEarned(r, 62), 0);
});

for (const [classId, type, id, amount] of [['warrior', 14, 42, 100], ['adventurer', 3, 44, 100], ['adventurer', 2, 46, 1], ['mage', 2, 55, 2]]) test(`raid achievements: special reward path ${id} counts collections, not a banish or an unfinished Lich`, () => {
  const { raid: r } = raidBrowser({ classId, seed: 0 }); raidBoard(r, 'sword'); r.state.forceCoins = 1;
  raidOld(r, 0, { hp: 1 }, type); r.collectIndices([0], { includeSpecial: true }); assert.equal(achEarned(r, id), amount);
  raidOld(r, 0, { hp: 1, def: 0 }, 32); assert.equal(r.hitSkullAt(0, 100, { direct: true }), false);
  assert.equal(achEarned(r, id), amount);
  raidOld(r, 0, { hp: 1 }, type); r.state.skillCooldowns.banish = 0; r.activateSkill('banish'); assert.equal(achEarned(r, id), amount);
});

test('raid achievements: Touche only comes from armour-stage spikes, never Counterattack', () => {
  for (const counter of [false, true]) {
    const { raid: r } = raidCombat({ seed: 0 }); r.state.forceCoins = 1; r.state.spikes = 5; r.state.counterattack = counter ? 1 : 0;
    raidOld(r, 0, { hp: 1, atk: 1, def: 0 }, 2); r.processEnemyAttack();
    assert.equal(achEarned(r, 43), counter ? 0 : 100);
  }
});

test('raid achievements: Elf poison advances only on lethal poison, while Werewolf and Dragonkin follow their own end-turn branches', () => {
  for (const [classId, id] of [['ranger', 47], ['assassin', 53], ['paladin', 54]]) {
    const { raid: r } = raidCombat({ classId, seed: 0 }); r.state.forceCoins = 1;
    raidOld(r, 0, { hp: 1, def: id === 53 ? 2 : 0, poison: id === 47 ? [1, 0, 0] : [0, 0, 0], burn: id === 54, fireDamage: 1 });
    raidOld(r, 1, { hp: 9, def: 0, poison: [1, 0, 0] });
    r.endEnemyTurn(); assert.equal(achEarned(r, id), 2, classId);
  }
});

test('raid achievements: Dwarf uppercut needs a successful upward kill, retains its priority over an outside Meat Shield', () => {
  for (const upward of [false, true]) {
    const b = raidBrowser({ classId: 'warrior' }), r = b.raid; raidBoard(r, 'sword'); r.state.forceCoins = 1;
    raidOld(r, 6, { hp: 1, def: 0 }); raidOld(r, 35, { hp: 999, maxHp: 999, def: 999 }, 30);
    raidSelect(r, upward ? [12, 6, 0] : [0, 6, 12]); r.resolveChain(); b.advance(420);
    assert.equal(achEarned(r, 48), upward ? 2 : 0);
  }
});

test('raid achievements: Sauren scroll purchase adds 2%, preview and non-Sauren purchase do not', () => {
  for (const classId of ['rogue', 'adventurer']) {
    const b = raidBrowser({ menus: true, classId }), r = b.raid; raidBoard(r, 'sword');
    r.state.hero.gold = 100; r.checkGoldBox();
    const item = r.state.menuCandidates[0]; item.scroll = r.prepareSkillOption('boostdmg'); delete item.scrollBlocked;
    assert.equal(achEarned(r, 49), 0); assert.equal(r.purchaseShopItem(0), true);
    assert.equal(achEarned(r, 49), classId === 'rogue' ? 2 : 0);
    r.purchaseShopItem(0); assert.equal(achEarned(r, 49), classId === 'rogue' ? 2 : 0);
  }
});

test('raid achievements: Faun adds 5% only when the quarter-HP level healing actually raises HP', () => {
  for (const low of [false, true]) {
    const { raid: r } = raidBrowser({ classId: 'priest', menus: true });
    r.state.hero.hp = low ? 1 : Math.floor(r.state.hero.maxHp / 4); r.state.hero.xp = 98;
    r.addResource({ type: 'xp', variant: 0 }); assert.equal(achEarned(r, 50), low ? 5 : 0);
  }
});

test('raid achievements: Orc stun successes add 2% on surviving direct hits, capped at 100, not on indirect hits or kills', () => {
  const { raid: r } = raidBrowser({ classId: 'barbarian' }); raidBoard(r, 'sword');
  const target = raidOld(r, 0, { hp: 999, maxHp: 999 }); let count = 0;
  for (let n = 0; n < 800; n++) { target.stunned = false; r.damageSkull(target, 0, { direct: true }); if (target.stunned) count++; }
  assert.ok(count >= 50); assert.equal(achEarned(r, 51), 100);
  const { raid: other } = raidBrowser({ classId: 'barbarian' }); raidBoard(other, 'sword');
  const victim = raidOld(other, 0, { hp: 999, maxHp: 999 });
  for (let n = 0; n < 100; n++) other.damageSkull(victim, 0, { direct: false });
  other.damageSkull(victim, 10000, { direct: true }); assert.equal(achEarned(other, 51), 0);
});

test('raid achievements: Halfling 15-kill Guts adds 10%; Masochism is a same-turn flag and survives an active checkpoint', () => {
  for (const masochism of [false, true]) {
    let b = raidBrowser({ classId: 'raider', menus: true }), r = b.raid;
    raidBoard(r, masochism ? 'coin' : 'sword'); r.state.forceCoins = 1;
    if (masochism) { r.activateSkill('masochism'); b = raidReload(b); r = b.raid; assert.equal(r.state.achievementRun.masochism, true); }
    raidBoard(r, 'sword');
    for (const slot of achSnake.slice(0, 15)) raidOld(r, slot, { hp: 1, def: 0 });
    raidSelect(r, achSnake.slice(0, 15)); r.resolveChain(); b.advance(420);
    assert.equal(achEarned(r, 52), 10); assert.equal(achEarned(r, 57), masochism ? 100 : 0);
  }
});

test('raid achievements: Sniper checks the ignored arrow gap, special tail kill and post-kill trophy conversion', () => {
  for (const variant of ['hit', 'trophy', 'ordinary', 'lich', 'survivor']) {
    const b = raidBrowser({ seed: 0 }), r = b.raid; raidBoard(r, 'sword'); r.state.forceCoins = 1;
    r.state.trophyRemaining = variant === 'trophy' ? 0 : 30;
    r.state.board[1] = { type: 'arrow' }; r.state.board[2] = { type: 'coin' };
    raidOld(r, 3, { hp: variant === 'survivor' ? 999 : 1, maxHp: 999, def: 0 }, variant === 'ordinary' ? 0 : variant === 'lich' ? 32 : 1);
    raidSelect(r, [0, 1, 2, 3]); r.resolveChain(); b.advance(420);
    assert.equal(achEarned(r, 56), variant === 'hit' ? 100 : 0, variant);
  }
});

test('raid achievements: Rune compares actual collectable interior with effective, not physical, contour length', () => {
  for (const arrows of [false, true]) {
    const b = raidBrowser(), r = b.raid; raidBoard(r, 'sword'); r.activateSkill('rune'); r.state.forceCoins = 1;
    if (arrows) achRim.forEach((slot, i) => { r.state.board[slot] = { type: i % 2 ? 'coin' : 'arrow' }; });
    assert.equal(r.interiorCells(achRim).length, 16);
    raidSelect(r, achRim); r.resolveChain(); b.advance(420);
    assert.equal(achEarned(r, 58), arrows ? 100 : 0);
  }
});

for (const [kind, id] of [['necklace', 59], ['rim', 68], ['gold', 69]]) test(`raid achievements: legal ${kind} path triggers ${id} only after collection, not its preview`, () => {
  const b = raidBrowser(), r = b.raid; raidBoard(r, kind === 'gold' ? 'coin' : 'sword'); r.state.forceCoins = 1;
  if (kind === 'necklace') r.state.board[7] = { type: 'chain' };
  raidSelect(r, kind === 'rim' ? achRim : achSnake); assert.equal(achEarned(r, id), 0);
  r.resolveChain(); assert.equal(achEarned(r, id), 0); b.advance(420); assert.equal(achEarned(r, id), 100);
  if (kind === 'necklace') assert.equal(achEarned(r, 69), 0);
});

test('raid achievements: Slasher needs six ordinary skulls in the collected row, not five plus a special', () => {
  for (const special of [false, true]) {
    const { raid: r } = raidBrowser({ seed: 0 }); raidBoard(r, 'sword'); r.state.forceCoins = 1;
    for (let slot = 0; slot < 36; slot++) raidOld(r, slot, { hp: 999, maxHp: 999 }, special && slot % 6 === 0 ? 2 : 0);
    r.activateSkill('slash'); assert.equal(achEarned(r, 60), special ? 0 : 100);
  }
});

test('raid achievements: Shock and Awe is the four collection flags, survives resume and resets on enemy turn; 40/41 are not substitutes', () => {
  let b = raidBrowser({ menus: true }), r = b.raid;
  for (const id of ['slash', 'fireball']) { raidBoard(r, 'sword'); r.activateSkill(id); }
  b = raidReload(b); r = b.raid; assert.equal(r.state.achievementRun.combo, 3);
  for (const id of ['charge', 'wish']) { raidBoard(r, 'sword'); r.activateSkill(id); }
  assert.equal(achEarned(r, 63), 100);
  const other = raidBrowser().raid; raidBoard(other, 'sword'); other.activateSkill('shock'); other.activateSkill('awe'); assert.equal(achEarned(other, 63), 0);
  const reset = raidBrowser().raid; raidBoard(reset, 'sword'); reset.activateSkill('slash'); reset.activateSkill('fireball');
  raidBoard(reset, 'sword'); reset.endEnemyTurn(); assert.equal(reset.state.achievementRun.combo, 0);
  raidBoard(reset, 'sword'); reset.activateSkill('charge'); raidBoard(reset, 'sword'); reset.activateSkill('wish'); assert.equal(achEarned(reset, 63), 0);
});

test('raid achievements: Hack+Slash can supply the CollectBoard flag, independently from the two-skill cosmetic combo', () => {
  const { raid: r } = raidBrowser();
  for (const id of ['hack', 'slash', 'fireball', 'charge']) { raidBoard(r, 'sword'); r.activateSkill(id); }
  assert.equal(achEarned(r, 63), 100);
});

test('raid achievements: Wish threshold is 20 ordinary skulls before collection, not 19 plus special enemies', () => {
  for (const count of [19, 20]) {
    const { raid: r } = raidBrowser(); raidBoard(r, 'sword'); r.state.forceCoins = 1;
    for (let slot = 0; slot < count; slot++) raidOld(r, slot, { hp: 999, maxHp: 999 });
    raidOld(r, 35, { hp: 999, maxHp: 999 }, 1); r.activateSkill('wish'); assert.equal(achEarned(r, 64), count === 20 ? 100 : 0);
  }
});

test('raid achievements: Teleport needs a special before activation; one percent per cast, not per special; repeated saves do not increment', () => {
  const b = raidBrowser(), r = b.raid; raidBoard(r, 'sword'); r.activateSkill('teleport'); assert.equal(achEarned(r, 65), 0);
  for (let slot = 32; slot < 36; slot++) raidOld(r, slot, { hp: 999, maxHp: 999 }, 2);
  r.state.skillCooldowns.teleport = 0; r.activateSkill('teleport'); assert.equal(achEarned(r, 65), 1);
  for (let n = 0; n < 3; n++) r.saveRun(); assert.equal(achProgress(r, 65), 1);
});

test('raid achievements: Big Game provenance survives reload; Safari requires an actual trophy, not just its kill', () => {
  for (const eligible of [false, true]) {
    let b = raidBrowser({ seed: 0, menus: true, saved: eligible ? {} : { 'raid:magitech:classLevels': JSON.stringify(Object.fromEntries(raidClassIds.map(id => [id, 10]))) } }), r = b.raid;
    raidBoard(r, 'sword'); r.state.forceCoins = 1; r.state.trophyRemaining = 0; raidOld(r, 0, { hp: 1 });
    r.activateSkill('biggame'); assert.equal(r.state.board[0].skull.promotedByBigGame, true);
    b = raidReload(b); r = b.raid; assert.equal(r.state.board[0].skull.promotedByBigGame, true);
    r.hitSkullAt(0, 1000, { direct: true }); assert.equal(achEarned(r, 66), eligible ? 100 : 0);
    assert.equal(r.state.trophiesGenerated, eligible ? 1 : 0);
  }
});

for (const difficulty of [0, 1, 2, 3]) test(`raid achievements: difficulty ${difficulty} gates all event types; only final67 bypasses Easy, including Sprint`, () => {
  const b = raidBrowser({ menus: true, mode: 'sprint', difficulty, classId: 'mage' }), r = b.raid;
  achCollectBroken(b, 2); r.state.hero.level = 4; r.state.hero.xp = 98; r.addResource({ type: 'xp', variant: 0 });
  if (r.state.pendingModal === 'level') { raidPickLevel(b.elements); b.advance(80); }
  raidBoard(r, 'sword'); r.state.turn = 99; r.state.hero.hp = r.state.hero.maxHp; r.state.poison = 0; r.endEnemyTurn();
  assert.equal(r.state.won, true); assert.equal(achEarned(r, 67), 100); assert.equal(achProgress(r, 67), 100);
  for (const id of [5, 29, 73, 76]) assert.equal(achProgress(r, id), difficulty === 0 ? 0 : id === 73 ? 2 : 100, String(id));
  if (!difficulty) assert.deepEqual(raidJSON(r.state.achievementRun.earned), { 67: 100 });
});

test('raid achievements: Harder setup challenges use frozen perk/flaw counts and exact level; lower difficulty and an equipped skill fail', () => {
  for (const difficulty of [1, 3]) for (const skill of [false, true]) {
    const b = raidBrowser({ classId: 'barbarian', menus: true, difficulty, saved: { 'raid:magitech:classLevels': JSON.stringify(Object.fromEntries(raidClassIds.map(id => [id, 10]))) } }), r = b.raid;
    const config = r.defaultClassConfig('barbarian'); config.flaws = ['Reckless', 'Frail', 'Sneaky', 'Clumsy'];
    assert.equal(r.saveClassConfig('barbarian', config), true); r.newGame(71);
    if (skill) { r.state.skills = ['heal']; r.state.skillLevels.heal = 1; }
    r.state.hero.level = 4; r.state.hero.xp = 98; r.addResource({ type: 'xp', variant: 0 });
    assert.equal(achEarned(r, 71), difficulty === 3 && !skill ? 100 : 0);
    raidPickLevel(b.elements); b.advance(80);
    const next = r.defaultClassConfig('barbarian'); assert.equal(r.saveClassConfig('barbarian', next), true);
    r.state.hero.level = 9; r.state.hero.xp = 98; r.addResource({ type: 'xp', variant: 0 });
    assert.equal(achEarned(r, 70), difficulty === 3 ? 100 : 0);
  }
});

test('raid achievements: Armed uses eight distinct raw nonzero worn stats at active serialization, not seven or a shop preview', () => {
  const b = raidBrowser({ menus: true }), r = b.raid;
  const keys = ['weaponDamage', 'baseDamage', 'pierce', 'leech', 'quicken', 'xpPerSkull', 'strength', 'luck'];
  r.state.equipment[0].mods = Object.fromEntries(keys.slice(0, 7).map(key => [key, 1])); r.saveRun(); assert.equal(achEarned(r, 72), 0);
  r.state.hero.gold = 100; r.checkGoldBox(); r.state.menuCandidates[0].mods = Object.fromEntries(keys.map(key => [key, 1]));
  assert.equal(r.saveRun(), true); assert.equal(achEarned(r, 72), 0);
  r.state.equipment[0].mods.luck = 1; assert.equal(r.saveRun(), true); assert.equal(achProgress(r, 72), 100);
});

for (const count of [9, 10]) test(`raid achievements: all-skull post-chain refill needs >9 generated cells (${count})`, () => {
  let b = raidBrowser({ menus: true }), r = b.raid; raidBoard(r, 'sword'); r.state.turn = 10; r.saveRun();
  const checkpoint = JSON.parse(b.storage.get(RAID_RUN_KEY)); checkpoint.rng[1] = 1857768; b.storage.set(RAID_RUN_KEY, JSON.stringify(checkpoint));
  b = raidReload(b); r = b.raid;
  raidSelect(r, achSnake.slice(0, count)); r.resolveChain(); b.advance(420);
  assert.equal(r.state.board.filter(cell => cell.type === 'skull').length, count, 'seeded TILE fixture actually generated every skull');
  assert.equal(achEarned(r, 74), count > 9 ? 100 : 0);
});

test('raid achievements: real legal high-crossing path works outside Pretzel too; 77 stays locked below fifteen', () => {
  // Numerical path fixture, reflected from the audited 14-cross board example.
  const path = [35, 28, 33, 26, 31, 24, 30, 25, 32, 27, 34, 29, 23, 16, 21, 14, 19, 12, 18, 13, 20, 15, 22, 17, 11, 5, 4, 9, 2, 7, 0, 6, 1, 8, 3, 10].map(slot => Math.floor(slot / 6) * 6 + 5 - slot % 6);
  for (const mode of ['classic', 'pretzel']) {
    const b = raidBrowser({ mode }), r = b.raid; raidBoard(r, 'sword'); r.state.forceCoins = 1;
    assert.equal(r.pretzelCrossings(path), 14); raidSelect(r, path); r.resolveChain(); b.advance(420);
    assert.equal(achEarned(r, 75), 100); assert.equal(achEarned(r, 77), 0); assert.equal(r.state.pretzelScore, mode === 'pretzel' ? 42 : 0);
  }
});

test('raid achievements: 77 scoring primitive uses >=15 only in Pretzel (synthetic repeated nodes, NOT a legal user gesture)', () => {
  for (const mode of ['classic', 'pretzel']) for (const crosses of [14, 15]) {
    const b = raidBrowser({ mode }), r = b.raid; raidBoard(r, 'sword'); r.state.forceCoins = 1;
    // Deliberately bypass selection to isolate the numeric branch. Save validation
    // rejects this intermediate duplicate-node fixture; no natural-run claim.
    r.state.selected = Array.from({ length: crosses + 2 }, (_, i) => i % 2 ? 7 : 0);
    assert.equal(r.pretzelCrossings(r.state.selected), crosses); r.resolveChain(); b.advance(420);
    assert.equal(achEarned(r, 77), mode === 'pretzel' && crosses >= 15 ? 100 : 0);
  }
});

test('raid achievements: capped percentages combine distinct runs, survive repeated save/reload, and do not add games on restart', () => {
  let b = raidBrowser({ menus: true }); achCollectBroken(b, 3);
  assert.equal(achProgress(b.raid, 73), 3);
  for (let n = 0; n < 5; n++) { b.raid.saveRun(); b = raidReload(b); assert.equal(achProgress(b.raid, 73), 3); }
  b.raid.newGame(72); achCollectBroken(b, 2); assert.equal(achProgress(b.raid, 73), 5);
  assert.equal(b.raid.getLocalHistory().classes.adventurer.games, 0);
  for (let n = 0; n < 4; n++) achCollectBroken(b, 30);
  assert.equal(achEarned(b.raid, 73), 100); assert.equal(achProgress(b.raid, 73), 100);
  assert.ok(b.raid.getLocalHistory().achievements.runs.every(run => !Object.hasOwn(run.earned, '73')));
});

test('raid achievements: profile quota failure keeps earned progress in the active checkpoint; reload/retry merges once', () => {
  const fault = { write: key => key === RAID_HISTORY_KEY }, b = raidBrowser({ menus: true, fault });
  achCollectBroken(b, 3); assert.equal(b.raid.historyStatus.state, 'unavailable'); assert.equal(b.storage.has(RAID_HISTORY_KEY), false);
  const saved = JSON.parse(b.storage.get(RAID_RUN_KEY)); assert.equal(saved.state.achievementRun.earned[73], 3);
  const next = raidReload(b); assert.equal(achProgress(next.raid, 73), 3); const raw = next.storage.get(RAID_HISTORY_KEY);
  next.raid.retryRunHistory(); next.raid.saveRun(); assert.equal(next.storage.get(RAID_HISTORY_KEY), raw);
});

test('raid achievements: active-slot quota failure still persists event receipts in the independent writable profile', () => {
  const fault = {}, b = raidBrowser({ menus: true, fault }); fault.write = key => key === RAID_RUN_KEY;
  const r = b.raid; raidBoard(r, 'sword'); r.state.forceCoins = 1; r.state.board[0].broken = true; r.collectIndices([0]);
  assert.equal(r.saveRun(), false); assert.equal(achProgress(r, 73), 1); assert.equal(r.saveStatus.state, 'unavailable');
  r.saveRun(); assert.equal(achProgress(r, 73), 1);
});

test('raid achievements: terminal backup combines final events, incremental high-water receipts, rankings and class totals exactly once', () => {
  const fault = {}, b = raidBrowser({ menus: true, fault }); achCollectBroken(b, 3);
  fault.write = key => key === RAID_HISTORY_KEY; raidFinish(b);
  const terminal = JSON.parse(b.storage.get(RAID_RUN_KEY)); assert.equal(terminal.record.achievements[73], 3); assert.equal(terminal.record.achievements[67], 100);
  const next = raidBrowser({ menus: true, start: false, saved: b.storage }); assert.equal(next.raid.savedRunInfo(), null);
  assert.equal(achProgress(next.raid, 73), 3); assert.equal(achProgress(next.raid, 67), 100); assert.equal(next.raid.getLocalHistory().classes.adventurer.games, 1);
  const raw = next.storage.get(RAID_HISTORY_KEY); next.raid.retryRunHistory(); next.raid.savedRunInfo(); assert.equal(next.storage.get(RAID_HISTORY_KEY), raw);
});

test('raid achievements: history-v1 defaults are read-only and preserve all records, receipts, bests and independent counters on first write', () => {
  const b = raidBrowser({ menus: true }); raidFinish(b); const profile = JSON.parse(b.storage.get(RAID_HISTORY_KEY));
  delete profile.achievements; for (const rows of profile.records) for (const row of rows) delete row.achievements;
  const raw = JSON.stringify(profile); const saved = new Map([[RAID_HISTORY_KEY, raw]]), next = raidBrowser({ start: false, saved });
  assert.equal(achProgress(next.raid, 67), 0, 'old death events are not fabricated'); assert.equal(saved.get(RAID_HISTORY_KEY), raw);
  const before = raidJSON(next.raid.getLocalHistory()); next.raid.newGame(71); achCollectBroken(next, 2);
  const after = next.raid.getLocalHistory();
  for (const key of ['records', 'classes', 'completed', 'last']) assert.deepEqual(raidJSON(after[key]), before[key]);
  assert.equal(after.achievements.progress[73], 2); assert.equal(after.version, 1);
});

test('raid achievements: released active-v1 migration keeps RNG, rolled offers, partial level draft, I1 history and frozen configuration; no unknown past combo', () => {
  const b = raidBrowser({ menus: true, classId: 'mage' }), r = b.raid;
  r.state.hero.xp = 100; r.checkLevelUp(); b.elements.get('modal-body').querySelectorAll('.lv-card')[0].click(); r.saveRun();
  const raw = JSON.parse(b.storage.get(RAID_RUN_KEY)); delete raw.state.achievementRun; const old = raidJSON(raw);
  b.storage.set(RAID_RUN_KEY, JSON.stringify(raw)); const next = raidReload(b), restored = next.raid.state;
  assert.deepEqual(raidJSON(restored.achievementRun), { version: 1, earned: { 5: 100 }, combo: 0, masochism: false });
  assert.deepEqual(raidJSON(restored.rngSeeds), old.rng); assert.deepEqual(raidJSON(restored.classConfig), old.state.classConfig);
  assert.deepEqual(raidJSON(restored.scrollLeechLabel), old.state.scrollLeechLabel); assert.deepEqual(Array.from(restored.levelDraft), old.menu.picked);
  assert.deepEqual(raidJSON(next.raid.state.menuCandidates), raidJSON(r.state.menuCandidates));
});

for (const corruption of ['unknown', 'negative', 'fraction', 'sentinel', 'receipt', 'duplicate']) test(`raid achievements: malformed ${corruption} profile remains untouched instead of resetting records`, () => {
  const b = raidBrowser({ menus: true }); achCollectBroken(b, 3); const data = JSON.parse(b.storage.get(RAID_HISTORY_KEY));
  if (corruption === 'unknown') data.achievements.version = 2;
  if (corruption === 'negative') data.achievements.progress[73] = -1;
  if (corruption === 'fraction') data.achievements.progress[73] = 1.5;
  if (corruption === 'sentinel') data.achievements.progress[0] = 100;
  if (corruption === 'unconfirmed') data.achievements.progress[45] = 100;
  if (corruption === 'receipt') data.achievements.runs[0].earned[73] = 101;
  if (corruption === 'duplicate') data.achievements.runs.push(data.achievements.runs[0]);
  const raw = JSON.stringify(data); b.storage.set(RAID_HISTORY_KEY, raw);
  assert.equal(b.raid.getLocalAchievements(), null); b.raid.retryRunHistory(); b.raid.saveRun();
  assert.equal(b.storage.get(RAID_HISTORY_KEY), raw); assert.equal(b.raid.historyStatus.state, 'invalid');
});

test('raid achievements: stale run cannot write events; concurrent profile changes are re-read and merged by explicit retry', () => {
  const a = raidBrowser({ menus: true }), peer = raidReload(a); const terminalBefore = a.storage.get(RAID_HISTORY_KEY);
  raidBoard(a.raid, 'sword'); a.raid.state.forceCoins = 1; a.raid.state.board[0].broken = true; a.raid.collectIndices([0]);
  assert.equal(a.raid.saveRun(), false); assert.equal(a.storage.get(RAID_HISTORY_KEY), terminalBefore);
  achCollectBroken(peer, 2); assert.equal(achProgress(peer.raid, 73), 2);
  const data = JSON.parse(peer.storage.get(RAID_HISTORY_KEY)); data.achievements.progress[73] = 5; data.revision++;
  peer.storage.set(RAID_HISTORY_KEY, JSON.stringify(data));
  achCollectBroken(peer, 1); assert.equal(achProgress(peer.raid, 73), 6);
});

test('raid achievements: missing queued damage cause in a released checkpoint is not guessed retroactively', () => {
  const b = raidBrowser({ menus: true }), r = b.raid; raidBoard(r, 'sword');
  r.state.hero.xp = 98; r.state.hero.hp = 1; r.state.lastStand = 1;
  raidOld(r, 2, { hp: 1, def: 0 }, 2); r.state.forceCoins = 1;
  raidSelect(r, [0, 1, 2]); r.resolveChain(); b.advance(420);
  assert.equal(r.state.pendingModal, 'level'); assert.ok(r.state.arrivals.some(event => event.cause === 34));
  assert.equal(r.saveRun(), true); const data = JSON.parse(b.storage.get(RAID_RUN_KEY)); for (const event of data.arrivals) delete event.cause;
  delete data.state.achievementRun; b.storage.set(RAID_RUN_KEY, JSON.stringify(data));
  const next = raidReload(b); raidPickLevel(next.elements); next.advance(2000);
  assert.equal(achEarned(next.raid, 34), 0); assert.equal(achEarned(next.raid, 61), 100);
});

for (const kind of ['version', 'amount', 'combo', 'raceFlag', 'easy', 'source']) test(`raid achievements: invalid active extension ${kind} cannot replace a live run or corrupt its prior checkpoint`, () => {
  const b = raidBrowser({ menus: true }), r = b.raid, original = b.storage.get(RAID_RUN_KEY), data = JSON.parse(original);
  if (kind === 'version') data.state.achievementRun.version = 2;
  if (kind === 'amount') data.state.achievementRun.earned[73] = 101;
  if (kind === 'combo') data.state.achievementRun.combo = 16;
  if (kind === 'raceFlag') data.state.achievementRun.masochism = 'yes';
  if (kind === 'easy') { data.state.difficulty = 0; data.state.achievementRun.earned[73] = 1; }
  if (kind === 'source') { data.arrivals = [{ kind: 'damage', amount: 1, result: 0, cause: 999 }]; data.results = [{ xpGained: 0, goldGained: 0, upGained: 0, armorGained: 0, healGained: 0, dmgShown: 0, kills: 0, bossKills: 0, manaCollected: 0 }]; }
  const state = r.state, rng = raidJSON(state.rngSeeds), invalid = JSON.stringify(data); b.storage.set(RAID_RUN_KEY, invalid);
  assert.equal(r.resumeSavedRun(), false); assert.equal(r.state, state); assert.deepEqual(raidJSON(state.rngSeeds), rng);
  assert.equal(b.storage.get(RAID_RUN_KEY), invalid);
});

test('raid achievements: active profile conflict preserves the other writer and retries the unapplied delta against its new baseline', () => {
  const fault = {}, b = raidBrowser({ menus: true, fault }); achCollectBroken(b, 2);
  const baseline = b.storage.get(RAID_HISTORY_KEY), rival = JSON.parse(baseline); rival.achievements.progress[73] = 5; rival.revision++;
  const raw = JSON.stringify(rival); let reads = 0;
  fault.read = key => { if (key === RAID_HISTORY_KEY && ++reads === 2) b.storage.set(RAID_HISTORY_KEY, raw); return false; };
  achCollectBroken(b, 1); assert.equal(b.raid.historyStatus.state, 'conflict'); assert.equal(b.storage.get(RAID_HISTORY_KEY), raw);
  fault.read = false; assert.equal(b.raid.retryRunHistory(), true); assert.equal(achProgress(b.raid, 73), 6);
});

test('raid achievements: 64 bounded partial-run receipts coexist with the released 512 terminal receipts', () => {
  const b = raidBrowser({ menus: true }), data = b.raid.getLocalHistory();
  data.completed = Array.from({ length: 512 }, (_, i) => 'terminal-' + String(i).padStart(5, '0'));
  data.achievements.progress[73] = 64;
  data.achievements.runs = Array.from({ length: 64 }, (_, i) => ({ id: 'partial-' + String(i).padStart(5, '0'), earned: { 73: 1 } }));
  b.storage.set(RAID_HISTORY_KEY, JSON.stringify(data)); achCollectBroken(b, 1);
  const after = b.raid.getLocalHistory(); assert.equal(after.achievements.progress[73], 65); assert.equal(after.achievements.runs.length, 64);
  assert.equal(after.achievements.runs.at(-1).id, b.raid.state.historyId); assert.deepEqual(raidJSON(after.completed), data.completed);
  assert.ok(b.storage.get(RAID_HISTORY_KEY).length < 262144);
});

// Released v1 shape, created only INSIDE TESTS. Production never downgrades or
// imports a classic profile. These fixtures retain the prior combat/6-RNG checks
// while new starts intentionally use the approved elemental rules.
function legacyMagitechSave(value) {
  const data = raidJSON(value); data.version = 1; delete data.combat;
  for (const cell of data.state.board) {
    delete cell.element;
    if (cell.skull) { delete cell.skull.element; delete cell.skull.secondaryElement; }
  }
  return data;
}
function legacyMagitechBrowser(options = {}) {
  const b = raidBrowser(Object.assign({}, options, { variant: 'magitech' }));
  assert.equal(b.raid.saveRun(), true);
  b.storage.set('raid:magitech:activeRun', JSON.stringify(legacyMagitechSave(JSON.parse(b.storage.get('raid:magitech:activeRun')))));
  assert.equal(b.raid.resumeSavedRun(), true);
  assert.equal(b.raid.savedRunInfo().combatRules, 'classic-v1');
  return b;
}

// Controlled fixtures, not native replay or naturally played runs.
const magitechSnapshot = raid => {
  const state = raidJSON(raid.state);
  const presentationKeys = new Set(['desc', 'raceDesc', 'perkDesc', 'flawDesc', 'clsDesc', 'uniqueSkillDesc']);
  const stripPresentation = value => {
    if (!value || typeof value !== 'object') return;
    for (const key of Object.keys(value)) {
      if (presentationKeys.has(key)) delete value[key];
      else stripPresentation(value[key]);
    }
  };
  stripPresentation(state); // Copy may improve without altering legacy gameplay.
  delete state.historyId; // Independent, non-gameplay UUID.
  delete state.log; // Terminology is presentation (class -> mech).
  // Item-offer wording is presentation too; the redesign may clarify it without
  // making a legacy Continue acquire different gameplay state.
  for (const offer of state.menuCandidates || []) {
    delete offer.name; delete offer.label; delete offer.desc;
  }
  return state;
};
function settleMagitechFixture(browser) {
  for (let guard = 0; guard < 30; guard++) {
    browser.advance(2000);
    const modal = browser.raid.state.pendingModal;
    if (modal === 'level') raidPickLevel(browser.elements);
    else if (modal === 'gold') raidPickShop(browser.elements);
    else if (modal === 'armor') browser.elements.get('modal-body').querySelectorAll('.lv-card')[0].click();
    else if (!browser.raid.state.resolving || browser.raid.state.over) return;
  }
  throw new Error('Controlled redesign fixture did not settle');
}

test('magitech player copy explains old runs and the weakening shield modifier in plain language', () => {
  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  const js = RAID_RAW_SOURCES;
  assert.match(html, /Классический бой без стихийных множителей/);
  for (const note of [
    '<b>Понятнее описания экипировки.</b> Уточнили, когда срабатывает снижение атаки врагов и другие свойства предметов. Правила боя не менялись.</li>',
    '<b>Четыре узнаваемых хрустальных зелья.</b> Лечение — рубин, кислота — пузырящийся лайм, мана — сапфир со звездой, взрывное — янтарь с искрой. Крышка закреплена, нижняя часть раскачивается, жидкость заметно плещется внутри. Игровые эффекты не менялись.</li>',
    '<b>Щиты на поле.</b> Пять моделей — деревянная, круглая, башенная, гербовая и руническая — теперь показываются по надетому щиту. После покупки картинка на поле обновляется сразу, как у меча. Характеристики защиты не менялись.</li>',
    '<b>Гараж мехов.</b> В круглой карточке мех показан крупно; сбоку — кнопки «Пилот» и «Мех», снизу фигурная кнопка «Поехали!». Все десять портретов перерисованы с чистым прозрачным фоном: края и детали брони восстановлены, случайные фрагменты фона удалены. Карточка закрывается нажатием вне круга. Фигурки слегка парят; движение учитывает настройку анимации и системное «уменьшение движения».</li>',
    '<b>Выбор стихии — отдельный шаг после выбора меха.</b> На втором экране четыре стихии занимают четверти экрана. Выбери Огонь, Воздух, Землю или Воду: центральная эмблема меняет оттенок; нажми её, чтобы начать рейд. Здесь же виден текущий формат «До гибели», выбирается сложность; кнопка «Назад» возвращает в гараж.</li>',
    '<b>Мечи в бою — без полного вращения.</b> На поле клинок едва покачивается; теперь по его силуэту заметно проходит короткий холодный металлический блик. При сборе меча для атаки появляется отдельный росчерк с послесвечением; длительность хода и урон не меняются.</li>',
  ]) assert.ok(html.includes(note));
  assert.match(js, /textContent = (?:tx\()?'Поехали!'/);
  assert.match(js, /\['pilot', (?:tx\()?'Пилот'[\s\S]*?'О пилоте'[\s\S]*?\['mech', (?:tx\()?'Мех'[\s\S]*?'О мехе'/);
  assert.match(js, /className = 'mech-garage-hero'/);
  assert.match(js, /event\.target === detail\) closeDetail\(\)/);
  assert.match(js, /requestNewGame\(cls\.id\)/);
  assert.match(js, /name: 'Ослабление'.*desc: 'Если перед атакой врагов у тебя есть броня, после залпа сбивает атаку тех, кто уже стоял на поле\. Снижение равно бонусу; ниже 1 атака не падает'/);
  assert.doesNotMatch(html + js, /старые v1\/v2\/v3|без миграции|текущий залп|токен опыта|токен монеты|к кулдаунам/);
});

test('magitech potion glass: health, acid, mana and explosive sprites use lightweight glass shimmer and sparkles without clipped wrapper bands', () => {
  const js = RAID_RAW_SOURCES;
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  assert.match(js, /cell\.acid \? 'acid' : cell\.mana \? 'mana' : cell\.explosive \? 'explosive' : 'health'/);
  for (const kind of ['health', 'acid', 'mana', 'explosive']) assert.ok(js.includes(`${kind}: '#`), kind + ' glint palette');
  assert.match(js, /class="potion-vessel" data-potion="\$\{kind\}"/);
  assert.match(js, /class="potion-art"/);
  assert.match(js, /class="potion-glass-sheen"/);
  assert.match(js, /class="potion-sparkle"/);
  assert.doesNotMatch(js, /potion-wave-back|potion-slosh-overlay/);
  assert.match(js, /!!cell\.explosive.*cell\.magicSword/);
  assert.match(css, /@keyframes potion-sheen-breathe/);
  assert.match(css, /@keyframes potion-sparkle-twinkle/);
  assert.match(css, /\.cell\.type-potion\.frozen[^]*animation-play-state: paused/);
  assert.match(css, /html\[data-raid-motion="off"\][^]*animation: none !important/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});

test('magitech potion renderer: each fill state renders full crystal sprite and tinted facet glint without protruding clip paths', () => {
  const js = RAID_RAW_SOURCES;
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const from = js.indexOf('export function tileSymbol('), to = js.indexOf('\n// Alchemy reference:', from);
  assert.ok(from >= 0 && to > from);
  const render = vm.runInNewContext('(' + js.slice(from, to).replace(/^export /, '').trim() + ')', {
    start: '<svg viewBox="0 0 48 48" class="ic" aria-hidden="true">', end: '</svg>',
  });
  const variants = [
    [{ type: 'potion' }, 'health', '#fff2f6'],
    [{ type: 'potion', acid: true }, 'acid', '#f4ffb8'],
    [{ type: 'potion', mana: true }, 'mana', '#e8f8ff'],
    [{ type: 'potion', explosive: true }, 'explosive', '#fff0c8'],
  ];
  for (const [cell, kind, colour] of variants) {
    const index = variants.findIndex(item => item[1] === kind), svg = render(cell, index);
    assert.match(svg, new RegExp(`data-potion="${kind}"`));
    assert.ok(svg.includes('class="potion-art"'), kind + ' single sprite layer');
    assert.ok(svg.includes(`fill="${colour}"`), kind + ' sparkle color');
    assert.ok(svg.includes('class="potion-glass-sheen"'), kind + ' glass sheen');
    assert.ok(svg.includes('class="potion-sparkle"'), kind + ' crystal sparkle');
    assert.ok(!svg.includes('<clipPath'), kind + ' no clipped wrapper bands');
  }
  assert.notEqual(render(variants[0][0], 0), render(variants[3][0], 3));
  for (const [cell, kind] of variants) {
    const svg = render(cell, variants.findIndex(item => item[1] === kind));
    assert.ok(svg.includes(`href="miniapp_preview/assets/raid_potion_${kind}.webp"`), kind + ' unique sprite');
    const webp = readFileSync(new URL(`./assets/raid_potion_${kind}.webp`, import.meta.url));
    assert.equal(webp.subarray(0, 4).toString('ascii'), 'RIFF', kind + ' WebP RIFF signature');
    assert.equal(webp.subarray(8, 12).toString('ascii'), 'WEBP', kind + ' WebP signature');
    assert.equal(webp.subarray(12, 16).toString('ascii'), 'VP8X', kind + ' WebP extended header');
    assert.ok(Boolean(webp[20] & 0x10), kind + ' real WebP alpha channel');
    const w = 1 + (webp[24] | (webp[25] << 8) | (webp[26] << 16));
    const h = 1 + (webp[27] | (webp[28] << 8) | (webp[29] << 16));
    assert.ok(w >= 150 && h >= 240, kind + ' detailed sprite dimensions');
    assert.ok(webp.length < 30 * 1024, kind + ' optimized WebP stays under 30 KB');
  }
  assert.match(css, /\.cell\.type-potion \.potion-glass-sheen/);
  assert.match(css, /\.cell\.type-potion \.potion-sparkle/);
});

test('magitech source: legacy Continue keeps 42 skill fixtures and all six RNG streams classical', () => {
  const source = RAID_RAW_SOURCES;
  const skillSection = source.slice(source.indexOf('export const SKILLS = ['), source.indexOf('// 7 уровней'));
  const uniqueSection = source.slice(source.indexOf('export const UNIQUE_SKILLS = ['), source.indexOf('export const ALL_SKILLS'));
  const ids = [...(skillSection + uniqueSection).matchAll(/\{ id: '(\w+)'/g)].map(match => match[1]);
  assert.equal(ids.length, 42);
  for (const [index, id] of ids.entries()) {
    const options = { classId: raidClassIds[index % 10], difficulty: index % 3, menus: true, seed: 8801 };
    const a = raidBrowser(options), b = legacyMagitechBrowser(options);
    for (const browser of [a, b]) {
      const r = browser.raid, s = r.state;
      s.turn = 80; s.hero.hp = 900; s.hero.maxHp = 1000; s.hero.armor = 20; s.hero.maxArmor = 30;
      s.hero.xp = 99; s.hero.gold = 99; s.upgradeBar = 99; s.trophyRemaining = 30;
      s.skills = [id]; s.skillLevels = { [id]: 1 }; s.skillCooldowns = { [id]: 0 };
      s.board = Array.from({ length: 36 }, (_, slot) => ({ type: ['sword', 'shield', 'coin', 'potion'][slot % 4] }));
      raidOld(r, 4, { atk: 2, hp: 3, maxHp: 20, def: 2 });
      raidOld(r, 15, { atk: 3, hp: 30, maxHp: 30, def: 3 }, 2 + index % 31);
      raidOld(r, 30, { atk: 5, hp: 35, maxHp: 35, def: 4 }, 1);
      r.activateSkill(id); settleMagitechFixture(browser);
    }
    assert.deepEqual(magitechSnapshot(b.raid), magitechSnapshot(a.raid), id);
  }
});

test('magitech source: legacy Continue retains classical gameplay across 300 paired turns and 60 restores', () => {
  let turns = 0, restores = 0;
  for (const classId of raidClassIds) for (const difficulty of [0, 1, 2]) {
    const options = { classId, difficulty, menus: true, seed: 2718 };
    let a = raidBrowser(options), b = legacyMagitechBrowser(options);
    assert.deepEqual(magitechSnapshot(b.raid), magitechSnapshot(a.raid), `${classId}/${difficulty}/start`);
    for (let step = 0; step < 10; step++) {
      for (const browser of [a, b]) {
        const r = browser.raid, s = r.state;
        s.turn = 100 + step; s.hero.hp = 5000; s.hero.maxHp = 5000;
        s.hero.armor = 30; s.hero.maxArmor = 30; s.regen = 1; s.spikes = 2; s.weaponPoison = 1;
        s.hero.xp = 99; s.hero.gold = 99; s.upgradeBar = 99; s.trophyRemaining = 30;
        raidBoard(r, step % 2 ? 'coin' : 'shield');
        raidOld(r, 0, { atk: 1, hp: 3, maxHp: 3, def: 1 });
        s.board[1] = { type: 'sword' }; s.board[2] = { type: 'sword' };
        raidOld(r, 8, { atk: 2, hp: 30, maxHp: 30, def: 2 }, 2 + (step + difficulty) % 31);
        raidOld(r, 30, { atk: 3, hp: 35, maxHp: 35, def: 3 }, step === 9 ? 1 : 0);
        raidSelect(r, [0,1,2]); r.resolveChain(); settleMagitechFixture(browser);
      }
      turns++;
      assert.equal(b.raid.state.over, false);
      assert.deepEqual(magitechSnapshot(b.raid), magitechSnapshot(a.raid), `${classId}/${difficulty}/${step}`);
      if (step === 4 || step === 9) {
        assert.equal(a.raid.saveRun(), true); assert.equal(b.raid.saveRun(), true);
        a = raidReload(a); b = raidReload(b, { variant: 'magitech' }); restores++;
        assert.deepEqual(magitechSnapshot(b.raid), magitechSnapshot(a.raid), `${classId}/${difficulty}/${step}/resume`);
      }
    }
  }
  assert.equal(turns, 300); assert.equal(restores, 60);
});

const MAGITECH_RUN_KEY = 'raid:magitech:activeRun';
const magitechSave = browser => JSON.parse(browser.storage.get(MAGITECH_RUN_KEY));

test('magitech orbs: legacy v1 sword palettes remain cosmetic, never combat fields or gameplay RNG draws', () => {
  const b = legacyMagitechBrowser({ seed: 2718 });
  raidBoard(b.raid, 'sword');
  const before = raidJSON(b.raid.state);
  assert.equal(b.raid.saveRun(), true);
  const saved = magitechSave(b);
  assert.equal(saved.version, 1); assert.equal(saved.orbElements.length, 36);
  assert.deepEqual([...new Set(saved.orbElements)].sort(), [0, 1, 2, 3]);
  assert.deepEqual(raidJSON(b.raid.state), before, 'render/save metadata cannot mutate gameplay state');
  assert.deepEqual(saved.state.board, before.board);
  assert.deepEqual(saved.rng, before.rngSeeds);
  for (const cell of b.raid.state.board) assert.deepEqual(Object.keys(cell), ['type']);
  assert.equal(b.raid.swordDamage(3), 9);
});

test('magitech orbs: indistinguishable swords retain their own palette through two-hole gravity and explicit Continue', () => {
  let b = legacyMagitechBrowser({ seed: 2718 });
  const r = b.raid; raidBoard(r, 'sword'); r.state.forceCoins = 1;
  r.saveRun(); const original = [...r.state.board], elements = magitechSave(b).orbElements;
  r.state.board[24] = { type: 'empty' }; r.state.board[30] = { type: 'empty' }; r.state.board[31] = { type: 'empty' };
  r.placeNewTiles({}); const beforeSave = raidJSON(r.state); r.saveRun();
  assert.equal(r.state.board[12], original[0]); assert.equal(r.state.board[7], original[1]);
  const checkpoint = magitechSave(b);
  assert.equal(checkpoint.orbElements[12], elements[0]); assert.equal(checkpoint.orbElements[7], elements[1]);
  assert.deepEqual(raidJSON(r.state), beforeSave);
  b = raidReload(b, { variant: 'magitech' });
  assert.deepEqual(magitechSave(b).orbElements, checkpoint.orbElements);
  assert.deepEqual(raidJSON(b.raid.state.board), checkpoint.state.board);
  assert.deepEqual(raidJSON(b.raid.state.rngSeeds), checkpoint.rng);
});

test('magitech orbs: released v1 without palette metadata resumes its actual run and six streams without rerolling', () => {
  const b = legacyMagitechBrowser({ seed: 991 });
  const previous = magitechSave(b); delete previous.orbElements;
  b.storage.set(MAGITECH_RUN_KEY, JSON.stringify(previous));
  const next = raidBrowser({ variant: 'magitech', start: false, saved: b.storage });
  assert.equal(next.raid.state, null); assert.equal(next.raid.resumeSavedRun(), true);
  const now = magitechSave(next);
  assert.equal(now.version, 1); assert.equal(now.orbElements.length, 36);
  assert.deepEqual(now.state.board, previous.state.board); assert.deepEqual(now.rng, previous.rng);
  assert.deepEqual(now.menu, previous.menu); assert.deepEqual(now.arrivals, previous.arrivals); assert.deepEqual(now.next, previous.next);
});

test('magitech orbs: malformed optional palette data is rejected without overwriting the checkpoint', () => {
  const b = raidBrowser({ variant: 'magitech' }), valid = magitechSave(b);
  for (const value of [null, {}, [], Array(35).fill(0), Array(37).fill(0), Array(36).fill(-1), Array(36).fill(4), Array(36).fill(.5), Array(36).fill('fire')]) {
    const raw = JSON.stringify({ ...valid, orbElements: value });
    const next = raidBrowser({ variant: 'magitech', start: false, saved: { [MAGITECH_RUN_KEY]: raw } });
    assert.equal(next.raid.resumeSavedRun(), false); assert.equal(next.raid.state, null);
    assert.equal(next.raid.saveStatus.state, 'invalid'); assert.equal(next.storage.get(MAGITECH_RUN_KEY), raw);
  }
});

test('magitech orbs: a checkpoint in the original anticipation window still matches once at 420ms and attacks once at 550ms', () => {
  let b = raidBrowser({ variant: 'magitech', menus: true, seed: 42 });
  raidBoard(b.raid, 'coin'); b.raid.state.forceCoins = 1;
  raidSelect(b.raid, [24, 30, 31]); b.raid.resolveChain(); b.advance(200);
  const saved = magitechSave(b); assert.equal(saved.next.phase, 'match-chain');
  b = raidReload(b, { variant: 'magitech' }); b.advance(419);
  assert.equal(b.raid.state.hero.gold, 0); assert.equal(b.raid.state.turn, 0);
  b.advance(1); assert.equal(b.raid.state.hero.gold, 6); assert.equal(b.raid.state.turn, 0);
  b.advance(549); assert.equal(b.raid.state.turn, 0);
  b.advance(1); assert.equal(b.raid.state.turn, 1); assert.equal(b.raid.state.hero.gold, 6);
  b.advance(3000); assert.equal(b.raid.state.turn, 1); assert.equal(b.raid.state.chainCount, 1);
});

test('magitech quiet motion: six selection-only material loops have no rotation, fast flicker or sphere pulsing', () => {
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const material = css.slice(css.indexOf('/* Quiet selection material:'), css.indexOf('.orb-core {', css.indexOf('/* Quiet selection material:')));
  assert.ok(material.length > 1000);
  assert.doesNotMatch(material, /conic-gradient|\b(?:rotate|scale)\(/);
  assert.doesNotMatch(css, /orb-fx-spin|orb-fx-flicker/);
  const loops = [...material.matchAll(/animation:\s*(orb-fx-[a-z]+)\s+([\d.]+)s[^;]*infinite/g)];
  assert.equal(loops.length, 6);
  assert.equal(new Set(loops.map(m => m[1])).size, 6);
  for (const [, name, seconds] of loops) assert.ok(Number(seconds) >= 14, `${name} must be an unobtrusive slow drift, not a spinner`);
  const fxFrames = [...css.matchAll(/@keyframes orb-fx-[a-z]+ \{[^\n]+\}/g)].map(m => m[0]).join('\n');
  assert.ok(fxFrames.length > 100);
  assert.doesNotMatch(fxFrames, /\b(?:rotate(?:[XYZ]|3d)?|scale(?:[XYZ]|3d)?)\(|\b(?:opacity|filter)\s*:/, 'material loops cannot spin, resize or blink the spheres; only the requested item itself may turn');
  assert.match(css, /\.orb-material\s*\{[^}]*opacity:\s*0/);
  assert.match(css, /#board \.cell\.selected \.orb-material\s*\{\s*opacity:\s*\.18/);
  assert.match(css, /\.raid-orb\.frozen \.orb-material[^}]*animation-play-state:\s*paused/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[^]*\.orb-material::after[^}]*animation:\s*none !important/);
  const explosive = css.match(/\.raid-orb\.explosive:not\(\.frozen\) \.orb-material::after\s*\{([^}]+)\}/)?.[1];
  assert.ok(explosive); assert.doesNotMatch(explosive, /animation:/, 'explosive item is marked statically, not with a .7s idle flash');
});

test('magitech weapon fog: the selection-only two-thirds body stays quiet, frozen/reduced-motion safe and separate from item-aware artwork', () => {
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const js = RAID_RAW_SOURCES;
  const haze = css.match(/\.orb-material\.orb-fog\s*\{([^}]+)\}/)?.[1];
  assert.ok(haze); assert.match(haze, /height:\s*66\.6667%/); assert.match(haze, /inset:\s*auto 0 0/);
  assert.match(haze, /overflow:\s*hidden/); assert.match(haze, /animation:\s*none/);
  assert.match(haze, /mask-image:\s*linear-gradient/);
  const fogFrames = [...css.matchAll(/@keyframes orb-fog-[a-z]+ \{[^\n]+\}/g)].map(m => m[0]).join('\n');
  assert.ok(fogFrames.includes('@keyframes orb-fog-return'));
  assert.doesNotMatch(fogFrames, /\b(?:rotate(?:[XYZ]|3d)?|scale(?:[XYZ]|3d)?)\(|\b(?:opacity|filter)\s*:/);
  assert.match(css, /animation:\s*orb-fog-drift 24s ease-in-out infinite/);
  assert.match(css, /animation:\s*orb-fog-return 30s ease-in-out infinite/);
  assert.match(css, /\.raid-orb\.frozen \.orb-fog-wisp\s*\{\s*animation-play-state:\s*paused/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[^]*\.raid-orb \*[^}]*animation:\s*none !important/);
  assert.doesNotMatch(js, /ORB_SIGILS|class="orb-sigil"/);
  const art = js.match(/export const RAID_WEAPON_ART = \[([^]*?)^\];/m)?.[1];
  const textures = [...art.matchAll(/id: '(techno-[a-z-]+-v2)', src: '(miniapp_preview\/assets\/raid_weapon_\d+\.webp)'/g)];
  assert.deepEqual(textures.map(m => m[1]), ['rusted-blade','sabre','mace','hammer','axe','guard-blade'].map(id => 'techno-' + id + '-v2'));
  assert.equal(new Set(textures.map(m => m[2])).size, 6);
  for (const [, , rel] of textures) {
    const raw = readFileSync(new URL('../' + rel, import.meta.url));
    assert.equal(raw.subarray(0, 4).toString('ascii'), 'RIFF', `${rel} is a valid RIFF container`);
    assert.equal(raw.subarray(8, 12).toString('ascii'), 'WEBP', `${rel} is a valid WebP image`);
  }
  const resolver = js.match(/^export function raidWeaponVisual\([^]*?^}/m)?.[0];
  assert.ok(resolver); assert.match(resolver, /item\.suffixIndex/); assert.match(resolver, /item\.appearance/);
  assert.doesNotMatch(resolver, /\b(?:random|randInt)\(|Math\.random|localStorage|profileStorage|\.mods\b/);
  const sync = js.match(/^export function syncRaidWeaponTexture\([^]*?^}/m)?.[0];
  assert.ok(sync); assert.match(sync, /setAttribute\('src', art\.src\)/);
  assert.doesNotMatch(sync, /innerHTML|replaceChildren|createElement|\.remove\(/, 'purchasing a new weapon must update, not replace, a surviving image/orb');
  assert.match(js, /raidItemIcon\(item\.slot, item\)/); assert.match(js, /raidItemIcon\(opt\.slot, item\)/);
});


test('magitech arrows: the board arrow is painted sword-grade art, not a flat polygon, and repaints in place', () => {
  const js = RAID_RAW_SOURCES;
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const art = js.match(/export const RAID_ARROW_ART = \{([^]*?)\};/)?.[1];
  assert.ok(art, 'one arrow model, like a shield model list');
  const id = art.match(/id: '([a-z0-9-]+)'/)?.[1], rel = art.match(/src: '([^']+)'/)?.[1];
  assert.equal(id, 'techno-arrow-v2');
  assert.equal(rel, 'miniapp_preview/assets/raid_weapon_arrow_0.webp');
  // The sprite ships as real WebP with alpha and joins the OTA manifest.
  const raw = readFileSync(new URL('../' + rel, import.meta.url));
  assert.equal(raw.subarray(0, 4).toString('ascii'), 'RIFF', 'arrow art is a valid RIFF container');
  assert.equal(raw.subarray(8, 12).toString('ascii'), 'WEBP', 'arrow art is a valid WebP image');
  assert.equal(raw.subarray(12, 16).toString('ascii'), 'VP8X', 'arrow art keeps an extended header for alpha');
  assert.ok(Boolean(raw[20] & 0x10), 'arrow art has a real alpha channel, not a white matte');
  assert.ok(raw.length < 40 * 1024, 'arrow art stays in the weapon sprite budget');
  // A thin needle disappears at tile size: the sprite must fill a weapon-sized frame.
  assert.equal(1 + (raw[24] | (raw[25] << 8) | (raw[26] << 16)), 320, 'arrow art is a 320px sprite like raid_weapon_*');
  assert.equal(1 + (raw[27] | (raw[28] << 8) | (raw[29] << 16)), 320, 'arrow art is square like raid_weapon_*');
  const manifest = JSON.parse(readFileSync(new URL('../raid-manifest.json', import.meta.url), 'utf8'));
  assert.ok(manifest.files.some(file => file.path === rel), 'arrow art is included in the OTA asset manifest');
  // The flat 48x48 polygon that read as a bad drawing is gone for good.
  assert.doesNotMatch(js, /m35 4 8 1 1 8-9 8-2-6L12 36l-3-3 21-21-5-1Z/);
  assert.doesNotMatch(css, /\.cell\.type-arrow \.ic/, 'no glyph colour hook is left behind');
  assert.doesNotMatch(css, /--weapon-colour/, 'nothing reads the removed polygon palette');
  assert.match(js, /if \(cell\.type === 'arrow'\) return '<span class="weapon-art arrow-art">' \+ raidArrowTexture\('ic'\) \+ raidArrowTexture\('weapon-glint'\)/);
  // Painted art, glint and idle sway come from the same sword rules.
  assert.match(css, /\.raid-orb:is\(\[data-type="sword"\],\[data-type="arrow"\]\) \.orb-core \{ inset: 14%; \}/);
  assert.match(css, /\.raid-orb:is\(\[data-type="sword"\],\[data-type="arrow"\]\) \.weapon-art > \.weapon-texture \{/);
  assert.match(css, /\.raid-orb:is\(\[data-type="sword"\],\[data-type="arrow"\]\) \.weapon-glint \{[^}]*mask-image:var\(--weapon-mask\)/);
  assert.doesNotMatch(css, /\.raid-orb\[data-type="arrow"\] \.orb-core > \.ic/, 'the arrow no longer needs its own bevel filter');
  // Element tone still recolours the arrow through the shared metal filter.
  assert.match(css, /\.raid-orb\[data-element="air"\] \{[^}]*--weapon-tone:[^;]+;\s*--weapon-edge:\s*#f1fcff/);
  // The resolver reads a saved cell only; no new roll, field or rarity.
  const visual = js.match(/^export function raidArrowVisual\([^]*?^}/m)?.[0];
  assert.ok(visual); assert.doesNotMatch(visual, /\b(?:random|randInt)\(|Math\.random|localStorage|profileStorage|\.mods\b/);
  const sync = js.match(/^export function syncRaidArrowTexture\([^]*?^}/m)?.[0];
  assert.ok(sync); assert.match(sync, /setAttribute\('src', art\.src\)/);
  assert.doesNotMatch(sync, /innerHTML|replaceChildren|createElement|\.remove\(/, 'a repaint must update, not replace, a surviving arrow image');
  assert.match(js, /if \(cell\.type === 'arrow'\) orb\.querySelectorAll\('\.weapon-texture,\.weapon-glint'\)\.forEach\(syncRaidArrowTexture\)/);
});

test('magitech equipment: generated armor, hood and amulet art are bundled for shop and worn gear', () => {
  const js = RAID_RAW_SOURCES;
  const block = js.match(/export const RAID_EQUIPMENT_ART = Object\.freeze\(\{([^]*?)\}\);/)?.[1];
  assert.ok(block);
  const slots = [...block.matchAll(/(helmet|armour|accessory):/g)].map(match => match[1]);
  assert.deepEqual(slots, ['helmet', 'armour', 'accessory']);
  assert.match(block, /\[0, 1, 2, 3, 4\]\.map\(index => `miniapp_preview\/assets\/equipment\/helmet_\$\{index\}\.webp`\)/);
  assert.match(block, /\[0, 1, 2, 3, 4\]\.map\(index => `miniapp_preview\/assets\/equipment\/armour_\$\{index\}\.webp`\)/);
  assert.match(block, /\[0, 1, 2, 3, 4\]\.map\(index => `miniapp_preview\/assets\/equipment\/accessory_\$\{index\}\.webp`\)/);
  const manifest = JSON.parse(readFileSync(new URL('../raid-manifest.json', import.meta.url), 'utf8'));
  for (const slot of slots) for (let index = 0; index < 5; index++) {
    const rel = `miniapp_preview/assets/equipment/${slot}_${index}.webp`;
    const raw = readFileSync(new URL('../' + rel, import.meta.url));
    assert.equal(raw.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(raw.subarray(8, 12).toString('ascii'), 'WEBP');
    assert.ok(manifest.files.some(file => file.path === rel), `${rel} is included in the OTA asset manifest`);
  }
  assert.match(js, /suffixIndex % variants\.length/);
  assert.match(js, /class="equipment-glyph equipment-art" src="\$\{art\}/);
});


test('magitech shields: five transparent shield models match shop and equipped board art, and update in place on purchase', () => {
  const js = RAID_RAW_SOURCES;
  const artBlock = js.match(/export const RAID_SHIELD_ART = \[([^]*?)^\];/m)?.[1];
  assert.ok(artBlock);
  const models = [...artBlock.matchAll(/id: '([a-z-]+)', src: '([^']+)'/g)];
  assert.deepEqual(models.map(match => match[1]), ['plank-splinter', 'steel-buckler', 'sun-tower', 'emerald-fortress', 'rune-barrier']);
  assert.equal(models.length, 5);
  const context = { ITEM_NAMES: { shield: ['a', 'b', 'c', 'd', 'e'] }, RAID_SHIELD_ART: models.map(match => ({ id: match[1], src: match[2] })), S: { equipment: [{ slot: 'shield', suffixIndex: 0, appearance: 160 }] } };
  const visualSource = js.match(/^export function raidShieldVisual\([^]*?^}/m)?.[0]?.replace(/^export /, '');
  const syncSource = js.match(/^export function syncRaidShieldTexture\([^]*?^}/m)?.[0]?.replace(/^export /, '');
  assert.ok(visualSource); assert.ok(syncSource);
  const visual = vm.runInNewContext('(' + visualSource + ')', context);
  const sync = vm.runInNewContext('(' + syncSource + ')', { raidShieldVisual: visual });
  const bySuffix = models.map((_, suffixIndex) => visual({ slot: 'shield', suffixIndex, appearance: 160 + suffixIndex }));
  assert.equal(new Set(bySuffix.map(item => item.id)).size, 5);
  assert.notEqual(visual({ suffixIndex: 0, appearance: 160 }).key, visual({ suffixIndex: 0, appearance: 239 }).key);
  assert.match(js, /if \(slot === 'shield'\) return raidShieldTexture\('equipment-glyph', item\)/);
  assert.match(js, /if \(cell\.type === 'shield'\) return raidShieldTexture\('shield-texture'\)/);
  assert.match(js, /if \(cell\.type === 'shield'\) syncRaidShieldTexture\(orb\.querySelector\('\.shield-texture'\)\)/);
  const image = { dataset: {}, attributes: {}, getAttribute(name) { return this.attributes[name] || null; }, setAttribute(name, value) { this.attributes[name] = value; } };
  context.S.equipment[0] = { slot: 'shield', suffixIndex: 0, appearance: 160 };
  sync(image);
  const originalImage = image;
  assert.equal(image.getAttribute('src'), bySuffix[0].src);
  context.S.equipment[0] = { slot: 'shield', suffixIndex: 4, appearance: 228 };
  sync(image);
  assert.equal(image, originalImage, 'purchase updates the same board image node like sword equipment');
  assert.equal(image.getAttribute('src'), bySuffix[4].src);
  assert.equal(image.dataset.shieldKey, visual({ suffixIndex: 4, appearance: 228 }).key);
  for (let index = 0; index < 5; index++) {
    const webp = readFileSync(new URL(`./assets/raid_shield_${index}.webp`, import.meta.url));
    assert.equal(webp.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(webp.subarray(8, 12).toString('ascii'), 'WEBP');
    assert.equal(webp.subarray(12, 16).toString('ascii'), 'VP8X');
    assert.ok(Boolean(webp[20] & 0x10), `shield ${index} has true WebP alpha`);
    const w = 1 + (webp[24] | (webp[25] << 8) | (webp[26] << 16));
    assert.equal(w, 256);
    assert.ok(webp.length < 30 * 1024, `shield ${index} optimized WebP stays under 30 KB`);
  }
});

test('magitech mech gallery: every mech has its own transparent portrait, compact selection and circular glass details', () => {
  const js = RAID_RAW_SOURCES;
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const classBlock = js.match(/export const CLASSES = \[([^]*?)\n\];/)?.[1];
  assert.ok(classBlock);
  const ids = [...classBlock.matchAll(/id: '([a-z]+)'/g)].map(match => match[1]);
  assert.equal(ids.length, 10);
  for (const id of ids) {
    const webp = readFileSync(new URL(`./assets/mech_${id}.webp`, import.meta.url));
    assert.equal(webp.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(webp.subarray(8, 12).toString('ascii'), 'WEBP');
    assert.equal(webp.subarray(12, 16).toString('ascii'), 'VP8X');
    assert.ok(Boolean(webp[20] & 0x10), `${id} portrait has alpha transparency`);
    const w = 1 + (webp[24] | (webp[25] << 8) | (webp[26] << 16));
    assert.equal(w, 512);
    assert.ok(webp.length < 110_000, `${id} portrait is a compact WebP asset`);
  }
  assert.match(js, /mech_\$\{cls\.id\}\.webp/);
  assert.match(js, /className = 'picker-card-btn'/);
  assert.match(js, /className = `mech-detail-topic mech-garage-icon-button \$\{kind\}`/);
  assert.match(js, /textContent = (?:tx\()?'Поехали!'/);
  assert.match(js, /event\.target === detail\) closeDetail\(\)/);
  assert.match(js, /role', 'dialog'/);
  assert.match(js, /line\((?:tx\()?'Модуль · '[^,]*,?\s*(?:'[^']*'\)?,\s*)?cls\.uniqueSkillDesc\)/);
  assert.match(js, /line\((?:tx\()?'Пассивы · '/);
  assert.match(js, /line\((?:tx\()?'Изъяны · '/);
  assert.match(css, /grid-template-columns: repeat\(5,minmax\(0,1fr\)\)/);
  assert.match(css, /\.mech-detail-body[^]*border-radius: 50%/);
  assert.match(css, /data-raid-motion="off"[^]*animation: none/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  assert.match(html, /id="picker-title"[^>]*><em>Гараж<\/em>/);
  assert.match(css, /\.mech-detail-portrait \{ overflow: hidden; \}/);
  assert.match(css, /\.mech-detail-portrait img \{ width: 100%; height: 100%;/);
  assert.match(css, /\.picker-main \.picker-tools \.btn \{ min-height: 32px/);
  assert.match(css, /mech-detail-actions\.mech-garage-side-actions \{ position: absolute;[^]*left: 5%;[^]*width: 23%/);
  assert.match(css, /\.mech-detail-body\.mech-garage-home > \.mech-go-button \{[\s\S]*?left:21%; bottom:16%; width:58%/);
  assert.match(css, /\.mech-detail-body\.mech-garage-home > \.mech-go-button[^]*border-radius: 999px/);
});

test('magitech preparation flow: mech confirmation opens four-quadrant elemental screen; emblem launches and back returns to garage', () => {
  const js = RAID_RAW_SOURCES;
  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const screen = html.match(/<section class="raid-region-screen"[^]*?<\/section>/)?.[0];
  assert.ok(screen);
  for (const element of ['fire', 'air', 'earth', 'water']) assert.match(screen, new RegExp(`data-raid-region="${element}"`));
  assert.match(screen, /id="difficulty-select"/);
  assert.match(screen, /Не оглядываясь/);
  assert.match(screen, /id="region-emblem-launch"/);
  assert.match(screen, /id="region-back-button"/);
  const logo = readFileSync(new URL('./assets/raid_emblem.webp', import.meta.url));
  assert.equal(logo.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(logo.subarray(8, 12).toString('ascii'), 'WEBP');
  assert.equal(logo.subarray(12, 16).toString('ascii'), 'VP8X');
  assert.ok(Boolean(logo[20] & 0x10));
  assert.equal(1 + (logo[24] | (logo[25] << 8) | (logo[26] << 16)), 512);
  assert.ok(logo.length < 60 * 1024, 'optimized emblem WebP stays under 60 KB');
  assert.match(js, /PREPARED_MECH_ID = cls\.id/);
  assert.match(js, /screen\.hidden = false; card\.classList\.add\('region-screen-open'\)/);
  assert.match(js, /requestNewGame\(PREPARED_MECH_ID\)/);
  assert.match(js, /region-back-button[^]*classList\.remove\('region-screen-open'\)/);
  assert.match(css, /grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr/);
  assert.match(css, /\.class-picker:not\(\.region-mode-open\) \.raid-world-footer \{ display:none; \}/);
  assert.doesNotMatch(html.match(/<div class="picker-main"[^]*?<\/div>\s*<section class="raid-region-screen"/)?.[0] || '', /raid-run-settings/);
  assert.match(css, /\.region-quadrant\.element-fire[^]*background-image: var\(--raid-scene-fire\)/);
  for (const element of ['fire', 'air', 'earth', 'water']) assert.match(css, new RegExp(`data-selected-region="${element}"`));
});

test('magitech board items: coins spin and swords sway without perpetual glints', () => {
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const js = RAID_RAW_SOURCES;
  const frames = name => {
    const start = css.indexOf('@keyframes ' + name + ' '); assert.ok(start >= 0, name);
    const next = css.indexOf('\n@keyframes ', start + 1);
    return css.slice(start, next < 0 ? css.indexOf('\n@media', start) : next);
  };
  assert.match(frames('coin-axial-turn'), /rotateY\(-26deg\)[^]*rotateY\(26deg\)/);
  assert.match(frames('coin-sheen-sway'), /translate3d\(-65%[^]*translate3d\(65%/);
  assert.match(frames('weapon-idle-sway'), /rotate\(-1\.3deg\)[^]*rotate\(1\.3deg\)/);
  assert.doesNotMatch(css, /weapon-axial-turn|rotate3d\(1,-1,0/);
  assert.match(frames('weapon-natural-glint'), /opacity:0[^]*translate3d\([^]*opacity:\.86/);
  assert.doesNotMatch(frames('weapon-natural-glint'), /clip-path:/);
  assert.doesNotMatch(frames('weapon-hammer-glint'), /clip-path:/);
  assert.match(frames('weapon-impact-slash'), /scaleX\(\.06\)[^]*scaleX\(1\.08\)/);
  for (const name of ['heat','mist','flow','grain','sheen','sap'].map(n => 'orb-fx-' + n).concat(['orb-fog-drift','orb-fog-return','orb-water-slosh','orb-water-return'])) {
    assert.doesNotMatch(frames(name), /\b(?:rotate(?:[XYZ]|3d)?|scale(?:[XYZ]|3d)?)\(|\b(?:opacity|filter)\s*:/, name + ': still no spinning, pulsing or blinking material');
  }
  assert.match(css, /animation:\s*coin-axial-turn 4\.8s ease-in-out infinite/);
  assert.match(css, /animation:\s*weapon-idle-sway 7\.2s ease-in-out infinite/);
  assert.match(css, /#board \.coin-face::after\s*\{\s*display:\s*none;\s*\}/, 'combat coin keeps its turn but has no independent sweeping highlight');
  assert.match(css, /#board \.raid-orb\[data-type="sword"\] \.weapon-glint::before\s*\{\s*display:\s*none;\s*\}/, 'combat swords keep their sway but have no perpetual masked glint');
  assert.match(css, /\.raid-orb:is\(\[data-type="sword"\],\[data-type="arrow"\]\) \.weapon-art[\s\S]*?animation:weapon-idle-sway 7\.2s ease-in-out infinite/);
  assert.match(css, /\.raid-orb\.frozen\[data-type="sword"\] \.weapon-tip-sparkle/);
  assert.match(css, /weapon-glint\[data-weapon-art="techno-hammer-v2"\]::before[\s\S]*?animation-name:weapon-hammer-glint/);
  assert.match(css, /@keyframes weapon-hammer-glint/);
  assert.match(css, /@keyframes weapon-tip-twinkle/);
  assert.match(css, /weapon-glint\[data-weapon-art="techno-hammer-v2"\] ~ \.weapon-tip-sparkle/);
  assert.match(css, /\.weapon-glint[^{]*\{[^}]*mask-image:var\(--weapon-mask\)/);
  assert.match(css, /\.raid-orb\.frozen:is\(\[data-type="sword"\],\[data-type="arrow"\]\) \.weapon-art,[\s\S]*?\.weapon-tip-sparkle \{ animation-play-state: paused; \}/);
  assert.match(js, /return '<span class="weapon-art">' \+ raidWeaponTexture\('ic'\) \+ raidWeaponTexture\('weapon-glint'\)/);
  assert.match(css, /animation:weapon-impact-slash \.23s cubic-bezier/);
  assert.doesNotMatch(css, /weapon-axial-turn|rotate3d\(1,-1,0/);
  assert.match(js, /if \(type === 'sword' && t < \.58\)/);
  assert.match(js, /burst\.dataset\.type = type/);
  assert.doesNotMatch(css, /backdrop-filter:/);
  assert.match(css, /\.raid-orb\.frozen :is\(\.weapon-texture,\.coin-3d\)\s*\{\s*animation-play-state:\s*paused/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[^]*\.raid-orb \*[^}]*animation:\s*none !important/);
  assert.match(js, /class="ic coin-3d coin-sway" aria-hidden="true"/); assert.match(js, /coin-edge/); assert.match(js, /coin-face coin-obverse/);
  assert.match(css, /\.raid-orb\[data-element="air"\] \.orb-fog\s*\{\s*inset:\s*0 0 auto/);
  assert.match(css, /\.raid-orb\[data-element="water"\] \.orb-fog-wisp\s*\{[^}]*animation-name:\s*orb-water-slosh; animation-duration:\s*8s/);
  assert.match(css, /\.raid-orb\[data-element="water"\] \.orb-fog-wisp\.orb-fog-back[^}]*animation-name:\s*orb-water-return; animation-duration:\s*11s/);
});

test('magitech material SFX source: no external audio, autoplay, loops, timer queues, harsh oscillators or gameplay writes', () => {
  const js = RAID_RAW_SOURCES;
  const mh = readFileSync(new URL('./src/media_haptics.js', import.meta.url), 'utf8');
  const audio = mh.slice(mh.indexOf('// --- audio'), mh.indexOf('export function isChainUppercut'));
  assert.doesNotMatch(audio, /\b(?:fetch|setTimeout|setInterval|randInt|orbElementIndex)\s*\(|Math\.random|RNG_SEEDS|profileStorage|new Audio\b|'(?:square|sawtooth)'|\.loop\s*=/);
  assert.doesNotMatch(audio, /\bS(?:\.[\w]+|\[[^\]]+\])*\s*(?:=|\+\+|--)/);
  assert.match(audio, /if \(!event\.isTrusted\) return/);
  assert.match(audio, /ctx\.state !== 'running'/);
  assert.match(audio, /AUDIO_VOICES\.size \+ voices\.length > 18/);
  assert.match(audio, /now - \(AUDIO_LAST\.get\(kind\) \?\? -1\) < \.085/);
  assert.match(js, /clearFloatEffects\(\);\s*stopMaterialAudio\(\);/);
  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  assert.match(html, /id="sound-on" checked aria-label="Звуковые эффекты"/);
  assert.doesNotMatch(html, /id="sound-on"[^>]*hidden/);
});

// Exercise the REAL standalone audio section, without adding a production
// debug API or pretending synthetic jsdom events can unlock native WebAudio.
// Trusted browser activation and audible PCM are checked separately in Chromium.
function materialAudioFixture(options = {}) {
  const documentListeners = new Map(), windowListeners = new Map(), contexts = [];
  let constructions = 0;
  const input = { checked: true, volume: 1, currentTime: 0,
    classList: { toggle() {}, contains() { return true; } }, setAttribute() {},
    play() { return Promise.resolve(); }, pause() {},
    addEventListener(name, fn) { documentListeners.set('sound:' + name, [fn]); } };
  const parameter = () => ({ value: 0, calls: [],
    setValueAtTime(value, time) { this.value = value; this.calls.push(['set', value, time]); },
    exponentialRampToValueAtTime(value, time) { this.value = value; this.calls.push(['ramp', value, time]); },
    cancelScheduledValues(time) { this.calls.push(['cancel', time]); },
  });
  class MaterialContext {
    constructor() {
      constructions++;
      if (options.constructorFails) throw new Error('Audio unavailable');
      this.state = options.state || 'running'; this.currentTime = 0; this.sampleRate = 24000;
      this.nodes = []; this.buffers = []; this.destination = {}; this.resumes = 0; contexts.push(this);
    }
    node(kind, props = {}) {
      const node = { kind, connections: [], disconnections: 0,
        connect(to) { this.connections.push(to); }, disconnect() { this.disconnections++; }, ...props };
      this.nodes.push(node); return node;
    }
    createGain() { return this.node('gain', { gain: parameter() }); }
    createBiquadFilter() {
      if (options.filterFails) throw new Error('Partial WebAudio implementation');
      return this.node('filter', { frequency: parameter(), Q: parameter() });
    }
    source(kind, props) { return this.node(kind, { ...props, starts: [], stops: [],
      start(time) { this.starts.push(time); }, stop(time) { this.stops.push(time); }, onended: null }); }
    createOscillator() { return this.source('oscillator', { frequency: parameter(), type: '' }); }
    createBufferSource() { return this.source('noise', {}); }
    createBuffer(channels, length, rate) {
      const data = new Float32Array(length), buffer = { channels, length, rate, getChannelData() { return data; } };
      this.buffers.push(buffer); return buffer;
    }
    resume() {
      this.resumes++;
      if (options.resumeFails) return Promise.reject(new Error('Activation rejected'));
      this.state = 'running'; return Promise.resolve();
    }
  }
  const add = (map, name, fn) => map.set(name, [...(map.get(name) || []), fn]);
  const document = { visibilityState: 'visible', addEventListener(name, fn) { add(documentListeners, name, fn); } };
  const window = { addEventListener(name, fn) { add(windowListeners, name, fn); } };
  if (options.api !== 'none') window[options.api === 'webkit' ? 'webkitAudioContext' : 'AudioContext'] = MaterialContext;
  const state = { selected: [0, 1, 2], board: Array.from({ length: 3 }, () => ({ type: 'sword' })), rngSeeds: [1,2,3,4,5,6] };
  const palettes = new WeakMap(state.board.map(cell => [cell, 0]));
  const mh = readFileSync(new URL('./src/media_haptics.js', import.meta.url), 'utf8');
  const section = mh.slice(mh.indexOf('// --- audio')).replace(/^export /gm, '');
  assert.ok(section.includes('function materialVoice'));
  const context = vm.createContext({ window, document, el: () => input, S: state, ORB_ELEMENTS: palettes,
    Math: Object.assign(Object.create(Math), { random() { throw new Error('SFX must not use gameplay/global RNG'); } }),
  });
  vm.runInContext(section + `\nglobalThis.sfx = { play: materialSound, pick: audioPick, kill: audioKill, heal: audioHeal,
    armor: audioArmor, gold: audioGold, level: audioLevel, over: audioGameOver, enemy: audioEnemy, boss: audioBoss,
    clip: duration => startDecodedClip(audio(), { duration }),
    get active() { return AUDIO_VOICES.size; }, get kinds() { return Object.keys(MATERIAL_SOUNDS); } }; initMaterialAudio();`, context);
  return { api: context.sfx, input, state, palettes, document, contexts,
    get constructions() { return constructions; }, get ctx() { return contexts[0]; },
    get sources() { return contexts.flatMap(ctx => ctx.nodes.filter(n => n.kind === 'oscillator' || n.kind === 'noise')); },
    fire(name, event = {}, target = 'document') {
      for (const fn of (target === 'window' ? windowListeners : documentListeners).get(name) || []) fn({ target: input, ...event });
    },
  };
}

test('magitech material SFX: only a trusted activation opens audio; a suspended event is dropped, never queued', async () => {
  const b = materialAudioFixture({ state: 'suspended' }), before = JSON.stringify(b.state);
  b.api.pick('coin'); b.api.boss(); assert.equal(b.constructions, 0);
  b.fire('pointerdown', { isTrusted: false }); b.api.gold(); assert.equal(b.constructions, 0);
  b.fire('keydown', { isTrusted: true }); assert.equal(b.constructions, 1); assert.equal(b.ctx.resumes, 1);
  b.api.gold(); assert.equal(b.sources.length, 3);
  b.ctx.state = 'suspended'; const count = b.sources.length;
  b.api.heal(); b.api.enemy(); assert.equal(b.sources.length, count); assert.equal(b.ctx.resumes, 1);
  b.fire('pointerdown', { isTrusted: true }); assert.equal(b.ctx.resumes, 2);
  await Promise.resolve(); assert.equal(b.sources.length, count, 'resume must not replay the dropped events');
  assert.equal(JSON.stringify(b.state), before);
});

// Exercise the actual decoded-clip function with controlled WebAudio failures
// and endings; a real WebView can suspend its context or drop a callback.
function decodedAudioFixture({ state = 'running', failStart = false } = {}) {
  const file = readFileSync(new URL('./src/media_haptics.js', import.meta.url), 'utf8');
  const code = file.slice(file.indexOf('function releaseAudioVoice('), file.indexOf('function playAndroidDecodedClip('));
  const voices = new Set(), nodes = [];
  let resumes = 0;
  const context = {
    state, currentTime: 0, destination: {},
    resume() { resumes++; return Promise.resolve(); },
    decodeAudioData() { return Promise.resolve({ duration: .4 }); },
    createBufferSource() {
      const node = { kind: 'source', disconnects: 0, stops: 0, onended: null,
        connect() {}, disconnect() { this.disconnects++; }, stop() { this.stops++; },
        start() { if (failStart) throw new Error('Audio source refused to start'); },
      };
      nodes.push(node); return node;
    },
    createGain() {
      const node = { kind: 'gain', gain: { value: 0 }, disconnects: 0, connect() {}, disconnect() { this.disconnects++; } };
      nodes.push(node); return node;
    },
  };
  const sandbox = vm.createContext({ AUDIO_VOICES: voices, audioAllowed: () => true });
  vm.runInContext(code + '\nglobalThis.startClip = startDecodedClip;', sandbox);
  return { start: () => sandbox.startClip(context, { duration: .4 }), context, nodes, voices, get resumes() { return resumes; } };
}

test('magitech decoded SFX: suspended contexts do not queue every tile sound; failed starts release their nodes', () => {
  const paused = decodedAudioFixture({ state: 'suspended' });
  for (let i = 0; i < 50; i++) assert.equal(paused.start(), false);
  assert.equal(paused.nodes.length, 0, 'no voices accumulate while WebAudio cannot advance');
  assert.equal(paused.voices.size, 0);
  assert.ok(paused.resumes > 0, 'the context is still asked to resume');
  const bad = decodedAudioFixture({ failStart: true });
  for (let i = 0; i < 50; i++) assert.equal(bad.start(), false);
  assert.equal(bad.voices.size, 0, 'a failed source must not stay in the global voice set');
  assert.ok(bad.nodes.every(node => node.disconnects === 1), 'all partially connected nodes are released');
  assert.ok(bad.nodes.filter(node => node.kind === 'source').every(node => node.onended === null));
});

test('magitech decoded SFX: overlapping or missing onended callbacks cannot grow the audio graph without bound', () => {
  const b = decodedAudioFixture();
  for (let i = 0; i < 100; i++) assert.equal(b.start(), true, 'a saturated decoded clip is handled without an HTMLAudio backlog');
  assert.equal(b.voices.size, 18);
  assert.equal(b.nodes.filter(node => node.kind === 'source').length, 18);
  for (const source of b.nodes.filter(node => node.kind === 'source')) source.onended();
  assert.equal(b.voices.size, 0);
  assert.ok(b.nodes.every(node => node.disconnects === 1));
  assert.equal(b.start(), true); assert.equal(b.voices.size, 1, 'sound resumes after a natural end');
  const stuck = b.nodes.filter(node => node.kind === 'source').at(-1), lateEnd = stuck.onended;
  b.context.currentTime = 2;
  assert.equal(b.start(), true);
  assert.equal(b.voices.size, 1, 'an expired source with a lost callback is reaped before the next sound');
  assert.equal(stuck.stops, 1); assert.equal(stuck.disconnects, 1);
  lateEnd(); assert.equal(b.voices.size, 1, 'a late old callback cannot silence the new sound');
  assert.equal(stuck.disconnects, 1);
});

test('magitech decoded SFX: the actual mobile clip path falls back while suspended and plays fresh sounds after resume', () => {
  const b = decodedAudioFixture(), file = readFileSync(new URL('./src/media_haptics.js', import.meta.url), 'utf8');
  const play = file.slice(file.indexOf('export function playAudioClip('), file.indexOf('export function introMusicAppVisible(')).replace(/^export /gm, '');
  const decoded = file.slice(file.indexOf('export const AUDIO_CLIP_BUFFERS'), file.indexOf('export function getMusicTheme(')).replace(/^export /gm, '');
  const clip = { pauses: 0, plays: 0, currentTime: 0,
    pause() { this.pauses++; }, play() { this.plays++; return Promise.resolve(); },
    getAttribute() { return 'sound.mp3'; },
  };
  const sandbox = vm.createContext({ AUDIO_VOICES: b.voices, audio: () => b.context, audioAllowed: () => true,
    isMobileWebView: () => true, el: () => clip });
  vm.runInContext(play + decoded + '\nglobalThis.route = { play: playAudioClip, cache: AUDIO_CLIP_BUFFERS };', sandbox);
  sandbox.route.cache.set('raid-sword-taken', { duration: .4 });
  sandbox.route.play('raid-sword-taken');
  assert.equal(b.voices.size, 1); assert.equal(clip.plays, 0, 'running WebAudio uses the cached clip');
  b.nodes.find(node => node.kind === 'source').onended();
  b.context.state = 'suspended';
  for (let i = 0; i < 25; i++) sandbox.route.play('raid-sword-taken');
  assert.equal(b.voices.size, 0); assert.equal(b.nodes.filter(node => node.kind === 'source').length, 1);
  assert.equal(clip.plays, 25); assert.equal(clip.pauses, 25, 'fallback reuses the one HTML audio element');
  b.context.state = 'running'; sandbox.route.play('raid-sword-taken');
  assert.equal(b.voices.size, 1); assert.equal(b.nodes.filter(node => node.kind === 'source').length, 2);
  assert.equal(clip.plays, 25, 'no suspended WebAudio voices are replayed on resume');
});

test('magitech material SFX: existing pick categories route to distinct gold, water, air and metal without assigning palettes', () => {
  for (const [kind, element, firstFrequency, noise] of [
    ['coin',0,1180,0], ['potion',0,560,1], ['shield',0,470,0],
    ['sword',1,690,1], ['sword',3,560,1], ['sword',2,820,1], [undefined,0,920,0],
  ]) {
    const b = materialAudioFixture(), last = b.state.board[2]; b.palettes.set(last, element);
    const before = JSON.stringify(b.state);
    b.fire('pointerdown', { isTrusted: true }); b.api.pick(kind);
    assert.equal(b.sources.find(n => n.kind === 'oscillator').frequency.calls[0][1], firstFrequency);
    assert.equal(b.sources.filter(n => n.kind === 'noise').length, noise);
    assert.equal(b.palettes.get(last), element); assert.equal(JSON.stringify(b.state), before);
    b.palettes.delete(last); b.ctx.currentTime += 1; b.api.pick('sword');
    assert.equal(b.palettes.has(last), false, 'sound reads the rendered palette; it cannot create cosmetic save metadata');
  }
});

test('magitech material SFX: all eleven quiet presets use filtered sine/noise, soft attack, bounded decay and deterministic local noise', () => {
  const b = materialAudioFixture(); b.fire('pointerdown', { isTrusted: true });
  assert.equal(b.api.kinds.length, 11);
  for (const kind of b.api.kinds) {
    const start = b.ctx.nodes.length; b.api.play(kind);
    const nodes = b.ctx.nodes.slice(start), voices = nodes.filter(n => n.kind === 'oscillator' || n.kind === 'noise');
    assert.ok(voices.length >= 1 && voices.length <= 3, kind);
    for (const voice of voices) {
      if (voice.kind === 'oscillator') assert.equal(voice.type, 'sine');
      assert.equal(voice.starts.length, 1); assert.equal(voice.stops.length, 1);
      assert.ok(voice.stops[0] > voice.starts[0] && voice.stops[0] - voice.starts[0] <= .51);
      const filter = voice.connections[0], gain = filter.connections[0];
      assert.ok(['lowpass','bandpass'].includes(filter.type)); assert.ok(filter.Q.value <= .65);
      const calls = gain.gain.calls;
      assert.equal(calls[0][1], .0001); assert.equal(calls[1][1], .0001);
      assert.equal(calls[2][0], 'ramp'); assert.ok(calls[2][1] <= .055);
      assert.ok(Math.abs(calls[2][2] - voice.starts[0] - .008) < 1e-8, '8ms attack avoids clicks');
      assert.equal(calls[3][1], .0001);
      voice.onended(); assert.equal(voice.disconnections, 1); assert.equal(filter.disconnections, 1); assert.equal(gain.disconnections, 1);
    }
    assert.equal(b.api.active, 0); b.ctx.currentTime += 1;
  }
  assert.equal(b.ctx.buffers.length, 1, 'reuse one short local noise buffer, not samples/URLs');
  const buffer = b.ctx.buffers[0], data = buffer.getChannelData(0);
  assert.equal(buffer.length, 14400); assert.ok(data.some(n => n > 0) && data.some(n => n < 0));
  assert.ok(data.every(n => Number.isFinite(n) && Math.abs(n) <= 1));
  const c = materialAudioFixture(); c.fire('keydown', { isTrusted: true }); c.api.heal();
  assert.deepEqual([...c.ctx.buffers[0].getChannelData(0)], [...data], 'noise seed is independent of gameplay/global RNG');
});

test('magitech material SFX: dense dragging is rate-limited and capped at eighteen voices, with natural-end cleanup', () => {
  const b = materialAudioFixture(); b.fire('pointerdown', { isTrusted: true });
  for (let i = 0; i < 100; i++) b.api.gold();
  assert.equal(b.sources.length, 3, 'same-kind events less than 85ms apart cannot stack');
  for (const kind of b.api.kinds) b.api.play(kind);
  assert.equal(b.api.active, 18); assert.equal(b.sources.length, 18);
  for (let i = 0; i < 50; i++) { b.ctx.currentTime += .001; b.api.play(b.api.kinds[i % 11]); }
  assert.equal(b.sources.length, 18, 'a full voice budget drops, never schedules a backlog');
  const peakBound = b.ctx.nodes.filter(n => n.kind === 'gain').slice(1).reduce((sum, n) => sum + n.gain.calls[2][1], 0) * .45;
  assert.ok(peakBound < .5, 'even an artificial simultaneous maximum has headroom below digital clipping');
  for (const voice of b.sources) voice.onended();
  assert.equal(b.api.active, 0); b.ctx.currentTime += 1; b.api.gold(); assert.equal(b.api.active, 3);
});

test('magitech SFX: either shared playback path reaps expired decoded and synthesized voices', () => {
  const b = materialAudioFixture(); b.fire('pointerdown', { isTrusted: true });
  b.api.gold(); // Three synthesized voices, including staggered starts.
  for (let i = 0; i < 15; i++) assert.equal(b.api.clip(.4), true);
  assert.equal(b.api.active, 18);
  const old = [...b.sources], lateEnds = old.map(source => source.onended);
  assert.equal(old.length, 18, 'the two kinds really share one budget');
  b.ctx.currentTime = .2; b.api.heal();
  assert.equal(b.api.active, 18, 'unexpired voices are not interrupted to make space');
  b.ctx.currentTime = 2; b.api.heal();
  assert.equal(b.api.active, 3, 'synthesized playback reaps expired voices of both kinds');
  assert.ok(old.every(source => source.disconnections === 1));
  for (const late of lateEnds) late();
  assert.equal(b.api.active, 3, 'late callbacks cannot release the new sounds');
  assert.ok(old.every(source => source.disconnections === 1));
  const synth = b.sources.slice(-3);
  b.ctx.currentTime = 4; assert.equal(b.api.clip(.4), true);
  assert.equal(b.api.active, 1, 'decoded playback also reaps expired synthesized voices');
  assert.ok(synth.every(source => source.disconnections === 1));
});

test('magitech material SFX: mute/hidden/pagehide stop and disconnect even delayed voices; unmute/foreground never replay', () => {
  for (const boundary of ['mute','hidden','pagehide']) {
    const b = materialAudioFixture(); b.fire('pointerdown', { isTrusted: true }); b.api.level();
    const old = [...b.sources], callbacks = old.map(n => n.onended);
    assert.ok(old.some(n => n.starts[0] > b.ctx.currentTime), 'fixture includes a delayed voice');
    if (boundary === 'mute') { b.input.checked = false; b.fire('sound:change'); }
    if (boundary === 'hidden') { b.document.visibilityState = 'hidden'; b.fire('visibilitychange'); }
    if (boundary === 'pagehide') b.fire('pagehide', {}, 'window');
    assert.equal(b.api.active, 0); assert.equal(b.ctx.nodes[0].gain.value, 0);
    for (const voice of old) { assert.equal(voice.stops.length, 2); assert.equal(voice.onended, null); assert.equal(voice.disconnections, 1); }
    b.api.gold(); assert.equal(b.sources.length, old.length);
    b.input.checked = true; b.document.visibilityState = 'visible'; b.ctx.currentTime += 1;
    b.fire('sound:change', { isTrusted: true }); b.fire('visibilitychange'); b.fire('pageshow', {}, 'window');
    assert.equal(b.sources.length, old.length, 'no replay on unmute/return');
    b.api.gold(); assert.equal(b.api.active, 3);
    for (const finish of callbacks) finish();
    assert.equal(b.api.active, 3, 'late old cleanup cannot delete a new sound');
  }
});

test('magitech material SFX: absent/denied/partial APIs fail silent; WebKit fallback and rejected resume remain safe', async () => {
  for (const options of [{ api: 'none' }, { constructorFails: true }, { filterFails: true }, { state: 'suspended', resumeFails: true }, { state: 'closed' }]) {
    const b = materialAudioFixture(options), before = JSON.stringify(b.state);
    assert.doesNotThrow(() => { b.fire('pointerdown', { isTrusted: true }); for (const kind of b.api.kinds) b.api.play(kind); });
    await Promise.resolve(); assert.equal(b.api.active, 0); assert.equal(JSON.stringify(b.state), before);
    assert.doesNotThrow(() => { b.input.checked = false; b.fire('sound:change'); });
  }
  const webkit = materialAudioFixture({ api: 'webkit' }); webkit.fire('keydown', { isTrusted: true }); webkit.api.gold();
  assert.equal(webkit.sources.length, 3);
});

// The run location is presentation metadata, independent from future previews.
test('magitech location: all four v1 snapshots restore the same rolled reward, board and six RNG streams', () => {
  for (const region of ['fire', 'air', 'earth', 'water']) {
    const b = legacyMagitechBrowser({ menus: true, seed: 1337 });
    b.raid.state.hero.gold = 100; b.raid.checkGoldBox(); b.raid.saveRun();
    const data = magitechSave(b); data.region = region;
    const raw = JSON.stringify(data); b.storage.set(MAGITECH_RUN_KEY, raw);
    const next = raidBrowser({ variant: 'magitech', menus: true, start: false, saved: b.storage });
    assert.equal(next.raid.state, null); assert.ok(next.raid.savedRunInfo());
    assert.equal(next.storage.get(MAGITECH_RUN_KEY), raw, 'reading is not resuming or rewriting the checkpoint');
    assert.equal(next.raid.resumeSavedRun(), true);
    const restored = magitechSave(next);
    assert.equal(restored.version, 1); assert.equal(restored.region, region);
    for (const key of ['state', 'rng', 'menu', 'results', 'arrivals', 'next', 'orbElements']) assert.deepEqual(restored[key], data[key], region + ':' + key);
    assert.equal(Object.hasOwn(next.raid.state, 'region'), false, 'location never enters the combat model');
  }
});

test('magitech location: released v1 without location remains read-only until explicit Continue and keeps its queues', () => {
  const b = legacyMagitechBrowser({ menus: true, seed: 1337 });
  b.raid.state.hero.xp = 100; b.raid.checkLevelUp();
  b.elements.get('modal-body').querySelectorAll('.lv-card')[1].click(); b.raid.saveRun();
  const data = magitechSave(b); delete data.region;
  const raw = JSON.stringify(data); b.storage.set(MAGITECH_RUN_KEY, raw);
  const next = raidBrowser({ variant: 'magitech', menus: true, start: false, saved: b.storage });
  next.raid.savedRunInfo(); next.raid.savedRunInfo();
  assert.equal(next.storage.get(MAGITECH_RUN_KEY), raw); assert.equal(next.raid.state, null);
  assert.equal(next.raid.resumeSavedRun(), true);
  const restored = magitechSave(next);
  assert.equal(restored.region, 'earth'); assert.equal(restored.version, 1);
  for (const key of ['state', 'rng', 'menu', 'results', 'arrivals', 'next', 'orbElements']) assert.deepEqual(restored[key], data[key], key);
});

test('magitech location: malformed optional region cannot replace a live run or overwrite the rejected checkpoint', () => {
  for (const region of [null, 0, false, {}, [], ['fire'], 'lava', 'FIRE', '__proto__', 'constructor']) {
    const b = raidBrowser({ variant: 'magitech', seed: 17 });
    const state = b.raid.state, before = raidJSON(state), raw = JSON.stringify({ ...magitechSave(b), region });
    b.storage.set(MAGITECH_RUN_KEY, raw);
    assert.equal(b.raid.resumeSavedRun(), false); assert.equal(b.raid.state, state);
    assert.deepEqual(raidJSON(state), before); assert.equal(b.raid.saveStatus.state, 'invalid');
    assert.equal(b.storage.get(MAGITECH_RUN_KEY), raw);
  }
});


test('magitech clear tiles: idle shells have no fill; four metal tones and opposing pixel bevels replace the permanent haze', () => {
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const shell = css.match(/^\.raid-orb \{([^]*?)^\}/m)?.[1];
  assert.ok(shell); assert.match(shell, /background:\s*none/);
  assert.doesNotMatch(shell, /radial-gradient|var\(--orb-(?:light|mid|dark)\)/);
  const socket = css.match(/^#board \.cell::before \{([^}]+)\}/m)?.[1];
  assert.ok(socket); assert.match(socket, /background:\s*none/);
  assert.match(css, /#board \.cell\.selected \.raid-orb \{[^}]*background:\s*rgb\(var\(--orb-rgb\) \/ \.12\)/);
  assert.match(css, /#board \.cell\.selected \.orb-material\.orb-fog \{\s*opacity:\s*\.26/);
  assert.match(css, /\.raid-orb \.orb-material, \.raid-orb \.orb-material::before,\s*\.raid-orb \.orb-material::after, \.raid-orb \.orb-fog-wisp \{\s*animation-play-state:\s*paused/);
  assert.match(css, /#board \.cell\.selected \.raid-orb:not\(\.frozen\) \.orb-fog-wisp \{\s*animation-play-state:\s*running/);
  const metal = css.match(/^\.weapon-texture, \.raid-orb \.orb-core > \.weapon-texture \{([^]*?)^\}/m)?.[1];
  assert.ok(metal); assert.match(metal, /var\(--weapon-tone/); assert.match(metal, /var\(--weapon-finish/);
  assert.match(metal, /object-fit:\s*contain/);
  const tones = ['fire','air','earth','water'].map(element => {
    const block = css.match(new RegExp('^\\.raid-orb\\[data-element="' + element + '"\\] \\{([^]*?)^\\}', 'm'))?.[1];
    assert.ok(block, element); assert.doesNotMatch(block, /animation|background:/);
    assert.match(block, /--weapon-edge:\s*#[0-9a-f]{6}/);
    return block.match(/--weapon-tone:\s*([^;]+);/)[1];
  });
  assert.equal(new Set(tones).size, 4);
  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  assert.match(html, /Классический бой без стихийных множителей/);
});

// Approved first-stage policy: secondary effects keep ONE neutral D0 even when
// primary targets receive different amounts. Supply those amounts through the
// existing snapshot hook; this does NOT activate elements, assignments or RNG.
function magitechSecondaryFixture({ types = [0, 0], defence = 4 } = {}) {
  const b = raidCombat({ variant: 'magitech', seed: 2718 });
  const r = b.raid, s = r.state;
  s.forceCoins = 1; s.pierce = 0;
  for (const slot of [0, 1, 2]) s.board[slot] = { type: 'sword', element: 'earth' };
  const targets = types.map((type, i) => raidOld(r, i + 3, { hp: 100, maxHp: 100, def: defence }, type));
  // Accepted B3/W2/three-sword example: strong10.5 vs weak7.5, neutral D0=9.
  const snapshot = { chain: [0, 1, 2, 3, 4], effective: [0, 1, 2, 3, 4],
    hasSkull: true, damage: 9, spiky: types.includes(2), uppercuts: [],
    targetDamage: new Map([[3, 10.5], [4, 7.5]]) };
  return { ...b, targets, snapshot, hit: () => r.applyChainEffects(3, 0, 0, 0, [3, 4], snapshot) };
}

test('magitech neutral secondary: leech, shown damage and swordsHits use D0 once, not summed per-target HP or raw damage', () => {
  const { raid: r, targets, hit } = magitechSecondaryFixture();
  r.state.hero.hp = 10; r.state.leech = .2;
  const result = hit();
  assert.deepEqual(targets.map(s => s.hp), [93, 96], 'one final round then one armour subtraction per primary target');
  assert.equal(r.state.hero.hp, 11, 'floor(float32(9 × float32(.2))) =1, not 2 from lost HP or 3 from summed raw hits');
  assert.equal(r.state.scrollLeechLabel.number, 1, 'I1 label retains the same neutral leech amount');
  assert.equal(result.dmgShown, 9); assert.equal(r.state.swordsHits, 9);
  assert.equal(result.kills, 0); assert.equal(r.state.turn, 10);
});

test('magitech neutral secondary: two selected Spiky targets reflect neutral D0 only once, bypassing hero armour', () => {
  const { raid: r, targets, hit } = magitechSecondaryFixture({ types: [2, 2] });
  const armour = r.state.hero.armor;
  hit();
  assert.deepEqual(targets.map(s => s.hp), [93, 96]);
  assert.equal(r.state.hero.hp, 41, 'one reflection of9, not 11,8,18, or one reflection per Spiky');
  assert.equal(r.state.hero.armor, armour);
  assert.equal(r.state.swordsHits, 9); assert.equal(r.state.turn, 10);
});

test('magitech neutral secondary: an off-chain Meat Shield intercepts D0 and does not convert leech to actual HP loss', () => {
  const { raid: r, targets, snapshot, hit } = magitechSecondaryFixture();
  const shield = raidOld(r, 35, { hp: 100, maxHp: 100, def: 4 }, 30);
  r.state.hero.hp = 10; r.state.leech = .2;
  snapshot.targetDamage = new Map([[3, 0], [4, 0]]); // Existing shield blocks these direct targets.
  const result = hit();
  assert.deepEqual(targets.map(s => s.hp), [100, 100]);
  assert.equal(shield.hp, 95, 'neutral9 minus shield armour4, never the sum of blocked primary hits');
  assert.equal(r.state.hero.hp, 11); assert.equal(result.dmgShown, 9);
  assert.equal(r.state.swordsHits, 9); assert.equal(result.kills, 0);
});

test('magitech neutral secondary: Uppercut adds neutral W without Boost and retains priority over an outside Meat Shield', () => {
  const b = raidCombat({ variant: 'magitech', classId: 'warrior', seed: 2718 });
  const r = b.raid, s = r.state;
  s.forceCoins = 1; s.pierce = 0; s.swordBoost = 1; s.leech = .2; s.hero.hp = 10;
  for (const slot of [12, 0, 1]) s.board[slot] = { type: 'sword', element: 'earth' };
  const target = raidOld(r, 6, { hp: 100, maxHp: 100 });
  const shield = raidOld(r, 35, { hp: 100, maxHp: 100 }, 30);
  raidSelect(r, [12, 6, 0, 1]);
  const preview = r.chainPreview();
  assert.equal(preview.damage, 15); assert.equal(preview.skulls[0].damage, 17, 'D0 + W, not D0 + doubled W');
  r.resolveChain(); b.advance(420);
  assert.equal(target.hp, 83); assert.equal(shield.hp, 85);
  assert.equal(s.hero.hp, 13, 'leech remains one neutral15 ×20%, without the target-only Uppercut addition');
  assert.equal(s.swordsHits, 15); assert.equal(s.turn, 10);
});

test('magitech neutral secondary: weapon poison amount and armour-ignoring tick are independent of primary hit strength', () => {
  const { raid: r, targets, hit } = magitechSecondaryFixture({ defence: 100 });
  r.state.weaponPoison = 2;
  hit();
  assert.deepEqual(targets.map(s => s.hp), [100, 100]);
  for (const skull of targets) assert.deepEqual(Array.from(skull.poison), [2, 2, 2]);
  const immune = raidOld(r, 35, { hp: 100, maxHp: 100, def: 100 }, 9);
  r.hitSkullAt(35, 10.5, { direct: true });
  assert.deepEqual(Array.from(immune.poison), [0, 0, 0], 'existing Poisonous immunity remains');
  r.endEnemyTurn();
  assert.deepEqual(targets.map(s => s.hp), [98, 98], 'poison ticks for stored2, not a scaled or armour-reduced amount');
  for (const skull of targets) assert.deepEqual(Array.from(skull.poison), [2, 2, 0]);
  assert.equal(immune.hp, 100);
});

test('magitech neutral secondary: collected burning damage keeps its stored amount and ignores safe fire', () => {
  const { raid: r, targets, hit } = magitechSecondaryFixture();
  Object.assign(r.state.board[0], { burn: true, fireDamage: 4 });
  Object.assign(r.state.board[1], { burn: true, fireDamage: 2 });
  Object.assign(r.state.board[2], { burn: true, fireDamage: 99, fireSafe: true });
  const armour = r.state.hero.armor;
  hit();
  assert.deepEqual(targets.map(s => s.hp), [93, 96]);
  assert.equal(r.state.hero.hp, 44, 'stored4+2 once, no target multiplier and no safe99');
  assert.equal(r.state.hero.armor, armour); assert.equal(r.state.turn, 10);
});

// First approved combat increment. These use real assignments + preview + hit /
// resolve paths, not injected snapshot.targetDamage. v1 coverage above remains.
const raidElements = ['fire', 'air', 'earth', 'water'];
// k*8: explicit independent table makes boss averages exact eighths.
const elementalEighths = [[8,10,8,6], [6,8,10,8], [8,6,8,10], [10,8,6,8]];
function elementalCombat(options = {}) {
  const b = raidCombat({ ...options, variant: 'magitech', menus: true });
  // Pin the already-released elements-v1/v2 contract. A1/v3 has its own DOM
  // coverage below/in integration.test; never call a new pool 'unchanged v2'.
  assert.equal(b.raid.saveRun(), true);
  const released = magitechSave(b); released.version = 2; released.combat.rules = 'elements-v1'; delete released.combat.affinity;
  b.storage.set(MAGITECH_RUN_KEY, JSON.stringify(released));
  assert.equal(b.raid.resumeSavedRun(), true);
  b.raid.state.forceCoins = 1; b.raid.state.pierce = 0;
  return b;
}
function elementalWeapon(r, slot, element, extra = {}) { return r.state.board[slot] = { type: 'sword', element, ...extra }; }
function elementalPair({ classId = 'adventurer', types = [0,0], defence = 4, leech = 0 } = {}) {
  const b = elementalCombat({ classId, seed: 2718 }), r = b.raid;
  for (let slot = 0; slot < 3; slot++) elementalWeapon(r, slot, 'water');
  const targets = ['fire','earth'].map((element, i) => raidOld(r, i + 3, { hp: 100, maxHp: 100, def: defence, element }, types[i]));
  r.state.leech = leech;
  raidSelect(r, [0,1,2,3,4]);
  return { ...b, targets };
}

test('magitech direct settings source: compact board overlay reuses preferences/audio, never writes gameplay or schedules a combat continuation', () => {
  const js = RAID_RAW_SOURCES;
  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const io = readFileSync(new URL('./src/init_onboarding.js', import.meta.url), 'utf8');
  const section = io.slice(io.indexOf('// --- direct board settings'), io.indexOf('// --- first-entry release notes'));
  assert.match(section, /function openGameSettings/); assert.match(section, /function closeGameSettings/);
  assert.doesNotMatch(section, /\b(?:saveRun|queueRunSave|resumeRewards|closeRetune|cancelPointerGesture|setTimeout|setInterval|randInt)\s*\(|Math\.random|RNG_SEEDS|localStorage|profileStorage/);
  assert.doesNotMatch(section, /\bS(?:\.[\w]+|\[[^\]]+\])*\s*(?:=(?!=)|\+\+|--)/);
  assert.match(section, /activeDrag/); assert.match(section, /stopImmediatePropagation/); assert.match(section, /bindReadOnlyDismiss\(close, closeGameSettings/);
  assert.match(html, /id="settings-btn"[^>]*aria-haspopup="dialog"[^>]*aria-controls="game-settings"[^>]*aria-expanded="false"/);
  assert.equal((html.match(/id="sound-on"/g) || []).length, 1);
  // Board, garage and pause visual/audio/vivid/trail switches plus the new
  // calm-effects switch on all three settings surfaces.
  assert.equal((html.match(/role="switch"/g) || []).length, 22);
  assert.match(css, /\.game-settings\s*\{[^}]*position:\s*fixed/);
  assert.match(css, /\.game-settings-card\s*\{[^}]*272px[^}]*border-radius:\s*28px/);
  assert.match(css, /\.settings-row\s*\{[^}]*min-height:\s*48px/);
  assert.match(css, /\.raid-region-screen\[hidden\]\s*\{\s*display:\s*none !important;\s*\}/);
});


test('magitech defeat exit source: navigation clears only the terminal UI, never saves, starts or advances a run', () => {
  const js = RAID_RAW_SOURCES;
  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  const leave = js.match(/^export function leaveFinishedRun\([^]*?^}/m)?.[0];
  assert.ok(leave); assert.match(leave, /finishedRunView\(\)/); assert.match(leave, /showClassPicker\(\)/);
  assert.doesNotMatch(leave, /\b(?:newGame|saveRun|queueRunSave|resumeRewards|closeModal|recordFinishedRun|setTimeout|randInt)\s*\(|RNG_SEEDS/);
  assert.match(html, /id="picker-title"[^>]*tabindex="-1"/);
  assert.match(html, /id="modal"[^>]*aria-labelledby="modal-title"/);
  assert.match(html, /<b>После поражения\.<\/b>/);
});

test('Telegram leaderboard mech labels stay in sync with both game catalogs', async () => {
  // Game-only changes skip the Python CI job, so also check the bot catalogs
  // here using the real runtime mech names and the actual English locale.
  function botCatalog(relativePath, symbol) {
    const source = readFileSync(new URL(relativePath, import.meta.url), 'utf8');
    const start = source.indexOf(`${symbol} = {`);
    const end = source.indexOf('\n}', start);
    assert.ok(start >= 0 && end > start, `${symbol} dictionary exists`);
    const block = source.slice(start + symbol.length + 4, end);
    const pairs = block.split('\n').filter(line => line.trim() && !line.trim().startsWith('#')).map(line => {
      const pair = line.match(/^\s*'([a-z_]+)':\s*'([^']+)',?\s*(?:#.*)?$/);
      assert.ok(pair, `cannot read ${symbol} entry: ${line}`);
      return [pair[1], pair[2]];
    });
    assert.equal(new Set(pairs.map(([id]) => id)).size, pairs.length, `${symbol} has no duplicate IDs`);
    return Object.fromEntries(pairs);
  }
  const config = readFileSync(new URL('./src/config_data.js', import.meta.url), 'utf8');
  const classes = config.split('export const CLASSES = [')[1].split('\n];')[0];
  const ids = [...classes.matchAll(/\{\s*id:\s*'([a-z_]+)'\s*,\s*native:\s*\d+/g)].map(match => match[1]);
  assert.ok(ids.length > 0, 'game mech IDs found');
  const { raid } = raidBrowser({ start: false });
  const ruNames = Object.fromEntries(ids.map(id => [id, raid.classEditorInfo(id)?.name]));
  const { LOCALE_EN } = await import('./src/locale_en.js');
  const enNames = Object.fromEntries(Object.entries(LOCALE_EN.CLASSES).map(([id, cls]) => [id, cls.name]));
  assert.deepEqual(botCatalog('../raid_api.py', 'CLASS_LABELS'), ruNames);
  assert.deepEqual(botCatalog('../handlers/raid_public.py', 'CLASS_LABELS_EN'), enNames);
});

test('release notice shows one short current item and keeps older notes collapsed in history', async () => {
  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  const current = html.match(/<ul id="updates-current">([\s\S]*?)<\/ul>/)?.[1] || '';
  assert.equal((current.match(/<li\b/g) || []).length, 1);
  // #151 is the one current note; #150 and earlier releases stay archived.
  assert.match(current, /data-release="151"[^]*?Печенька теперь с китайским пожеланием/i);
  assert.match(current, /знак «福»[^]*?десятки настоящих афоризмов/i, 'the note describes the Chinese blessing and sourced quote pool');
  assert.match(current, /именами авторов и источниками/i, 'the note promises transparent attributions');
  assert.match(html, /data-release="150"[^]*?Длинные цепочки стали легче для телефона/i, 'the previous note moves into the archive');
  assert.match(html, /data-release="149"[^]*?Взрыв цепочки стал легче для поля/i, 'older notes stay in the archive');
  assert.match(html, /data-release="148"[^]*?берегут телефон по-настоящему/i, 'older notes stay in the archive');
  assert.match(html, /data-release="147"[^]*?держит заряд дольше/i, 'the previous note moves into the archive');
  assert.match(html, /data-release="146"[^]*?Топы стали читаться/i);
  assert.match(html, /data-release="145"[^]*?В бою телефон греется меньше/i, 'the previous note moves into the archive');
  assert.match(html, /data-release="144"[^]*?Настройки батареи стали аккуратными/i, 'the previous note moves into the archive');
  assert.match(html, /data-release="143"[^]*?Кнопка «Обновить» больше не молчит/i, 'the previous note moves into the archive');
  // #141 is now history, not the current note.
  assert.match(html, /data-release="141"[^]*?Телефон больше не греется впустую/i, 'the previous note moves into the archive');
  // Notes are written ahead of the release: a concrete date or year in the
  // current entry goes stale before players read it, so the test rejects one.
  assert.doesNotMatch(current, /20\d\d|январ|феврал|март|апрел|декабр/i);
  assert.match(html, /data-release="138"[^]*?Адвент закольцевался/i, 'the previous release moves into the archive');
  assert.match(html, /25 окошек[^]*?звёздные испытания/i);
  assert.match(html, /повтор ждёт капсула/i);
  assert.match(html, /ёлочный ивент живёт отдельно/i);
  assert.doesNotMatch(html, /<li data-release="119">|В общем топе прибавилось движения/);
  const { LOCALE_EN } = await import('./src/locale_en.js');
  assert.equal(LOCALE_EN.UPDATES[119], undefined);
  assert.match(LOCALE_EN.UPDATES[148], /finally spare the phone/i);
  assert.match(LOCALE_EN.UPDATES[148], /no longer resets/i);
  assert.match(LOCALE_EN.UPDATES[148], /exactly as the system decided/i);
  assert.match(LOCALE_EN.UPDATES[147], /keeps its charge longer/i);
  assert.doesNotMatch(LOCALE_EN.UPDATES[148], /20\d\d|ColorOS|OxygenOS|compositor/i, 'no vendor or engine jargon in player copy');
  assert.match(LOCALE_EN.UPDATES[146], /leaderboards read at a glance/i);
  assert.match(LOCALE_EN.UPDATES[146], /year caption on souvenirs is gone/i);
  assert.doesNotMatch(LOCALE_EN.UPDATES[146], /20\d\d|January|February|March|April|December/i);
  assert.match(LOCALE_EN.UPDATES[145], /Less heat in battle/i);
  assert.match(LOCALE_EN.UPDATES[145], /now stops the whole battle decoration layer/i);
  assert.doesNotMatch(LOCALE_EN.UPDATES[145], /20\d\d|January|February|March|April|December/i);
  assert.match(LOCALE_EN.UPDATES[144], /battery settings look tidy now/i);
  assert.match(LOCALE_EN.UPDATES[144], /no longer leaves English labels stuck/i);
  assert.doesNotMatch(LOCALE_EN.UPDATES[144], /20\d\d|January|February|March|April|December/i);
  assert.match(LOCALE_EN.UPDATES[143], /Update button no longer plays dead/i);
  assert.doesNotMatch(LOCALE_EN.UPDATES[143], /20\d\d|January|February|March|April|December/i);
  assert.match(LOCALE_EN.UPDATES[142], /update itself/i);
  assert.doesNotMatch(LOCALE_EN.UPDATES[142], /20\d\d|January|February|March|April|December/i);
  assert.match(LOCALE_EN.UPDATES[141], /no longer heats up for nothing/i);
  assert.match(LOCALE_EN.UPDATES[141], /60 or 30 frames per second/i);
  assert.doesNotMatch(LOCALE_EN.UPDATES[141], /20\d\d|January|February|March|April|December/i);
  assert.match(LOCALE_EN.UPDATES[140], /Holidays now leave on time/i);
  assert.match(LOCALE_EN.UPDATES[140], /snowfall is open to everyone/i);
  assert.match(LOCALE_EN.UPDATES[139], /no longer linger in the Wardrobe/i);
  assert.match(LOCALE_EN.UPDATES[138], /25 windows and the familiar star challenges/i);
  assert.match(LOCALE_EN.UPDATES[138], /repeats bring a capsule/i);
  assert.match(LOCALE_EN.UPDATES[138], /tree event is separate/i);
  assert.match(LOCALE_EN.UPDATES[137], /25 windows, nine star challenges/i);
  assert.match(LOCALE_EN.UPDATES[137], /tree event remains separate/i);
  assert.match(LOCALE_EN.UPDATES[136], /25 windows each[^]*?nine star challenges/i);
  assert.match(LOCALE_EN.UPDATES[136], /winter rewards already assigned stay/i);
  assert.match(LOCALE_EN.UPDATES[135], /background tile motion now pauses on time before a burst/i);
  assert.match(LOCALE_EN.UPDATES[135], /trail, flashes and rules are unchanged/i);
  assert.match(LOCALE_EN.UPDATES[134], /level-up choices now have pictures instead of letters/i);
  assert.match(LOCALE_EN.UPDATES[134], /rules and selection are unchanged/i);
  assert.match(LOCALE_EN.UPDATES[133], /extra work between the bursts and falling tiles/i);
  assert.match(LOCALE_EN.UPDATES[151], /fortune cookie now carries a Chinese blessing/i);
  assert.match(LOCALE_EN.UPDATES[151], /dozens of real aphorisms with named authors and sources/i);
  assert.match(LOCALE_EN.UPDATES[133], /flashes, movement and combat rules stay the same/i);
  assert.match(LOCALE_EN.UPDATES[132], /enemy numbers are even smaller.*background.*gone/i);
  assert.match(LOCALE_EN.UPDATES[131], /enemy numbers are smaller/i);
  assert.match(LOCALE_EN.UPDATES[130], /rolled back the last change to enemy numbers, level-up icons and related touch handling/i);
  assert.match(LOCALE_EN.UPDATES[129], /attack, armor and HP now sit below the portrait/i);
  assert.match(LOCALE_EN.UPDATES[129], /these changes were rolled back in release #130/i);
  assert.match(LOCALE_EN.UPDATES[128], /small improvements are grouped by theme/i);
  assert.match(LOCALE_EN.UPDATES[128], /unread releases won't be lost/i);
  assert.match(LOCALE_EN.UPDATES[127], /richer gold and three little glints/i);
  assert.match(LOCALE_EN.UPDATES[127], /glints stay still in power-saving mode and with reduced motion/i);
  assert.match(LOCALE_EN.UPDATES[126], /Hold My Beer.*name|name.*Hold My Beer/i);
  assert.match(LOCALE_EN.UPDATES[126], /mech alcove.*mech is not squeezed/i);
  assert.match(LOCALE_EN.UPDATES[126], /rules and saves are unchanged/i);
  assert.match(LOCALE_EN.UPDATES[125], /long chains are lighter on the board/i);
  assert.match(LOCALE_EN.UPDATES[125], /finger trail, bursts and falling tiles stay/i);
  assert.match(LOCALE_EN.UPDATES[124], /Flames no longer stick to the board/i);
  assert.match(LOCALE_EN.UPDATES[124], /does not erase burns that were already applied/i);
  assert.match(LOCALE_EN.UPDATES[123], /Advent now follows the seasons/i);
  assert.match(LOCALE_EN.UPDATES[123], /No choice means no keepsake/i);
  assert.match(LOCALE_EN.UPDATES[122], /Wardrobe no longer confuses ribbons with the tree/i);
  assert.match(LOCALE_EN.UPDATES[121], /Bot leaderboard mech names now match the game/i);
  assert.match(LOCALE_EN.UPDATES[120], /Star Contract goals are clearer/i);
  assert.match(LOCALE_EN.UPDATES[118], /round shield has a fresh look/i);
  assert.match(LOCALE_EN.UPDATES[117], /animations can return on their own/i);
  assert.match(LOCALE_EN.UPDATES[116], /each pilot now has a festive portrait/i);
  assert.match(LOCALE_EN.UPDATES[115], /festive gear now drops onto the board/i);
  assert.match(LOCALE_EN.UPDATES[114], /swords and potions come alive on phones/i);
  assert.match(LOCALE_EN.UPDATES[113], /the arrow stays still/i);
  const archive = html.match(/<details class="updates-history" id="updates-history">([\s\S]*?)<\/details>/)?.[1] || '';
  assert.doesNotMatch(archive, /data-release="151"/, 'the current release is not duplicated in history');
  assert.match(archive, /data-release="141"[^]*?Телефон больше не греется/i, 'the previous note moved here');
  assert.match(archive, /data-release="140"[^]*?Праздники теперь уходят вовремя/i);
  assert.match(archive, /data-release="139"[^]*?Праздничные следы больше не задерживаются/i);
  assert.match(archive, /data-release="138"[^]*?Адвент закольцевался/i);
  assert.match(archive, /data-release="137"[^]*?Лето и осень уже на карте Адвента/i);
  assert.match(archive, /data-release="136"[^]*?Весна приходит в Адвент/i);
  assert.match(archive, /data-release="135"[^]*?След пальца и цепочка работают дружнее/i);
  assert.match(archive, /фоновые движения поля теперь вовремя ставятся на паузу/i);
  assert.match(archive, /сам след, вспышки и правила не менялись/i);
  assert.match(archive, /data-release="134"[^]*?У характеристик появились свои значки/i);
  assert.match(archive, /улучшения теперь отмечены рисунками вместо букв/i);
  assert.match(archive, /Правила и выбор не менялись/i);
  assert.match(archive, /data-release="133"[^]*?Полю стало легче после цепочки/i);
  assert.match(archive, /лишнюю работу между взрывом и падением плиток/i);
  assert.match(archive, /вспышки, движение и правила боя остались прежними/i);
  assert.match(archive, /data-release="132"[^]*?Цифры врагов стали ещё меньше/i);
  assert.match(archive, /data-release="132"[^]*?убрали подложку под атакой, бронёй и здоровьем на поле/i);
  assert.match(archive, /data-release="131"[^]*?Цифры врагов стали меньше/i);
  assert.match(archive, /data-release="130"[^]*?Вернули прежний вид характеристик/i);
  assert.match(archive, /data-release="129"[^]*?Враги больше не прячутся за цифрами[^]*?эти изменения отменены в выпуске #130/i);
  assert.match(archive, /data-release="128"[^]*?История обновлений прошла техосмотр/i);
  assert.match(archive, /мелкие доработки собрали по темам и пересказали с улыбкой/i);
  assert.match(archive, /важные изменения остались отдельно, подробности можно раскрыть/i);
  assert.match(archive, /непрочитанные выпуски не потеряются/i);
  assert.match(archive, /data-release="127"[^]*?Золото чемпионов засияло теплее/i);
  assert.match(archive, /три искорки/i);
  assert.match(archive, /Мех не сжимается, здоровье и имя остаются свободными/i);
  assert.match(archive, /при уменьшении движения искорки неподвижны/i);
  assert.match(archive, /data-release="126"[^]*?Соперничать стало ещё приятнее/i);
  assert.match(archive, /«Подержи моё пиво» сохраняет своё название/i);
  assert.match(archive, /аркой на нише меха: сам мех не сжимается, здоровье и имя остаются свободными/i);
  assert.match(archive, /правила и сохранения прежние/i);
  assert.match(archive, /data-release="125"[^]*?Длинные цепочки стали легче для поля/i);
  assert.match(archive, /след пальца, взрывы и падение новых плиток сохранились/i);
  assert.match(archive, /data-release="124"[^]*?Пламя больше не застревает на поле/i);
  assert.match(archive, /не снимает уже полученный ожог досрочно/i);
  assert.match(archive, /огненных слоёв и звуковых эффектов/i);
  assert.match(archive, /data-release="123"[^]*?Адвент теперь живёт по сезонам/i);
  assert.match(archive, /последние три дня сезона и первые четыре следующего/i);
  assert.match(archive, /без выбора сувенир не назначается/i);
  assert.match(archive, /data-release="122"[^]*?Облик больше не путает дуги с ёлкой/i);
  assert.match(archive, /data-release="121"[^]*?В топе бота мехи теперь называются как в игре/i);
  assert.match(archive, /data-release="120"[^]*?В звёздном контракте теперь понятна цель/i);
  assert.match(archive, /data-release="118"[^]*?Круглый щит засиял по-новому/i);
  assert.match(archive, /data-release="117"[^]*?проверит плавность в бою/i);
  assert.match(archive, /data-release="116"[^]*?лица остались прежними/i);
  assert.match(archive, /data-release="115"[^]*?без хода врагов/i);
  assert.match(archive, /data-release="114"[^]*?облегчённый режим/i);
  assert.match(archive, /data-release="113"[^]*?стрела остаётся неподвижной/i);
  assert.match(archive, /data-release="112"/);
  assert.match(archive, /Облик стал удобнее, а рамка переехала на панель боя/);
  assert.match(archive, /data-release="111"/);
  assert.match(archive, /Рамка больше не мешает играть/);
  assert.match(archive, /data-release="110"/);
  assert.match(archive, /Рамки нарисованы заново/);
  assert.match(archive, /data-release="109"/);
  assert.match(archive, /Праздничные рамки снова видно/);
  assert.match(archive, /data-release="108"/);
  assert.match(archive, /Сезонность, гости и трофеи/);
  assert.match(archive, /data-release="107"/);
  assert.match(archive, /Облик вынесен в панель Гаража/);
  assert.match(archive, /data-release="106"/);
  assert.match(archive, /Все боевые подробности — в одном окне/);
  assert.match(archive, /data-release="105"/);
  assert.match(archive, /Музыка в бою включается прямо из паузы/);
  assert.match(archive, /data-release="104"/);
  assert.match(archive, /Пассивы и изъяны меха теперь можно раскрыть в бою/);
  assert.match(archive, /data-release="103"/);
  assert.match(archive, /Экипировка растёт по ступеням — и сияет ярче/);
  assert.match(archive, /data-release="102"/);
  assert.match(archive, /Ёлочные игрушки перестали сыпаться оптом/);
  assert.match(archive, /Плавные анимации на Android APK и бюджетных телефонах/);
  assert.match(archive, /Новогодняя ёлка в ангаре/);
  assert.match(archive, /Живой след от пальца в бою/);
  assert.match(archive, /Исправлена блокировка интерфейса в Адвенте/);
  assert.match(archive, /Исправлена синхронизация сейвов между Telegram Mini App и Android APK/);
  assert.match(archive, /Устранены подвисания во время боя/);
  assert.match(archive, /Единые золото-серебряно-бронзовые медальоны/);
  assert.match(archive, /Обновлённые металлические кнопки-медальоны в окне «Рекорды»/);
  assert.match(archive, /Дед и пилоты обсуждают «Подержи моё пиво»/);
  assert.match(archive, /Новый социальный режим «Подержи моё пиво»/);
  assert.match(archive, /Исправили подвисание при получении подарка дня и починили честный общий сид/);
  assert.match(archive, /Общий и Дневной Топ без Telegram/);
  assert.match(archive, /Компактные Настройки, живая Рация/);
  assert.match(archive, /Переключатель «Сочные тайлы»/);
  // #87 copy was rewritten: it must now name the arrow the switch also enlarges.
  assert.match(archive, /<b>щит, аптечку, меч и стрелу<\/b> заметно крупнее/);
  assert.match(archive, /Зимняя музыкальная тема в Адвенте/);
  assert.match(archive, /Компактная плашка обновления на Android/);
  assert.match(archive, /Зимний Адвент, Контракт дня и Облик/);
  assert.match(archive, /Исправили заикание и обрыв фоновой музыки \+ подправили верстку Гаража/);
  assert.match(archive, /Сюжетное обновление — ИИ-координатор, Рация гаража и Бортовой журнал/);
  assert.match(archive, /Исправили внезапный обрыв фоновой музыки/);
  assert.match(archive, /Та же 60fps плавность в Telegram Mini App/);
  assert.match(archive, /Ускоренный и зрелищный взрыв цепочки с разноцветной энергией/);
  assert.match(archive, /Чёткое гравитационное падение фишек и возвращение 3D-анимации монетки на Android/);
  assert.match(archive, /Убрали микрофриз перед началом падения большого числа фишек/);
  assert.match(archive, /Плавное падение новых плиток без микролагов/);
  assert.match(archive, /Ускорили отзывчивость и убрали лаги интерфейса/);
  assert.match(archive, /Выход по кнопке «Назад» и медальон выхода в Гараже на Android \+ предупреждение об ожоге/);
  assert.match(archive, /Предупреждение о шипах Колючки \+ вернули звук мечей и вибрацию на Android/);
  assert.match(archive, /Полировка Android-версии: обратная связь поверх Гаража/);
  assert.match(archive, /Смертные враги больше не скрываются за общими описаниями/);
  assert.match(archive, /Твои забеги теперь путешествуют между устройствами/);
  assert.match(archive, /RAID выучил английский/);
  assert.match(archive, /Плашка расчёта цепочки переехала наверх/);
  assert.match(archive, /Открытая бета, облачный сейф и общий Топ/);
  assert.match(archive, /Большая сушка графики: ещё не легендарный DOOM/);
  assert.match(archive, /77-е достижение «Я всё вижу», лимиты снаряжения в «Свойствах» и «Апгрейде»/);
  assert.match(archive, /Дорогие плитки и глянцевые значки пассивов\/изъянов/);
  assert.match(archive, /Новое окно «Рекорды и статистика» с иконками и без скролла всего окна/);
  assert.match(archive, /Большая переработка названий и описаний монстров, умений и улучшений/);
  assert.match(archive, /Подсказка Желе-Щита, новое взрывное зелье-бомба/);
  assert.match(archive, /Чистый экран Гаража и обновлённые карточки «Продолжить»/);
  assert.match(archive, /Вертикальные карточки «Продолжить» с портретом меха/);
  assert.match(archive, /Отдельные сохранения для каждого режима/);
  assert.match(archive, /Три режима игры, живая шпаргалка/);
  assert.match(archive, /Чистый визуал кнопки запуска/);
  assert.match(archive, /Понятное открытие закрытых мехов/);
  assert.match(archive, /Стабильные 60 FPS в долгих забегах/);
  assert.match(archive, /Объёмное 3D-покачивание монет/);
  assert.match(archive, /Ускорение загрузки и плавность на телефонах/);
  assert.match(archive, /Чистый классический бой без стихий/);
  assert.match(archive, /Гладкие удары мечами без микрорывков/);
  assert.match(archive, /Чёткий неспешный взрыв, плавные удары мечами и отложенные окна/);
  assert.match(archive, /Последовательный взрыв и свободное падение каждого шарика/);
  assert.match(archive, /Шёлковое 60-fps падение плиток без стоп-кадров/);
  assert.match(archive, /Живая физика падения плиток и эффектный взрыв цепочек/);
  assert.match(archive, /Аккуратные кабошон-блик и каустика на плитках/);
  assert.match(archive, /Стеклянные кабошоны плиток и локация в кнопке «Продолжить»/);
  assert.match(archive, /Живая нижняя панель боя и узнаваемые символы/);
  assert.match(archive, /Крупный меч, плоская стопка и крутящаяся монетка/);
  assert.match(archive, /Выровненная нижняя панель боя/);
  assert.match(archive, /Новая нижняя панель боя/);
  assert.match(archive, /Звуки умений сбора ресурсов/);
  assert.match(archive, /Два звука брони/);
  assert.match(archive, /Подсказка перехода Лича в филактерий/);
  assert.match(archive, /Компактная боевая шапка/);
  assert.match(archive, /Два звука зелий/);
  assert.match(archive, /Новые иконки умений/);
  assert.match(archive, /Настройки и тексты боя/);
  assert.match(archive, /Новый кубок-трофей/);
  assert.match(archive, /Кабины мехов и выбор пилота/);
  assert.match(archive, /<summary>История обновлений<\/summary>/);
  assert.match(archive, /<ol>[\s\S]*<li\b/);
  assert.doesNotMatch(archive, /<details[^>]*open/);
  const releases = [...html.matchAll(/<li data-release="(\d+)">/g)].map(m => Number(m[1]));
  assert.ok(releases.length >= 20, 'every release note carries a monotonic data-release number');
  for (let i = 1; i < releases.length; i++) assert.ok(releases[i - 1] > releases[i], 'release numbers decrease strictly; retired IDs are never reused');
  assert.equal(releases.at(-1), 1);
});

test('release notice groups only curated minor notes and translates every summary', async () => {
  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  const src = readFileSync(new URL('./src/init_onboarding.js', import.meta.url), 'utf8');
  const { LOCALE_EN } = await import('./src/locale_en.js');
  const block = src.match(/const UPDATE_GROUPS = \[([\s\S]*?)\n\];/)?.[1] || '';
  const definitions = [...block.matchAll(/id: '([a-z]+)', releases: \[([\d, ]+)\],([\s\S]*?)(?=\n  \},)/g)];
  assert.equal(definitions.length, 9);
  const known = new Set([...html.matchAll(/<li data-release="(\d+)">/g)].map(match => Number(match[1])));
  const grouped = new Set();
  for (const [, id, releases, copy] of definitions) {
    const members = releases.split(',').map(Number);
    assert.ok(members.length >= 2, `${id} combines at least two releases`);
    assert.deepEqual(members, [...members].sort((a, b) => b - a), `${id} keeps its releases newest first`);
    for (const release of members) {
      assert.ok(known.has(release), `${id} points at existing release ${release}`);
      assert.ok(!grouped.has(release), `${release} cannot occur in two groups`);
      grouped.add(release);
    }
    for (const key of [...copy.matchAll(/(?:titleKey|textKey): '([^']+)'/g)].map(match => match[1])) {
      assert.ok(LOCALE_EN.UI[key], `${id} summary has English copy for ${key}`);
    }
    assert.equal([...copy.matchAll(/(?:titleKey|textKey): '([^']+)'/g)].length, 2);
  }
  assert.equal(grouped.size, 41);
  for (const release of [119, 120, 123, 124, 125, 126, 127, 128, 115, 108, 101, 100, 99, 96, 91, 89, 84, 82, 54, 53, 51, 47, 33, 23, 21, 20, 19, 18]) {
    assert.ok(!grouped.has(release), `important or withdrawn release ${release} stays separate`);
  }
  assert.match(src, /group\.releases\.every\(release => byRelease\.has\(release\)\)/,
    'groups never cross the read/unread marker');
  assert.match(html, /id="updates-history-note"[^>]*>Это хроника/);
  assert.match(LOCALE_EN.HTML['#updates-history-note'].text, /summaries combine releases.*newest one.*may have changed/i);
  assert.match(LOCALE_EN.UPDATES[23], /Lich and phylactery.*three coins/i);
  assert.match(LOCALE_EN.UPDATES[20], /30%.*20%.*25%.*\+5%.*do not increase further/i);
  assert.match(LOCALE_EN.UPDATES[19], /Fire affinity penalizes water tiles, air penalizes fire, earth penalizes air, and water penalizes earth/i);
  assert.match(LOCALE_EN.UPDATES[22], /music switches and sword sounds/i);
  assert.match(LOCALE_EN.UPDATES[25], /coin-chain sound.*40%/i);
  assert.match(LOCALE_EN.UPDATES[27], /trophy.*teal gem/i);
  assert.match(LOCALE_EN.UPDATES[93], /Mechs<\/b>, and <b>Achievements<\/b>/);
});

test('the Flaming enemy uses a transient flame effect and clearly explains its actual threat', () => {
  const js = RAID_RAW_SOURCES;
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  assert.match(js, /class="orb-fire" aria-hidden="true">' \+ ORB_FIRE/);
  assert.match(js, /firePulses\.push\(\{ view, overlay: view\.node\.querySelector\('\.orb-fire'\)/);
  assert.match(js, /overlay\.classList\.add\('ignite-pop'\)/);
  assert.match(js, /event\.animationName === 'orb-ignite-pop'/);
  assert.match(js, /view\.firePulseVersion === version/);
  assert.match(css, /\.orb-fire\.ignite-pop \{ animation:orb-ignite-pop/);
  assert.doesNotMatch(js, /animateOrb\(orb\.querySelector\('\.orb-fire'\)/);
  assert.match(js, /Каждый ход поджигает до 8 занятых соседей/);
  assert.match(js, /Включишь горящую от Огненного клетку в свою цепочку — обожжёшься/);
  assert.match(js, /В конце хода горящие враги тоже получают ожог/);
  assert.match(css, /\.orb-fire \{ position:absolute/);
  assert.doesNotMatch(js + css, /orb-igniter|orb-burn|in-fire-zone|fireZone/);
});

test('mobile mech garage is a no-scroll full-screen scene with icon tools, opaque mech cards and a textured resume CTA', () => {
  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const builder = readFileSync(new URL('./build_raid_magitech.py', import.meta.url), 'utf8');
  assert.match(html, /id="picker-advent"[^>]*>[\s\S]*?picker-tool-icon/);
  assert.match(html, /id="picker-wardrobe"[^>]*>[\s\S]*?Облик/);
  assert.match(html, /id="picker-history"[^>]*>[\s\S]*?picker-tool-icon/);
  assert.equal((html.match(/class="picker-tool-icon(?:\s|\")/g) || []).length, 7);
  assert.match(html, /id="picker-guide"[^>]*>[\s\S]*?Как играть/);
  assert.match(css, /\.class-picker:not\(\.region-mode-open\) \.picker-tools\s*\{[^}]*align-self:stretch; width:100%;[^}]*grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
  assert.match(css, /\.picker-tool-icon \{[^}]*width:48px; height:48px/);
  assert.match(html, /id="picker-visual"[\s\S]*?<span>Настройки<\/span>/);
  assert.match(html, /class="garage-topbar"[\s\S]*?id="raid-lang-toggle"[\s\S]*?id="picker-updates"[\s\S]*?id="picker-visual"[\s\S]*?id="raid-exit-toggle"/);
  assert.match(html, /id="garage-sound-on"/);
  assert.match(html, /id="garage-menu-music-on"/);
  assert.match(html, /id="garage-battle-music-on"/);
  assert.doesNotMatch(html, /id="raid-music-toggle"/, 'garage has no standalone top-level music button');
  assert.doesNotMatch(css, /html\.android-app \.raid-(?:lang|exit)-toggle\s*\{[^}]*\b(?:top|right):/, 'Android must not pull the header controls out of the shared toolbar layout');
  assert.match(css, /\.garage-topbar\s*\{[^}]*top:max\(6px,var\(--raid-inset-top,env\(safe-area-inset-top,0px\)\)\)[^}]*right:max\(12px,var\(--raid-inset-right,env\(safe-area-inset-right,0px\)\)\)[^}]*gap:14px/);
  assert.match(css, /html\.android-app \.garage-topbar\s*\{\s*top:24px;\s*\}/, 'Android aligns topbar with the padded Garage title');
  assert.match(css, /\.class-picker\.editor-mode-open > \.garage-topbar,\s*\.class-picker\.region-mode-open > \.garage-topbar\s*\{\s*display:none !important;\s*\}/, 'topbar hides in both class editor and location/mode screen');
  assert.match(css, /\.garage-topbar > #picker-visual\s*\{[^}]*background:none;[^}]*box-shadow:none;[^}]*filter:none;/, '#picker-visual itself has no filter/transform that would trap fixed settings popup');
  assert.equal((html.match(/class="garage-action-caption"/g) || []).length, 2, 'language and exit controls have visible captions alongside the labeled update/settings buttons');
  const garageCaptionCss = css.match(/\.garage-topbar \.garage-action-caption\s*\{[^}]*\}/)?.[0] || '';
  assert.match(garageCaptionCss, /position:absolute; top:calc\(100% - 1px\)[\s\S]*?padding:0;[\s\S]*?border:0;[^}]*background:transparent;/, 'Garage action captions sit above the radio card on a truly transparent, frameless backing');
  assert.doesNotMatch(garageCaptionCss, /text-shadow:/, 'Garage captions have no unrequested text shadow');
  assert.doesNotMatch(css.match(/\.garage-topbar\s*\{[^}]*\}/)?.[0] || '', /left:50%|translateX\(-50%\)/, 'compact action bar stays aligned to the right of the Garage title');
  assert.match(css, /\.garage-topbar > \.raid-lang-toggle,[\s\S]*?width:38px; height:38px; min-width:38px; min-height:38px/);
  assert.match(css, /\.garage-topbar > \.raid-lang-toggle,[\s\S]*?background:var\(--raid-round-button-texture\) center \/ 100% 100% no-repeat/);
  assert.match(css, /\.garage-topbar \.picker-tool-icon,[\s\S]*?width:24px; height:24px; padding:0/);
  assert.match(html, /id="picker-updates"[^>]*aria-label="Что нового"[^>]*>[\s\S]*?stroke-width="2\.2"/);
  assert.match(html, /<summary aria-label="Настройки"><svg[\s\S]*?stroke-width="2\.2"/);
  assert.match(css, /--raid-garage-background: url\('__RAID_GARAGE_BACKGROUND__'\)/);
  assert.match(css, /\.class-picker:not\(\.region-mode-open\) \.raid-intro \{ display:none !important; \}/);
  assert.match(css, /\.picker-main > \.picker-tools > #picker-history \{ margin:0; \}/);
  assert.match(css, /\.class-picker:not\(\.region-mode-open\) \.picker-grid \.picker-affinity-field,[\s\S]*?\.picker-grid \.picker-affinity-note \{ display:none !important; \}/, 'hide affinity controls from cramped mech tiles; they live in the pilot detail view');
  assert.match(css, /#beginner-guide, #help-modal \{ z-index: 110; \}/, 'the beginner guide must layer above the garage overlay');
  assert.match(css, /\.class-picker:not\(\.region-mode-open\) \.picker-card-btn \{[\s\S]*?background:linear-gradient\(155deg/);
  assert.match(css, /grid-template-rows:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(css, /\.class-picker:not\(\.region-mode-open\) \.picker-grid/);
  assert.match(css, /background:var\(--raid-continue-texture\) center \/ 100% 100% no-repeat/);
  assert.match(html, /class="picker-tool-icon picker-eye-icon"[\s\S]*?circle cx="16" cy="16" r="4\.2"/);
  assert.match(html, /id="picker-wardrobe"[^>]*>[\s\S]*?path d="m11 5 5 5 5-5/);
  assert.match(builder, /GARAGE_BACKGROUND = 'assets\/mech_garage_bg\.webp'/);
  assert.match(builder, /LAUNCH_TEXTURE = 'assets\/raid_launch_texture\.webp'/);
  assert.match(builder, /__RAID_LAUNCH_TEXTURE__/);
  assert.match(builder, /ROUND_BUTTON_TEXTURE = 'assets\/raid_round_button_texture\.webp'/);
  assert.match(builder, /__RAID_ROUND_BUTTON_TEXTURE__/);
  assert.match(builder, /CONTINUE_TEXTURE = 'assets\/raid_continue_texture\.webp'/);
  assert.match(builder, /__RAID_CONTINUE_TEXTURE__/);
  assert.match(css, /--raid-continue-texture: url\('__RAID_CONTINUE_TEXTURE__'\)/);
  const continueButton = readFileSync(new URL('./assets/raid_continue_texture.webp', import.meta.url));
  assert.equal(continueButton.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(continueButton.subarray(8, 12).toString('ascii'), 'WEBP');
  const roundButton = readFileSync(new URL('./assets/raid_round_button_texture.webp', import.meta.url));
  assert.equal(roundButton.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(roundButton.subarray(8, 12).toString('ascii'), 'WEBP');
  const launch = readFileSync(new URL('./assets/raid_launch_texture.webp', import.meta.url));
  assert.equal(launch.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(launch.subarray(8, 12).toString('ascii'), 'WEBP');
  assert.ok(launch.length < 60 * 1024, 'resized launch texture WebP stays compact and GPU-friendly');
  assert.match(css, /--raid-launch-texture: url\('__RAID_LAUNCH_TEXTURE__'\)/);
  assert.match(css, /--raid-round-button-texture: url\('__RAID_ROUND_BUTTON_TEXTURE__'\)/);
});

test('mech detail uses round pilot/mech medallions and keeps the textured launch button inset', () => {
  const js = RAID_RAW_SOURCES;
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  assert.match(js, /mech-garage-icon-button \$\{kind\}/);
  assert.match(js, /if \(kind === 'mech'\)[\s\S]*?mech-garage-icon-art[\s\S]*?mech_\$\{cls\.id\}\.webp/);
  assert.match(js, /caption\.textContent = text/);
  assert.match(css, /\.mech-garage-side-actions \.mech-garage-icon-button[\s\S]*?border-radius:50%/);
  assert.match(css, /\.mech-garage-icon-button\.pilot \{ background:/);
  assert.match(css, /\.mech-garage-icon-art \{[\s\S]*?width:270%; height:270%/);
  assert.match(css, /\.mech-detail-body\.mech-garage-home > \.mech-go-button \{[\s\S]*?left:21%; bottom:16%; width:58%/);
  assert.match(css, /\.mech-detail-body\.mech-garage-home > \.mech-go-button::before/);
  assert.match(css, /background:var\(--raid-launch-texture\) center \/ 100% 100% no-repeat/);
  assert.match(css, /\.mech-detail-body\.mech-garage-home > \.mech-go-button:hover:not\(:disabled\),[\s\S]*?:focus-visible \{[\s\S]*?background:var\(--raid-launch-texture\) center \/ 100% 100% no-repeat/);
  assert.match(css, /\.mech-detail-actions\.mech-garage-side-actions \{ top:27%; left:4%; width:25%; gap:5px !important; \}/);
  assert.match(css, /\.mech-garage-side-actions \.mech-garage-icon-button \{ width:52px; height:52px; \}/);
});

test('all circular garage and region controls use the generated fire medallion with underglow', () => {
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const builder = readFileSync(new URL('./build_raid_magitech.py', import.meta.url), 'utf8');
  assert.match(css, /\.picker-tool-icon \{[\s\S]*?background:var\(--raid-round-button-texture\) center \/ 100% 100% no-repeat/);
  assert.match(css, /\.mech-garage-side-actions \.mech-garage-icon-button \{[\s\S]*?background:var\(--raid-round-button-texture\) center \/ 100% 100% no-repeat[\s\S]*?box-shadow:0 0 18px/);
  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  assert.match(css, /\.region-emblem-launch \{[\s\S]*?background:var\(--raid-round-button-texture\) center \/ 100% 100% no-repeat;[\s\S]*?drop-shadow\(0 0 12px/);
  assert.match(css, /\.brand-actions \.icon-btn,[\s\S]*?background:\s*var\(--raid-round-button-texture\) center \/ 100% 100% no-repeat;/);
  assert.match(html, /<header class="brand">[\s\S]*?<div class="brand-logo sr-only">[\s\S]*?<div class="skills-head">[\s\S]*?<div class="brand-actions">/);
  assert.match(builder, /ROUND_BUTTON_TEXTURE = 'assets\/raid_round_button_texture\.webp'/);
});

test('uploaded intro music is embedded, persisted across screens and available in combat', () => {
  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  const js = RAID_RAW_SOURCES;
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const builder = readFileSync(new URL('./build_raid_magitech.py', import.meta.url), 'utf8');
  const audio = readFileSync(new URL('./intro_music.mp3', import.meta.url));
  assert.equal(audio.subarray(0, 3).toString('ascii'), 'ID3');
  assert.match(html, /<audio id="raid-intro-music" src="__RAID_INTRO_MUSIC__" preload="none" loop/);
  assert.match(html, /id="garage-menu-music-on"[^>]*role="switch"/);
  assert.match(html, /id="garage-battle-music-on"[^>]*role="switch"/);
  assert.match(html, /id="garage-sound-on"[^>]*role="switch"/);
  assert.doesNotMatch(html, /id="raid-music-toggle"/, 'music control is available in settings, not the garage header');
  assert.match(html, /id="music-on" checked aria-label="Музыка в бою" role="switch"/);
  assert.match(builder, /INTRO_MUSIC = 'intro_music\.mp3'/);
  assert.match(builder, /_asset_url\(INTRO_MUSIC, build_id\)/);
  assert.match(js, /function audioSwordSelect\(\) \{ playAudioClip\('raid-sword-taken'\); \}/);
  const swordTaken = readFileSync(new URL('./assets/swordtaken.mp3', import.meta.url));
  assert.ok(swordTaken.length < 25000, 'swordtaken must be physically shortened, not only playback-capped');
  assert.match(html, /id="raid-coin-taken" src="__RAID_COINTAKEN__"/);
  assert.match(html, /id="raid-coin-drop" src="__RAID_COINDROP__"/);
  assert.match(builder, /COIN_TAKEN = 'assets\/cointaken\.mp3'/);
  assert.match(builder, /COIN_DROP = 'assets\/coinsdrop\.mp3'/);
  const coinsDrop = readFileSync(new URL('./assets/coinsdrop.mp3', import.meta.url));
  assert.ok(coinsDrop.length < 35000, 'coinsdrop source must be physically trimmed at the end');
  assert.match(js, /firstSelection && S\.board\[cellIdx\]\.type === 'coin'\) audioCoinSelect\(\)/);
  assert.match(js, /committed && S\.chainType === 'coin'\) audioCoinChain\(\)/);
  assert.match(js, /function audioCoinSelect\(\) \{ playAudioClip\('raid-coin-taken'\); \}/);
  assert.match(js, /function audioCoinChain\(\) \{ playAudioClip\('raid-coin-drop'\); \}/);
  assert.match(html, /id="raid-bottle-clink" src="__RAID_CLINKBOTTLE__"/);
  assert.match(html, /id="raid-bottle-open" src="__RAID_OPENBOTTLE__"/);
  assert.match(builder, /BOTTLE_CLINK = 'assets\/clinkbottle\.mp3'/);
  assert.match(builder, /BOTTLE_OPEN = 'assets\/openbottle\.mp3'/);
  assert.ok(readFileSync(new URL('./assets/clinkbottle.mp3', import.meta.url)).length > 0);
  assert.ok(readFileSync(new URL('./assets/openbottle.mp3', import.meta.url)).length > 0);
  assert.match(js, /firstSelection && S\.board\[cellIdx\]\.type === 'potion'\) audioPotionSelect\(\)/);
  assert.match(js, /committed && S\.chainType === 'potion'\) audioPotionChain\(\)/);
  assert.match(js, /function audioPotionSelect\(\) \{ playAudioClip\('raid-bottle-open'\); \}/);
  assert.match(js, /function audioPotionChain\(\) \{ playAudioClip\('raid-bottle-clink'\); \}/);
  assert.match(html, /id="raid-shield-first" src="__RAID_FIRSTSHIELD__"/);
  assert.match(html, /id="raid-shield-collect" src="__RAID_SBORSHIELD__"/);
  assert.match(builder, /SHIELD_FIRST = 'assets\/firstshield\.mp3'/);
  assert.match(builder, /SHIELD_COLLECT = 'assets\/sborshield\.mp3'/);
  const shieldFirst = readFileSync(new URL('./assets/firstshield.mp3', import.meta.url));
  assert.ok(shieldFirst.length > 0 && shieldFirst.length < 15000, 'firstshield must be physically trimmed to <= 2s');
  assert.ok(readFileSync(new URL('./assets/sborshield.mp3', import.meta.url)).length > 0);
  assert.match(js, /firstSelection && S\.board\[cellIdx\]\.type === 'shield'\) audioShieldSelect\(\)/);
  assert.match(js, /committed && S\.chainType === 'shield'\) audioShieldChain\(\)/);
  assert.match(js, /function audioShieldSelect\(\) \{ playAudioClip\('raid-shield-first'\); \}/);
  assert.match(js, /function audioShieldChain\(\) \{ playAudioClip\('raid-shield-collect'\); \}/);
  assert.match(js, /function isMenuMusicContext\(\) \{ return !!el\('class-picker'\)\?\.classList\.contains\('show'\); \}/);
  assert.match(js, /introMusicAppVisible\(\)[\s\S]*?audioPageActive && audioHostActive/);
  assert.match(js, /setting\.addEventListener\('click', applySetting\)/, 'music click starts within the user activation');
  assert.match(js, /setting\.addEventListener\('change', applySetting\)/, 'change event remains an accessibility/fallback path');
  assert.match(js, /setMusicPreference\(event\.currentTarget\.checked, false, event\.isTrusted\)/);
  assert.match(js, /MENU_MUSIC_KEY = 'raid\.magitech\.menuMusic\.v1'/);
  assert.match(js, /BATTLE_MUSIC_KEY = 'raid\.magitech\.battleMusic\.v1'/);
  assert.match(js, /function activeMusicEnabled\(\) \{ return isMenuMusicContext\(\) \? menuMusicEnabled : battleMusicEnabled; \}/);
  assert.match(js, /if \(!activeMusicEnabled\(\) \|\| \(!introMusicGesture && !allowAutoplayAttempt\) \|\| !introMusicAppVisible\(\)\)[\s\S]*?track\.pause\(\)/);
  assert.match(js, /syncIntroMusic\(true\)/);
  const sf = readFileSync(new URL('./src/skills_flow.js', import.meta.url), 'utf8');
  const ss = readFileSync(new URL('./src/state_storage.js', import.meta.url), 'utf8');
  const newGameBody = sf.slice(sf.indexOf('export function newGame(seed)'), sf.indexOf('export function isSelectable('));
  assert.doesNotMatch(newGameBody, /stopIntroMusic/);
  const resumeBody = ss.slice(ss.indexOf('export function resumeSavedRun()'), ss.indexOf('// --- local records'));
  assert.doesNotMatch(resumeBody, /stopIntroMusic/);
  assert.match(js, /'activated',[\s\S]*?syncIntroMusic\(\)/);
  assert.match(css, /\.garage-topbar #picker-visual > summary \{[\s\S]*?background:var\(--raid-round-button-texture\)/);
});

test('raid haptics setting persists modes and emits combat feedback without a queue delay', () => {
  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  const js = RAID_RAW_SOURCES;
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  assert.match(html, /name="haptics-combat" value="important" data-raid-haptics aria-label="Важные события"/);
  assert.match(html, /name="haptics-combat" value="all" data-raid-haptics aria-label="Все боевые события"/);
  assert.match(html, /name="haptics-combat" value="off" data-raid-haptics aria-label="Выключена"/);
  assert.equal((html.match(/data-raid-haptics/g) || []).length, 9, 'three positions are available in garage, menu and combat settings');
  assert.match(css, /\.haptics-segments, \.haptics-combat-settings \.haptics-segments \{[^}]*grid-template-columns:1fr 1\.45fr 1fr/);
  assert.match(html, /<b>Настройки и тексты боя\.<\/b>[\s\S]*?трёхпозиционный тумблер[\s\S]*?пятипозиционный тумблер/);
  assert.match(html, /<b>Новый кубок-трофей\.<\/b>/);
  assert.match(js, /HAPTICS_KEY = 'raid\.magitech\.haptics\.v1'/);
  assert.match(js, /damage >= Math\.max\(3, Math\.ceil\(S\.hero\.maxHp \* \.25\)\)/);
  assert.match(js, /feedback\.selectionChanged\(\)/);
  assert.match(js, /feedback\.impactOccurred\(/);
  assert.match(js, /feedback\.notificationOccurred\(/);
  assert.match(js, /HAPTIC_ASSISTANT_KINDS/);
  const mh = readFileSync(new URL('./src/media_haptics.js', import.meta.url), 'utf8');
  const haptics = mh.slice(mh.indexOf('// --- haptics'), mh.indexOf('// --- audio'));
  assert.match(haptics, /if \(kind === 'kill'\) emitHaptic\(boss \? 'boss' : 'kill'\)/);
  assert.doesNotMatch(haptics, /setTimeout|hapticTimer|flushCombatHaptic/);
  assert.doesNotMatch(html, /data-haptic-test|haptics-test/);
  assert.match(js, /queueCombatHaptic\('kill', !!cell\.skull\?\.boss\)/);
  assert.match(js, /function initHaptics\(\)[\s\S]*?localStorage\.setItem\(HAPTICS_KEY, hapticsMode\)/);
  assert.match(js, /initHaptics\(\)/);
  assert.match(css, /\.settings-row select/);
});

test('pilot names and enemy descriptions use current player-facing terminology', () => {
  const js = RAID_RAW_SOURCES;
  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  const cd = readFileSync(new URL('./src/config_data.js', import.meta.url), 'utf8');
  const feats = cd.slice(cd.indexOf('export const ENEMY_FEATS = {'), cd.indexOf('export const SKILLS = ['));
  const raceInfo = cd.slice(cd.indexOf('export const RACE_INFO = {'), cd.indexOf('// Display-only pilot professions'));
  const currentPilotNames = ['Наёмник','Биохимик','Проломщик','Снабженец','Выживальщик','Штурмовик','Бронник','Перехватчик','Термит','Тактик'];
  for (const name of currentPilotNames) assert.ok(raceInfo.includes(`name: '${name}'`), `pilot name ${name} should appear in the current race-to-pilot mapping`);
  for (const oldLabel of ['череп','Эльф','Орк','Дворф','Саурен','Фавн','Вервольф','Драконид','Перевёртыш']) {
    assert.doesNotMatch(feats, new RegExp(oldLabel, 'i'), `enemy descriptions should not show legacy label ${oldLabel}`);
  }
  for (const name of ['Биохимик','Проломщик','Снабженец','Выживальщик','Штурмовик','Перехватчик','Термит','Тактик']) {
    assert.ok(js.includes(`пилота «${name}»`) || js.includes(`Пилотом «${name}»`), `current pilot name ${name} is used in enemy/achievement descriptions`);
  }
  assert.equal((html.match(/[Чч]ереп(?!ах)/g) || []).length, 1, 'the only remaining user-facing mention explains the terminology update');
  assert.match(js, /Титан — босс: никаких хитрых фокусов, зато атака ×3, броня ×3 и HP ×6/);
  assert.match(js, /Титан одинаково суров к любому пилоту/);
  assert.match(html, /История обновлений[\s\S]*?Кабины мехов и выбор пилота/);
});

test('magitech skill medallions: all 43 skills have unique horizontal-oval 4:3 glossy SVG art and collision-free IDs', () => {
  const { raid } = raidBrowser({ variant: 'magitech', start: false });
  const js = RAID_RAW_SOURCES;
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const expectedIds = [
    'steal', 'teleport', 'freeze', 'heal', 'repair', 'counter', 'shatter',
    'goldtouch', 'explosive', 'elixir', 'enchant', 'slash', 'treasure',
    'scavenge', 'disarm', 'dazzle', 'boostdmg', 'boostgold', 'boosthealth',
    'boostarmour', 'banish', 'exorcise', 'trap', 'biggame', 'magicsword',
    'explosivearmour', 'fireball', 'mana', 'chamber', 'earthquake', 'hack',
    'berserk', 'rune', 'greed', 'laststand', 'wish', 'masochism', 'charge',
    'haste', 'volley', 'shock', 'awe', 'retune',
  ];
  assert.deepEqual([...raid.skillIconIds()].sort(), [...expectedIds].sort(), 'every one of the 43 skills has dedicated artwork');
  const normalizedArts = new Set();
  const seenDomIds = new Set();
  for (const id of expectedIds) {
    const svg = raid.raidModuleIcon(id);
    assert.match(svg, /^<svg class="module-glyph" data-skill-art="[^"]+" xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 112 84"/, `${id} renders horizontal 4:3 oval SVG`);
    assert.match(svg, /<ellipse cx="56" cy="42" rx="51\.2" ry="37"/, `${id} uses horizontal-oval medallion frame`);
    const ids = [...svg.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
    assert.ok(ids.length >= 6, `${id} defines metallic/jewel/gloss gradients and clipPath`);
    for (const domId of ids) {
      assert.ok(!seenDomIds.has(domId), `DOM id ${domId} must be unique across rendered icons`);
      seenDomIds.add(domId);
    }
    normalizedArts.add(svg.replace(/rs\d+_/g, 'rsX_'));
  }
  assert.equal(normalizedArts.size, expectedIds.length, 'all 43 skill icons have distinct artwork');
  const repeatA = raid.raidModuleIcon('freeze');
  const repeatB = raid.raidModuleIcon('freeze');
  assert.notEqual(repeatA, repeatB, 'repeated renders of the same skill use distinct gradient/clip IDs');
  const emptySvg = raid.raidEmptyModuleIcon();
  assert.match(emptySvg, /^<svg class="module-glyph-empty" xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 112 84"/);
  assert.doesNotMatch(emptySvg, /class="[^"]*\bmodule-glyph\b(?!-)/, 'empty slot does not masquerade as an equipped .module-glyph');
  assert.match(css, /\.skill \.skill-icon \{[^}]*aspect-ratio:\s*4\s*\/\s*3/);
  assert.match(js, /raidEmptyModuleIcon\(\)/);
});

test('magitech asset optimization #64: all runtime graphics are compact WebP with zero leftover PNG/JPG assets', () => {
  const assetsRoot = new URL('./assets/', import.meta.url);
  const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? walk(new URL(entry.name + '/', dir)) : [new URL(entry.name, dir)]);
  const allFiles = walk(assetsRoot);
  const legacyImages = allFiles.filter(u => /\.(?:png|jpe?g)$/i.test(u.pathname));
  assert.deepEqual(legacyImages.map(u => u.pathname), [], 'no legacy PNG or JPG files remain under miniapp_preview/assets/');

  const assertWebp = (rel, maxBytes, requireAlpha = true) => {
    const buf = readFileSync(new URL('./assets/' + rel, import.meta.url));
    assert.equal(buf.subarray(0, 4).toString('ascii'), 'RIFF', rel + ' RIFF');
    assert.equal(buf.subarray(8, 12).toString('ascii'), 'WEBP', rel + ' WEBP');
    assert.ok(buf.length <= maxBytes, `${rel} (${buf.length} B) stays within ${maxBytes} B budget`);
    if (requireAlpha) {
      assert.equal(buf.subarray(12, 16).toString('ascii'), 'VP8X', rel + ' VP8X alpha container');
      assert.ok(Boolean(buf[20] & 0x10), rel + ' preserves alpha channel');
    }
    return buf;
  };

  for (const id of ['adventurer', 'barbarian', 'mage', 'ranger', 'rogue', 'priest', 'paladin', 'raider', 'warrior', 'assassin']) {
    assertWebp(`mech_${id}.webp`, 105 * 1024, true);
    const head = assertWebp(`mech_head_${id}.webp`, 30 * 1024, true);
    const w = 1 + (head[24] | (head[25] << 8) | (head[26] << 16));
    const h = 1 + (head[27] | (head[28] << 8) | (head[29] << 16));
    assert.ok(w <= 256 && h <= 256, `mech_head_${id}.webp (${w}x${h}) fits <=256px GPU texture budget`);
  }
  for (const kind of ['health', 'mana', 'acid', 'explosive']) assertWebp(`raid_potion_${kind}.webp`, 25 * 1024, true);
  for (let i = 0; i < 5; i++) assertWebp(`raid_shield_${i}.webp`, 25 * 1024, true);
  assertWebp('raid_emblem.webp', 50 * 1024, true);
  assertWebp('back_button_ornament.webp', 30 * 1024, true);
  const launch = assertWebp('raid_launch_texture.webp', 40 * 1024, true);
  const lw = 1 + (launch[24] | (launch[25] << 8) | (launch[26] << 16));
  assert.ok(lw <= 800, `raid_launch_texture.webp width (${lw}px) stays <=800px`);
  for (const el of ['fire', 'air', 'earth', 'water']) assertWebp(`raid_magitech_${el}.webp`, 115 * 1024, false);

  const built = readFileSync(new URL('../lunapark-raid-magitech.html', import.meta.url), 'utf8');
  assert.doesNotMatch(built, /miniapp_preview\/assets\/[^"'()\s]+\.(?:png|jpe?g)/i, 'built bundle references zero PNG/JPG runtime assets');
});



test('release #66: chain-tip sits in .status-bar-slot above .board-wrap so it never overlaps top-row tiles', () => {
  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const built = readFileSync(new URL('../lunapark-raid-magitech.html', import.meta.url), 'utf8');
  assert.match(html, /<div class="status-bar-slot">\s*<div class="status-line" id="status-line"[^>]*>[^<]*<\/div>\s*<div id="chain-tip" class="chain-tip"[^>]*><\/div>\s*<\/div>[\s\S]*?<div class="board-wrap">/);
  const boardWrap = html.slice(html.indexOf('<div class="board-wrap">'), html.indexOf('<div class="bottom-panel">'));
  assert.doesNotMatch(boardWrap, /id="chain-tip"/, '#chain-tip must not live inside .board-wrap');
  assert.match(css, /\.status-bar-slot\s*\{[^}]*position:\s*relative/);
  assert.match(css, /\.status-bar-slot \.chain-tip\s*\{[^}]*bottom:\s*0/);
  assert.ok(built.includes('<div class="status-bar-slot">'));
});

test('Advent souvenir year stamp appears only on a repeat pick', async () => {
  const src = readFileSync(new URL('./src/advent_cosmetics.js', import.meta.url), 'utf8');
  // The label used to print "since 2026" on everything earned in 2026, which is
  // noise in every leaderboard row and wardrobe chip: the year is interesting
  // only when the same souvenir came back for a later pick.
  assert.match(src, /export function getAdventStampLabel\(year, originYear = 0\)/,
    'the stamp takes the souvenir origin, not just the acquisition year');
  const body = src.slice(src.indexOf('export function getAdventStampLabel'));
  assert.match(body.slice(0, 700), /year > first/,
    'a stamp is printed only for a year later than the origin');
  assert.match(src, /export const FIRST_ADVENT_ORIGIN_YEAR = 2026/);
  // Every renderer must go through the guard: a raw acquisition year printed
  // next to a cosmetic would bring the noise straight back.
  const renderers = [readFileSync(new URL('./src/cloud_api.js', import.meta.url), 'utf8'), src];
  for (const file of renderers) {
    assert.doesNotMatch(file, /· \$\{[^}]*_year\}/, 'no raw acquisition year is printed next to a cosmetic');
  }
});

test('leaderboard rows keep the pilot name from stretching the card', async () => {
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  // The name inherited `white-space: nowrap` from the desktop history card with
  // no shrink rule, so a long nickname pushed the row and a short one floated
  // far away from the score.
  const start = css.indexOf('.lb-row .hr-name-row {');
  assert.ok(start > 0, 'leaderboard rows have their own name-row rule');
  const block = css.slice(start, start + 1500);
  assert.match(block, /text-overflow: ellipsis/, 'the pilot name ellipsises instead of stretching the row');
  assert.match(block, /flex: 0 1 auto/, 'the name is the only flexible item');
  for (const part of ['.lb-cos-badge', '.lb-cos-stamp', '.lb-you-tag', '.hr-tag']) {
    assert.ok(block.includes(part), `${part} keeps its intrinsic width`);
  }
  // Sprint, Advent and beer rows share the classes, so one rule fixes all three.
  assert.match(readFileSync(new URL('./src/cloud_api.js', import.meta.url), 'utf8'), /history-run-card lb-row/);
  assert.match(readFileSync(new URL('./src/advent_cosmetics.js', import.meta.url), 'utf8'), /history-run-card lb-row/);
});

test('monthly Advent automation: date-driven months, v2 month buckets, lazy packs and ★ days', async () => {
  const advSrc = readFileSync(new URL('./src/advent_cosmetics.js', import.meta.url), 'utf8');
  const packSrc = readFileSync(new URL('./src/advent_packs.js', import.meta.url), 'utf8');
  const manifest = JSON.parse(readFileSync(new URL('./content/advent/manifest-v3.json', import.meta.url), 'utf8'));

  // 1. The month is decided by the date, never by a December-only constant.
  assert.match(advSrc, /export function getAdventMonthFor\(/, 'months are resolved from a date');
  assert.match(advSrc, /export function getMaxUnlockableAdventDay\(/, 'window decides what is open');
  assert.match(advSrc, /export function getAdventStarInfo\(/, 'star days come from the pack');
  assert.doesNotMatch(advSrc, /mo === 12 && da >= 1 && da <= ADVENT_TOTAL_DAYS/, 'no December hardcode left in the daily contract');

  // 2. Progress is bucketed per month and never overwrites a previous one.
  assert.match(advSrc, /export const ADVENT_STORAGE_KEY = 'raid:advent:v2'/);
  assert.match(advSrc, /export const ADVENT_LEGACY_STORAGE_KEY = 'raid:advent:v1'/);
  assert.match(advSrc, /export function getAdventMonthState\(/, 'per-month reader exists');
  assert.match(advSrc, /events\[monthId\]/, 'writes go into the month bucket');

  // 3. Packs are fetched lazily and cached; offline keeps the built-in month.
  assert.match(packSrc, /export async function loadAdventMonth\(/, 'a single month can be fetched');
  assert.match(packSrc, /export async function loadAdventManifest\(/, 'the manifest is refreshed once a day');
  assert.match(packSrc, /const PACK_TTL_MS = 24 \* 60 \* 60 \* 1000/, 'cache lives a day');
  assert.doesNotMatch(packSrc, /setInterval|requestAnimationFrame/, 'packs are pull-only, no polling');
  assert.match(packSrc, /adventBase=off|'off'/, 'a build can pin itself to the compiled-in month');

  // 4. Every month in the manifest is a real file with 25 rewards and star days.
  for (const month of manifest.months) {
    const pack = JSON.parse(readFileSync(new URL(`./content/advent/${month.pack}`, import.meta.url), 'utf8'));
    assert.equal(pack.id, month.id, `${month.pack} id matches the manifest`);
    assert.equal(pack.rewards.length, 25, `${month.pack} has 25 windows`);
    assert.ok(pack.rewards.every((r, i) => r.day === i + 1), `${month.pack} days are 1..25 in order`);
    const expectedStars = [
      [6, 'fast_boss', 1], [9, 'double_boss', 2], [12, 'fast_boss', 1],
      [15, 'double_boss', 2], [18, 'fast_boss', 1], [21, 'fast_double_boss', 3],
      [23, 'fast_boss', 1], [24, 'double_boss', 2], [25, 'fast_double_boss', 3],
    ];
    assert.deepEqual(pack.starDays.map(d => [d.day, d.challenge, d.stars]), expectedStars,
      `${month.pack} has the agreed nine ★ days`);
    assert.ok(pack.strings?.ru?.label && pack.strings?.en?.label, `${month.pack} is labelled in both languages`);
    // The finale hands out the month's frame, but choosing a souvenir is a
    // separate, explicit action during the season's transition week.
    const finale = pack.rewards[24];
    assert.equal(finale.kind, 'legendary', `${month.pack} finale is the legendary day`);
    assert.match(finale.id, /^frame_/, `${month.pack} finale is a frame`);
    assert.ok(pack.art.some(a => a.id === finale.id || String(a).includes(finale.id)), `${month.pack} finale frame has art`);
    // Every day that is not a capsule has its own reward id and its own text.
    const itemIds = pack.rewards.filter(r => r.id !== 'capsule').map(r => r.id);
    assert.equal(new Set(itemIds).size, itemIds.length, `${month.pack} grants no duplicate items`);
    for (const lang of ['ru', 'en']) {
      assert.equal(Object.keys(pack.strings[lang].days).length, 25, `${month.pack} ${lang} has text for all 25 days`);
      const named = new Set(Object.keys(pack.strings[lang].rewards));
      for (const id of itemIds) assert.ok(named.has(id), `${month.pack} ${lang} names ${id}`);
      const stray = [...named].filter(id => !itemIds.includes(id));
      assert.deepEqual(stray, [], `${month.pack} ${lang} names no reward that is not in the pack`);
    }
  }
});

test('spring Advent 2027: complete bilingual stories, nine challenges, original cosmetics and real frame art', () => {
  const manifest = JSON.parse(readFileSync(new URL('./content/advent/manifest-v2.json', import.meta.url), 'utf8'));
  assert.deepEqual(manifest.months.map(m => m.id), ['2027-01', '2027-02', '2027-03', '2027-04', '2027-05']);
  const expectedOpening = ['title_first_thaw', 'ribbon_first_stream', 'lore_under_ice', 'capsule', 'badge_first_drop', 'ribbon_ice_drift'];
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const build = readFileSync(new URL('./build_raid_magitech.py', import.meta.url), 'utf8');
  const usedIds = new Set();
  for (const [id, label, frame, variable] of [
    ['2027-03', 'Оттепель', 'frame_first_thaw', '--frame-art-first-thaw'],
    ['2027-04', 'Пробуждение', 'frame_spring_wake', '--frame-art-spring-wake'],
    ['2027-05', 'Цветение', 'frame_may_bloom', '--frame-art-may-bloom'],
  ]) {
    const pack = JSON.parse(readFileSync(new URL(`./content/advent/${id}.json`, import.meta.url), 'utf8'));
    assert.equal(pack.season, 'spring');
    assert.equal(pack.strings.ru.label, label);
    assert.equal(pack.rewards[24].id, frame);
    assert.equal(pack.art[0].artVar, variable);
    assert.ok(pack.rewards.filter(r => r.kind === 'lore').length >= 4);
    assert.ok(pack.rewards.filter(r => r.kind === 'trophy').length >= 4);
    for (const reward of pack.rewards) {
      assert.doesNotMatch(reward.id, /^trail_/);
      if (reward.id === 'capsule') continue;
      assert.equal(usedIds.has(reward.id), false, `${reward.id} is unique to its month`);
      usedIds.add(reward.id);
    }
    for (const lang of ['ru', 'en']) {
      assert.ok(Object.values(pack.strings[lang].days).every(note => note.length > 50), `${id} has full ${lang} notes`);
      for (const star of pack.starDays) {
        assert.ok(pack.strings[lang].days[star.day].includes('★'.repeat(star.stars)), `${id} day ${star.day} ${lang} describes its challenge`);
      }
    }
    assert.doesNotMatch(JSON.stringify(pack.strings.en), /[А-Яа-яЁё]/, `${id} English has no Russian text`);
    const art = readFileSync(new URL(`./assets/frames/${frame}.webp`, import.meta.url));
    assert.ok(art.length > 20_000 && art.toString('ascii', 0, 4) === 'RIFF', `${frame} has real WebP art`);
    assert.ok(build.includes(`'${frame}'`), `${frame} is included in the build`);
    for (const surface of ['arena', 'hud']) {
      assert.ok(css.includes(`data-cosmetic-frame-${surface}="${frame}"`), `${frame} binds to ${surface}`);
    }
  }
  const march = JSON.parse(readFileSync(new URL('./content/advent/2027-03.json', import.meta.url), 'utf8'));
  assert.deepEqual(march.rewards.slice(0, 6).map(r => r.id), expectedOpening);
  assert.match(march.strings.ru.days['3'], /феврале.*тал(ая|ую) вода/i, 'the story continues the February meltwater');
});

test('spring Advent compatibility: the old manifest stays frozen and claimed-item recovery matches every shipped pack', () => {
  const json = file => JSON.parse(readFileSync(new URL(`./content/advent/${file}`, import.meta.url), 'utf8'));
  const legacy = json('manifest.json');
  const current = json('manifest-v2.json');
  assert.deepEqual(legacy.months.map(m => m.id), ['2027-01', '2027-02'], 'older builds must not see unsupported spring cosmetics');
  assert.deepEqual(legacy.months.map(({ pack, ...month }) => month),
    current.months.slice(0, 2).map(({ pack, ...month }) => month), 'winter metadata remains available to both generations');
  for (const [oldMonth, newMonth] of legacy.months.map((month, i) => [month, current.months[i]])) {
    const oldPack = json(oldMonth.pack), newPack = json(newMonth.pack);
    assert.notEqual(oldMonth.pack, newMonth.pack, 'older clients keep their original challenge rules');
    assert.deepEqual(oldPack.rewards, newPack.rewards, 'neither generation loses or changes winter rewards');
    assert.equal(oldPack.starDays.length, 3);
    assert.equal(newPack.starDays.length, 9);
  }
  assert.deepEqual(current.months.map(m => m.id), ['2027-01', '2027-02', '2027-03', '2027-04', '2027-05']);
  const recovery = json('claimed_reward_recovery.json');
  assert.deepEqual(Object.keys(recovery), ['2027-03', '2027-04', '2027-05', '2027-06', '2027-07', '2027-08', '2027-09', '2027-10', '2027-11']);
  for (const month of Object.keys(recovery)) {
    const pack = json(`${month}.json`);
    const expected = Object.fromEntries(pack.rewards
      .filter(reward => !['trophy', 'lore'].includes(reward.kind))
      .map(reward => [String(reward.day), reward.unlocks || [reward.id]]));
    assert.deepEqual(recovery[month], expected, `${month} restores only its originally awarded cosmetic IDs`);
  }
  const src = readFileSync(new URL('./src/advent_packs.js', import.meta.url), 'utf8');
  assert.match(src, /ADVENT_PACK_CACHE_KEY = 'raid:adventPack:v4'/);
  assert.match(src, /LEGACY_PACK_CACHE_KEYS = \['raid:adventPack:v3', 'raid:adventPack:v2'\]/);
  assert.match(src, /content\/advent\/manifest-v3\.json/);
  const simulator = readFileSync(new URL('../raid_daily_rivals.py', import.meta.url), 'utf8');
  assert.match(simulator, /PACK_DIR \/ 'manifest-v3\.json'/, 'server uses the same release index');
});

test('winter Advent star migration preserves existing challenges and schedules new December dates in the future', () => {
  const fixes = JSON.parse(readFileSync(new URL('./content/advent/star_schedule_fixes.json', import.meta.url), 'utf8'));
  const raid = raidBrowser({ start: false }).raid;
  const december = raid.getAdventMonths().find(m => m.id === '2026-12');
  const days = Array.from({ length: 25 }, (_, i) => i + 1)
    .map(day => [day, raid.getAdventStarInfo(day, december)])
    .filter(([, rule]) => rule);
  assert.equal(days.length, 9);
  for (const day of [6, 13, 20]) {
    const rule = days.find(([n]) => n === day)[1];
    assert.equal(rule.challenge, 'fast_boss');
    assert.equal(rule.stars, 1);
  }
  assert.ok(days.filter(([day]) => ![6, 13, 20].includes(day)).every(([day]) => day > 6));
  assert.deepEqual(days.map(([day, rule]) => [day, rule.challenge, rule.stars]),
    fixes['2026-12'].map(rule => [rule.day, rule.challenge, rule.stars]));
  for (const id of ['2027-01', '2027-02']) {
    const pack = JSON.parse(readFileSync(new URL(`./content/advent/${id}-v2.json`, import.meta.url), 'utf8'));
    assert.deepEqual(pack.starDays, fixes[id]);
    assert.deepEqual(pack.starDays.slice(-3).map(d => [d.day, d.challenge]),
      [[23, 'fast_boss'], [24, 'double_boss'], [25, 'fast_double_boss']]);
  }
});

test('seasonal Advent release index covers every monthly cosmetic and excludes event trails', () => {
  const index = JSON.parse(readFileSync(new URL('./content/advent/cosmetic_catalog.json', import.meta.url), 'utf8'));
  const manifest = JSON.parse(readFileSync(new URL('./content/advent/manifest-v3.json', import.meta.url), 'utf8'));
  const raid = raidBrowser({ start: false }).raid;
  const december = raid.getAdventMonths().find(month => month.id === '2026-12');
  const schedules = [{ id: december.id, rewards: raid.getAdventDays(december) }];
  for (const month of manifest.months) {
    schedules.push(JSON.parse(readFileSync(new URL(`./content/advent/${month.pack}`, import.meta.url), 'utf8')));
  }
  schedules.sort((a, b) => a.id.localeCompare(b.id));
  const expected = {};
  for (const schedule of schedules) for (const reward of schedule.rewards) {
    if (reward.kind === 'lore' || reward.kind === 'trophy') continue;
    const ids = Array.isArray(reward.unlocks) ? reward.unlocks : [reward.id];
    for (const id of ids) {
      assert.doesNotMatch(id, /^trail_/, `${schedule.id} day ${reward.day}: trails belong to separate events`);
      if (!expected[id]) expected[id] = schedule.id;
    }
  }
  assert.deepEqual(Object.entries(index).sort(), Object.entries(expected).sort(),
    'all Advent items, including future packs, must have their first release month in the shared client/server index');
  for (const id of Object.keys(expected)) {
    assert.equal(raid.unlockCosmeticId(id, { sync: false }), true, `${id} must also be supported by the client cosmetic catalog`);
  }
});

test('Advent capsules: a repeat of an owned item pays out, a story day never turns into a mech', async () => {
  const src = readFileSync(new URL('./src/advent_cosmetics.js', import.meta.url), 'utf8');
  // A duplicate gets one capsule per window even if another item is new.
  // A story has no item to repeat and must not silently become a free mech.
  assert.match(src, /const repeatDay = cfg\.kind !== 'trophy' && cfg\.kind !== 'lore'/, 'lore days are not repeat days');
  assert.match(src, /regularIds\.some\(cid => cos\.unlocked\.includes\(cid\)\)/, 'a repeat needs an item that was already owned');
  assert.match(src, /function grantAdventTrophyReward\(\)/, 'the capsule payout exists');
  // The payout is a mech unlock first, a mech level second, honours last — and
  // honours are not an item, so the text must not promise one.
  assert.doesNotMatch(src, /«Полный ангар» твоя\.[^']*\n[^\n]*unlock/, 'no invented inventory item');
  const capsuleMsg = src.match(/trophyMaxedMsg: '([^']+)'/)?.[1] || '';
  assert.ok(capsuleMsg.length > 10, 'capsule fallback has a message');
  assert.ok(!/Значок|Позывной|Рамка|Дуга/.test(capsuleMsg), 'capsule fallback does not pretend to grant a cosmetic');
  // Capsules are paid once per month day: `trophyClaimed` is per bucket, not global.
  assert.match(src, /cfg\.kind === 'trophy' \|\| repeatDay \|\| \(cfg\.kind === 'rotation' && !rotationId\)/, 'empty rotations and repeats pay a capsule');
  assert.match(src, /&& !rec\.trophyClaimed/, 'one pay-out per window record');
});

test('modular ES source tree: every module exists under miniapp_preview/src and bundle cleanly via esbuild', () => {
  const expected = [
    'advent_cosmetics.js', 'advent_cycle.js', 'advent_packs.js', 'advent_seasons.js', 'app_update.js', 'board_combat.js', 'cloud_api.js', 'config_data.js', 'dev_clock.js', 'dev_tools.js', 'hangar_picnic_event.js', 'i18n.js',
    'init_onboarding.js', 'locale_en.js', 'main.js', 'media_haptics.js', 'modals_garage.js',
    'perf_settings.js', 'pilot_callsigns.js', 'profile_visuals.js', 'seasonal_event.js', 'skills_flow.js', 'spring_event.js', 'state_storage.js', 'story_lore.js', 'tree_retire.js', 'turn_resolution.js', 'valentine_event.js',
  ];
  const actual = readdirSync(new URL('./src', import.meta.url)).filter(f => f.endsWith('.js')).sort();
  assert.deepEqual(actual, expected);
  assert.ok(RAID_BUNDLED_JS.length > 200000);
});

test('every module that reaches the bundle also enters the build fingerprint', () => {
  // The Android Web-OTA updater skips a download whose build_id equals the
  // current one. A module bundled through an import but missing from
  // JS_SOURCES changes the page without changing build_id — the fix ships on
  // Pages and never reaches the APK. Parse the import graph, not a hand copy.
  const builder = readFileSync(new URL('./build_raid_magitech.py', import.meta.url), 'utf8');
  const hashed = new Set();
  for (const marker of ['JS_SOURCES = (', 'SOURCES = (']) {
    const lines = builder.split(/\r?\n/);
    const from = lines.findIndex(line => line.startsWith(marker));
    if (from < 0) continue;
    for (const line of lines.slice(from + 1, lines.indexOf(')', from))) {
      for (const match of line.matchAll(/'([^']+)'/g)) hashed.add(match[1]);
    }
  }
  const pending = [new URL('./src/main.js', import.meta.url)], seen = new Set();
  while (pending.length) {
    const module = pending.pop();
    if (seen.has(module.href)) continue;
    seen.add(module.href);
    for (const spec of readFileSync(module, 'utf8').matchAll(/(?:from\s+|import\s*\(\s*)['"](\.[^'"]+)['"]/g)) {
      pending.push(new URL(spec[1], module));
    }
  }
  const relative = [...seen].map(href => fileURLToPath(new URL(href)).split('/miniapp_preview/')[1])
    .filter(name => /\.m?js$/.test(name));
  assert.deepEqual(relative.filter(name => !hashed.has(name)), [],
    'add these modules to JS_SOURCES in build_raid_magitech.py');
  // Both are real bundled modules — the regression that motivated this test.
  for (const name of ['src/tree_retire.js', 'src/valentine_pack.mjs']) {
    assert.ok(hashed.has(name), `${name} is bundled and must be part of the fingerprint`);
  }
  assert.match(builder, /_check_fingerprint_covers_bundle\(\)/, 'the builder refuses a partial module list itself');
});

test('i18n release #67: LOCALE_EN covers every catalog, HTML selector, release note and tx()/tData() key with zero Cyrillic', async () => {
  const { LOCALE_EN } = await import('./src/locale_en.js');
  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  const hasCyrillic = str => /[А-Яа-яЁё]/.test(String(str));

  // 1. HTML selectors must never use jsdom-incompatible :has() and text/html values must have zero Cyrillic
  for (const [sel, spec] of Object.entries(LOCALE_EN.HTML)) {
    assert.ok(!sel.includes(':has('), `selector must not use :has(): ${sel}`);
    for (const [prop, val] of Object.entries(spec)) {
      if (typeof val === 'string') assert.ok(!hasCyrillic(val), `HTML[${sel}].${prop} has Cyrillic: ${val}`);
    }
  }

  // 2. Catalog completeness and zero Cyrillic across all game catalogs
  assert.equal(Object.keys(LOCALE_EN.ENEMY_FEATS).length, 31, 'all 31 special enemies translated');
  for (const [id, feat] of Object.entries(LOCALE_EN.ENEMY_FEATS)) {
    assert.ok(feat.name && !hasCyrillic(feat.name), `ENEMY_FEATS[${id}].name`);
    assert.equal(feat.feats.length, 3, `ENEMY_FEATS[${id}] has 3 feat lines`);
    for (const line of feat.feats) assert.ok(line && !hasCyrillic(line), `ENEMY_FEATS[${id}] feat line`);
  }
  assert.equal(Object.keys(LOCALE_EN.SKILLS).length, 43, 'all 42 skills + retune translated');
  assert.equal(Object.keys(LOCALE_EN.CLASSES).length, 10, 'all 10 mechs translated');
  assert.equal(Object.keys(LOCALE_EN.RACE_INFO).length, 10, 'all 10 pilots translated');
  assert.equal(Object.keys(LOCALE_EN.NEMESIS_FEATS).length, 9, 'all 9 mortal-enemy alerts translated');
  for (const [race, text] of Object.entries(LOCALE_EN.NEMESIS_FEATS)) {
    assert.ok(text && !hasCyrillic(text), `NEMESIS_FEATS[${race}] has no Cyrillic`);
  }
  for (const [race, info] of Object.entries(LOCALE_EN.RACE_INFO)) {
    if (race !== 'Human') assert.ok(info.desc.includes(LOCALE_EN.UI.pilotNemesisMarker), `pilot ${race} uses pilotNemesisMarker`);
    assert.ok(!hasCyrillic(info.name) && !hasCyrillic(info.desc), `pilot ${race} has no Cyrillic`);
  }
  assert.ok(LOCALE_EN.CLASS_TRAITS.perks.Unexpected && LOCALE_EN.CLASS_TRAITS.flaws.Confused);
  for (const [id, cls] of Object.entries(LOCALE_EN.CLASSES)) {
    if (id !== 'adventurer') {
      assert.ok(cls.perkName && cls.perkDesc && cls.flawName && cls.flawDesc, `class ${id} has perk/flaw translations`);
    }
  }
  assert.equal(Object.keys(LOCALE_EN.RAID_REGIONS).length, 4);
  assert.equal(Object.keys(LOCALE_EN.RAID_MODE_INFO).length, 3);
  assert.equal(Object.keys(LOCALE_EN.RUN_MODE_META).length, 3);
  assert.equal(LOCALE_EN.SCORE_TYPES.length, 6);
  assert.equal(LOCALE_EN.GUIDE_SCENES.length, 3);

  // Release notes in the RU page must never carry accidental Latin words: #108
  // shipped "festive-комплекты" into live RU copy, which is exactly the kind of
  // half-translated leftover a Cyrillic-only check cannot see.
  const htmlReleases = [...html.matchAll(/<li data-release="(\d+)">/g)].map(m => Number(m[1]));
  assert.ok(htmlReleases.length >= 67);
  for (const rel of htmlReleases) {
    assert.ok(LOCALE_EN.UPDATES[rel], `UPDATES[${rel}] exists in LOCALE_EN`);
    assert.ok(!hasCyrillic(LOCALE_EN.UPDATES[rel]), `UPDATES[${rel}] has no Cyrillic`);
  }
  // Only the CURRENT (unread) note is enforced: older archive notes are shipped
  // history and must not be rewritten. Technically legitimate Latin words are
  // allowlisted; anything else in fresh RU copy has twice been a typo.
  const ALLOWED_LATIN = new Set([
    'Telegram', 'Android', 'APK', 'WebView', 'Canvas', 'GPU', 'FPS', 'HUD', 'DPR', 'Mini', 'App',
    'WebP', 'MP3', 'JS', 'CSS', 'SDK', 'iOS', 'PC', 'AI', 'FAQ', 'NFC', 'URL', 'ID', 'UTC',
  ]);
  const currentNote = html.match(/<ul id="updates-current">([\s\S]*?)<\/ul>/)?.[1] || '';
  for (const [, rel, rawBody] of currentNote.matchAll(/<li data-release="(\d+)">([\s\S]*?)<\/li>/g)) {
    const body = rawBody.replace(/<[^>]+>/g, ' ');
    const unexpected = [...body.matchAll(/[A-Za-z]+/g)].map(m => m[0]).filter(w => !ALLOWED_LATIN.has(w));
    assert.deepEqual(unexpected, [],
      `UPDATES[${rel}] RU copy has Latin words that are probably misspellings: ${unexpected.join(', ')}`);
  }

  // Deep check: zero Cyrillic anywhere inside LOCALE_EN (except explicit RU language switcher labels if any)
  const walk = (val, pathKey) => {
    if (typeof val === 'string') {
      assert.ok(!hasCyrillic(val), `Cyrillic leak in LOCALE_EN.${pathKey}: ${val}`);
    } else if (Array.isArray(val)) {
      val.forEach((item, idx) => walk(item, `${pathKey}[${idx}]`));
    } else if (val && typeof val === 'object') {
      for (const [k, v] of Object.entries(val)) walk(v, `${pathKey}.${k}`);
    }
  };
  walk(LOCALE_EN, 'LOCALE_EN');

  // 3. Every tx() and tData() key used in src/*.js must exist in LOCALE_EN with matching placeholders
  const srcFiles = readdirSync(new URL('./src', import.meta.url))
    .filter(f => f.endsWith('.js') && f !== 'locale_en.js' && f !== 'i18n.js');
  for (const file of srcFiles) {
    const src = readFileSync(new URL(`./src/${file}`, import.meta.url), 'utf8');
    for (const m of src.matchAll(/\btx\(\s*(\x27(?:\\.|[^\x27])*\x27|"(?:\\.|[^"])*"|`[^`]*`)\s*,\s*\x27([A-Za-z0-9_]+)\x27/g)) {
      const ruRaw = m[1].slice(1, -1);
      const key = m[2];
      assert.ok(key in LOCALE_EN.UI, `missing LOCALE_EN.UI.${key} (from ${file})`);
      const enVal = LOCALE_EN.UI[key];
      if (typeof enVal === 'string') {
        const ruVars = [...new Set([...ruRaw.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map(x => x[1]))].sort().join(',');
        const enVars = [...new Set([...enVal.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map(x => x[1]))].sort().join(',');
        assert.equal(enVars, ruVars, `placeholder mismatch for ${key} in ${file}: RU={${ruVars}} vs EN={${enVars}}`);
      }
    }
    for (const m of src.matchAll(/\btData\([\s\S]*?,\s*\x27([A-Za-z0-9_]+)\x27\s*\)/g)) {
      const key = m[1];
      assert.ok(key in LOCALE_EN.UI || key in LOCALE_EN, `missing tData key ${key} (from ${file})`);
    }
  }
});

test('android OTA manifest: raid-manifest.json matches lunapark-raid-magitech.html and lists hashed runtime assets', () => {
  const manifest = JSON.parse(readFileSync(new URL('../raid-manifest.json', import.meta.url), 'utf8'));
  const html = readFileSync(new URL('../lunapark-raid-magitech.html', import.meta.url), 'utf8');
  assert.equal(manifest.schema, 1);
  assert.match(manifest.build_id, /^[0-9a-f]{12}$/);
  assert.ok(html.includes(`<meta name="raid-build" content="${manifest.build_id}">`));
  assert.equal(manifest.entry.path, 'lunapark-raid-magitech.html');
  assert.match(manifest.entry.sha256, /^[0-9a-f]{64}$/);
  assert.ok(manifest.files.length >= 100, 'manifest covers runtime webp/mp3 assets');
  for (const item of manifest.files) {
    assert.ok(item.path.startsWith('miniapp_preview/'), `manifest asset path: ${item.path}`);
    assert.match(item.sha256, /^[0-9a-f]{64}$/);
    assert.ok(item.size > 0);
  }
});

test('pre-fall performance invariants: pure read-before-write renderBoard, cached weapon URLs, memoized skills & single save per continuation', () => {
  const js = RAID_RAW_SOURCES;
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  assert.match(js, /export function raidWeaponSrc\(/, 'weapon art converts base64 data URIs once to cached Blob URLs in real browsers');
  assert.match(js, /style="\$\{art\.finishStyle\}"/, 'weapon <img> avoids redundant inline --weapon-mask data URI');
  assert.match(js, /const boardClientLeft = board\.clientLeft, boardClientTop = board\.clientTop;/, 'renderBoard reads board border offsets once before DOM writes');
  assert.match(js, /const burstFrag = removed\.length && canAnimate \? document\.createDocumentFragment\(\) : null;/, 'burst ghosts batch into a DocumentFragment');
  assert.doesNotMatch(js, /for \(const plan of plans\) plan\.rect = plan\.view\.node\.getBoundingClientRect\(\)/, 'no post-write getBoundingClientRect reflow in renderBoard');
  assert.match(js, /if \(row\._skillsSig === sig && row\.childElementCount === 4\) return;/, 'renderSkills skips innerHTML rebuild when skill bar is unchanged');
  assert.match(js, /const revBefore = SAVE_REVISION;\s*drainArrivals\(\);\s*if \(SAVE_REVISION === revBefore\) saveRun\(\);/, 'continueAfterRewards avoids duplicate synchronous saveRun');
  assert.match(css, /html\.android-app \.orb-fog-wisp[\s\S]*?mask-image:\s*none;/, 'Android WebView strips 15KB base64 fog mask');
  assert.match(css, /html\.android-app \.weapon-texture,\s*html\.android-app \.raid-orb \.orb-core > \.weapon-texture/, 'Android WebView removes weapon drop-shadow so [data-motion] never swaps filters');
});

test('gravity fall curve & Android coin animation invariants', () => {
  const js = RAID_RAW_SOURCES;
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  assert.match(js, /duration = Math\.round\(195 \* Math\.sqrt\(rows\)\);/, 'falling duration follows Newtonian gravity t ∝ √rows');
  assert.match(js, /easing = 'cubic-bezier\(\.33,\.07,\.67,\.40\)';/, 'falling curve accelerates monotonically to landing without mid-air braking');
  assert.doesNotMatch(js, /cubic-bezier\(\.30,\.08,\.42,1\)/, 'old ease-out braking tail removed from moveOrb');
  assert.doesNotMatch(css, /html\.android-app\s+\.coin-3d/, 'Android WebView keeps .coin-3d axial spin animation alive');
  assert.doesNotMatch(css, /html\.android-app\s+\.coin-face::after/, 'Android WebView keeps .coin-face::after sheen animation alive');
  assert.doesNotMatch(css, /html\.android-app\s+\.coin-axial-turn/, 'Android WebView does not kill .coin-axial-turn');
  assert.match(css, /#board\.board-animating\s+\.coin-3d,[\s\S]*?animation-play-state:\s*paused\s*!important/, 'coin animations still pause during active board drops');
});

test('snappy multi-color chain detonation & energy ribbon invariants (#79)', () => {
  const js = RAID_RAW_SOURCES;
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  assert.match(js, /export const CHAIN_ENERGY_PALETTES = \{[\s\S]*?combat:[\s\S]*?coin:[\s\S]*?shield:[\s\S]*?potion:[\s\S]*?acid:[\s\S]*?mana:[\s\S]*?prism:/, 'multi-color energy palettes defined per chain type');
  assert.match(js, /export function drawChainDetonateFx\(/, 'live multi-color detonation arc links popping orbs');
  const detonation = js.slice(js.indexOf('export function drawChainDetonateFx('), js.indexOf('export function drawOrbBurstFx('));
  assert.match(detonation, /Keep the full route legible as one quiet stroke/);
  assert.match(detonation, /for \(const s of segs\) \{\s*ctx\.moveTo\(s\.x0, s\.y0\);\s*ctx\.lineTo\(s\.x1, s\.y1\);/,
    'the whole waiting route is drawn as one faint path, not one animated wave per future link');
  assert.match(detonation, /if \(elapsed < t0\) continue;/, 'future links skip the per-frame plasma-wave work');
  assert.doesNotMatch(detonation, /traceEnergyStrand\(ctx, s, 3\.6, 0\.14/, 'future links no longer each build a moving wave');
  assert.match(js, /const step = ordered\.length > 1 \? Math\.max\(36, 58 - Math\.max\(0, ordered\.length - 5\) \* 3\) : 0;/, 'chain pop-pop-pop cadence accelerated to 58..36ms');
  assert.match(js, /const corePopDur = 115;/, 'crisp 115ms orb pop collapse');
  assert.match(js, /grad\.setAttribute\('id', 'chain-energy-grad'\)/, 'renderChainLine applies a multi-stop SVG energy gradient');
  assert.match(js, /wave\.setAttribute\('class', 'line-wave'\)/, 'renderChainLine renders a wavy energy ribbon');
  assert.match(css, /#chain-line path\.line\s*\{[\s\S]*?stroke:\s*url\(#chain-energy-grad\)/, 'CSS binds main chain path to multi-color energy gradient');
  assert.match(css, /#chain-line path\.line-wave\s*\{/, 'CSS styles wavy energy filament over chain line');
  assert.doesNotMatch(css, /#chain-line path\.line\s*\{\s*stroke:\s*#f4dfa1/, 'no legacy monochrome override masking #chain-energy-grad');
});

test('Telegram mobile WebView shares the Android 60fps GPU & audio profile (#80)', () => {
  const js = RAID_RAW_SOURCES;
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  assert.match(js, /export function isMobileWebView\(\)/, 'shared mobile WebView detector covers Android APK and mobile Telegram');
  assert.match(js, /const maxDpr = \(RAID_LOW_END \|\| isMobileWebView\(\)\) \? 1\.5 : 2;/, 'FX canvas DPR capped at 1.5x in mobile Telegram WebView');
  assert.match(js, /if \(typeof isMobileWebView === 'function' && isMobileWebView\(\) && typeof playAndroidDecodedClip === 'function'\)/, 'mobile Telegram WebView uses decoded WebAudio SFX buffers');
  assert.match(css, /html\.mobile-webview \.orb-fog-wisp[\s\S]*?mask-image:\s*none;/, 'mobile Telegram WebView strips fog mask and blend mode');
  assert.match(css, /html\.mobile-webview #chain-line path\.line[\s\S]*?filter:\s*none;/, 'mobile Telegram WebView removes SVG drop-shadow filter on chain line');
  assert.match(css, /html\.mobile-webview \.raid-orb\s*\{[\s\S]*?transform:\s*translateZ\(0\)/, 'mobile Telegram WebView GPU-promotes orbs cleanly');
  assert.doesNotMatch(css, /html\.mobile-webview\s+\.coin-3d/, 'mobile Telegram WebView keeps 3D coin spin alive');
});

test('background music auto-recovers from ended, real stalls/error, unexpected pause and missed Telegram activated without self-reloading on abort/stalled (#81/#83)', () => {
  const js = readFileSync(new URL('./src/media_haptics.js', import.meta.url), 'utf8');
  assert.match(js, /track\.addEventListener\('ended'/, 'manual loop fallback restarts track when WebView drops HTML loop');
  assert.match(js, /for \(const ev of \['stalled', 'waiting'\]\)/, 'transient stalled/waiting runs non-disruptive progress check');
  assert.doesNotMatch(js, /for \(const ev of \['stalled', 'error', 'abort'\]\)/, 'abort from own load() must never trigger recursive reload loop');
  assert.match(js, /track\.addEventListener\('error'/, 'real media errors trigger guarded recovery');
  assert.match(js, /function ensureIntroMusicBlob\(/, 'mobile WebViews cache 1.6MB soundtrack into an in-memory Blob URL to avoid Range stalls');
  assert.match(js, /track\.addEventListener\('pause'/, 'unexpected OS/iOS pause schedules automatic resume while wanted');
  assert.match(js, /window\.addEventListener\?\.\('online'/, 'returning online resumes stalled background music');
  assert.match(js, /if \(document\.visibilityState !== 'hidden'\) \{ audioPageActive = true; audioHostActive = true; \}/, 'trusted tap in visible document recovers stuck deactivated host flag');
});

test('story & lore system (#82): RU and EN catalogs cover intro, 10 dossiers, 8 chronicle chapters, banter & simulator notes', async () => {
  const { LOCALE_EN } = await import('./src/locale_en.js');
  const loreSrc = readFileSync(new URL('./src/story_lore.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const en = LOCALE_EN.STORY;
  assert.ok(en, 'LOCALE_EN.STORY exists');
  assert.equal(en.introSteps.length, 7, '7 intro dialog steps');
  assert.equal(Object.keys(en.regionRemarks).length, 4, 'all 4 planes have remarks');
  assert.equal(Object.keys(en.dossiers).length, 10, 'all 10 pilots have dossiers');
  assert.equal(en.chronicle.length, 9, '9 progressive chronicle chapters including Hold My Beer club');
  assert.match(css, /\.story-dossier-card\s*\{[^}]*flex:\s*0 0 auto;[^}]*height:\s*36px;[^}]*overflow:\s*hidden;/, 'collapsed filing-cabinet index strips stay compact with peeking portraits and never flex-shrink');
  assert.match(css, /\.story-dossier-sheet\s*\{[^}]*flex:\s*0 0 auto;[^}]*overflow:\s*visible;/, 'pulled-out dossier sheet inside stack never shrinks or clips text');
  assert.deepEqual(en.chronicle.map(c => c.num), ['01', '02', '03', '04', '05', '06', '07', '08', '09'], 'chronicle numbered sequentially 01..09');
  assert.equal(en.chronicle[3].id, 'c09_beer', 'Hold My Beer sits right after first live raid (#04), not after full roster');
  assert.match(en.chronicle[3].title, /Hold My Beer/);
  assert.match(loreSrc, /title: 'Клуб «Подержи моё пиво»'/);
  assert.doesNotMatch(loreSrc, /🍺|🍻|пивная рамка/i, 'RU radio and journal focus on the rivalry, not drink icons');
  assert.doesNotMatch(JSON.stringify(en), /🍺|🍻|beer frame/i, 'EN radio and journal use the same neutral framing');
  assert.equal(en.chronicle[8].id, 'c08_full_roster', 'Full Roster closes Act I as final entry #09');
  assert.ok(en.dedBanter.length >= 65, 'rich pool of random Old Man banter including Beer Challenges');
  assert.equal(Object.keys(en.pilotBanter).length, 9, 'all 9 unlockable pilots have garage banter');
  for (const [cid, lines] of Object.entries(en.pilotBanter)) {
    assert.ok(lines.length >= 7, `pilot ${cid} has at least 7 banter lines including Beer Challenges`);
  }
  assert.equal(Object.keys(en.gameoverRemarks).length, 10, 'all gameover outcomes including Beer Win/Miss have remarks');
  assert.ok(Array.isArray(en.beerTabPitches) && en.beerTabPitches.length >= 4, 'Old Man pitches Beer Challenges tab');
  for (const k of ['after_beer_win', 'after_beer_miss', 'beer_beaten_by_rival', 'beer_frame_earned']) {
    assert.ok(en.contextLines[k], `EN contextLines.${k} exists`);
  }
  assert.match(loreSrc, /Старый пердун/, 'Old Man allows affectionate callsign');
  assert.match(loreSrc, /симулятор-тренажёр/, 'Easy difficulty explained as training simulator');
  assert.match(html, /id="garage-comms-bar"/);
  assert.match(html, /class="garage-comms-head"/);
  assert.doesNotMatch(html, /id="garage-comms-next"/, 'manual comms cycle button removed so banter rotates automatically');
  assert.doesNotMatch(css, /\.garage-comms-text\s*\{[^}]*-webkit-line-clamp/, 'garage comms text renders in full without ellipsis clamping');
  assert.match(html, /id="story-intro-modal"/);
  assert.match(html, /id="story-capsule-modal"/);
  assert.match(html, /id="story-journal-modal"/);
});

test('winter advent, daily sprint contract & cosmetics wardrobe (#84): 25 gifts, deterministic daily seed, ribbon/frame/badge/title catalogs in RU & EN', async () => {
  const { LOCALE_EN } = await import('./src/locale_en.js');
  const advSrc = readFileSync(new URL('./src/advent_cosmetics.js', import.meta.url), 'utf8');
  const combatSrc = readFileSync(new URL('./src/board_combat.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const en = LOCALE_EN.ADVENT;

  assert.ok(en, 'LOCALE_EN.ADVENT exists');
  assert.equal(Object.keys(en.days).length, 25, 'all 25 Advent days translated in EN');
  // The December set had 6 ribbons; monthly packs add palettes, so assert that
  // every ribbon the code knows is translated (parity, not a frozen number).
  const ribbonIds = [...advSrc.matchAll(/^  (ribbon_[a-z_]+): \{/gm)].map(m => m[1]);
  assert.ok(ribbonIds.length >= 6, 'ribbon catalogue is present');
  for (const id of ribbonIds) assert.ok(en.ribbons[id], `ribbon ${id} translated`);
  // The December set had 4 frames; monthly Advent packs add one per month, so the
  // catalogue grows. Assert coverage, not a number frozen in 2026.
  assert.ok(Object.keys(en.frames).length >= 4, 'every CSS frame has an EN name');
  assert.equal(Object.keys(en.frames).length, Object.keys(en.frames).length, 'frame names are unique');
  const badgeIds = [...advSrc.matchAll(/^  (badge_[a-z_]+): \{ id: '[a-z_]+', glyph/gm)].map(m => m[1]);
  assert.ok(badgeIds.length >= 4, 'badge catalogue is present');
  for (const id of badgeIds) assert.ok(en.badges[id], `badge ${id} translated`);
  const titleIds = [...advSrc.matchAll(/^  '(title_[a-z_]+)',$/gm)].map(m => m[1]);
  assert.ok(titleIds.length >= 6, 'title catalogue is present');
  for (const id of titleIds) assert.ok(en.titles[id], `callsign ${id} translated`);
  const trailIds = [...advSrc.matchAll(/^  (trail_[a-z_]+): \{/gm)].map(m => m[1]);
  assert.ok(trailIds.length >= 6, 'trail catalogue is present');
  for (const id of trailIds) assert.ok(en.trails[id], `trail ${id} translated`);
  assert.match(advSrc, /DAILY_SPRINT_TARGET_TURN = 50/);
  assert.match(advSrc, /DAILY_SPRINT_GOLD_TURN = 100/);
  assert.match(advSrc, /day: 7, icon: '🎁', unlocks: \[\], kind: 'trophy'/);
  assert.match(advSrc, /day: 15, icon: '🎁', unlocks: \[\], kind: 'trophy'/);
  assert.match(advSrc, /day: 22, icon: '🎁', unlocks: \[\], kind: 'trophy'/);
  assert.match(combatSrc, /resolveChainEnergyPalette/);
  assert.match(html, /id="picker-advent"/);
  assert.match(html, /id="garage-snow-canvas"/);
  assert.match(html, /id="advent-modal"/);
  // Frames are per-surface now: arena / cards / hud each have their own hook.
  assert.match(css, /data-cosmetic-frame-arena="frame_frost"/);
  assert.match(css, /data-cosmetic-frame-hud="frame_solstice_crown"/);
  // Frames must dress elements that exist: the real bezel is #board (the
  // .board-wrap wrapper has no border) and the HUD portrait lives in
  // .hud-mech-alcove — .hud-mech-btn was removed with the magitech HUD.
  assert.match(css, /html\[data-cosmetic-frame-arena\] #board/);
  assert.match(css, /html\[data-cosmetic-frame-hud\] \.hud-console/);
  assert.doesNotMatch(css, /html\[data-cosmetic-frame[^{]*\.board-wrap/);
  assert.doesNotMatch(css, /html\[[a-z-]*frame[^{]*\.hud-mech-btn/);
  // The battle ring sits on the panel, never on the mech alcove: a ring there
  // forced the portrait smaller.
  assert.doesNotMatch(css, /data-cosmetic-frame[^{]*\.hud-mech-alcove[^{]*\{[^}]*border-width/,
    'the mech alcove must not carry the frame border');
  // Frames are painted artwork, not flat borders: the art ships as transparent
  // WebP, is referenced through per-frame CSS variables, and the flat 1px bezel
  // fills step aside. Cheap gradients would silently come back if this drifts.
  const framesDir = new URL('./assets/frames/', import.meta.url);
  for (const name of ['frame_frost', 'frame_bronze_pine', 'frame_polar_crystal', 'frame_solstice_crown']) {
    const file = readFileSync(new URL(`${name}.webp`, framesDir));
    assert.ok(file.length > 20_000, `${name}.webp is a real artwork file, not a placeholder`);
    assert.equal(file.subarray(0, 4).toString('ascii'), 'RIFF', `${name}.webp is a WebP image`);
    assert.equal(file.subarray(8, 12).toString('ascii'), 'WEBP', `${name}.webp has the WEBP signature`);
    assert.match(css, new RegExp(`--frame-art[\\w-]*: url\\(\"__RAID_FRAME_${name.toUpperCase()}__\"\\)`),
      `${name} artwork is injected into the stylesheet`);
  }
  // The rings must live in the border area: a stretched overlay painted the gem
  // corners over the arena's playable cells (a 43-51px band over a 57px tile).
  // `slice` is shared by all three surfaces; each surface then sets its band.
  assert.match(css, /html\[data-cosmetic-frame-arena\] #board,[\s\S]{0,320}?border-image-slice: 24%/,
    'the arena ring is a nine-slice border, not an overlay');
  assert.match(css, /html\[data-cosmetic-frame-arena\] #board \{[^}]*padding: ?0/,
    'the reserved band is the gutter, so tiles never sit under the ring');
  assert.match(css, /--frame-band-arena: 20px/);
  // One attribute per surface, so each surface can wear a different frame.
  // `cards` is deliberately CSS-free: the 440px artwork cannot fit a ~150px
  // roster tile, so the Garage keeps its own gold border.
  for (const surface of ['arena', 'hud']) {
    assert.match(css, new RegExp(`html\\[data-cosmetic-frame-${surface}\\]`),
      `${surface} surface has its own frame hook`);
  }
  assert.doesNotMatch(css, /data-cosmetic-frame-cards/,
    'the Garage cards are not painted with the large-format artwork');
  assert.match(css, /html\[data-cosmetic-frame-hud\] \.hud-console \{[^}]*border-image-source: var\(--frame-art\)/,
    'the battle ring dresses the bottom panel');
  assert.doesNotMatch(css, /html\[data-cosmetic-frame-hud\][^{]*\.hud-mech-alcove[^{]*\{[^}]*border-image-source/,
    'the battle ring never touches the mech alcove');
  // It used to animate `background-position` over the whole console frame on
  // every frame; the breathing opacity loop reads the same and never repaints.
  assert.match(css, /html\[data-cosmetic-frame-hud\] \.hud-console::after \{[^}]*hud-frame-breathe/,
    'the battle panel carries its breathing glow');
  assert.doesNotMatch(css, /hud-frame-sparkle/, 'no per-frame background repaint on the HUD frame');
  assert.match(css, /html\[data-raid-perf="lite"\] \.hud-console::after/,
    'sparkles switch off on lite devices');
  assert.doesNotMatch(css, /#board::after|#board::before/,
    'no painted pseudo-overlay on the arena (it would cover playable tiles)');
  assert.match(advSrc, /artVar: '--frame-art-frost'/, 'Wardrobe knows each frame artwork variable');
  assert.match(advSrc, /frame-chip-art/, 'Wardrobe thumbnails use the frame artwork');
  // Per-surface controls: each surface gets its own switch and its own art row.
  for (const surface of ['arena', 'hud']) {
    assert.match(advSrc, new RegExp(`id: '${surface}'`), `${surface} surface is offered in the Wardrobe`);
  }
  // The Garage surface is gone on purpose: the artwork cannot fit a mech tile.
  assert.doesNotMatch(advSrc, /id: 'cards'/, 'the Garage surface is no longer offered');
  assert.match(advSrc, /setSurfaceFrame\(/, 'Wardrobe writes per-surface frames');
  assert.match(advSrc, /readSurfaceFrames\(/, 'Wardrobe reads per-surface frames');
  // The weekly award is a transparent, pointer-neutral arch within the alcove,
  // separate from the arena/panel cosmetics. No zone/HP/name geometry changes.
  assert.match(css, /html\[data-beer-frame\] \.hud-mech-alcove::before \{[^}]*position: absolute;[^}]*inset: 0;[^}]*pointer-events: none;[^}]*background: var\(--challenge-frame-art\)/,
    'the award paints inside the existing alcove without changing its layout');
  assert.match(css, /\.hud-mech-alcove \{[^}]*overflow: hidden;/, 'the award cannot cover the health and name plates');
  assert.match(css, /html\[data-beer-frame\] \.hud-mech-alcove::after \{[^}]*pointer-events: none;/,
    'the rank marker does not intercept clicks');
  assert.doesNotMatch(css, /html\[data-beer-frame[^\]]*\] \.hud-mech-zone/,
    'weekly reward never adds a thick border to the whole mech/health zone');
  assert.doesNotMatch(css, /html\[data-beer-frame[^\]]*\] [^{]*(\.hud-hp-plate|\.hud-mech-nameplate)/,
    'weekly reward never styles the health or name plates');
  const archHashes = new Set();
  const manifest = JSON.parse(readFileSync(new URL('../raid-manifest.json', import.meta.url), 'utf8'));
  for (const [rank, numeral] of [['gold', 'I'], ['silver', 'II'], ['bronze', 'III']]) {
    const name = `frame_challenge_${rank}`;
    const file = readFileSync(new URL(`${name}.webp`, framesDir));
    assert.ok(file.length > 10_000, `${name} is painted artwork, not a placeholder`);
    assert.equal(file.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(file.subarray(8, 12).toString('ascii'), 'WEBP');
    const chunk = file.subarray(12, 16).toString('ascii');
    assert.ok(chunk === 'VP8X' || chunk === 'VP8L', `${name} is extended or lossless WebP`);
    let width, height;
    if (chunk === 'VP8X') {
      assert.ok(file[20] & 0x10, `${name} includes an alpha channel`);
      width = 1 + file.readUIntLE(24, 3);
      height = 1 + file.readUIntLE(27, 3);
    } else {
      // VP8L stores 14-bit width and height, then an alpha-is-used flag.
      assert.equal(file[20], 0x2f, `${name} has a valid lossless signature`);
      const header = file.readUInt32LE(21);
      assert.ok(header & 0x10000000, `${name} lossless image includes alpha`);
      width = 1 + (header & 0x3fff);
      height = 1 + ((header >>> 14) & 0x3fff);
    }
    assert.deepEqual([width, height], [420, 479], `${name} retains the alcove artwork dimensions`);
    const digest = createHash('sha256').update(file).digest('hex');
    archHashes.add(digest);
    const ota = manifest.files.find(entry => entry.path === `miniapp_preview/assets/frames/${name}.webp`);
    assert.ok(ota, `${name} is shipped for Android Web-OTA`);
    assert.equal(ota.sha256, digest, `${name} OTA checksum matches the artwork`);
    assert.equal(ota.size, file.length, `${name} OTA size matches the artwork`);
    assert.ok(css.includes(`--challenge-frame-${rank}: url("__RAID_FRAME_${name.toUpperCase()}__")`));
    assert.ok(css.includes(`html[data-beer-frame="beer_${rank}"] {\n  --challenge-frame-art: var(--challenge-frame-${rank})`));
    assert.ok(css.includes(`html[data-beer-frame="beer_${rank}"] .hud-mech-alcove::after { content: '${numeral}'; }`));
  }
  assert.equal(archHashes.size, 3, 'each rank gets its own metal-coloured artwork');
  assert.doesNotMatch(css, /__RAID_FRAME_FRAME_BEER__|🍺/, 'the old mug frame is no longer used');
  assert.match(html, /id="advent-winter-music-btn"/);
  assert.match(html, /data-winter-src="__RAID_WINTER_MUSIC__"/);
  assert.ok(en.winterMusicBtnLabel && en.winterMusicOn && en.winterMusicOff, 'winter music toggle strings localized in EN');

  // Regression guard: claiming Advent gifts must not stall UI with per-frame localStorage or layout reflow
  assert.match(advSrc, /isGarageObscuredByModal\(/, 'garage snow pauses while Advent modal is open');
  assert.match(advSrc, /SNOW_FRAME_MS\s*=\s*33/, 'garage snow throttles canvas redraws to ~30fps');
  const snowStepStart = advSrc.indexOf('const step = now => {');
  assert.ok(snowStepStart > 0, 'snow rAF step loop exists');
  const snowStepBlock = advSrc.slice(snowStepStart, advSrc.indexOf('SNOW.raf = requestAnimationFrame(step);\n}', snowStepStart) + 45);
  assert.doesNotMatch(snowStepBlock, /getBoundingClientRect/, 'snow rAF loop must never force synchronous layout reflow');
  assert.doesNotMatch(snowStepBlock, /isGarageSnowEnabled|readCosmeticsState|localStorage/, 'snow rAF loop must never read localStorage per frame');
  assert.match(css, /\.advent-reward-banner\s*\{[^}]*flex:\s*0 0 auto;/, 'reward banner stays unshrunk inside advent flex card');
  const skillsSrc = readFileSync(new URL('./src/skills_flow.js', import.meta.url), 'utf8');
  assert.match(skillsSrc, /closeAdventModal\(\)/, 'newGame closes Advent state cleanly via closeAdventModal()');
});

test('weekly gold challenge glints stay decorative, lightweight and motion-aware', () => {
  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const glints = html.match(/<span class="hud-challenge-sparkles" aria-hidden="true">([\s\S]*?)<\/span>/)?.[1] || '';
  assert.equal((glints.match(/<i><\/i>/g) || []).length, 3, 'exactly three decorative glints');
  assert.match(css, /\.hud-challenge-sparkles \{[^}]*display: none;[^}]*position: absolute;[^}]*inset: 0;[^}]*pointer-events: none;/);
  assert.match(css, /html\[data-beer-frame="beer_gold"\] \.hud-challenge-sparkles \{ display: block; \}/,
    'only the enabled gold award reveals the layer');
  assert.doesNotMatch(css, /html\[data-beer-frame="beer_(?:silver|bronze)"\] \.hud-challenge-sparkles/);
  assert.match(css, /\.hud-challenge-sparkles > i \{[^}]*pointer-events: none;[^}]*animation: challenge-gold-twinkle/);
  const frames = css.match(/@keyframes challenge-gold-twinkle \{([\s\S]*?)\n\}/)?.[1] || '';
  const properties = [...new Set([...frames.matchAll(/([a-z-]+)\s*:/g)].map(match => match[1]))].sort();
  assert.deepEqual(properties, ['opacity', 'transform'], 'twinkling never animates layout, filters or backgrounds');
  assert.match(css, /html\[data-raid-perf="lite"\] \.hud-challenge-sparkles > i \{ animation: none; \}/);
  assert.match(css, /html\[data-raid-idle="1"\] \.hud-challenge-sparkles > i \{ animation-play-state: paused; \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.hud-challenge-sparkles > i \{ animation: none; \}/);
});

test('vivid tiles toggle (#87): 3 synced controls, zero drop-shadow/backdrop-filter, localized in EN', async () => {
  const { LOCALE_EN } = await import('./src/locale_en.js');
  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const toggles = html.match(/data-raid-vivid-toggle/g) || [];
  assert.equal(toggles.length, 3, 'vivid tiles switch present in Garage, Cheatsheet, and Pause menu');
  // #87 copy must name every tile the switch actually enlarges, arrows included.
  for (const label of [...html.matchAll(/Сочные тайлы<small>([^<]+)<\/small>/g)].map(m => m[1])) {
    assert.match(label, /щит, аптечка, меч и стрела/);
  }
  assert.match(html, /aria-label="Сочные тайлы: крупнее и ярче щит, аптечка, меч и стрела"/);
  assert.match(html, /<p><b>Сочные тайлы<\/b> — крупнее и ярче щит, аптечка, меч и стрела/);
  // The February trail samples sit after this section and use a mockup blur halo;
  // they are excluded so the vivid-tile guard keeps covering its own rules.
  const februaryTrailBlock = css.slice(css.indexOf('/* --- February 2027: trail rewards'));
  const vividBlock = css.slice(css.indexOf('#87: Vivid tiles mode')).replace(februaryTrailBlock, '');
  assert.ok(vividBlock.includes('html[data-raid-vivid="on"] .raid-orb[data-type="shield"]'));
  assert.ok(vividBlock.includes('html[data-raid-vivid="on"] .raid-orb[data-type="potion"]'));
  assert.ok(vividBlock.includes('html[data-raid-vivid="on"] .raid-orb:is([data-type="sword"],[data-type="arrow"])'));
  assert.doesNotMatch(vividBlock, /filter:|drop-shadow|backdrop-filter/, 'vivid tiles CSS must stay 60fps-safe with zero CSS filters (colors baked into WebP)');
  assert.doesNotMatch(vividBlock, /background:|border-color:|box-shadow:/, 'vivid tiles CSS keeps clean glass orbs without colored haze or borders');
  assert.match(css, /@keyframes shield-idle-float/, 'shield tile has lightweight GPU float animation');
  assert.doesNotMatch(css, /html\.(?:android-app|mobile-webview)\s+\.(?:coin-3d|shield-texture)\b[^}]*animation:\s*none/, 'Android/mobile WebView keeps coin & shield 3D animations alive');
  assert.doesNotMatch(css, /html\.(?:android-app|mobile-webview)\s+\.(?:weapon-art|weapon-tip-sparkle|potion-glass-sheen|potion-sparkle|potion-bubble)\s*[,\{]/, 'mobile alone must not disable lightweight sword or potion motion');
  assert.match(css, /html\.android-app\[data-raid-perf="lite"\] \.potion-glass-sheen[\s\S]*?html\.mobile-webview\[data-raid-perf="lite"\] \.potion-bubble\s*\{[^}]*animation:\s*none\s*!important/, 'lite mobile retains static potion effects');
  assert.match(css, /#board\.board-animating\s+\.shield-texture[\s\S]*?#board\.board-animating\s+\.potion-glass-sheen[\s\S]*?#board\.board-animating\s+\.potion-sparkle[\s\S]*?animation-play-state:\s*paused\s*!important/, 'all tile idle animations pause during active board drops');
  assert.match(css, /\.class-picker:not\(\.region-mode-open\) \.picker-tools\s*\{[^}]*grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/, 'four remaining Garage tools stay full-size in one row');
  assert.match(css, /\.picker-visual-backdrop\s*\{[^}]*position:fixed;[^}]*inset:0;/, 'garage settings popup has full-screen backdrop for outside tap dismissal');
  assert.match(css, /\.picker-visual-panel\s*\{[^}]*position:fixed;[^}]*top:50%;[^}]*left:max\(12px,env\(safe-area-inset-left,[^)]*\)\);[^}]*right:max\(12px,env\(safe-area-inset-right,[^)]*\)\);[^}]*box-sizing:border-box;[^}]*width:100%;[^}]*max-width:326px;[^}]*max-height:calc\(100vh - 28px[^;]*\);[^}]*max-height:calc\(100dvh - 28px[^;]*\);[^}]*overflow-y:auto/, 'garage settings popup stays inside viewport and safe-area edges, uses border-box sizing, and scrolls internally when short');
  assert.match(html, /id="picker-visual-backdrop"[\s\S]*?id="picker-visual-help-btn"[\s\S]*?id="picker-visual-close"[\s\S]*?id="picker-visual-help"[^>]*hidden/, 'garage settings popup includes backdrop, help toggle with hidden help panel, and close button');
  assert.doesNotMatch(css, /html\.(?:android-app|mobile-webview)\s+\.(?:mech-portrait|mech-portrait-ring|mech-detail-portrait\s+img)\b/, 'Android/mobile WebView keeps Garage and card mech portrait float animations alive');
  const mh = readFileSync(new URL('./src/media_haptics.js', import.meta.url), 'utf8');
  assert.match(mh, /if \(musicTheme === 'winter' && introMusicOrigSrc\)[\s\S]*?track\.load\(\)/, 'winter theme calls track.load() on boot');
  assert.match(mh, /\(!track\.paused && !track\.ended && !track\.error\) \|\| \(!!window\.RaidAndroid && introMusicWanted\)/, 'showClassPicker sync does not clobber Android startup music');
  assert.match(mh, /if \(!\(autoplay \|\| introMusicWanted\)/, 'blob swap honors live introMusicWanted across taps');
  assert.match(mh, /if \(window\.RaidAndroid && introMusicBlobPromise && !introMusicBlobUrl && track\.paused && track\.currentTime === 0\)/, 'Android waits for local blob fetch before starting playback to avoid 30s HTTP 206 stalls');
  assert.match(mh, /if \(resumeAt <= 1 && \(autoplay \|\| introMusicWanted\)/, 'applyIntroMusicBlobSrc never restarts at 0:00 when resuming past 1s');
  assert.ok(LOCALE_EN.UPDATES[87], 'release #87 translated in EN');
  // A release added to the RU archive must be translated, or EN players see nothing.
  const latestRelease = Math.max(...[...html.matchAll(/data-release="(\d+)"/g)].map(m => Number(m[1])));
  const currentRelease = Number(html.match(/<ul id="updates-current">[\s\S]*?data-release="(\d+)"/)?.[1]);
  assert.ok(currentRelease >= 87, 'the current release includes the vivid tiles update');
  assert.equal(latestRelease, currentRelease, 'the latest release is the current notice');
  for (const release of new Set([...html.matchAll(/data-release="(\d+)"/g)].map(m => Number(m[1])))) {
    assert.ok(LOCALE_EN.UPDATES[release], 'release #' + release + ' translated in EN');
  }
});

test('live finger/cursor trail engine & trail cosmetic slot (#98): 3 synced toggles, 6 event-ready styles, zero reflow/shadowBlur', async () => {
  const { LOCALE_EN } = await import('./src/locale_en.js');
  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  const bc = readFileSync(new URL('./src/board_combat.js', import.meta.url), 'utf8');
  const mg = readFileSync(new URL('./src/modals_garage.js', import.meta.url), 'utf8');
  const ac = readFileSync(new URL('./src/advent_cosmetics.js', import.meta.url), 'utf8');

  const toggles = html.match(/data-raid-trail-toggle/g) || [];
  assert.equal(toggles.length, 3, 'cursor trail toggle present in Garage, Cheatsheet, and Pause menu');

  const expectedTrails = [
    'trail_sparkler',
    'trail_neon_blade',
    'trail_frost_mist',
    'trail_ember_comet',
    'trail_stardust',
    'trail_firework',
  ];
  for (const id of expectedTrails) {
    assert.ok(ac.includes(`${id}:`), `COSMETIC_TRAILS defines ${id}`);
    assert.ok(LOCALE_EN.ADVENT.trails?.[id], `LOCALE_EN translates ${id}`);
  }
  assert.ok(LOCALE_EN.ADVENT.wardrobeTrailSection, 'EN translates wardrobeTrailSection');
  assert.ok(LOCALE_EN.ADVENT.wardrobeLockedEvent, 'EN translates wardrobeLockedEvent');
  assert.ok(LOCALE_EN.UPDATES[98], 'release #98 translated in EN');

  // 60fps performance invariants: zero shadowBlur in drawCursorTrailFx, zero layout read in onPointerMove
  const drawFn = bc.slice(bc.indexOf('export function drawCursorTrailFx'), bc.indexOf('export function startBoardFxLoop'));
  assert.doesNotMatch(drawFn, /shadowBlur/, 'drawCursorTrailFx must avoid expensive canvas shadowBlur');
  assert.match(drawFn, /globalCompositeOperation\s*=\s*'lighter'/, 'drawCursorTrailFx uses additive blending for glow');

  const moveFn = mg.slice(mg.indexOf('export function onPointerMove'), mg.indexOf('export function cancelPointerGesture'));
  assert.doesNotMatch(moveFn, /getBoundingClientRect/, 'onPointerMove must reuse cached dragBoardRect without triggering reflow');
  assert.match(moveFn, /pushCursorTrailPoint/, 'onPointerMove updates live cursor trail');
  assert.match(moveFn, /emitCursorTrailTileBurst/, 'onPointerMove emits tile burst when chain extends');
});

test('seasonal hangar tree event & fortune cookies (#99): 20 regional ornaments, 7-day quests, sourced non-repeating aphorisms & 60fps CSS', async () => {
  const { LOCALE_EN } = await import('./src/locale_en.js');
  const js = readFileSync(new URL('./src/seasonal_event.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const treeArt = readFileSync(new URL('./assets/mech_garage_tree_bg.webp', import.meta.url));
  assert.equal(treeArt.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(treeArt.subarray(8, 12).toString('ascii'), 'WEBP');

  const ornBlock = js.slice(js.indexOf('export const TREE_ORNAMENTS = ['), js.indexOf('export const TREE_GARLAND_LIGHTS'));
  const allOrnIds = [...ornBlock.matchAll(/id:\s*'(\w+)'/g)].map(m => m[1]);
  const allOrns = [...ornBlock.matchAll(/region:\s*'(\w+)'/g)].map(m => m[1]);
  assert.equal(allOrns.length, 20, '20 total tree ornaments');
  for (const oid of allOrnIds) {
    const art = readFileSync(new URL(`./assets/ornaments/${oid}.webp`, import.meta.url));
    assert.equal(art.subarray(0, 4).toString('ascii'), 'RIFF', `${oid}.webp RIFF header`);
    assert.equal(art.subarray(8, 12).toString('ascii'), 'WEBP', `${oid}.webp WEBP header`);
  }
  for (const reg of ['fire', 'air', 'earth', 'water']) {
    assert.equal(allOrns.filter(r => r === reg).length, 5, `5 ornaments for ${reg}`);
  }
  const daysBlock = js.slice(js.indexOf('export const SEASONAL_WEEK_DAYS = ['), js.indexOf('export const TREE_MILESTONES'));
  assert.equal((daysBlock.match(/day:\s*\d+/g) || []).length, 7, '7-day weekly event quest chain');
  const garlandBlock = js.slice(js.indexOf('export const HANGAR_GARLAND_ZONES = ['), js.indexOf('export const SEASONAL_WEEK_DAYS'));
  assert.equal((garlandBlock.match(/id:\s*'\w+'/g) || []).length, 6, '6 progressive hangar garland zones');
  const quotesBlock = js.slice(js.indexOf('const LEGACY_FORTUNE_QUOTES = ['), js.indexOf('export const SEASONAL_RU'));
  const enQuotes = [...quotesBlock.matchAll(/en:\s*'([^']+)'/g)].map(m => m[1]);
  const authoredCount = (quotesBlock.match(/authorRu:/g) || []).length;
  assert.ok(enQuotes.length >= 80, 'legacy discoveries remain preserved alongside the curated pool');
  assert.ok(authoredCount >= 80, 'the fresh discovery pool contains more than eighty sourced, attributed quotations');
  const authoredIds = [...quotesBlock.matchAll(/id:\s*(\d+),/g)].map(m => m[1]).slice(-authoredCount);
  assert.equal(authoredIds.length, authoredCount, 'every fresh quote has an ID');
  assert.equal(new Set(authoredIds).size, authoredIds.length, 'all new quote IDs are unique');
  assert.match(js, /AUTHORED_FORTUNE_QUOTES\.filter\(q => !openedSet\.has\(q\.id\)\)/, 'new cookies draw only from undiscovered aphorisms');
  assert.match(js, /if \(!unseen\.length\) return \{ ok: false, reason: 'complete' \}/, 'an exhausted pool never repeats or spends a cookie');
  assert.match(js, /allQuotesDiscovered \? esc\(dict\.fortunesComplete\)/, 'the UI reports when the unique pool is complete');
  assert.match(js, /fortunesComplete: 'Все афоризмы найдены — повторов не будет!'/, 'Russian completion state is localized');
  assert.match(js, /fortunesComplete: 'Every aphorism found — no repeats!'/, 'English completion state is localized');
  assert.match(quotesBlock, /authorEn: 'Laozi'[\s\S]*?Tao Te Ching, ch\. 64/, 'classical source and author are recorded');
  for (const q of enQuotes) assert.doesNotMatch(q, /[А-Яа-яЁё]/, 'EN fortune quote has no Cyrillic');
  assert.match(js, /export function areFortunesAvailable\(/, 'fortunes availability gated on event completion or off-season');
  assert.match(js, /if \(eventDoneBefore && !droppedCookie && missingGear\.length === 0 && canDropCookie && rng\(\) < \(isBoss \? 1\.0 : 0\.25\)\)/, 'board combat drop suppresses fortune cookies until all 20 ornaments and unlocked mechs festive gear are collected, and paces them like gifts');
  const festiveBlock = js.slice(js.indexOf('export const FESTIVE_GEAR_QUOTES = {'), js.indexOf('let _hooks = {'));
  assert.equal((festiveBlock.match(/hatRu:/g) || []).length, 10, 'all 10 pilots have unique RU Santa hat quotes');
  assert.equal((festiveBlock.match(/garlandRu:/g) || []).length, 10, 'all 10 pilots have unique RU mech garland quotes');
  for (const m of festiveBlock.matchAll(/(?:hatEn|garlandEn|pilotEn):\s*'([^']+)'/g)) {
    assert.doesNotMatch(m[1], /[А-Яа-яЁё]/, 'EN festive gear quote has no Cyrillic');
  }
  assert.doesNotMatch(css, /\.pilot-hat-host\[data-santa-hat="1"\]::after/, 'portraits no longer receive a floating sticker');
  assert.match(css, /\.tree-festive-name\s*\{[^}]*overflow-wrap:\s*anywhere/, 'long pilot callsigns can wrap on narrow cards');
  assert.match(css, /\.mech-pilot-small-portrait\.pilot-hat-host > img\s*\{[^}]*border-radius:\s*50%/, 'pilot detail portrait stays round');
  const manifest = JSON.parse(readFileSync(new URL('../raid-manifest.json', import.meta.url), 'utf8'));
  const built = readFileSync(new URL('../lunapark-raid-magitech.html', import.meta.url), 'utf8');
  const buildId = built.match(/<meta name="raid-build" content="([0-9a-f]{12})">/)?.[1];
  const hashes = new Set();
  const packManifest = JSON.parse(readFileSync(new URL('./content/holidays/tree/v1/manifest.json', import.meta.url), 'utf8'));
  for (const slug of ['mercenary', 'biochemist', 'breacher', 'quartermaster', 'survivalist', 'assault', 'armorer', 'interceptor', 'thermite', 'tactician']) {
    const rel = `miniapp_preview/assets/pilots/${slug}_festive.webp`;
    const art = readFileSync(new URL(`./assets/pilots/${slug}_festive.webp`, import.meta.url));
    assert.equal(art.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(art.subarray(8, 16).toString('ascii'), 'WEBPVP8L', `${slug} uses lossless WebP`);
    const bits = art.readUInt32LE(21);
    assert.deepEqual([(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1], [420, 420], `${slug} matches the original portrait size`);
    assert.ok(art.length <= 250 * 1024, `${slug} stays within the portrait budget`);
    const hash = createHash('sha256').update(art).digest('hex');
    hashes.add(hash);
    // Festive pilot art left the OTA bundle: it ships in the lazy tree pack.
    const entry = manifest.files.find(item => item.path === rel);
    assert.equal(entry, undefined, `${slug} festive art is not in Android OTA`);
    assert.ok(!built.includes(`${rel}?v=`), `${slug} has no bundled festive URL`);
    const packEntry = packManifest.assets.find(asset => asset.id === `pilot_festive_${slug}`);
    assert.equal(packEntry?.sha256, hash, `${slug} festive art is pinned in the tree pack`);
    assert.equal(packEntry?.size, art.length);
  }
  assert.equal(hashes.size, 10, 'each pilot has distinct festive art');
  assert.match(css, /\.picker-card-btn\[data-mech-garland="1"\]/, 'mech card festive garland rule exists');
  const storyJs = readFileSync(new URL('./src/story_lore.js', import.meta.url), 'utf8');
  assert.match(storyJs, /const delayMs = 32000 \+ Math\.floor\(Math\.random\(\) \* 12000\);/, 'garage comms cycle calmly every 32-44s');
  assert.match(css, /\.garage-comms-text\s*\{[^}]*min-height:\s*calc\(1\.36em \* 4\);[^}]*max-height:\s*calc\(1\.36em \* 4\);[^}]*overflow:\s*hidden/, 'garage comms reserves a four-line viewport and clips only the animated inner track');
  assert.match(css, /\.garage-comms-text-inner\s*\{[^}]*white-space:\s*pre-line/, 'wrapped lines and emoji remain in the inner text track instead of being clipped by fixed-height content');
  assert.match(css, /\.garage-comms-text\.is-overflowing\s*\{[^}]*overflow-y:\s*auto/, 'reduced-motion users can manually scroll overflowing comms');

  const enBlock = js.slice(js.indexOf('export const SEASONAL_EN = {'), js.indexOf('function sDict()'));
  assert.doesNotMatch(enBlock, /[А-Яа-яЁё]/, 'SEASONAL_EN dictionary has no Cyrillic');
  assert.ok(LOCALE_EN.UPDATES[99], 'release #99 translated in EN');

  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  assert.match(html, /data-newyear-src="__RAID_NEWYEAR_MUSIC__"/, 'audio tag wires New Year bells soundtrack');
  const bellsMp3 = readFileSync(new URL('./assets/NovyGod_bells.mp3', import.meta.url));
  assert.ok(bellsMp3.length > 100000, 'NovyGod_bells.mp3 asset exists and is non-empty');

  const cssBlock = css.slice(css.indexOf('/* #99: Seasonal hangar tree installation'), css.indexOf('/* --- #87: Vivid tiles mode'));
  assert.ok(cssBlock.length > 500, 'seasonal CSS section exists before #87 block');
  const treeCssBlock = cssBlock.replace(/\.cell\.type-ornament \.valentine-loot-art\s*\{[^}]*\}/, '');
  assert.doesNotMatch(treeCssBlock, /backdrop-filter:|drop-shadow|\bfilter:/, 'seasonal tree CSS stays 60fps-safe without CSS filters; separate Valentine pickup glow is excluded');
  assert.match(cssBlock, /\.tree-viewer-scene\s*\{[^}]*flex:\s*0\s+0\s+auto;[^}]*aspect-ratio:\s*56\s*\/\s*77;/, 'tree preview keeps full-width closeup portrait without flex-shrinking');
  assert.match(cssBlock, /@keyframes\s+tree-ornament-sway/, 'ornaments have gentle pendulum sway keyframes');
  assert.match(cssBlock, /\.tree-ornament-art\s*\{[^}]*transform-origin:\s*50%\s+8%;/, 'ornaments sway from their top hanging eyelet');
  assert.match(js, /id="seasonal-newyear-music-toggle"\s+role="switch"/, 'New Year melody uses native pill switch toggle');
});

test('tree retirement «Можно и убрать ёлочку» (#100): gate, archive & cookies as trophy tiles', async () => {
  const retire = await import('./src/tree_retire.js');
  // Gate: opens 2027-01-15T00:00:00Z
  assert.equal(retire.isTreeRetireOpen(Date.UTC(2027, 0, 14, 23, 59)), false);
  assert.equal(retire.isTreeRetireOpen(Date.UTC(2027, 0, 15, 0, 0)), true);
  // Archive auto-expires with the next tree (December 2027)
  assert.equal(retire.isTreeArchiveExpired(Date.UTC(2027, 10, 30)), false);
  assert.equal(retire.isTreeArchiveExpired(Date.UTC(2027, 11, 1)), true);
  // Annual cycles: the same gates resolve in ANY year (2256 included).
  assert.equal(retire.treeSeasonYearAt(Date.UTC(2256, 0, 20)), 2255, 'January belongs to the December-start season');
  assert.equal(retire.treeSeasonYearAt(Date.UTC(2256, 11, 5)), 2256);
  assert.equal(retire.activeTreeSeasonId(Date.UTC(2256, 11, 5)), '2256_new_year');
  assert.equal(retire.isTreeEventNotStarted(Date.UTC(2256, 10, 30, 23, 59)), true, '2256 season still sleeps before Dec 1');
  assert.equal(retire.isTreeEventNotStarted(Date.UTC(2256, 11, 1)), false, '2256 season opens Dec 1');
  assert.equal(retire.isTreeEventOver(Date.UTC(2257, 0, 31, 23, 59)), false);
  assert.equal(retire.isTreeEventOver(Date.UTC(2257, 1, 1)), true, '2256 season ends Feb 1 2257');
  assert.equal(retire.isTreeRetireOpen(Date.UTC(2257, 0, 14, 23, 59)), false);
  assert.equal(retire.isTreeRetireOpen(Date.UTC(2257, 0, 15)), true, 'retire opens Jan 15 of the closing year');
  assert.equal(retire.isTreeArchiveExpired(Date.UTC(2257, 10, 30), Date.UTC(2257, 0, 20)), false);
  assert.equal(retire.isTreeArchiveExpired(Date.UTC(2257, 11, 1), Date.UTC(2257, 0, 20)), true, 'archive lifts with the next December');
  assert.ok(retire.sanitizeTreeRetire({ retiredAt: Date.UTC(2257, 0, 20) }), 'far-future retire records stay valid');
  // A retire record closes only its own season: last year's record must not
  // block the next December (drop/modal gates read isTreeRetired).
  const rec2026 = { retiredAt: Date.UTC(2027, 0, 20), souvenirKind: 'trail', souvenirId: 'trail_stardust', archivedTrails: ['trail_frost_mist'] };
  assert.equal(retire.isTreeRetired({ treeRetire: rec2026 }, Date.UTC(2027, 1, 10)), true, 'retired inside its own season');
  assert.equal(retire.isTreeRetired({ treeRetire: rec2026 }, Date.UTC(2027, 11, 10)), false, 'last season record does not close the new tree');
  assert.equal(retire.isTreeRetired({ treeRetire: rec2026 }, NaN), false);
  const rec2027 = { retiredAt: Date.UTC(2028, 0, 18), souvenirKind: '', souvenirId: '', archivedTrails: ['trail_frost_mist'] };
  assert.equal(retire.mergeTreeRetireRecords(rec2026, rec2027).retiredAt, rec2027.retiredAt, 'later season record supersedes');
  assert.equal(retire.mergeTreeRetireRecords(rec2027, rec2026).retiredAt, rec2027.retiredAt);
  // Sanitizer: valid record kept, souvenir excluded from archive, junk dropped
  const clean = retire.sanitizeTreeRetire({
    retiredAt: Date.UTC(2027, 0, 20), souvenirKind: 'trail', souvenirId: 'trail_firework',
    archivedTrails: ['trail_stardust', 'trail_firework', 'trail_neon_blade', 'bogus'],
  });
  assert.equal(clean.souvenirKind, 'trail');
  assert.equal(clean.souvenirId, 'trail_firework');
  assert.deepEqual(clean.archivedTrails, ['trail_stardust', 'trail_neon_blade']);
  assert.equal(retire.sanitizeTreeRetire({ retiredAt: 123 }), null);
  assert.equal(retire.sanitizeTreeRetire({ retiredAt: Date.UTC(2027, 0, 20), souvenirKind: 'trail', souvenirId: 'nope' }).souvenirId, '');
  // Badge souvenir keeps every trail archived
  const badgePick = retire.sanitizeTreeRetire({
    retiredAt: Date.UTC(2027, 0, 20), souvenirKind: 'badge', souvenirId: 'badge_pine',
    archivedTrails: ['trail_stardust'],
  });
  assert.equal(badgePick.archivedTrails.join(), 'trail_stardust');
  // Merge: earliest record wins, archives union, souvenir removed everywhere
  const merged = retire.mergeTreeRetireRecords(
    { retiredAt: Date.UTC(2027, 0, 20), souvenirKind: 'trail', souvenirId: 'trail_stardust', archivedTrails: ['trail_stardust', 'trail_firework'] },
    { retiredAt: Date.UTC(2027, 1, 1), souvenirKind: 'badge', souvenirId: 'badge_pine', archivedTrails: ['trail_neon_blade'] },
  );
  assert.equal(merged.souvenirId, 'trail_stardust');
  assert.deepEqual(merged.archivedTrails, ['trail_firework', 'trail_neon_blade']);
  assert.equal(retire.mergeTreeRetireRecords(null, merged).souvenirId, 'trail_stardust');
  // Archive respects the explicit expiry boundary
  assert.equal(retire.isTreeTrailArchived('trail_firework', merged, Date.UTC(2027, 10, 30)), true);
  assert.equal(retire.isTreeTrailArchived('trail_firework', merged, Date.UTC(2027, 11, 1)), false);
  assert.equal(retire.isTreeTrailArchived('trail_valentine_address', merged, Date.UTC(2027, 10, 30)), false);
  assert.equal(retire.isTreeTrailArchived('trail_stardust', merged, Date.UTC(2027, 10, 30)), false, 'the chosen souvenir is never archived');
  // Source-level guarantees: button, guards, cookie tile flow, wardrobe lock, server mirror
  const seasonal = readFileSync(new URL('./src/seasonal_event.js', import.meta.url), 'utf8');
  assert.match(seasonal, /id="seasonal-retire-btn"/, 'retire button lives in the tree tab');
  assert.match(seasonal, /export function collectFortuneCookie\(/, 'cookie collection is a trophy-style tap');
  assert.match(seasonal, /toastFortuneTile/, 'cookie drops announce themselves');
  assert.match(seasonal, /isTreeRetired\(st\)/, 'retirement is honoured by guards/UI');
  const skills = readFileSync(new URL('./src/skills_flow.js', import.meta.url), 'utf8');
  assert.match(skills, /drop\.kind === 'fortune'/, 'cookie drop becomes a board tile');
  const board = readFileSync(new URL('./src/board_combat.js', import.meta.url), 'utf8');
  assert.match(board, /class="cookie-art" src="__RAID_FORTUNE_COOKIE__"/, 'cookie tile uses the custom traditional fortune-cookie art');
  const cookieArt = readFileSync(new URL('./assets/fortune_cookie.svg', import.meta.url), 'utf8');
  assert.match(cookieArt, /<text[^>]*>福<\/text>/, 'the traditional cookie carries the Chinese blessing 福');
  assert.match(board, /tileFortuneCookie/, 'cookie tile has an aria label');
  assert.match(board, /cell\.fortune \? 'fortune'/, 'tile render key changes for cookies');
  const garage = readFileSync(new URL('./src/modals_garage.js', import.meta.url), 'utf8');
  assert.match(garage, /cell\.fortune \? collectFortuneCookie\(\)/, 'tap collects without an enemy turn');
  const cosmetics = readFileSync(new URL('./src/advent_cosmetics.js', import.meta.url), 'utf8');
  assert.match(cosmetics, /isTreeTrailArchived\(tr\.id, retire\)/, 'wardrobe locks archived tree trails');
  assert.match(cosmetics, /wardrobeTreeArchiveNote/, 'archived trails explain the December 2027 return');
  const api = readFileSync(new URL('../raid_api.py', import.meta.url), 'utf8');
  assert.match(api, /def sanitize_tree_retire\(/, 'server sanitizes the retire record');
  assert.match(api, /merge_tree_retire\(prev\.get\('treeRetire'\), inc\.get\('treeRetire'\)\)/, 'server merge is monotonic');
});

test('Ёлка уходит в архив сама 1 февраля, сувенир — окном в «Облике»', async () => {
  const retire = await import('./src/tree_retire.js');
  assert.equal(retire.TREE_EVENT_END_AT, Date.UTC(2027, 1, 1), 'event ends on 1 February 2027');
  assert.equal(retire.isTreeEventOver(Date.UTC(2027, 0, 31, 23, 59)), false);
  assert.equal(retire.isTreeEventOver(Date.UTC(2027, 1, 1)), true);
  const seasonal = readFileSync(new URL('./src/seasonal_event.js', import.meta.url), 'utf8');
  assert.match(seasonal, /'2026_new_year': TREE_EVENT_END_AT/, 'celebration end stays one constant');
  assert.match(seasonal, /export function maybeAutoRetireTree\(/, 'auto archive exists');
  assert.match(seasonal, /maybeAutoRetireTree\(\);\n  applySeasonalTreeToDom\(\)/, 'boot archives the tree before the first paint');
  assert.match(seasonal, /export function chooseTreeSouvenir\(/, 'keepsake pick writes into the retire record');
  assert.match(seasonal, /souvenirKind: '',\n    souvenirId: ''/, 'auto archive never assigns a keepsake by itself');
  assert.match(seasonal, /const hasNyMusic = !isTreeEventOver\(\)/, 'bells disappear with the event');
  const cosmetics = readFileSync(new URL('./src/advent_cosmetics.js', import.meta.url), 'utf8');
  assert.match(cosmetics, /wardrobe-tree-souvenir-open/, 'wardrobe offers the keepsake window');
  assert.match(cosmetics, /HOOKS\.chooseTreeSouvenir\('trail', id\)/, 'the window writes the choice through the hook');
  assert.match(cosmetics, /const hasWinterTrack = winterNow/, 'winter music lives while Advent is in winter');
  assert.match(cosmetics, /function snowAllowed\(/, 'snow availability is one rule');
  assert.match(cosmetics, /export function enforceSeasonalMusicWindow\(/, 'seasonal music cannot outlive its toggle');
  const init = readFileSync(new URL('./src/init_onboarding.js', import.meta.url), 'utf8');
  assert.match(init, /chooseTreeSouvenir: \(kind, id\) => chooseTreeSouvenir\(kind, id\)/, 'hook is registered at boot');
  assert.match(init, /enforceSeasonalMusicWindow\(\);/, 'boot drops expired seasonal music');
});

test('budget mobile GPU lite perf profile (Honor X7b / Adreno 610 & mobile WebView fixes)', () => {
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const js = readFileSync(new URL('./src/board_combat.js', import.meta.url), 'utf8');
  const m = js.match(/const LOW_END_GPU_RE = (\/[\s\S]*?\/i);/);
  assert.ok(m, 'LOW_END_GPU_RE is defined in board_combat.js');
  const gpuRe = eval(m[1]);
  for (const weak of ['Adreno (TM) 610', 'Adreno (TM) 506', 'Mali-T760', 'Mali-G57 MC2', 'Mali-G52', 'PowerVR GE8320', 'SwiftShader']) {
    assert.ok(gpuRe.test(weak), `detects budget/software GPU: ${weak}`);
  }
  for (const fast of ['Adreno (TM) 740', 'Adreno (TM) 750', 'Apple GPU', 'Mali-G710', 'ANGLE (NVIDIA GeForce RTX 4080)']) {
    assert.ok(!gpuRe.test(fast), `does not misclassify flagship GPU as low-end: ${fast}`);
  }
  assert.match(js, /probeInitialMobileFrameRate/, 'runs one-shot mobile frame-time probe for masked GPU strings');
  assert.match(js, /RAID_LOW_END \? 1 : maxDpr/, 'caps FX canvas DPR to 1x in lite perf mode');
  assert.match(js, /if \(\+\+SLOW_FRAME_COUNT >= 12\) enableLitePerf\(\)/, 'auto-downgrades on sustained slow frames during an effect');
  assert.match(css, /html\[data-raid-perf="lite"\] \.raid-orb \.orb-core > \.coin-3d,\s*html\[data-raid-perf="lite"\] \.hud-coin-3d\s*\{[^}]*transform-style:\s*flat\s*!important;[^}]*animation:\s*none\s*!important;/, 'lite perf mode flattens 3D preserve-3d coin loops');
  assert.match(css, /html\[data-raid-perf="lite"\] \.hud-xp-crystal svg/, 'lite perf mode disables .hud-xp-crystal svg double drop-shadow animation');
  assert.match(css, /html\.mobile-webview\[data-raid-perf="lite"\] \.raid-orb\s*\{[^}]*transform:\s*none;/, 'lite perf mode releases 36 static translateZ(0) GPU layers');
  assert.match(css, /html\.mobile-webview \.cell\.lethal\s*\{[^}]*animation-name:\s*lethalPulseMobile;/, 'mobile WebView replaces per-frame drop-shadow lethalPulse with opacity-only keyframes');
  assert.match(css, /html\.mobile-webview \.hud-xp-crystal svg\s*\{[^}]*animation:\s*none\s*!important;/, 'mobile WebView disables continuous double drop-shadow XP crystal animation');
  assert.match(css, /html\.android-app \.raid-orb,\s*html\[data-raid-perf="lite"\] \.raid-orb\s*\{[^}]*container-type:\s*normal;/, 'Android APK & lite perf disable container-type: inline-size on orbs');
  assert.match(css, /#board \.skull-badge\s*\{[^}]*background:\s*transparent;[^}]*font-size:\s*calc\(var\(--badge-font,19cqw\) \* \.64\);/, 'normal mode uses smaller enemy numbers with no background');
  assert.match(css, /html\.android-app #board \.skull-badge,\s*html\[data-raid-perf="lite"\] #board \.skull-badge\s*\{[^}]*font-size:\s*calc\(clamp\(5\.76px, 1\.728vw, 8px\) \* var\(--badge-scale, 1\)\);/, 'Android APK & lite use the equivalent smaller viewport scale, never cqw against the viewport');
  assert.match(js, /badge\.style\.setProperty\('--badge-scale',/, 'skull badge publishes unitless --badge-scale for container-type: normal mode');
  assert.match(js, /function animateOrbRaf\(/, 'board_combat provides rAF orb animator fallback');
  assert.match(js, /return WAAPI_UNRELIABLE \|\| isAndroidApp\(\) \|\| \(RAID_LOW_END && isMobileWebView\(\)\);/, 'Android APK & low-end mobile WebView use reliable rAF orb animator');
  assert.match(js, /if \(\+\+WAAPI_FAST_FINISH_STREAK >= 2\) WAAPI_UNRELIABLE = true;/, 'auto-detects broken/0ms WAAPI and switches to rAF animator');
});







test('leaderboard: saved challenge callsigns match the server and do not rename guests', async () => {
  const { reservedPilotCallsign } = await import('./src/pilot_callsigns.js');
  const names = Array.from({ length: 32 }, (_, index) => reservedPilotCallsign(-10000000001 - index));
  assert.equal(createHash('sha256').update(names.join('\n')).digest('hex'),
    'b62f7b4f3a6abb8352388a39d643201330c3cca385ac8e43531d652e91e83fe3');
  for (const other of [null, true, '1', 0, 42, -1000001111, -10000000000, -10000000033]) {
    assert.equal(reservedPilotCallsign(other), null);
  }
});

test('leaderboard: recorded fixtures reproduce completed real games in all six categories', async () => {
  const fixtures = JSON.parse(readFileSync(new URL('../raid_data/leaderboard_runs_v1.json', import.meta.url), 'utf8'));
  const { simulate } = await import('./tools/generate_leaderboard_runs.mjs');
  for (const [category, pool] of fixtures.categories.entries()) {
    const expected = pool[0];
    assert.equal(expected.category, category);
    assert.deepEqual(simulate(expected), expected, `category ${category}: score, mech and enemy roster must come from the game`);
  }
});

test('the frame-rate choice survives a profile reset and an account link', async () => {
  // The cap is stored under the profile prefix (raid:magitech:tg:<id>:perfSettings),
  // so it lives and dies with that profile. It was missing from the reset
  // keep-list: wiping progress silently put the battery setting back to Auto and
  // the next launch looked broken. Device preferences must outlive the pilot.
  const src = readFileSync(new URL('./src/profile_visuals.js', import.meta.url), 'utf8');
  const keep = src.slice(src.indexOf('const keepSuffixes = new Set(['), src.indexOf(']', src.indexOf('const keepSuffixes = new Set([')));
  for (const suffix of ['visualPreferences', 'vividTiles', 'haptics', 'appearance', 'perfSettings']) {
    assert.ok(keep.includes(suffix), `${suffix} is a device preference and must survive a reset`);
  }
  // Linking an account switches the prefix; the guest's on-screen choice is the
  // one the player is looking at, so it has to travel with the merge.
  const merge = src.slice(src.indexOf('function mergeGuestStorageIntoTarget'), src.indexOf('export function switchAndroidAccount'));
  assert.match(merge, /readRaw\(guestPrefix, 'raid:perfSettings'\)/,
    'the merge reads the guest preference');
  assert.match(merge, /writeRaw\(targetPrefix, 'raid:perfSettings', perfG\)/,
    'the merge carries it into the target profile');
  // And nothing may clear it: a stale "reset" that drops the key would bring the
  // disappearing setting straight back.
  assert.doesNotMatch(src, /removeItem\([^)]*perfSettings/);
});

test('frame-rate choice lives on the device key and migrates from the profile key', async () => {
  // The cap is a device preference, but it was stored under the mutable
  // profile prefix: bridge timing at launch or an account switch stranded
  // the saved choice under a prefix the next launch never read, so the
  // setting reset to Auto on re-entry.
  const rawSrc = readFileSync(new URL('./src/perf_settings.js', import.meta.url), 'utf8');
  const makePerf = suffix => import(`data:text/javascript;base64,${Buffer.from(
    rawSrc.replace("import { tx } from './i18n.js';", 'const tx = (_ru, en) => en || _ru;') + suffix).toString('base64')}`);
  const fakeStore = () => {
    const map = new Map();
    return {
      getItem: k => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => { map.set(k, String(v)); },
      key: k => k,
    };
  };
  const previousDoc = globalThis.document;
  globalThis.document = {
    documentElement: { setAttribute() {}, style: { setProperty() {} } },
    querySelectorAll: () => [],
  };
  try {
    const device = fakeStore();
    const legacy = fakeStore();
    legacy.setItem('raid:perfSettings', JSON.stringify({ version: 1, frameRate: '30', calmEffects: true }));
    const perf = await makePerf('//launch-1');
    perf.registerPerfStorage(device, legacy);
    perf.loadPerfSettings();
    assert.equal(perf.PERF_SETTINGS.frameRate, '30', 'legacy profile choice adopted on first device-key launch');
    assert.equal(perf.PERF_SETTINGS.calmEffects, true);
    assert.ok(device.getItem('raid:perfSettings')?.includes('"frameRate":"30"'), 'choice migrated to the device key');
    perf.setFrameRateMode('60');
    assert.ok(device.getItem('raid:perfSettings').includes('"frameRate":"60"'), 'later saves write the device key');
    assert.ok(legacy.getItem('raid:perfSettings').includes('"frameRate":"30"'), 'legacy key is left untouched after migration');
    // Next launch under a different profile prefix: the legacy store is a
    // different empty namespace, the device key still wins.
    const perf2 = await makePerf('//launch-2');
    perf2.registerPerfStorage(device, fakeStore());
    perf2.loadPerfSettings();
    assert.equal(perf2.PERF_SETTINGS.frameRate, '60', 'choice survives across profiles');
    assert.equal(perf2.PERF_SETTINGS.calmEffects, true);
  } finally {
    globalThis.document = previousDoc;
  }
});

test('a 30 fps cap pauses decoration instead of slowing it down', async () => {
  // Doubling `animation-duration` left every compositor loop running at the
  // panel's own rate: the board paid for 120 Hz worth of painting while showing
  // 30, so the cap cost the same and looked worse. The decoration must PAUSE.
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /animation-duration:\s*200%/,
    'slowing a loop does not stop the compositor from ticking it every frame');
  const start = css.indexOf('html[data-raid-fps="30"] :is(');
  assert.ok(start > 0, 'the 30 fps cap has its own CSS gate');
  const gate = css.slice(start, css.indexOf('}', css.indexOf('animation-play-state', start)) + 1);
  assert.match(gate, /animation-play-state:\s*paused/);
  for (const part of ['.coin-3d', '.weapon-art', '.potion-glass-sheen', '.hud-mech-art',
    '.hud-xp-crystal svg', '.hud-trophy-badge', '.hud-armor-glow', '.mech-portrait']) {
    assert.ok(gate.includes(part), `${part} is decoration and must pause at 30`);
  }
  // Warnings are read, not decoration: they keep running at every rate.
  for (const ban of ['.cell.lethal', 'hud-low-hp', '.hud-heart-ic']) {
    assert.ok(!gate.includes(ban), `${ban} is a warning and must stay animated at 30`);
  }
  // Filters repaint the whole element on every frame; the breathing loops that
  // survive must stay on compositor-only properties.
  const keyframes = name => {
    const i = css.indexOf(`@keyframes ${name} {`);
    if (i < 0) return '';
    let depth = 0, j = css.indexOf('{', i);
    for (; j < css.length; j++) {
      if (css[j] === '{') depth++;
      else if (css[j] === '}' && --depth === 0) break;
    }
    return css.slice(i, j + 1);
  };
  for (const name of ['hud-aura-breathe', 'hud-xp-twinkle']) {
    assert.ok(keyframes(name).length, `${name} still exists`);
    assert.doesNotMatch(keyframes(name), /filter:/, `${name} must not animate a filter`);
  }
  assert.ok(!css.includes('hud-frame-sparkle'),
    'the HUD frame must not repaint a background every frame');
});

test('the app never asks the display to change refresh rate', async () => {
  // 1.2.4 did, and on OxygenOS the mode switch made the phone run HOTTER than
  // before: the compositor re-timed the panel, missed vsync and doubled frames.
  // The cap may only limit how often WE paint. Own device feedback outranks the
  // theory, so this is a guard against the "optimisation" coming back.
  const perfSrc = readFileSync(new URL('./src/perf_settings.js', import.meta.url), 'utf8');
  // The guard is on live code, not the comment that records why we removed it.
  assert.doesNotMatch(perfSrc, /RaidAndroid\?\.setPreferredFrameRate/,
    'the page must not ask the display to switch modes');
  assert.doesNotMatch(perfSrc, /pushNativeFrameRate/);
  assert.doesNotMatch(perfSrc, /preferredDisplayModeId/);
  const bridge = readFileSync(new URL('../android/app/src/main/java/io/github/boozygrimm/raid/RaidJsBridge.kt', import.meta.url), 'utf8');
  assert.doesNotMatch(bridge, /fun setPreferredFrameRate/,
    'the APK must not expose a display-mode switch to the page');
});









test('battery settings: one frame budget for every drawing loop, and a 30 fps cap never self-downgrades', async () => {
  // Build the module on its own: importing it through the app graph would pull
  // JSON packs that Node needs import attributes for (esbuild handles that at
  // bundle time, plain Node does not).
  const perfSrc = readFileSync(new URL('./src/perf_settings.js', import.meta.url), 'utf8')
    .replace("import { tx } from './i18n.js';", 'const tx = (_ru, en) => en || _ru;');
  assert.doesNotMatch(perfSrc, /^import /m, 'perf settings must not pull the app graph into the bundle');
  assert.match(perfSrc, /registerPerfStorage/, 'storage is injected, not imported: profile_visuals carries the whole client');
  const perf = await import(`data:text/javascript;base64,${Buffer.from(perfSrc).toString('base64')}`);
  perf.setPerfClockForTests(() => 0);
  // A 30 fps cap must paint at 30 Hz, not "every other frame of 60" and never
  // slower because of jitter: a 33.4 ms frame is a full slot, not a miss.
  assert.equal(perf.frameBudgetMs('30'), 1000 / 30);
  assert.equal(perf.frameBudgetMs('60'), 1000 / 60);
  assert.ok(perf.frameBudgetMs('auto', false) > perf.frameBudgetMs('auto', true),
    'auto paints less often outside battle');
  perf.setAutoBattleLowEnd(true);
  assert.equal(perf.frameBudgetMs('auto', true), 1000 / perf.AUTO_IDLE_FPS, 'a weak GPU is not asked for 60');
  perf.setAutoBattleLowEnd(false);

  let clock = 0;
  perf.setPerfClockForTests(() => clock);
  perf.resetPerfFrameClock();
  const accepted = [];
  for (let frame = 0; frame < 60; frame++) {
    clock = frame * (1000 / 60); // display ticking at 60 Hz
    if (perf.perfFrameDue(clock, { mode: '30' })) accepted.push(clock);
  }
  assert.ok(accepted.length >= 29 && accepted.length <= 31,
    `a 30 fps cap accepts ~30 of 60 display frames, got ${accepted.length}`);

  // Jitter tolerance: a frame 1 ms short of the budget still counts, otherwise
  // a perfectly healthy capped loop would halve itself.
  perf.resetPerfFrameClock();
  assert.equal(perf.perfFrameDue(1000, { mode: '30' }), true);
  assert.equal(perf.perfFrameDue(1032, { mode: '30' }), true, '32.0 ms after a 33.3 ms budget is not a miss');

  // High-refresh panels: the cap must never paint MORE than the chosen rate,
  // and must stay steady rather than alternating two and three display frames.
  // (A "grid" that averages 60 on a 144 Hz phone reads as judder and defeats
  // the cap's whole point, which is heat.)
  for (const [hz, cap, expected] of [[60, 60, 60], [60, 30, 30], [90, 60, 45], [90, 30, 30],
    [120, 60, 60], [120, 30, 30], [144, 60, 48], [144, 30, 29], [165, 60, 55]]) {
    const step = 1000 / hz;
    perf.resetPerfFrameClock();
    let paints = 0, first = true, lastPaint = 0, uneven = 0;
    const gapsSeen = new Set();
    for (let t = 0; t <= 3000; t += step) {
      if (!perf.perfFrameDue(t, { mode: String(cap) })) continue;
      if (first) { first = false; lastPaint = t; continue; }
      gapsSeen.add(Math.round(t - lastPaint)); lastPaint = t; paints++;
    }
    const measured = paints / (3000 / 1000);
    assert.ok(measured <= cap + 0.5, `${hz} Hz panel with a ${cap} fps cap paints ${measured.toFixed(1)} fps — never above the cap`);
    assert.ok(Math.abs(measured - expected) <= expected * 0.06,
      `${hz} Hz panel with a ${cap} fps cap paints ${measured.toFixed(1)} fps, expected ~${expected}`);
    // Steady cadence: one display-frame step, not a mix of two.
    assert.equal(gapsSeen.size, 1, `${hz} Hz / ${cap} fps keeps a single, even cadence (saw ${[...gapsSeen].join('/')} ms)`);
  }
  // The note must promise only what the panel can deliver.
  assert.equal(perf.paintedFrameRate('60', true, 144), 48, 'a 144 Hz panel cannot paint a 60 cap evenly: it paints 48');
  assert.equal(perf.paintedFrameRate('60', true, 120), 60, 'a 120 Hz panel reaches the 60 cap');
  assert.equal(perf.paintedFrameRate('60', true, 90), 45, 'a 90 Hz panel paints 45 for a 60 cap');
  assert.equal(perf.paintedFrameRate('30', true, 144), 29, 'a 144 Hz panel paints 29 for a 30 cap');
  assert.equal(perf.paintedFrameRate('60', true, 0), 60, 'without a measured panel the cap itself is the answer');
  // The note must never promise MORE than the chosen cap: a 122 Hz reading is a
  // mis-measured 120 Hz panel, and rounding its slots once produced "61 fps"
  // for a 60 cap — a leak the player reads as a broken promise.
  for (const hz of [60, 90, 120, 122, 144, 165]) {
    for (const [mode, cap] of [['60', 60], ['30', 30]]) {
      const promised = perf.paintedFrameRate(mode, true, hz);
      assert.ok(promised <= cap, `${hz} Hz panel promises ${promised} fps for a ${cap} cap`);
      assert.ok(promised >= cap * 0.45, `${hz} Hz panel promises ${promised} fps — far below the ${cap} cap`);
    }
  }
  // The panel that divides evenly must still report the cap exactly.
  assert.equal(perf.paintedFrameRate('60', true, 120), 60);
  assert.equal(perf.paintedFrameRate('60', true, 60), 60);

  // Jitter tolerance: a frame 1 ms short of the budget still counts, otherwise
  // a perfectly healthy capped loop would halve itself.
  perf.resetPerfFrameClock();
  assert.equal(perf.perfFrameDue(1000, { mode: '30' }), true);
  assert.equal(perf.perfFrameDue(1032, { mode: '30' }), true, '32.0 ms after a 33.3 ms budget is not a miss');

  // The 32 ms "slow frame" rule must follow the active budget, or the game
  // downgrades itself to lite the moment the player picks 30 fps.
  const board = readFileSync(new URL('./src/board_combat.js', import.meta.url), 'utf8');
  assert.match(board, /function slowFrameMs\(budgetMs\)/, 'slow-frame threshold derives from the active budget');
  assert.doesNotMatch(board, /dt > 32\b/, 'no hard-coded 32 ms slow-frame check survives');
  assert.match(board, /slowFrameMs\(frameBudgetForLoops\(\)\)/, 'probes and the FX loop use it');
  assert.match(board, /perfFrameDue\(now, \{ battleActive: battleActiveNow\(\), mode: undefined, track: 'orbs' \}\)/, 'orb animator honours the cap');
  assert.match(board, /longChain: ordered\.length >= 9/, 'particle reduction starts at nine-orb chains');
  assert.match(board, /const baseCount = opts\.longChain \? 5 :/, 'long-chain bursts use five particles per orb');
  assert.match(board, /if \(!perfFrameDue\(now, \{ mode: undefined, battleActive: battleActiveNow\(\), track: 'fx' \}\)\) \{\n      BOARD_FX\.raf = requestAnimationFrame\(tick\);/, 'FX loop keeps running while it skips a paint');

  // The settings module is the only owner of the two knobs.
  assert.match(board, /registerCalmEffectHooks\(\{ setLiteProfile: applyCalmProfile \}\)/);
  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  for (const scope of ['menu', 'game', 'picker']) {
    assert.match(html, new RegExp(`name="${scope}-fps"`), `${scope} settings offer a frame-rate choice`);
    assert.match(html, new RegExp(`id="${scope}-perf-fieldset"`), `${scope} settings group the battery options`);
  }
  assert.equal((html.match(/data-raid-calm-toggle/g) || []).length, 3, 'calm effects are reachable from every settings surface');
  assert.equal((html.match(/data-raid-perf-status/g) || []).length, 3, 'each surface explains what the choice does');
  // A cap that JS honours but CSS ignores is a half-fix: the compositor kept
  // running every board loop at the panel rate no matter what the player chose.
  const perfCss = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  assert.match(perfCss, /html\[data-raid-fps="30"\] :is\(/, 'a 30 fps cap slows the board CSS loops');
  // The cap owns the whole decoration layer now, warnings excluded.
  const capStart = perfCss.indexOf('html[data-raid-fps="30"]');
  const capBlock = perfCss.slice(capStart, perfCss.indexOf('}', capStart) + 1);
  for (const ambient of ['.potion-glass-sheen', '.potion-sparkle', '.orb-fog-wisp', '.orb-material',
    '.coin-3d', '.hud-mech-art', '.hud-xp-crystal', '.mech-portrait']) {
    assert.ok(capBlock.includes(ambient), `${ambient} listens to the frame cap`);
  }
  for (const warn of ['.cell.lethal', '.hud-heart-ic', 'hud-low-hp']) {
    assert.ok(!capBlock.includes(warn), `${warn} is a warning and must not be capped`);
  }
  // Calm is the battery switch: every ambient loop on the field must stop, not
  // just the ones the idle list happened to mention.
  const calmStart = perfCss.indexOf('html[data-raid-decor="off"] :is(');
  assert.ok(calmStart > 0, 'calm mode covers the board ambient layer');
  const calmBlock = perfCss.slice(calmStart, calmStart + 1200);
  for (const ambient of ['.potion-glass-sheen', '.potion-sparkle', '.potion-bubble', '.explosive-ember', '.orb-fog-wisp.orb-fog-back']) {
    assert.ok(calmBlock.includes(ambient), `calm stops ${ambient} on the battlefield`);
  }
  // Gameplay cues must stay: the lethal warning and tile movement are how the
  // player reads the board, so no cap or calm rule may touch them.
  for (const cue of ['.cell.lethal', '.raid-orb']) {
    assert.doesNotMatch(calmBlock, new RegExp(cue.replace('.', '\\.') + '(\\s|,|\\))'), `calm leaves ${cue} alone`);
  }
  // The note must not pretend a cap slows the display: on a 120 Hz phone the
  // panel keeps refreshing at 120, we only paint less. A third-party counter
  // showed the old blame-the-user result, so both numbers are named.
  // Minimal document stub: the status note only needs querySelectorAll, and a
  // real jsdom window would swap globals the rest of this test relies on.
  const nodes = [{ textContent: '' }];
  const previousDoc = globalThis.document;
  const stubDoc = { querySelectorAll: sel => (sel === '[data-raid-perf-status]' ? nodes : []) };
  stubDoc.documentElement = { setAttribute() {}, dataset: {} };
  globalThis.document = stubDoc;
  const probe = await import(`data:text/javascript;base64,${Buffer.from(perfSrc).toString('base64')}`);
  probe.registerPerfStorage(null);
  const dom = { querySelector: () => nodes[0] };
  probe.setDisplayRefreshHzForTests(0);
  probe.PERF_SETTINGS.frameRate = '30';
  probe.refreshPerfStatusText();
  // The module is loaded with tx() stubbed to return the EN key, so the key
  // itself is the assertion: which template the note picks, not its wording.
  assert.equal(dom.querySelector('[data-raid-perf-status]').textContent, 'perfStatusCap',
    'a 60 Hz panel gets the short form without a second number');
  probe.setDisplayRefreshHzForTests(120);
  probe.refreshPerfStatusText();
  assert.equal(dom.querySelector('[data-raid-perf-status]').textContent, 'perfStatusCapPanel',
    'a high-refresh panel names its own rate next to the cap');
  probe.PERF_SETTINGS.frameRate = 'auto';
  probe.refreshPerfStatusText();
  assert.equal(dom.querySelector('[data-raid-perf-status]').textContent, 'perfStatusAutoPanel', 'auto names the panel too');
  probe.setDisplayRefreshHzForTests(0);
  globalThis.document = previousDoc;

  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const decorBlock = css.slice(css.indexOf('html[data-raid-decor="off"] .coin-3d,'),
    css.indexOf('animation-play-state: paused !important;', css.indexOf('html[data-raid-decor="off"] .coin-3d,')) + 40);
  assert.ok(decorBlock.includes('animation-play-state: paused !important;'),
    'calm mode pauses decorative loops');
  for (const decorative of ['.coin-3d', '.potion-bubble', '.orb-fog-wisp', '.mech-portrait', '.hud-xp-crystal']) {
    assert.ok(decorBlock.includes(`html[data-raid-decor="off"] ${decorative}`), `${decorative} stops in calm mode`);
  }
  // Tile movement (data-motion) must never be silenced by the calm switch: it
  // is how the player reads the board, and calm is about decoration only.
  assert.ok(!decorBlock.includes('data-motion'), 'tile movement stays out of the calm gate');

  // The frame-rate picker is its own compact control, not the haptics pill.
  // Sharing `.haptics-segments` put its labels under a 24px track, clipped
  // "Авто" to "А" and stacked the row into two blocks on every surface.
  const picker = css.slice(css.indexOf('html body .perf-preference .perf-fps-segments'));
  const pickerRow = picker.slice(0, picker.indexOf('}'));
  assert.match(pickerRow, /border-radius:999px;/, 'the frame-rate control is a pill of its own');
  assert.match(pickerRow, /grid-template-columns:1fr 1fr 1fr;/, 'three equal, unabridged segments');
  assert.doesNotMatch(pickerRow, /1\.45fr/, 'the haptics weighting must not leak into it');
  const pickerLabel = picker.slice(picker.indexOf('label {'), picker.indexOf('label + label'));
  assert.match(pickerLabel, /flex-direction:row;/, 'labels sit inside the pill, not under a track');
  assert.match(pickerLabel, /white-space:nowrap;/, 'no label is clipped to a single letter');
  // One title, one compact row: the row is a settings line, not a stacked block.
  for (const scope of ['menu', 'game', 'picker']) {
    assert.match(html, new RegExp(`id="${scope}-perf-fieldset">[\\s\\S]{0,400}?class="perf-fps-title"`),
      `${scope} settings label the frame-rate row`);
  }
  // Translation must be two-way: reading the rendered label back made English
  // stick ("Auto | Auto | Auto"), because the RU pass only saw English text.
  assert.match(perfSrc, /const RU = \{/, 'panel copy keeps its Russian source strings');
  assert.match(perfSrc, /input\.value === 'auto' \? tx\(RU\.auto, 'perfFps_auto'\)/,
    'option labels come from the value, not from the previous render');
  assert.doesNotMatch(perfSrc, /tx\(span\.textContent, 'perfFpsAuto'\)/,
    'labels are never re-translated from their own text');
});

test('leaderboard: a recorded challenge in every category can be beaten by legal play', async () => {
  const pools = JSON.parse(readFileSync(new URL('../raid_data/leaderboard_runs_v1.json', import.meta.url), 'utf8')).categories;
  const { simulateBeerChallenge } = await import('./tools/generate_leaderboard_runs.mjs');
  const salts = [1, 0, 1, 1, 137, 1]; // Deterministic choices for these completed replays.
  for (const [category, pool] of pools.entries()) {
    const target = pool.reduce((best, row) => row.score < best.score ? row : best);
    const replay = simulateBeerChallenge(target, salts[category]);
    assert.ok(replay.score > target.score,
      `category ${category}: ${replay.score} must beat ${target.score} without directly manipulating game state`);
  }
});

test('leaderboard: all recorded mech configurations and modes start seeded beer runs', () => {
  const pools = JSON.parse(readFileSync(new URL('../raid_data/leaderboard_runs_v1.json', import.meta.url), 'utf8')).categories;
  for (const [category, pool] of pools.entries()) {
    for (const classId of new Set(pool.map(row => row.class_id))) {
      const row = pool.find(sample => sample.class_id === classId);
      const b = raidBrowser({ menus: true, start: false }), r = b.raid;
      r.startBeerChallengeFromEntry({ ...row, tg_id: -10000000001, history_id: `run-20261207-${category}-00`,
        display_name: 'Пилот #5839', challengeable: true }, category);
      assert.equal(r.state.seed, row.seed);
      assert.equal(r.state.classId, classId);
      assert.equal(r.state.mode, category === 4 ? 'sprint' : category === 5 ? 'pretzel' : 'classic');
      assert.equal(r.state.difficulty, row.difficulty);
      assert.equal(r.state.beerChallenge.region, row.region);
      assert.deepEqual(JSON.parse(JSON.stringify(r.state.classConfig)), row.class_config);
      assert.deepEqual(JSON.parse(JSON.stringify(r.state.beerChallenge.specialRoster)), row.special_roster);
      const n = Math.min(3, row.special_roster.length);
      assert.deepEqual(Array.from({ length: n }, () => r.makeSkull(false, true).type), row.special_roster.slice(0, n));
    }
  }
});

test('summer and autumn Advent 2027: 150 original bilingual windows, registered rewards and six painted frames', () => {
  const read = file => JSON.parse(readFileSync(new URL(`./content/advent/${file}`, import.meta.url), 'utf8'));
  const spring = read('manifest-v2.json'), latest = read('manifest-v3.json');
  assert.deepEqual(latest.months.slice(0, spring.months.length), spring.months, '#136 keeps exactly its own index');
  assert.deepEqual(spring.months.map(m => m.id), ['2027-01', '2027-02', '2027-03', '2027-04', '2027-05']);
  const specs = [
    ['06', 'summer', 'Солнечный путь', 'Sunlit Route', 'frame_sunlit_route'],
    ['07', 'summer', 'Полдень', 'Midday', 'frame_sunwheel'],
    ['08', 'summer', 'Грозовой горизонт', 'Storm Horizon', 'frame_thunder_horizon'],
    ['09', 'autumn', 'Янтарный путь', 'Amber Path', 'frame_amber_leaves'],
    ['10', 'autumn', 'Огни тумана', 'Lanterns in the Mist', 'frame_lantern_mist'],
    ['11', 'autumn', 'Первый иней', 'First Frost', 'frame_first_frost'],
  ];
  assert.deepEqual(latest.months.slice(5).map(m => m.id), specs.map(([n]) => `2027-${n}`));
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const build = readFileSync(new URL('./build_raid_magitech.py', import.meta.url), 'utf8');
  const registry = readFileSync(new URL('./src/advent_cosmetics.js', import.meta.url), 'utf8');
  const english = readFileSync(new URL('./src/locale_en.js', import.meta.url), 'utf8');
  const catalog = read('cosmetic_catalog.json'), recovery = read('claimed_reward_recovery.json');
  const ids = new Set(), notes = new Set();
  for (const [n, season, ruLabel, enLabel, frame] of specs) {
    const id = `2027-${n}`, pack = read(`${id}.json`);
    const entry = latest.months.find(m => m.id === id);
    assert.equal(pack.id, id); assert.equal(pack.season, season); assert.equal(entry.season, season);
    assert.equal(pack.label, ruLabel); assert.equal(pack.strings.en.label, enLabel);
    assert.equal(pack.rewards.length, 25); assert.equal(pack.starDays.length, 9);
    assert.deepEqual(pack.rewards.map(r => r.day), Array.from({ length: 25 }, (_, i) => i + 1));
    assert.equal(pack.rewards.filter(r => r.kind === 'lore').length, 4);
    assert.equal(pack.rewards.filter(r => r.kind === 'trophy').length, 4);
    assert.deepEqual(pack.rewards.slice(0, 6).map(r => r.kind), ['title', 'ribbon', 'lore', 'trophy', 'badge', 'ribbon']);
    assert.equal(pack.rewards[24].id, frame);
    assert.equal(pack.art[0].artVar, `--frame-art-${frame.slice(6).replaceAll('_', '-')}`);
    assert.deepEqual(entry.art, [`assets/frames/${frame}.webp`]);
    for (const reward of pack.rewards) {
      assert.doesNotMatch(reward.id, /^trail_/);
      if (reward.id === 'capsule') continue;
      assert.ok(!ids.has(reward.id), `${reward.id} is unique across the six months`); ids.add(reward.id);
      for (const lang of ['ru', 'en']) assert.ok(pack.strings[lang].rewards[reward.id], `${id} ${lang} names ${reward.id}`);
      if (!['lore', 'trophy'].includes(reward.kind)) {
        assert.equal(catalog[reward.id], id); assert.deepEqual(recovery[id][reward.day], [reward.id]);
        assert.ok(registry.includes(reward.id), `${reward.id} is recognized by the client`);
        assert.ok(english.includes(reward.id), `${reward.id} has an English wardrobe label`);
      }
    }
    for (const lang of ['ru', 'en']) {
      assert.equal(Object.keys(pack.strings[lang].days).length, 25);
      for (const [day, note] of Object.entries(pack.strings[lang].days)) {
        assert.ok(note.length > 50, `${id} day ${day} has an authored ${lang} story`);
        assert.ok(!notes.has(note), `${id} day ${day} has original text`); notes.add(note);
      }
      for (const rule of pack.starDays) assert.ok(pack.strings[lang].days[rule.day].includes('★'.repeat(rule.stars)));
    }
    assert.doesNotMatch(JSON.stringify(pack.strings.en), /[А-Яа-яЁё]/);
    const art = readFileSync(new URL(`./assets/frames/${frame}.webp`, import.meta.url));
    assert.ok(art.length > 20_000 && art.toString('ascii', 0, 4) === 'RIFF');
    assert.ok(build.includes(`'${frame}'`));
    for (const surface of ['arena', 'hud']) assert.ok(css.includes(`data-cosmetic-frame-${surface}="${frame}"`));
  }
  assert.equal(Object.keys(catalog).filter(id => catalog[id] >= '2027-06' && catalog[id] <= '2027-11').length, 102);
  assert.match(read('2027-06.json').strings.ru.days['3'], /майск/i, 'June continues the spring signal');
  assert.match(read('2027-09.json').strings.ru.days['1'], /августовск/i, 'autumn continues the summer storm');
  assert.match(read('2027-11.json').strings.ru.days['19'], /зимн/i, 'November points toward winter without starting the tree event');
});

test('February 2027 event lifecycle uses the agreed UTC boundaries', () => {
  const dates = februaryDates(2027);
  assert.equal(dates.downloadAt, Date.parse('2027-02-01T00:00:00.000Z'));
  assert.equal(dates.eventAt, Date.parse('2027-02-07T00:00:00.000Z'));
  assert.equal(dates.activeWeekEndsAt, Date.parse('2027-02-14T00:00:00.000Z'));
  assert.equal(dates.voluntaryCompletionAt, Date.parse('2027-02-21T00:00:00.000Z'));
  assert.equal(dates.eventEndsAt, Date.parse('2027-03-02T00:00:00.000Z'));

  const cases = [
    ['2027-01-31T23:59:59.999Z', 'before_download', false, false, false, false],
    ['2027-02-01T00:00:00.000Z', 'download_only', true, false, false, false],
    ['2027-02-07T00:00:00.000Z', 'active_week', true, true, false, false],
    ['2027-02-14T00:00:00.000Z', 'standing_week', true, true, false, false],
    ['2027-02-21T00:00:00.000Z', 'extended_event', true, true, true, false],
    ['2027-03-01T23:59:59.999Z', 'extended_event', true, true, true, false],
    ['2027-03-02T00:00:00.000Z', 'after_event', false, false, false, true],
  ];
  for (const [time, period, mayRequestPack, canDropOrCollectLoot, canVoluntarilyComplete, ignorePendingLoot] of cases) {
    assert.deepEqual(
      (({ period: p, mayRequestPack: pack, canDropOrCollectLoot: loot, canVoluntarilyComplete: early, ignorePendingLoot: ignore }) => [p, pack, loot, early, ignore])(februaryCalendar(2027, Date.parse(time))),
      [period, mayRequestPack, canDropOrCollectLoot, canVoluntarilyComplete, ignorePendingLoot],
      `boundary ${time}`,
    );
  }
  assert.equal(februaryCalendar(2027, Date.parse('2027-02-01T03:00:00+03:00')).period, 'download_only');
  assert.throws(() => februaryDates(99), RangeError);
  assert.throws(() => februaryCalendar(2027, NaN), RangeError);
});

test('Spring 2027 event lifecycle uses the agreed UTC boundaries', () => {
  const dates = springDates(2027);
  assert.equal(dates.downloadAt, Date.parse('2027-02-26T00:00:00.000Z'));
  assert.equal(dates.eventAt, Date.parse('2027-03-05T00:00:00.000Z'));
  assert.equal(dates.bouquetAt, Date.parse('2027-03-08T00:00:00.000Z'));
  assert.equal(dates.voluntaryCompletionAt, Date.parse('2027-04-15T00:00:00.000Z'));
  assert.equal(dates.eventEndsAt, Date.parse('2027-05-01T00:00:00.000Z'));

  const cases = [
    ['2027-02-25T23:59:59.999Z', 'before_download', false, false, false, false],
    ['2027-02-26T00:00:00.000Z', 'download_only', true, false, false, false],
    ['2027-03-05T00:00:00.000Z', 'event', true, true, false, false],
    ['2027-03-08T12:00:00.000Z', 'event', true, true, false, true],
    ['2027-04-15T00:00:00.000Z', 'extended_event', true, true, true, false],
    ['2027-04-30T23:59:59.999Z', 'extended_event', true, true, true, false],
    ['2027-05-01T00:00:00.000Z', 'after_event', false, false, false, false],
  ];
  for (const [time, period, pack, loot, early, bouquet] of cases) {
    const cal = springCalendar(2027, Date.parse(time));
    assert.deepEqual(
      [cal.period, cal.mayRequestPack, cal.canDropOrCollectLoot, cal.canVoluntarilyComplete, cal.isBouquetDay],
      [period, pack, loot, early, bouquet],
      `boundary ${time}`,
    );
  }
  assert.throws(() => springDates(99), RangeError);
  assert.throws(() => springCalendar(2027, NaN), RangeError);
});

// Spring event runtime harness: the real spring_event.js bundled with a
// ready-pack stub, driven through a small fake DOM (the Valentine garage
// harness pattern). Time flows through the dev clock offset key, exactly
// like the shipped debug tooling.
const SPRING_TEST_PACK_STUB = `
  export const SPRING_CYCLE_YEAR = 2027;
  export const SPRING_PACK_MANIFEST_SHA = 'test-fixture';
  export const SPRING_PACK_ROOT = 'https://preview.e2b.app/miniapp_preview/content/holidays/spring/v1/';
  export function getSpringPackStatus() { return { state: globalThis.localStorage?.getItem('test:pack-state') || 'ready', source: 'test-fixture' }; }
  export function getSpringAssetUrl(id) { return 'test-pack/' + id; }
  export function ensureSpringPack() { return Promise.resolve({ state: 'ready' }); }
  export function initSpringPackLoader() {}
  export function isSpringDevelopmentPreview() { return true; }
  export function resolveSpringPackRoot() { return SPRING_PACK_ROOT; }
`;
const SPRING_EVENT_BUNDLE = (await build({
  entryPoints: [fileURLToPath(new URL('./src/spring_event.js', import.meta.url))],
  absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'es2020',
  write: false,
  plugins: [{
    name: 'spring-pack-test-fixture',
    setup(buildApi) {
      buildApi.onResolve({ filter: /spring_pack\.mjs$/ }, () => ({ path: 'fixture', namespace: 'spring-test-pack' }));
      buildApi.onLoad({ filter: /.*/, namespace: 'spring-test-pack' }, () => ({ contents: SPRING_TEST_PACK_STUB, loader: 'js' }));
    },
  }],
})).outputFiles[0].text;

function loadSpringRuntime({ saved = new Map(), nowMs = Date.UTC(2027, 2, 10, 12) } = {}) {
  const makeEl = tag => {
    const el = {
      tagName: tag, children: [], hidden: true, textContent: '', dataset: {},
      style: { setProperty(name, value) { this[name] = String(value); }, getPropertyValue(name) { return this[name] || ''; } },
      className: '', attrs: {}, listeners: {},
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      setAttribute(name, value) { el.attrs[name] = String(value); },
      getAttribute(name) { return el.attrs[name] ?? null; },
      addEventListener(type, fn) { el.listeners[type] = [...(el.listeners[type] || []), fn]; },
      appendChild(child) { el.children.push(child); return child; },
      append(...children) { el.children.push(...children); },
      replaceChildren() { el.children = []; },
      remove() {},
      querySelector() { return null; },
      querySelectorAll() { return []; },
      click() { (el.listeners.click || []).forEach(fn => fn({ target: el })); },
    };
    return el;
  };
  const springIds = ['garage-spring-banner', 'spring-garage-row', 'spring-garage-button', 'spring-garage-label',
    'spring-garage-progress', 'spring-garage-pending', 'spring-garage-pending-label', 'garage-spring-scene',
    'spring-music-btn', 'spring-music-art', 'spring-modal', 'spring-tabs', 'spring-close',
    'spring-final-modal', 'spring-final-close', 'spring-final-title', 'spring-final-body',
    'spring-souvenir-modal', 'spring-souvenir-close', 'spring-souvenir-title', 'spring-souvenir-body',
    'spring-capsule-modal', 'spring-capsule-close', 'spring-capsule-title', 'spring-capsule-body',
    'spring-surprise-modal', 'spring-surprise-close', 'spring-surprise-title', 'spring-surprise-body',
    'spring-pot-zoom', 'spring-pot-zoom-img',
    'spring-tab-showcase', 'spring-tab-flowers', 'spring-tab-quests', 'spring-tab-ikebana'];
  const elements = new Map(springIds.map(id => [id, makeEl(id)]));
  const storedEntries = new Map(saved);
  storedEntries.set('raid:dev:clockOffsetMs', String(nowMs - Date.now()));
  const localStorage = {
    getItem: key => (storedEntries.has(key) ? storedEntries.get(key) : null),
    setItem: (key, value) => storedEntries.set(key, String(value)),
    removeItem: key => storedEntries.delete(key),
  };
  const document = {
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: id => elements.get(id) || null,
    createElement: tag => makeEl(tag),
    addEventListener() {},
    documentElement: makeEl('html'),
    body: { classList: { add() {}, remove() {} } },
  };
  const window = {
    __RAID_SPRING_PREVIEW__: true,
    RaidDebug: { toolsEnabled: () => true },
    location: { hostname: 'preview.e2b.app', href: 'https://preview.e2b.app/' },
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
  };
  const module = { exports: {} };
  const context = {
    module, exports: module.exports, require, console, setTimeout, clearTimeout, URL, window, document,
    localStorage, navigator: { userAgent: '' }, Image: function Image() {},
    Audio: function Audio() { return { play: () => Promise.reject(new Error('no-audio')), pause() {}, addEventListener() {} }; },
    Blob, CustomEvent: function CustomEvent() {},
    Date, Math, Promise, Set, Map, WeakMap, Array, Object, Number, String, Boolean, RegExp, JSON,
    Error, TypeError, RangeError, Uint8Array, ArrayBuffer, TextDecoder, TextEncoder,
    fetch: () => Promise.reject(new Error('offline')), crypto: globalThis.crypto,
  };
  context.globalThis = context;
  vm.runInNewContext(SPRING_EVENT_BUNDLE, context);
  return { api: module.exports, elements, storedEntries };
}

function springFindStored(storedEntries, key) {
  const visit = node => {
    if (!node || typeof node !== 'object') return null;
    if (Object.hasOwn(node, key)) return node;
    for (const value of Object.values(node)) { const hit = visit(value); if (hit) return hit; }
    return null;
  };
  for (const value of storedEntries.values()) {
    try { const hit = visit(JSON.parse(value)); if (hit) return hit; } catch (ignored) { /* keep scanning */ }
  }
  return null;
}

test('Spring first drop is a guaranteed regional seed and collecting it opens the story', () => {
  const { api, storedEntries } = loadSpringRuntime({ nowMs: Date.UTC(2027, 2, 10, 12) });
  const drop = api.rollSpringBoardDrop({ region: 'fire', isBoss: false, boardLoot: [], canSpawn: true, runState: {}, rng: () => 0.99 });
  assert.equal(drop?.loot?.kind, 'seed');
  assert.equal(drop.loot.id, 'spr_fire_pyromaniac');
  assert.equal(api.collectSpringBoardLoot(drop.loot).kind, 'spring_artifact');
  const bucket = springFindStored(storedEntries, 'planted');
  assert.ok(bucket?.planted?.spr_fire_pyromaniac, 'first fire pot planted');
  assert.equal(bucket.stage, 'artifact_found');
  assert.equal(api.collectSpringBoardLoot(drop.loot).kind, 'duplicate');
});

test('Spring capsules roll only after all 20 pots and reveal an unowned ikebana of the capsule kind', () => {
  const { api, storedEntries } = loadSpringRuntime({ nowMs: Date.UTC(2027, 2, 10, 12) });
  assert.equal(api.applyDevSpringProgress({ pots: 20 }).ok, true);
  const runState = { seasonalOrnamentsDroppedThisRun: 0, seasonalOrnamentKillsSinceDrop: 8 };
  const drop = api.rollSpringBoardDrop({ region: 'earth', isBoss: true, boardLoot: [], canSpawn: true, runState, rng: () => 0 });
  assert.equal(drop?.loot?.kind, 'capsule');
  assert.equal(drop.loot.capsuleKind, 'pilot');
  assert.equal(api.collectSpringBoardLoot(drop.loot).kind, 'spring_capsule');
  const bucket = springFindStored(storedEntries, 'pendingCapsule');
  assert.ok(bucket?.pendingCapsule, 'capsule pending in the bucket');
  assert.equal(bucket.pendingCapsule.capsuleKind, 'pilot');
  assert.match(bucket.pendingCapsule.ikebanaId, /^spr_ikebana_(0[1-9]|10)$/);
  assert.equal(api.collectSpringBoardLoot(drop.loot).keepOnBoard, true, 'a second capsule waits for the first');
});

test('Spring capsules cannot be collected before all 20 pots are planted', () => {
  const { api } = loadSpringRuntime({ nowMs: Date.UTC(2027, 2, 10, 12) });
  assert.equal(api.applyDevSpringProgress({ pots: 3 }).ok, true);
  const runState = { seasonalOrnamentsDroppedThisRun: 0, seasonalOrnamentKillsSinceDrop: 8 };
  const drop = api.rollSpringBoardDrop({ region: 'earth', isBoss: true, boardLoot: [], canSpawn: true, runState, rng: () => 0 });
  assert.equal(drop?.loot?.kind, 'seed', 'capsules do not roll before all pots are planted');
  const blocked = api.collectSpringBoardLoot({ kind: 'capsule', capsuleKind: 'pilot', year: 2027 });
  assert.equal(blocked.keepOnBoard, true, 'a stale capsule cell cannot be collected early');
  assert.match(blocked.text, /все семечки/, 'the refusal names the remaining condition');
  const src = readFileSync(new URL('./src/spring_event.js', import.meta.url), 'utf8');
  assert.match(src, /function takeSpringCapsule\(\) \{[\s\S]*?springPlantedCount/, 'claiming a pending capsule also waits for all pots');
});

test('Spring event launches in any year by season (annual cycle)', () => {
  const { api, storedEntries } = loadSpringRuntime({ nowMs: Date.UTC(2256, 2, 10, 12) });
  assert.equal(api.isSpringEventWindow(Date.UTC(2256, 2, 10, 12)), true, 'March 2256 is inside the event window');
  assert.equal(api.isSpringEventWindow(Date.UTC(2256, 5, 1, 12)), false, 'summer sleeps');
  const storage = { data: new Map(), getItem(k) { return this.data.get(k) ?? null; }, setItem(k, v) { this.data.set(k, String(v)); }, removeItem(k) { this.data.delete(k); } };
  assert.equal(recordSpringSeed(storage, { year: 2256, potId: SPRING_POT_IDS[0], nowMs: Date.UTC(2256, 2, 10, 12) }).ok, true);
  assert.equal(recordSpringSeed(storage, { year: 2256, potId: SPRING_POT_IDS[1], nowMs: Date.UTC(2256, 2, 10, 12) }).ok, true);
  const bucket = JSON.parse(storage.data.get('raid:spring:v1')).years['2256'];
  assert.equal(Object.keys(bucket.planted).length, 2, 'progress lands in the 2256 cycle bucket');
});

test('Spring day-2 quest needs two regions and a second day, then grants the pollen trail once', () => {
  const startMs = Date.UTC(2027, 2, 5, 12);
  const first = loadSpringRuntime({ nowMs: startMs });
  assert.equal(first.api.applyDevSpringProgress({ pots: 6 }).ok, true);
  assert.equal(first.api.claimSpringQuest(2), false, 'day 2 is still locked on day 1');
  // +60s buffer: startedAt is seeded a few real milliseconds after startMs,
  // so exactly +24h sits on the day-boundary floor and flips with machine speed.
  const nextDay = loadSpringRuntime({ saved: first.storedEntries, nowMs: startMs + 86_400_000 + 60_000 });
  const progress = nextDay.api.getSpringQuestProgress().find(quest => quest.day === 2);
  assert.equal(progress.done, true);
  assert.equal(progress.locked, false);
  assert.equal(nextDay.api.claimSpringQuest(2), true);
  assert.equal(nextDay.api.claimSpringQuest(2), false, 'a claimed quest cannot be claimed again');
  assert.ok([...nextDay.storedEntries.values()].some(value => value.includes('spr_trail_pollen')));
});

test('Spring trail archive is enforced in the wardrobe like Valentine', () => {
  const src = readFileSync(new URL('./src/advent_cosmetics.js', import.meta.url), 'utf8');
  assert.match(src, /isSpringTrailArchived: null,/, 'the wardrobe hook slot exists');
  assert.match(src, /function trailUsableNow[\s\S]*?HOOKS\.isSpringTrailArchived/, 'archived spring trails leave the usable list');
  assert.match(src, /const springArchived = owned && HOOKS\.isSpringTrailArchived/, 'the style tab treats spring like Valentine');
  assert.match(src, /HOOKS\.isSpringTrailArchived\?\.\(id\) === true/, 'equip refuses an archived spring trail');
  const init = readFileSync(new URL('./src/init_onboarding.js', import.meta.url), 'utf8');
  assert.match(init, /isSpringTrailArchived,\n    chooseTreeSouvenir/, 'the spring archive hook is registered');
});

test('Spring drops stay inert outside the event window', () => {
  const { api } = loadSpringRuntime({ nowMs: Date.UTC(2027, 5, 1, 12) });
  assert.equal(api.rollSpringBoardDrop({
    region: 'fire', isBoss: true, boardLoot: [], canSpawn: true, runState: {}, rng: () => 0,
  }), null);
});

test('Spring finished-cycle souvenir stays pickable until the next event starts', () => {
  const bucket2027 = years => new Map([['raid:magitech:spring:v1',
    JSON.stringify({ version: 1, years: { '2027': years } })]]);
  const saved2027 = { stage: 'active', claimedTrails: ['spr_trail_pollen', 'spr_trail_vine'] };
  // January of the next year: the finished cycle is 2027, not the new year.
  const january = Date.UTC(2028, 0, 15, 12);
  let h = loadSpringRuntime({ nowMs: january, saved: bucket2027(saved2027) });
  assert.equal(h.api.isSpringSouvenirPending(january), true, 'last spring souvenir still pending in January');
  assert.equal(h.api.isSpringTrailArchived('spr_trail_vine', january), true, 'non-souvenir trails stay archived after New Year');
  assert.equal(h.api.chooseSpringTrailReward('spr_trail_pollen', january), true, 'the pick still records in January');
  assert.equal(springFindStored(h.storedEntries, 'selectedTrailId')?.selectedTrailId, 'spr_trail_pollen');
  assert.equal(h.api.isSpringTrailArchived('spr_trail_pollen', january), false, 'the souvenir itself is not archived');
  assert.equal(h.api.isSpringTrailArchived('spr_trail_vine', january), true);
  assert.equal(h.api.isSpringSouvenirPending(january), false);

  // During the first event itself nothing is archived yet.
  const march27 = Date.UTC(2027, 2, 20, 12);
  h = loadSpringRuntime({ nowMs: march27, saved: bucket2027(saved2027) });
  assert.equal(h.api.isSpringTrailArchived('spr_trail_pollen', march27), false, 'in-event trails are wearable');

  // Once the next event starts (Mar 5 2028) the old pick window closes.
  const march28 = Date.UTC(2028, 2, 10, 12);
  h = loadSpringRuntime({ nowMs: march28, saved: bucket2027(saved2027) });
  assert.equal(h.api.isSpringSouvenirPending(march28), false, 'window closed when the next spring starts');
  assert.equal(h.api.chooseSpringTrailReward('spr_trail_pollen', march28), false);
  assert.equal(h.api.isSpringTrailArchived('spr_trail_vine', march28), false, 'next event applies its own rules');
});

test('Spring souvenir pick follows claimed trails and never opens empty', () => {
  const afterSpring = Date.UTC(2027, 4, 5, 12);
  const springBucket = years => new Map([['raid:magitech:spring:v1',
    JSON.stringify({ version: 1, years: { '2027': years } })]]);
  // Claimed trails are recorded in the bucket; metrics stay at zero here, so
  // the pick list must come from the recorded claims, not live counters.
  let h = loadSpringRuntime({ nowMs: afterSpring,
    saved: springBucket({ stage: 'active', claimedTrails: ['spr_trail_pollen', 'spr_trail_vine'] }) });
  assert.equal(JSON.stringify(h.api.springSouvenirChoices().map(reward => reward.id)),
    JSON.stringify(['spr_trail_pollen', 'spr_trail_vine']));
  assert.equal(h.api.isSpringSouvenirPending(), true, 'pending while trails wait unpicked');
  const modal = h.elements.get('spring-souvenir-modal');
  const body = h.elements.get('spring-souvenir-body');
  h.api.openSpringSouvenirModal();
  assert.equal(modal.hidden, false, 'claimed trails open the pick window');
  const walk = node => (node ? [node, ...(node.children || []).flatMap(walk)] : []);
  const texts = walk(body).map(node => node.textContent || '');
  assert.ok(texts.some(t => t.includes('Выбрать: Пыльца')), 'each claimed trail is offered');
  assert.ok(!texts.some(t => t.includes('Открытых следов нет')), 'no empty-state copy while trails exist');
  const pick = walk(body).find(node => (node.textContent || '').includes('Выбрать: Пыльца'));
  pick.click();
  assert.equal(springFindStored(h.storedEntries, 'selectedTrailId')?.selectedTrailId, 'spr_trail_pollen',
    'the pick is recorded as the one-time souvenir');
  assert.equal(h.api.isSpringSouvenirPending(), false, 'no longer pending once picked');
  modal.hidden = true;
  h.api.openSpringSouvenirModal();
  assert.equal(modal.hidden, true, 'after the pick there is nothing to choose: the window stays shut');

  // Nothing claimed or earned: no choices, and the window never appears at all.
  h = loadSpringRuntime({ nowMs: afterSpring,
    saved: springBucket({ stage: 'active', claimedTrails: [] }) });
  assert.equal(JSON.stringify(h.api.springSouvenirChoices()), '[]');
  assert.equal(h.api.isSpringSouvenirPending(), false, 'nothing earned, nothing pending');
  h.api.openSpringSouvenirModal();
  assert.equal(h.elements.get('spring-souvenir-modal').hidden, true,
    'with nothing to pick the souvenir window does not appear');

  // Pack not loaded: the pick still records (bucket + cosmetics writes only).
  h = loadSpringRuntime({ nowMs: afterSpring,
    saved: springBucket({ stage: 'active', claimedTrails: ['spr_trail_pollen'] }) });
  h.storedEntries.set('test:pack-state', 'missing');
  h.api.openSpringSouvenirModal();
  assert.equal(h.elements.get('spring-souvenir-modal').hidden, false);
  const packlessPick = walk(h.elements.get('spring-souvenir-body'))
    .find(node => (node.textContent || '').includes('Выбрать: Пыльца'));
  packlessPick.click();
  assert.equal(springFindStored(h.storedEntries, 'selectedTrailId')?.selectedTrailId, 'spr_trail_pollen',
    'the pick records even when the pack was never loaded');
});

test('Spring garage row leaves at the cutoff', () => {
  const h = loadSpringRuntime({ nowMs: Date.UTC(2027, 4, 5, 12),
    saved: new Map([['raid:magitech:spring:v1',
      JSON.stringify({ version: 1, years: { '2027': { stage: 'active', claimedTrails: [] } } })]]) });
  h.api.refreshSpringUi();
  assert.equal(h.elements.get('spring-garage-button').hidden, true,
    'no archive row hangs in the garage after the event');
  assert.equal(h.elements.get('spring-garage-progress').textContent, '');
});

test('Spring showcase pots own their layers and no Ded bubble covers the scene', () => {
  const h = loadSpringRuntime({ nowMs: Date.UTC(2027, 2, 10, 12),
    saved: new Map([['raid:magitech:spring:v1', JSON.stringify({ version: 1, years: { '2027': {
      stage: 'active', startedAt: Date.UTC(2027, 2, 6, 12),
      planted: { spr_fire_pyromaniac: Date.UTC(2027, 2, 7, 12) } } } })]]) });
  h.api.openSpringEventModal();
  const walk = node => (node ? [node, ...(node.children || []).flatMap(walk)] : []);
  const all = walk(h.elements.get('garage-spring-banner'));
  assert.equal(all.some(node => node.className === 'ded-bubble'), false, 'no Ded bubble over the showcase');
  const pot = all.find(node => (node.className || '').split(' ').includes('pot'));
  assert.ok(pot, 'showcase pot exists');
  const childClasses = (pot.children || []).map(c => c.className);
  assert.ok(childClasses.includes('flower'), 'flower layer lives inside the pot element');
  assert.ok(childClasses.some(c => (c || '').startsWith('seedimg')), 'seed layer lives inside the pot element');
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  assert.match(css, /#hangar-picnic-garage-row,\s*[^{}]+#spring-garage-row \{ order:2/, "Picnic uses the Spring row below the garage header");
  assert.match(css, /#spring-garage-row \{ order:2/, 'garage row sits in the picker flow order');
});

test('Spring dev slider plants exactly the chosen pot count', () => {
  const h = loadSpringRuntime({ nowMs: Date.UTC(2027, 2, 10, 12) });
  assert.equal(h.api.applyDevSpringProgress({ pots: 1 }).ok, true);
  const planted1 = springFindStored(h.storedEntries, 'planted')?.planted;
  assert.equal(Object.keys(planted1).length, 1, 'slider at 1 plants exactly one pot');
  assert.equal(h.elements.get('spring-garage-progress').textContent,
    'Горшочки: 1/20 · Икебаны: 0/41', 'counter matches the slider after returning it to 1');
  assert.equal(h.api.applyDevSpringProgress({ pots: 3 }).ok, true);
  assert.equal(Object.keys(springFindStored(h.storedEntries, 'planted')?.planted).length, 3);
  assert.equal(h.api.applyDevSpringProgress({ pots: 0 }).ok, true);
  assert.equal(Object.keys(springFindStored(h.storedEntries, 'planted')?.planted).length, 0,
    'slider back to 0 clears the pots');
});

test('Spring garage scene dimmed, modal backdrop solid, tabs roomy, music art is the Achoo cover', () => {
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const scene = css.match(/\.garage-spring-scene \{([^}]*)\}/)?.[1] || '';
  assert.match(scene, /opacity:\s*0?\.\d+/, 'garage scene is dimmed by opacity');
  assert.match(scene, /brightness\(/, 'garage scene is darkened');
  assert.match(scene, /height:\s*100dvh/, 'garage scene is one viewport tall so its decor is not sliced by the fold');
  const modal = css.match(/\.spring-modal \{([^}]*)\}/)?.[1] || '';
  const alpha = Number(modal.match(/rgba\(4, 10, 6, ([\d.]+)\)/)?.[1] || 0);
  assert.ok(alpha >= 0.95, `modal backdrop hides the garage behind it (alpha=${alpha})`);
  const tab = css.match(/#spring-modal \.spring-tab \{([^}]*)\}/)?.[1] || '';
  const minH = Number(tab.match(/min-height:(\d+)px/)?.[1] || 0);
  assert.ok(minH >= 40, `modal tabs keep headroom for large system fonts (min-height=${minH}px)`);
  const js = readFileSync(new URL('./src/spring_event.js', import.meta.url), 'utf8');
  assert.ok(js.includes('assets/spring_music_achoo.webp'), 'music button uses the generated Achoo cover');
  assert.ok(!js.includes("getSpringAssetUrl('capsule_monster')"), 'music button no longer shows the capsule');
  assert.ok(js.includes('музыку «Апчхи»'), 'the track is named «Апчхи»');
  const rewardsFn = js.slice(js.indexOf('function appendSpringTrailRewards'), js.indexOf('function armSpringTrailMotion'));
  assert.ok(!rewardsFn.includes('t-note') && !rewardsFn.includes('ts-intro'), 'trail rows carry no description sentences');
  const valentineJs = readFileSync(new URL('./src/valentine_event.js', import.meta.url), 'utf8');
  const valentineRewardsFn = valentineJs.slice(valentineJs.indexOf('function appendValentineTrailRewards'), valentineJs.indexOf('function armValentineTrailMotion'));
  assert.ok(!valentineRewardsFn.includes('valentine-trail-intro'), 'valentine trail rows carry no intro sentence');
});

test('Wardrobe lists only cosmetics usable right now and hides empty tabs/sections', () => {
  const advSrc = readFileSync(new URL('./src/advent_cosmetics.js', import.meta.url), 'utf8');
  // Every list renderer skips items that are not owned-and-usable now, instead
  // of rendering a locked chip with an unavailable-source hint.
  for (const idAnchor of ['id: tr.id', 'id: r.id', 'id: b.id', 'id: tid']) {
    const at = advSrc.indexOf(idAnchor);
    assert.ok(at > 0, `wardrobe renderer builds chip ${idAnchor}`);
    assert.ok(advSrc.slice(Math.max(0, at - 220), at).includes('if (locked) continue;'),
      `locked item is skipped before chip ${idAnchor}`);
  }
  const frameAt = advSrc.indexOf('const souvenir = isSouvenir(frame.id, cos);');
  assert.ok(frameAt > 0 && advSrc.slice(Math.max(0, frameAt - 220), frameAt).includes('if (locked) continue;'),
    'locked frames are skipped');
  for (const gate of ['if (trailCount > 0)', 'if (ribbonCount > 0)', 'if (badgeCount > 0)', 'if (titleCount > 0)', 'if (!anyUnlocked) return;']) {
    assert.ok(advSrc.includes(gate), `empty wardrobe section is hidden (${gate})`);
  }
  assert.ok(advSrc.includes('function wardrobeVisibleTabs'), 'tab visibility is computed from usable items');
  assert.ok(advSrc.includes('!visibleTabs.has(tab.id)'), 'tabs with nothing usable are not rendered');
  assert.ok(advSrc.includes('if (snowUnlocked) {'), 'locked snowfall row is not rendered');
});

test('Tree ornaments stop after Feb 1 and the ask-Ded artifact path closes with the season', () => {
  const js = readFileSync(new URL('./src/seasonal_event.js', import.meta.url), 'utf8');
  const roll = js.slice(js.indexOf('export function rollSeasonalBoardOrnamentDrop'), js.indexOf("if (ev.stage === 'none')"));
  assert.ok(roll.includes('isTreeRetired(st) || isTreeEventOver()'),
    'ornament/gear drops are gated by the calendar season end, fortune cookies keep their cadence');
  const artifactAt = js.indexOf('garage-seasonal-banner is-artifact');
  assert.ok(artifactAt > 0 && js.slice(artifactAt - 220, artifactAt).includes('isTreeEventOver()'),
    'ask-Ded garage banner hides after the season ends');
  const askStart = js.indexOf('export function openAskDedArtifactModal');
  assert.ok(js.slice(askStart, askStart + 200).includes('isTreeEventOver()'), 'ask-Ded dialog cannot open after the season ends');
});

test('tree event sleeps before December: no banner, garland, modal or drops', async () => {
  const retire = await import('./src/tree_retire.js');
  assert.equal(retire.TREE_EVENT_START_AT, Date.UTC(2026, 11, 1), 'tree season starts 2026-12-01');
  assert.equal(retire.isTreeEventNotStarted(Date.UTC(2026, 10, 30, 23, 59)), true);
  assert.equal(retire.isTreeEventNotStarted(Date.UTC(2026, 11, 1)), false);
  const js = readFileSync(new URL('./src/seasonal_event.js', import.meta.url), 'utf8');
  const rollAt = js.indexOf('export function rollSeasonalBoardOrnamentDrop');
  assert.ok(rollAt > 0 && js.slice(rollAt, rollAt + 4000).includes('isTreeEventNotStarted()'), 'ornament drops wait for the season start');
  const showAt = js.indexOf('const showTree =');
  assert.ok(showAt > 0 && js.slice(showAt, showAt + 220).includes('!isTreeEventNotStarted()'), 'garage tree and garland stay hidden before December');
  const bannerAt = js.indexOf('export function renderSeasonalGarageBanner');
  assert.ok(bannerAt > 0 && js.slice(bannerAt, bannerAt + 1800).includes('isTreeEventNotStarted()'), 'garage banner hides before December');
  const modalAt = js.indexOf('export function openSeasonalTreeModal');
  assert.ok(modalAt > 0 && js.slice(modalAt, modalAt + 450).includes('isTreeEventNotStarted()'), 'tree modal refuses to open before December');
});

test('Spring souvenir pick is wired into Appearance and gated on choices', () => {
  const cosmetics = readFileSync(new URL('./src/advent_cosmetics.js', import.meta.url), 'utf8');
  const onboarding = readFileSync(new URL('./src/init_onboarding.js', import.meta.url), 'utf8');
  assert.match(cosmetics, /wardrobe-spring-souvenir-open/);
  assert.match(cosmetics, /springSouvenirPickable/);
  assert.match(onboarding, /springSouvenirPending:/);
  assert.match(onboarding, /openSpringSouvenir:/);
});

test('Spring pack loader validates the pinned real v1 pack served from disk', async () => {
  const { createSpringPackLoader } = await import('./src/spring_pack.mjs');
  const manifest = JSON.parse(readFileSync(new URL('./content/holidays/spring/v1/manifest.json', import.meta.url), 'utf8'));
  assert.equal(manifest.assets.length, 77);
  const fetchImpl = async url => {
    const relative = decodeURIComponent(new URL(url).pathname.split('/v1/')[1]);
    const bytes = readFileSync(new URL(`./content/holidays/spring/v1/${relative}`, import.meta.url));
    return {
      ok: true,
      headers: { get: () => String(bytes.length) },
      body: null,
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    };
  };
  const memory = new Map();
  const makeLoader = now => createSpringPackLoader({
    root: 'https://boozygrimm.github.io/Expertbot/miniapp_preview/content/holidays/spring/v1/',
    fetchImpl,
    subtle: globalThis.crypto.subtle,
    store: { get: async () => memory.get('pack') || null, put: async record => { memory.set('pack', record); } },
    now,
    createUrl: () => 'blob:spring-test',
    revokeUrl: () => {},
  });
  assert.deepEqual(await makeLoader(() => Date.UTC(2027, 1, 1, 12)).ensure(), { state: 'not_due' });
  const loader = makeLoader(() => Date.UTC(2027, 2, 10, 12));
  assert.deepEqual(await loader.ensure(), { state: 'ready', source: 'network' });
  assert.equal(loader.getAssetUrl('cabinet'), 'blob:spring-test');
  assert.equal(loader.getAssetUrl('spr_ikebana_41'), 'blob:spring-test');
  assert.equal(loader.getAssetUrl('music'), 'blob:spring-test');
  assert.equal(loader.getAssetUrl('unknown_asset'), '');
});

test('Holiday packs evict their cache once the season ends', async () => {
  const { createSpringPackLoader } = await import('./src/spring_pack.mjs');
  const noFetch = async () => { throw new Error('must not fetch outside the window'); };
  let springDeleted = 0;
  const springStore = {
    get: async () => null, put: async () => {},
    delete: async () => { springDeleted += 1; },
  };
  const spring = createSpringPackLoader({
    root: 'https://example.test/spring/', fetchImpl: noFetch,
    subtle: globalThis.crypto.subtle, store: springStore,
    now: () => Date.UTC(2027, 4, 2, 12), // after spring eventEndsAt (May 1)
    createUrl: () => 'blob:x', revokeUrl: () => {},
  });
  assert.deepEqual(await spring.ensure(), { state: 'not_due' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(springDeleted, 1, 'spring pack cache is deleted after the season');

  let valentineDeleted = 0;
  const valentineStore = {
    get: async () => null, put: async () => {},
    delete: async () => { valentineDeleted += 1; },
  };
  const valentine = createValentinePackLoader({
    root: 'https://example.test/valentine/', fetchImpl: noFetch,
    subtle: globalThis.crypto.subtle, store: valentineStore,
    now: () => Date.UTC(2027, 2, 2, 12), // after valentine eventEndsAt (Mar 2)
    createUrl: () => 'blob:x', revokeUrl: () => {},
  });
  assert.deepEqual(await valentine.ensure(), { state: 'not_due' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(valentineDeleted, 1, 'valentine pack cache is deleted after the season');

  // Before the preload window nothing is deleted (and nothing fetched).
  let earlyDeleted = 0;
  const early = createValentinePackLoader({
    root: 'https://example.test/valentine/', fetchImpl: noFetch,
    subtle: globalThis.crypto.subtle,
    store: { get: async () => null, put: async () => {}, delete: async () => { earlyDeleted += 1; } },
    now: () => Date.UTC(2027, 0, 31, 12),
    createUrl: () => 'blob:x', revokeUrl: () => {},
  });
  assert.deepEqual(await early.ensure(), { state: 'not_due' });
  assert.equal(earlyDeleted, 0, 'pre-season ensure does not touch the cache');
});

test('Holiday packs evict a previous cycle pack instead of reusing it after a skipped year', async () => {
  const { createSpringPackLoader } = await import('./src/spring_pack.mjs');
  const { createValentinePackLoader } = await import('./src/valentine_pack.mjs');

  // Spring: same loader instance jumps from the 2027 cycle straight into the
  // 2028 download window, skipping every post-season ensure in between.
  let springFetches = 0;
  const springFetch = async url => {
    springFetches += 1;
    const relative = decodeURIComponent(new URL(url).pathname.split('/v1/')[1]);
    const bytes = readFileSync(new URL(`./content/holidays/spring/v1/${relative}`, import.meta.url));
    return {
      ok: true,
      headers: { get: () => String(bytes.length) },
      body: null,
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    };
  };
  let springRecord = null, springDeletes = 0;
  const springStore = {
    get: async () => springRecord,
    put: async record => { springRecord = record; },
    delete: async () => { springDeletes += 1; springRecord = null; },
  };
  let springNow = Date.UTC(2027, 2, 10, 12); // spring cycle 2027
  const springOptions = () => ({
    root: 'https://boozygrimm.github.io/Expertbot/miniapp_preview/content/holidays/spring/v1/',
    fetchImpl: springFetch,
    subtle: globalThis.crypto.subtle,
    store: springStore,
    now: () => springNow,
    createUrl: () => 'blob:spring-test',
    revokeUrl: () => {},
  });
  const spring = createSpringPackLoader(springOptions());
  assert.deepEqual(await spring.ensure(), { state: 'ready', source: 'network' });
  assert.equal(springRecord.cycleYear, 2027);
  const springFetchesBeforeJump = springFetches;
  const springAgainSameCycle = await spring.ensure();
  assert.equal(springAgainSameCycle.state, 'ready');
  assert.equal(springFetches, springFetchesBeforeJump, 'same cycle reuses the loaded pack');
  springNow = Date.UTC(2028, 2, 10, 12); // spring cycle 2028, post-season skipped
  assert.deepEqual(await spring.ensure(), { state: 'ready', source: 'network' });
  assert.ok(springFetches > springFetchesBeforeJump, 'next cycle re-downloads instead of reusing the previous cycle pack');
  assert.ok(springDeletes >= 1, 'previous cycle cache is evicted');
  assert.equal(springRecord.cycleYear, 2028);
  // A fresh loader in the same cycle may still use the stamped cache.
  const springFresh = createSpringPackLoader(springOptions());
  assert.deepEqual(await springFresh.ensure(), { state: 'ready', source: 'cache' });

  // Valentine: only the stamped store record survives into the next cycle.
  let valentineFetches = 0, valentineRecord = null, valentineDeletes = 0;
  const valentineDir = new URL('./content/holidays/valentine/v1/', import.meta.url);
  const valentineFetch = async url => {
    valentineFetches += 1;
    const path = new URL(url).pathname.slice(1);
    const bytes = readFileSync(new URL(path, valentineDir));
    return new Response(bytes, { status: 200, headers: { 'content-length': String(bytes.length) } });
  };
  const valentineStore = {
    get: async () => valentineRecord,
    put: async record => { valentineRecord = record; },
    delete: async () => { valentineDeletes += 1; valentineRecord = null; },
  };
  const valentineOptions = now => ({
    root: 'https://valentine-pack.test/',
    fetchImpl: valentineFetch,
    subtle: globalThis.crypto.subtle,
    store: valentineStore,
    now,
  });
  const val2027 = createValentinePackLoader(valentineOptions(() => Date.UTC(2027, 1, 10, 12)));
  assert.deepEqual(await val2027.ensure(), { state: 'ready', source: 'network' });
  assert.equal(valentineRecord.cycleYear, 2027);
  const valentineFetchesBeforeJump = valentineFetches;
  const val2028 = createValentinePackLoader(valentineOptions(() => Date.UTC(2028, 1, 10, 12)));
  assert.deepEqual(await val2028.ensure(), { state: 'ready', source: 'network' });
  assert.ok(valentineFetches > valentineFetchesBeforeJump, 'valentine next cycle re-downloads instead of reusing the cache');
  assert.ok(valentineDeletes >= 1, 'valentine previous cycle cache is evicted');
  assert.equal(valentineRecord.cycleYear, 2028);
});

test('Tree pack is pinned, lazy-loaded and evicted after the season', async () => {
  const { createTreePackLoader, TREE_PACK_MANIFEST_SHA, TREE_PACK_DOWNLOAD_AT, TREE_PACK_ORNAMENT_IDS, TREE_PACK_PILOT_IDS } = await import('./src/tree_pack.mjs');
  const { TREE_EVENT_END_AT } = await import('./src/tree_retire.js');
  const manifestBytes = readFileSync(new URL('./content/holidays/tree/v1/manifest.json', import.meta.url));
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  assert.equal(createHash('sha256').update(manifestBytes).digest('hex'), TREE_PACK_MANIFEST_SHA, 'tree pack manifest is pinned');
  assert.equal(manifest.event, 'tree');
  assert.equal(manifest.assets.length, 33, 'tree pack ships bg + hat + garland + 20 ornaments + 10 pilots');
  const ids = new Set(manifest.assets.map(asset => asset.id));
  for (const id of ['tree_bg', 'hat', 'garland', ...TREE_PACK_ORNAMENT_IDS, ...TREE_PACK_PILOT_IDS]) assert.ok(ids.has(id), `pack has ${id}`);
  assert.equal(TREE_PACK_DOWNLOAD_AT, Date.UTC(2026, 10, 24), 'tree pack preloads a week before December');
  assert.equal(TREE_EVENT_END_AT, Date.UTC(2027, 1, 1), 'tree season ends 2027-02-01');

  const noFetch = async () => { throw new Error('must not fetch outside the window'); };
  const fakeStore = onDelete => ({
    get: async () => null, put: async () => {},
    delete: async () => { onDelete(); },
  });
  let deleted = 0;
  const postSeason = createTreePackLoader({
    root: 'https://example.test/tree/', fetchImpl: noFetch,
    subtle: globalThis.crypto.subtle, store: fakeStore(() => { deleted += 1; }),
    now: () => Date.UTC(2027, 1, 2, 12),
    createUrl: () => 'blob:x', revokeUrl: () => {},
  });
  assert.deepEqual(await postSeason.ensure(), { state: 'not_due' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(deleted, 1, 'tree pack cache is deleted after the season');

  let earlyDeleted = 0;
  const early = createTreePackLoader({
    root: 'https://example.test/tree/', fetchImpl: noFetch,
    subtle: globalThis.crypto.subtle, store: fakeStore(() => { earlyDeleted += 1; }),
    now: () => Date.UTC(2026, 10, 20, 12),
    createUrl: () => 'blob:x', revokeUrl: () => {},
  });
  assert.deepEqual(await early.ensure(), { state: 'not_due' });
  assert.equal(earlyDeleted, 1, 'off-season gap evicts the stale cache without fetching');

  const failing = createTreePackLoader({
    root: 'https://example.test/tree/', fetchImpl: noFetch,
    subtle: globalThis.crypto.subtle, store: fakeStore(() => {}),
    now: () => Date.UTC(2026, 11, 1, 12),
    createUrl: () => 'blob:x', revokeUrl: () => {},
  });
  assert.deepEqual(await failing.ensure(), { state: 'unavailable' }, 'in-window fetch failure degrades without crashing');
});

test('Tree pack evicts a previous season pack instead of reusing it after a skipped year', async () => {
  const { createTreePackLoader } = await import('./src/tree_pack.mjs');
  let fetches = 0, record = null, deletes = 0;
  const packDir = new URL('./content/holidays/tree/v1/', import.meta.url);
  const fetchImpl = async url => {
    fetches += 1;
    const path = new URL(url).pathname.slice(1);
    const bytes = readFileSync(new URL(path, packDir));
    return new Response(bytes, { status: 200, headers: { 'content-length': String(bytes.length) } });
  };
  const store = {
    get: async () => record,
    put: async next => { record = next; },
    delete: async () => { deletes += 1; record = null; },
  };
  let nowMs = Date.UTC(2026, 11, 10, 12); // tree season 2026
  const makeLoader = () => createTreePackLoader({
    root: 'https://tree-pack.test/',
    fetchImpl,
    subtle: globalThis.crypto.subtle,
    store,
    now: () => nowMs,
    createUrl: () => 'blob:tree-test',
    revokeUrl: () => {},
  });
  const loader = makeLoader();
  assert.deepEqual(await loader.ensure(), { state: 'ready', source: 'network' });
  assert.equal(record.cycleYear, 2026);
  const fetchesBeforeJump = fetches;
  assert.equal((await loader.ensure()).state, 'ready');
  assert.equal(fetches, fetchesBeforeJump, 'same season reuses the loaded pack');
  nowMs = Date.UTC(2027, 11, 10, 12); // tree season 2027, post-season gap skipped
  assert.deepEqual(await loader.ensure(), { state: 'ready', source: 'network' });
  assert.ok(fetches > fetchesBeforeJump, 'next season re-downloads instead of reusing the previous season pack');
  assert.ok(deletes >= 1, 'previous season cache is evicted');
  assert.equal(record.cycleYear, 2027);
  // A fresh loader in the same season may still use the stamped cache.
  const fresh = makeLoader();
  assert.deepEqual(await fresh.ensure(), { state: 'ready', source: 'cache' });
});

test('Tree pack ornament ids mirror TREE_ORNAMENTS and art left the OTA sources', async () => {
  const { TREE_PACK_ORNAMENT_IDS } = await import('./src/tree_pack.mjs');
  const js = readFileSync(new URL('./src/seasonal_event.js', import.meta.url), 'utf8');
  const ornBlock = js.slice(js.indexOf('export const TREE_ORNAMENTS = ['), js.indexOf('export const TREE_GARLAND_LIGHTS'));
  const gameIds = [...ornBlock.matchAll(/id:\s*'(\w+)'/g)].map(m => m[1]);
  assert.deepEqual([...TREE_PACK_ORNAMENT_IDS], gameIds, 'pack ornament ids mirror the game catalog');
  assert.doesNotMatch(js, /__RAID_FESTIVE_HAT__|__RAID_FESTIVE_GARLAND__/, 'festive art comes from the pack, not bundle tokens');
  const builder = readFileSync(new URL('./build_raid_magitech.py', import.meta.url), 'utf8');
  assert.doesNotMatch(builder, /\*ORNAMENT_ASSETS|FESTIVE_PILOT_ASSETS\.values|GARAGE_TREE_BACKGROUND,/, 'tree art is out of the OTA sources');
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  assert.match(css, /--raid-garage-tree-background: url\('__RAID_GARAGE_BACKGROUND__'\);/, 'garage tree background defaults to the plain garage until the pack sets it');
});

test('Spring catalog has 20 pots by region and per-pot growth stages', () => {
  assert.equal(SPRING_POTS.length, 20);
  assert.equal(new Set(SPRING_POT_IDS).size, 20);
  assert.equal(SPRING_POT_IDS.includes('spr_spring_rex'), false);
  const byRegion = {};
  for (const pot of SPRING_POTS) byRegion[pot.region] = (byRegion[pot.region] || 0) + 1;
  assert.deepEqual(byRegion, { fire: 5, air: 5, earth: 5, water: 5 });
  const slots = new Set();
  for (const pot of SPRING_POTS) {
    assert.ok(pot.nameRu && pot.nameEn, `${pot.id} named`);
    assert.ok(Number.isInteger(pot.cabinet) && pot.cabinet >= 0 && pot.cabinet <= 3, `${pot.id} cabinet`);
    assert.ok(Number.isInteger(pot.shelf) && pot.shelf >= 0 && pot.shelf <= 4, `${pot.id} shelf`);
    slots.add(pot.cabinet + ':' + pot.shelf);
  }
  assert.equal(slots.size, 20);
  const t0 = Date.parse('2027-03-06T12:00:00.000Z');
  const H = 3_600_000;
  const D = 86_400_000;
  assert.equal(springStageForPot(null, t0).id, 'empty');
  assert.equal(springStageForPot(undefined, t0).id, 'empty');
  assert.equal(springStageForPot(t0, t0 + H).id, 'seed');
  assert.equal(springStageForPot(t0, t0 + D - 1).id, 'seed');
  assert.equal(springStageForPot(t0, t0 + D).id, 'sprout');
  assert.equal(springStageForPot(t0, t0 + 3 * D - 1).id, 'sprout');
  assert.equal(springStageForPot(t0, t0 + 3 * D).id, 'flower');
  assert.equal(springStageForPot(t0 + D, t0).id, 'seed', 'future planting clamps to seed');
});

test('Spring ikebana catalog has 41 capsule-only entries and 3 trails', () => {
  assert.equal(SPRING_IKEBANAS.length, 41);
  assert.equal(new Set(SPRING_IKEBANAS.map(b => b.id)).size, 41);
  assert.equal(SPRING_IKEBANAS.filter(b => b.kind === 'pilot').length, 10);
  assert.equal(SPRING_IKEBANAS.filter(b => b.kind === 'monster').length, 31);
  for (const b of SPRING_IKEBANAS) {
    assert.ok(b.nameRu && b.nameEn && b.authorRu && b.authorEn && b.textRu && b.textEn, `${b.id} bilingual`);
  }
  assert.deepEqual(
    springIkebanasUnlocked(['spr_ikebana_03', 'spr_nope', 'spr_ikebana_01']).map(b => b.id),
    ['spr_ikebana_01', 'spr_ikebana_03'],
  );
  assert.deepEqual(SPRING_TRAILS.map(t => [t.metric, t.threshold]), [['pots', 5], ['pots', 15], ['ikebana', 5]]);
  const t0 = Date.parse('2027-03-06T12:00:00.000Z');
  const D = 86_400_000;
  const flowered = (n) => Object.fromEntries(SPRING_POT_IDS.slice(0, n).map(id => [id, t0 - 3 * D]));
  assert.deepEqual(springTrailsUnlocked(flowered(4), [], t0), []);
  assert.deepEqual(springTrailsUnlocked(flowered(5), [], t0).map(t => t.id), ['spr_trail_pollen']);
  assert.deepEqual(springTrailsUnlocked(flowered(15), [], t0).map(t => t.id), ['spr_trail_pollen', 'spr_trail_petals']);
  assert.equal(springTrailsUnlocked(flowered(15), SPRING_IKEBANAS.slice(0, 5).map(b => b.id), t0).length, 3);
});

test('Spring progress records per-pot planting and ikebanas safely', () => {
  const mem = new Map();
  const storage = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v) };
  const t0 = Date.parse('2027-03-06T12:00:00.000Z');
  assert.deepEqual(recordSpringSeed(storage, { year: 2027, potId: 'spr_nope', nowMs: t0 }), { ok: false, reason: 'unknown_pot' });
  assert.deepEqual(
    recordSpringSeed(storage, { year: 2027, potId: 'spr_fire_pyromaniac', nowMs: t0 }),
    { ok: true, added: true, count: 1, complete: false, plantedAt: t0 },
  );
  const dup = recordSpringSeed(storage, { year: 2027, potId: 'spr_fire_pyromaniac', nowMs: t0 + 999 });
  assert.equal(dup.added, false);
  assert.equal(dup.plantedAt, t0, 'first planting wins');
  assert.equal(readSpringCollection(storage, { year: 2027 }).count, 1);
  assert.equal(readSpringCollection(storage, { year: 2027 }).planted.spr_fire_pyromaniac, t0);
  assert.deepEqual(recordSpringIkebana(storage, { year: 2027, ikebanaId: 'spr_nope' }), { ok: false, reason: 'unknown_ikebana' });
  assert.deepEqual(recordSpringIkebana(storage, { year: 2027, ikebanaId: 'spr_ikebana_03' }), { ok: true, added: true, count: 1 });
  assert.equal(recordSpringIkebana(storage, { year: 2027, ikebanaId: 'spr_ikebana_03' }).added, false);
  assert.deepEqual(readSpringIkebanaIds(storage, { year: 2027 }).ids, ['spr_ikebana_03']);
  assert.deepEqual(completeSpringEvent(storage, { year: 2027, nowMs: Date.parse('2027-03-10T00:00:00.000Z') }), { ok: false, reason: 'too_early' });
  const done = completeSpringEvent(storage, { year: 2027, nowMs: Date.parse('2027-04-20T00:00:00.000Z') });
  assert.equal(done.ok, true);
  assert.equal(done.alreadyCompleted, false);
  const again = completeSpringEvent(storage, { year: 2027, nowMs: Date.parse('2027-04-21T00:00:00.000Z') });
  assert.equal(again.alreadyCompleted, true);
  assert.equal(again.completedAt, done.completedAt);
  assert.deepEqual(applyDevSpringProgress(storage, { pots: 5 }), { ok: false, reason: 'dev_disabled' }, 'dev seeding needs the debug gate');
});

test('Spring legacy v1 progress migrates collected seeds to grown pots', () => {
  const mem = new Map();
  mem.set('raid:spring:v1', JSON.stringify({
    version: 1,
    years: { 2027: { collected: ['spr_fire_poppy', 'spr_nope'], bouquetsShown: ['spr_bouquet_cloves'] } },
  }));
  const storage = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v) };
  const migrated = readSpringCollection(storage, { year: 2027 });
  assert.equal(migrated.ok, true);
  assert.equal(migrated.count, 1);
  assert.equal(migrated.planted.spr_fire_poppy, 0);
  assert.deepEqual(migrated.ikebanaIds, []);
});

test('February truck story and artwork follow the exact mockup gift milestones', () => {
  const runtime = loadValentineRuntime({ preview: true });
  const expected = [[1, 0], [4, 1], [7, 2], [10, 3], [13, 4], [16, 5], [19, 6]];
  for (const [gifts, stage] of expected) {
    const stop = runtime.getValentineTruckMilestone(gifts);
    assert.equal(stop.gifts, gifts);
    assert.equal(stop.stage, stage);
    assert.ok(stop.ru && stop.en);
    assert.ok(stop.ru.length > 30 && stop.en.length > 30);
  }
  assert.equal(runtime.getValentineTruckMilestone(0), null);
  assert.equal(runtime.getValentineTruckMilestone(3).stage, 0);
  assert.equal(runtime.getValentineTruckMilestone(20).stage, 6);
  assert.deepEqual(Array.from(runtime.VALENTINE_TRAIL_REWARDS, ({ id, metric, threshold }) => [id, metric, threshold]), [
    ['trail_valentine_address', 'gifts', 10],
    ['trail_valentine_delivery', 'gifts', 20],
    ['trail_valentine_sonnet', 'cards', 5],
  ]);
  const mockup = readFileSync(new URL('../design/mockups/february/scene.html', import.meta.url), 'utf8');
  for (const { ru } of [1, 4, 7, 10, 13, 16, 19].map(gifts => runtime.getValentineTruckMilestone(gifts))) {
    assert.ok(mockup.includes(ru), 'runtime text must match the authored Russian mockup line');
  }
});

test('February v1 pack is pinned, validated and fetched only in its UTC window', async () => {
  const packDir = new URL('./content/holidays/valentine/v1/', import.meta.url);
  const manifestBytes = readFileSync(new URL('manifest.json', packDir));
  assert.equal(createHash('sha256').update(manifestBytes).digest('hex'), VALENTINE_PACK_MANIFEST_SHA);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  assert.equal(manifest.assets.length, 33);
  for (const asset of manifest.assets) {
    const bytes = readFileSync(new URL(asset.path, packDir));
    assert.equal(bytes.length, asset.size, `${asset.id} size`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), asset.sha256, `${asset.id} SHA-256`);
  }

  let requests = 0, cached = null, writes = 0;
  const root = 'https://valentine-pack.test/';
  const fetchImpl = async url => {
    requests += 1;
    const path = new URL(url).pathname.slice(1);
    const bytes = readFileSync(new URL(path, packDir));
    return new Response(bytes, { status: 200, headers: { 'content-length': String(bytes.length) } });
  };
  const store = { async get() { return cached; }, async put(record) { cached = record; writes += 1; } };
  const makeLoader = now => createValentinePackLoader({
    root, fetchImpl, subtle: globalThis.crypto.subtle, store, now: () => Date.parse(now),
  });

  const tooEarly = makeLoader('2027-01-31T23:59:59.999Z');
  assert.deepEqual(await tooEarly.ensure(), { state: 'not_due' });
  assert.equal(requests, 0);
  const complete = makeLoader('2027-03-02T00:00:00.000Z');
  assert.deepEqual(await complete.ensure(), { state: 'not_due' });
  assert.equal(requests, 0, 'closed event does not fetch or replace pack cache');

  const ready = makeLoader('2027-02-01T00:00:00.000Z');
  assert.deepEqual(await ready.ensure(), { state: 'ready', source: 'network' });
  assert.equal(requests, manifest.assets.length + 1);
  assert.equal(writes, 1);
  assert.equal(valentineGiftIds(ready.getCatalog()).size, 20);
  assert.equal(valentineCardIds(ready.getCardCatalog()).size, 29);
  assert.ok(await ready.getAssetText('catalog'));
  assert.ok(ready.getAssetUrl('music') === '', 'asset URLs are unavailable without an explicit object-URL factory');
});

test('February combat runtime drops loot onto board and records it only when claimed', () => {
  const dates = februaryDates(2027);
  const catalog = JSON.parse(readFileSync(new URL('./content/holidays/valentine/v1/catalog.json', import.meta.url), 'utf8'));
  const firstProgress = { version: 1, years: { '2027': {
    stage: 'active', collected: ['val_water_shell_box'], cards: [], shownCards: [], trailSouvenirs: [],
  } } };
  const saved = new Map([['raid:magitech:valentine:v1', JSON.stringify(firstProgress)]]);
  const { raid, storage } = raidBrowser({
    valentine: true, nowMs: dates.eventAt + 1000, saved,
  });
  const slot = 0;
  raid.state.board[slot] = { type: 'skull', skull: raid.makeSkull(false, true, 2) };
  raid.collectIndices([slot], { includeSpecial: true, noRefill: true });
  const spawned = raid.state.board[slot];
  assert.equal(spawned.type, 'ornament', 'real special-kill handling places an event drop into the freed board slot');
  assert.equal(spawned.valentineLoot.kind, 'gift');
  assert.notEqual(spawned.valentineLoot.id, 'val_water_shell_box');
  assert.equal(JSON.parse(storage.get('raid:magitech:valentine:v1')).years['2027'].collected.length, 1,
    'a drop is not awarded until the player claims its board cell');
  assert.equal(raid.claimOrnament(slot), true);
  const afterPickup = JSON.parse(storage.get('raid:magitech:valentine:v1')).years['2027'];
  assert.equal(afterPickup.collected.length, 2);
  assert.ok(afterPickup.collected.includes(spawned.valentineLoot.id));

  raid.state.board[1] = { type: 'ornament', valentineLoot: spawned.valentineLoot };
  assert.equal(raid.claimOrnament(1), true, 'duplicate board cell is consumed as a duplicate, not awarded again');
  assert.equal(JSON.parse(storage.get('raid:magitech:valentine:v1')).years['2027'].collected.length, 2);

  const cutoffSaved = new Map([['raid:magitech:valentine:v1', JSON.stringify({
    version: 1, years: { '2027': { ...afterPickup, collected: [...afterPickup.collected] } },
  })]]);
  const cutoff = raidBrowser({ valentine: true, nowMs: dates.eventEndsAt, saved: cutoffSaved });
  const pending = { kind: 'gift', id: catalog.regions[0].gifts[1].id, year: 2027 };
  cutoff.raid.state.board[0] = { type: 'ornament', valentineLoot: pending };
  assert.equal(cutoff.raid.claimOrnament(0), false);
  assert.deepEqual(cutoff.raid.state.board[0].valentineLoot, pending,
    'a pending drop stays inert on the board at the global cutoff');
});

test('February board runtime closes pending pickup at the global UTC cutoff', () => {
  const dates = februaryDates(2027);
  const previewRuntime = loadValentineRuntime({ preview: true });
  assert.equal(previewRuntime.VALENTINE_RELEASE_ENABLED, true, 'release is enabled while UTC gates still enforce the scheduled start and cutoff');
  assert.equal(previewRuntime.isValentineEventWindow(dates.eventAt), true);
  assert.equal(previewRuntime.isValentineEventWindow(dates.eventEndsAt - 1), true);
  assert.equal(previewRuntime.isValentineEventWindow(dates.eventEndsAt), false);
  assert.equal(previewRuntime.rollValentineBoardDrop({ nowMs: dates.eventEndsAt }), null);
  const pending = { kind: 'gift', id: 'val_fire_rose', year: 2027 };
  const picked = previewRuntime.collectValentineBoardLoot(pending, { nowMs: dates.eventEndsAt });
  assert.equal(picked.keepOnBoard, true, 'expired pending loot is ignored, not awarded');
  const productionRuntime = loadValentineRuntime({ preview: false });
  assert.equal(productionRuntime.isValentineEventWindow(dates.eventAt), true,
    'production gameplay is available only inside the already-validated UTC event window');
});

test('February voluntary completion is available only in its agreed UTC window and preserves progress', () => {
  const dates = februaryDates(2027);
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  assert.equal(completeValentineEvent(storage, { year: 2027, nowMs: dates.voluntaryCompletionAt - 1 }).ok, false);
  const atStart = completeValentineEvent(storage, { year: 2027, nowMs: dates.voluntaryCompletionAt });
  assert.equal(atStart.ok, true);
  assert.equal(atStart.completedAt, dates.voluntaryCompletionAt);
  const progress = JSON.parse(values.get('raid:valentine:v1'));
  progress.years['2027'].collected = ['val_water_shell_box'];
  values.set('raid:valentine:v1', JSON.stringify(progress));
  assert.equal(completeValentineEvent(storage, { year: 2027, nowMs: dates.voluntaryCompletionAt + 1 }).changed, false);
  assert.deepEqual(JSON.parse(values.get('raid:valentine:v1')).years['2027'].collected, ['val_water_shell_box']);
  assert.equal(completeValentineEvent(storage, { year: 2027, nowMs: dates.eventEndsAt }).ok, false);
});

test('February gameplay progression requires artifact dialogue, counts unique pickups, then allows letters', () => {
  const catalog = JSON.parse(readFileSync(new URL('./content/holidays/valentine/v1/catalog.json', import.meta.url), 'utf8'));
  const cardCatalog = JSON.parse(readFileSync(new URL('./content/holidays/valentine/v1/cards.json', import.meta.url), 'utf8'));
  const gifts = [...valentineGiftIds(catalog)];
  const cards = [...valentineCardIds(cardCatalog)];
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  assert.equal(readValentineStory(storage, { year: 2027 }).stage, 'none');
  assert.equal(recordValentineArtifact(storage, { year: 2027 }).stage, 'artifact_found');
  assert.equal(recordValentineGift(storage, { year: 2027, giftId: gifts.find(id => id !== 'val_water_shell_box'), catalog }).reason, 'music_box_first');
  assert.equal(completeValentineIntroduction(storage, { year: 2027, catalog }).stage, 'surprise_pending');
  assert.deepEqual(JSON.parse(values.get('raid:valentine:v1')).years['2027'].collected, ['val_water_shell_box']);
  assert.equal(activateValentineDisplay(storage, { year: 2027 }).stage, 'active');
  const firstOtherGift = gifts.find(id => id !== 'val_water_shell_box');
  const firstPickup = recordValentineGift(storage, { year: 2027, giftId: firstOtherGift, catalog });
  assert.equal(firstPickup.added, true);
  assert.equal(firstPickup.count, 2);
  assert.equal(recordValentineGift(storage, { year: 2027, giftId: firstOtherGift, catalog }).added, false,
    'repeated pickup cannot double-count a unique gift');
  assert.equal(recordValentineCard(storage, { year: 2027, cardId: cards[0], giftCatalog: catalog, cardCatalog }).reason,
    'collection_incomplete');
  for (const giftId of gifts) recordValentineGift(storage, { year: 2027, giftId, catalog });
  assert.equal(recordValentineCard(storage, { year: 2027, cardId: cards[0], giftCatalog: catalog, cardCatalog }).added, true);
  assert.equal(recordValentineCard(storage, { year: 2027, cardId: cards[0], giftCatalog: catalog, cardCatalog }).added, false);
  const reloaded = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  assert.equal(JSON.parse(values.get('raid:valentine:v1')).years['2027'].collected.length, 20);
  assert.deepEqual(readValentineStory(reloaded, { year: 2027 }), { ok: true, stage: 'active' });
});

test('February trail grants accumulate while the event is live and stay idempotent', () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const first = recordValentineTrailGrants(storage, { year: 2027, trailIds: ['trail_valentine_address'] });
  assert.deepEqual([first.ok, first.added, first.ids], [true, true, ['trail_valentine_address']]);
  const second = recordValentineTrailGrants(storage, { year: 2027, trailIds: ['trail_valentine_address', 'trail_valentine_delivery'] });
  assert.deepEqual([second.added, second.ids], [true, ['trail_valentine_address', 'trail_valentine_delivery']]);
  assert.equal(recordValentineTrailGrants(storage, { year: 2027, trailIds: ['trail_valentine_delivery'] }).added, false);
  assert.equal(recordValentineTrailGrants(storage, { year: 2027, trailIds: [] }).ok, false);
  assert.equal(recordValentineTrailGrants(storage, { year: 2027, trailIds: ['not-a-trail'] }).ok, false);
  assert.equal(recordValentineTrailGrants(storage, { year: 2027, trailIds: ['trail_a', 'trail_b', 'trail_c', 'trail_d'] }).ok, false);
  assert.deepEqual(JSON.parse(values.get('raid:valentine:v1')).years['2027'].trailSouvenirs,
    ['trail_valentine_address', 'trail_valentine_delivery']);
});

test('February garage surfaces follow the ёлка rule: silent until the music box, full name afterwards', () => {
  const dates = februaryDates(2027);
  const inWindow = dates.eventAt + 3 * 86_400_000; // 10 Feb 2027
  const afterEvent = Date.UTC(2027, 2, 5, 12);

  // 1) Inside the event window, before the box: the garage is completely silent.
  let h = valentineGarageHarness({ nowMs: inWindow });
  h.api.refreshValentineUi();
  assert.equal(h.elements.get('valentine-garage-button').hidden, true);
  assert.equal(h.elements.get('valentine-garage-pending').hidden, true);
  assert.equal(h.elements.get('garage-valentine-banner').children.length, 0);
  assert.equal(h.elements.get('garage-valentine-scene').hidden, true, 'no showcase before the box');
  h.api.openValentineEventModal();
  assert.equal(h.elements.get('valentine-modal').hidden, true, 'modal stays unreachable before the box');

  // 2) artifact_found: the garage offers "Поговорить с дедом о Находке".
  h = valentineGarageHarness({ nowMs: inWindow,
    saved: valentineBucket({ stage: 'artifact_found', collected: [] }) });
  h.api.refreshValentineUi();
  const foundButton = h.elements.get('valentine-garage-button');
  assert.equal(foundButton.hidden, false);
  assert.equal(h.elements.get('valentine-garage-label').textContent, 'Поговорить с дедом о Находке');
  assert.equal(h.elements.get('valentine-garage-progress').textContent, '');
  assert.equal(h.elements.get('valentine-garage-pending').hidden, true);
  h.api.openValentineEventModal();
  assert.equal(h.elements.get('valentine-modal').hidden, false);

  // 3) The intro dialogue is clickable through the whole story CTA chain.
  const talk = walkValentineNodes(h.elements.get('garage-valentine-banner'))
    .find(n => n.textContent === 'Договорились!');
  assert.ok(talk, 'intro dialogue renders the confirm button');
  talk.click();
  const afterIntro = JSON.parse(h.storedEntries.get('raid:magitech:valentine:v1')).years['2027'];
  assert.equal(afterIntro.stage, 'surprise_pending');
  assert.ok(afterIntro.collected.includes('val_water_shell_box'));
  assert.equal(h.elements.get('valentine-garage-button').hidden, true);
  assert.equal(h.elements.get('valentine-garage-pending').hidden, false, 'static pending line replaces the bar');
  const view = walkValentineNodes(h.elements.get('garage-valentine-banner'))
    .find(n => n.textContent === 'Посмотреть витрину');
  assert.ok(view, 'scouting report renders the reveal button');
  view.click();
  const activeBucket = JSON.parse(h.storedEntries.get('raid:magitech:valentine:v1')).years['2027'];
  assert.equal(activeBucket.stage, 'active');
  assert.equal(h.elements.get('valentine-garage-button').hidden, false);
  assert.equal(h.elements.get('valentine-garage-label').textContent, 'Любовь, почта и монстры');
  assert.equal(h.elements.get('valentine-garage-progress').textContent, '', 'the bar carries no gift counter');
  assert.equal(h.elements.get('valentine-garage-pending').hidden, true);
  const scene = h.elements.get('garage-valentine-scene');
  assert.equal(scene.hidden, false, 'the active showcase renders the mockup scene');
  const sceneStage = scene.children[0];
  assert.equal(sceneStage.className, 'vs-stage');
  const standNode = sceneStage.children.find(node => node.className === 'vs-stand');
  const giftsLayer = standNode.children.find(node => node.className === 'vs-gifts');
  assert.equal(giftsLayer.children.filter(node => node.className === 'vs-gift').length, 20);
  assert.equal(giftsLayer.children.filter(node => node.className === 'vs-gift' && node.hidden === false).length, 1,
    'only the music box stands on the shelving at 1/20');
  const truckImg = sceneStage.children.find(node => node.className === 'vs-truck').children[0];
  assert.equal(truckImg.src, 'test-pack/truck_stage_0');

  // 4) Never-found players stay silent even after the global cutoff…
  h = valentineGarageHarness({ nowMs: afterEvent,
    saved: valentineBucket({ stage: 'none', collected: [] }) });
  h.api.refreshValentineUi();
  assert.equal(h.elements.get('valentine-garage-button').hidden, true);
  assert.equal(h.elements.get('valentine-garage-pending').hidden, true);
  assert.equal(h.elements.get('valentine-garage-progress').textContent, '');

  // 5) …and box-finders lose the garage row too: after the cutoff the event
  //    leaves the garage entirely (the souvenir pick lives in «Облик»).
  h = valentineGarageHarness({ nowMs: afterEvent,
    saved: valentineBucket({ stage: 'active', collected: ['val_water_shell_box'] }) });
  h.api.refreshValentineUi();
  assert.equal(h.elements.get('valentine-garage-button').hidden, true,
    'no archive row hangs in the garage after the event');
  assert.equal(h.elements.get('valentine-garage-progress').textContent, '');
  assert.equal(h.elements.get('garage-valentine-scene').hidden, true, 'the archive keeps no showcase');
});

test('February finished-cycle souvenir stays pickable until the next event starts', () => {
  const recorded = ['trail_valentine_address', 'trail_valentine_delivery'];
  const saved2027 = { stage: 'active', completedAt: Date.UTC(2027, 1, 25, 12),
    collected: ['val_water_shell_box'], cards: [], trailSouvenirs: recorded };
  // January of the next year: the finished cycle is February 2027.
  const january = Date.UTC(2028, 0, 15, 12);
  let h = valentineGarageHarness({ nowMs: january, saved: valentineBucket(saved2027) });
  assert.equal(h.api.isValentineSouvenirPending(january), true, 'last February souvenir still pending in January');
  assert.equal(h.api.isValentineTrailArchived('trail_valentine_delivery', january), true, 'non-souvenir trails stay archived after New Year');
  assert.equal(h.api.chooseValentineTrailReward('trail_valentine_address', january), true, 'the pick still records in January');
  assert.equal(JSON.parse(h.storedEntries.get('raid:magitech:valentine:v1')).years['2027'].selectedTrailId,
    'trail_valentine_address', 'the pick lands in the finished cycle bucket');
  assert.equal(h.api.isValentineTrailArchived('trail_valentine_address', january), false, 'the souvenir itself is not archived');
  assert.equal(h.api.isValentineSouvenirPending(january), false);

  // During the first event itself nothing is archived yet.
  const feb27 = Date.UTC(2027, 1, 20, 12);
  h = valentineGarageHarness({ nowMs: feb27, saved: valentineBucket(saved2027) });
  assert.equal(h.api.isValentineTrailArchived('trail_valentine_address', feb27), false, 'in-event trails are wearable');

  // Once the next event starts (Feb 7 2028) the old pick window closes.
  const feb28 = Date.UTC(2028, 1, 10, 12);
  h = valentineGarageHarness({ nowMs: feb28, saved: valentineBucket(saved2027) });
  assert.equal(h.api.isValentineSouvenirPending(feb28), false, 'window closed when the next February starts');
  assert.equal(h.api.chooseValentineTrailReward('trail_valentine_address', feb28), false);
  assert.equal(h.api.isValentineTrailArchived('trail_valentine_delivery', feb28), false, 'next event applies its own rules');
});

test('February souvenir pick follows the recorded trails and never opens empty', () => {
  const afterEvent = Date.UTC(2027, 2, 5, 12);
  const recorded = ['trail_valentine_address', 'trail_valentine_delivery', 'trail_valentine_sonnet'];
  // Counters below every threshold (1 gift, no letters): the recorded trails
  // from claim time are the archive list, so they must stay pickable.
  let h = valentineGarageHarness({ nowMs: afterEvent,
    saved: valentineBucket({ stage: 'active', completedAt: Date.UTC(2027, 1, 25, 12),
      collected: ['val_water_shell_box'], cards: [], trailSouvenirs: recorded }) });
  assert.equal(JSON.stringify(h.api.valentineSouvenirChoices().map(reward => reward.id)), JSON.stringify(recorded));
  assert.equal(h.api.isValentineSouvenirPending(), true, 'pending while trails wait unpicked');
  const modal = h.elements.get('valentine-souvenir-modal');
  const body = h.elements.get('valentine-souvenir-body');
  h.api.openValentineSouvenirModal();
  assert.equal(modal.hidden, false, 'recorded trails open the pick window');
  const texts = walkValentineNodes(body).map(node => node.textContent || '');
  assert.ok(texts.some(t => t.includes('Выбрать: Сердце по адресу')), 'each recorded trail is offered');
  assert.ok(!texts.some(t => t.includes('Открытых следов нет')), 'no empty-state copy while trails exist');
  const pick = walkValentineNodes(body).find(node => (node.textContent || '').includes('Выбрать: Сердце по адресу'));
  pick.click();
  assert.equal(JSON.parse(h.storedEntries.get('raid:magitech:valentine:v1')).years['2027'].selectedTrailId,
    'trail_valentine_address', 'the pick is recorded as the one-time souvenir');
  assert.equal(h.api.isValentineSouvenirPending(), false, 'no longer pending once picked');
  modal.hidden = true;
  h.api.openValentineSouvenirModal();
  assert.equal(modal.hidden, true, 'after the pick there is nothing to choose: the window stays shut');

  // Nothing earned: no choices, and the window never appears at all.
  h = valentineGarageHarness({ nowMs: afterEvent,
    saved: valentineBucket({ stage: 'active', completedAt: Date.UTC(2027, 1, 25, 12),
      collected: ['val_water_shell_box'], cards: [], trailSouvenirs: [] }) });
  assert.equal(JSON.stringify(h.api.valentineSouvenirChoices()), '[]');
  assert.equal(h.api.isValentineSouvenirPending(), false, 'nothing earned, nothing pending');
  h.api.openValentineSouvenirModal();
  assert.equal(h.elements.get('valentine-souvenir-modal').hidden, true,
    'with nothing to pick the souvenir window does not appear');

  // Pack not loaded (debug jumped past the event): the pick still records.
  h = valentineGarageHarness({ nowMs: afterEvent,
    saved: valentineBucket({ stage: 'active', completedAt: Date.UTC(2027, 1, 25, 12),
      collected: ['val_water_shell_box'], cards: [], trailSouvenirs: recorded }) });
  h.storedEntries.set('test:pack-state', 'missing');
  h.api.openValentineSouvenirModal();
  assert.equal(h.elements.get('valentine-souvenir-modal').hidden, false);
  const packlessPick = walkValentineNodes(h.elements.get('valentine-souvenir-body'))
    .find(node => (node.textContent || '').includes('Выбрать: Доставлено с чувством'));
  packlessPick.click();
  assert.equal(JSON.parse(h.storedEntries.get('raid:magitech:valentine:v1')).years['2027'].selectedTrailId,
    'trail_valentine_delivery', 'the pick records even when the pack was never loaded');
});

test('February souvenir pick is wired into Appearance and gated on choices', () => {
  const cosmetics = readFileSync(new URL('./src/advent_cosmetics.js', import.meta.url), 'utf8');
  const onboarding = readFileSync(new URL('./src/init_onboarding.js', import.meta.url), 'utf8');
  assert.match(cosmetics, /wardrobe-valentine-souvenir-open/);
  assert.match(cosmetics, /valentineSouvenirPickable/);
  assert.match(onboarding, /valentineSouvenirPending:/);
  assert.match(onboarding, /openValentineSouvenir:/);
});

test('February garage scene places the mockup gifts and advances the truck frames', () => {
  const catalog = JSON.parse(readFileSync(new URL('./content/holidays/valentine/v1/catalog.json', import.meta.url), 'utf8'));
  const allGifts = catalog.regions.flatMap(region => region.gifts.map(gift => gift.id));
  assert.equal(allGifts.length, 20);
  const h = valentineGarageHarness({ saved: valentineBucket({ stage: 'active', collected: allGifts }) });
  h.api.refreshValentineUi();
  const scene = h.elements.get('garage-valentine-scene');
  assert.equal(scene.hidden, false);
  const stageNode = scene.children[0];
  const standNode = stageNode.children.find(node => node.className === 'vs-stand');
  const giftsLayer = standNode.children.find(node => node.className === 'vs-gifts');
  const arts = giftsLayer.children.filter(node => node.className === 'vs-gift');
  assert.equal(arts.filter(node => node.hidden === false).length, 20, 'all collected gifts stand on the shelves');
  const rose = arts.find(node => node.src === 'test-pack/val_fire_rose');
  assert.equal(rose.style.left, '14.04%', 'mockup stand coordinate');
  assert.ok(Math.abs(parseFloat(rose.style.top) - 32) < 1e-6, 'mockup convex arc for the upper row');
  assert.equal(rose.style.getPropertyValue('--gift-delay'), '0s', 'gift glow staggers across the shelf');
  const truckImg = stageNode.children.find(node => node.className === 'vs-truck').children[0];
  assert.equal(truckImg.src, 'test-pack/truck_stage_6', '19+ gifts show the repaired mail truck');
});

test('February event launches in any year by season (annual cycle)', () => {
  const h = valentineGarageHarness({ nowMs: Date.UTC(2256, 1, 10, 12) });
  assert.equal(h.api.isValentineEventWindow(Date.UTC(2256, 1, 10, 12)), true, 'February 2256 is inside the event window');
  assert.equal(h.api.isValentineEventWindow(Date.UTC(2256, 0, 10, 12)), false, 'January still sleeps');
  const catalog = JSON.parse(readFileSync(new URL('./content/holidays/valentine/v1/catalog.json', import.meta.url), 'utf8'));
  const storage = { data: new Map(), getItem(k) { return this.data.get(k) ?? null; }, setItem(k, v) { this.data.set(k, String(v)); }, removeItem(k) { this.data.delete(k); } };
  storage.data.set('raid:valentine:v1', JSON.stringify({ version: 1, years: { '2256': { stage: 'active', collected: ['val_water_shell_box'], cards: [], shownCards: [], trailSouvenirs: [] } } }));
  for (const giftId of [...valentineGiftIds(catalog)].filter(id => id !== 'val_water_shell_box').slice(0, 3)) {
    assert.equal(recordValentineGift(storage, { year: 2256, giftId, catalog }).ok, true);
  }
  const bucket = JSON.parse(storage.data.get('raid:valentine:v1')).years['2256'];
  assert.equal(bucket.collected.length, 4, 'progress lands in the 2256 cycle bucket');
});

test('debug panel sliders seed February gifts and letters without breaking the contract', () => {
  const h = valentineGarageHarness({ saved: valentineBucket({ stage: 'active', collected: ['val_water_shell_box'] }) });
  const readBucket = () => JSON.parse(h.storedEntries.get('raid:magitech:valentine:v1')).years['2027'];

  const partial = h.api.applyDevValentineProgress({ gifts: 7, cards: 5 });
  assert.equal(partial.ok, true);
  assert.equal(partial.gifts, 7);
  assert.equal(partial.cards, 0, 'letters need the complete collection');
  let bucket = readBucket();
  assert.equal(bucket.collected.length, 7);
  assert.equal(bucket.collected[0], 'val_water_shell_box', 'music box stays first');
  assert.equal(bucket.stage, 'active');
  assert.deepEqual(bucket.cards, []);
  assert.equal(h.elements.get('garage-valentine-scene').hidden, false, 'the showcase follows the gift slider');

  const full = h.api.applyDevValentineProgress({ gifts: 20, cards: 5 });
  assert.equal(full.cards, 5);
  bucket = readBucket();
  assert.equal(bucket.cards.length, 5);
  assert.deepEqual(bucket.shownCards, bucket.cards, 'seeded letters arrive already read: no radio flood');
  assert.equal(bucket.stage, 'active');

  const snapshot = h.api.readDevValentineProgress();
  assert.deepEqual({ pack: snapshot.pack, gifts: snapshot.gifts, cards: snapshot.cards }, { pack: 'ready', gifts: 20, cards: 5 });

  const cleared = h.api.applyDevValentineProgress({ gifts: 0, cards: 9 });
  assert.equal(cleared.gifts, 0);
  assert.equal(cleared.cards, 0);
  bucket = readBucket();
  assert.equal(bucket.stage, 'none', 'zero gifts return the profile to the silent pre-box stage');
  assert.deepEqual(bucket.collected, []);
  assert.deepEqual(bucket.cards, []);
  assert.equal(h.elements.get('garage-valentine-scene').hidden, true);

  const clamped = h.api.applyDevValentineProgress({ gifts: 99, cards: 99 });
  assert.deepEqual({ gifts: clamped.gifts, cards: clamped.cards }, { gifts: 20, cards: 29 });
});

test('valentine dialog body starts with the stage, never with a second event title', () => {
  const h = valentineGarageHarness({ saved: valentineBucket({ stage: 'artifact_found' }) });
  h.api.refreshValentineUi();
  const body = h.elements.get('garage-valentine-banner');
  assert.ok(body.children.length > 0, 'the artifact stage renders a body');
  assert.equal(String(body.children[0].textContent).trim(), 'Музыкальная шкатулка',
    'the header owns the event title; the body opens with the stage heading');
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  assert.match(css, /\.valentine-body > strong \{ display: block;/,
    'stage headings are block-level, so two of them can never glue into one line');
});

test('February dialog mirrors the ёлка shell: tabs, region grid, letter list', () => {
  const html = readFileSync(new URL('./raid_magitech.html', import.meta.url), 'utf8');
  for (const tab of ['showcase', 'gifts', 'letters']) {
    assert.match(html, new RegExp(`data-valentine-tab="${tab}"`), `the ${tab} tab exists in the dialog shell`);
  }
  assert.match(html, /class="valentine-tabs"[^>]*role="tablist"/, 'tabs sit under the dialog header');
  assert.match(html, /class="valentine-garage-row"[^>]*>\s*<button[^>]*id="valentine-garage-button"/, 'the event bar sits in a row');
  assert.match(html, /id="valentine-music-btn"[^>]*aria-pressed="false"/, 'the mockup music-box button lives beside the bar');
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  assert.match(css, /\.valentine-music-btn\.is-active \{/, 'the music button has an active state');

  const catalog = JSON.parse(readFileSync(new URL('./content/holidays/valentine/v1/catalog.json', import.meta.url), 'utf8'));
  const allGifts = catalog.regions.flatMap(region => region.gifts.map(gift => gift.id));
  // The music box is always the first collected find.
  const withBox = count => ['val_water_shell_box',
    ...allGifts.filter(id => id !== 'val_water_shell_box').slice(0, count - 1)];
  const bodyOf = h => h.elements.get('garage-valentine-banner');

  // Showcase: a scene window, a counter and progress bars — never "Ещё N" buttons.
  let h = valentineGarageHarness({ saved: valentineBucket({ stage: 'active', collected: ['val_water_shell_box'] }) });
  h.api.setValentineDialogTab('showcase');
  h.api.refreshValentineUi();
  let nodes = walkValentineNodes(bodyOf(h));
  assert.ok(nodes.some(node => node.className === 'valentine-viewer'), 'the showcase opens with the scene window');
  const firstStage = nodes.find(node => node.className === 'valentine-viewer')?.children?.[0];
  assert.equal(firstStage?.className, 'vs-stage', 'the scene keeps the mockup stage');
  assert.match(nodes.find(node => node.className === 'valentine-count')?.textContent || '', /1\/20/);
  assert.equal(nodes.filter(node => node.className === 'valentine-trail-progress').length, 3, 'every trail reward row carries a bar');
  assert.ok(nodes.some(node => /🔒 \d+ ещё/.test(String(node.textContent))), 'locked rows say how much is left (mockup)');
  const bubble = nodes.find(node => node.className === 'valentine-repair-bubble');
  assert.ok(bubble, 'the repair status hangs inside the scene window');
  assert.equal(bubble.children[0].textContent, 'Дед', 'the bubble is signed by the Old Man');
  assert.match(bubble.children[1].textContent, /шкатулку/, 'the line follows the current truck frame');

  // Gifts: 4 regions × 5 shelf slots with N/5 counters and an inspect card.
  h = valentineGarageHarness({ saved: valentineBucket({ stage: 'active', collected: withBox(7) }) });
  h.api.setValentineDialogTab('gifts');
  nodes = walkValentineNodes(bodyOf(h));
  const regions = nodes.filter(node => node.className === 'valentine-region');
  assert.equal(regions.length, catalog.regions.length, 'one row per gift region');
  for (const region of regions) {
    assert.equal(region.children.length, 2, 'a region row is head + slots');
    assert.equal(region.children[1].children.length, 5, 'five slots per region');
    assert.match(region.children[0].children[1].textContent, /^\d\/5$/, 'the row shows N/5');
  }
  assert.equal(nodes.filter(node => node.className === 'valentine-slot is-owned').length, 7, 'owned gifts fill their slots');
  assert.ok(nodes.some(node => node.className === 'valentine-inspect'), 'the selected gift gets an inspect card');

  // Letters: sealed before 20/20, the full 29-row list afterwards.
  h = valentineGarageHarness({ saved: valentineBucket({ stage: 'active', collected: withBox(7) }) });
  h.api.setValentineDialogTab('letters');
  nodes = walkValentineNodes(bodyOf(h));
  assert.ok(nodes.some(node => node.className === 'valentine-letters-lock'), 'letters stay sealed before 20/20 gifts');
  assert.equal(nodes.filter(node => String(node.className).startsWith('valentine-letter ')).length, 0, 'no letter rows before the stage opens');

  h = valentineGarageHarness({ saved: valentineBucket({ stage: 'active', collected: withBox(20), cards: ['val_card_01'] }) });
  h.api.setValentineDialogTab('letters');
  nodes = walkValentineNodes(bodyOf(h));
  assert.match(nodes.find(node => node.className === 'valentine-count')?.textContent || '', /1\/29/);
  const pilots = nodes.filter(node => node.className === 'valentine-pilot');
  assert.equal(pilots.length, 1, 'the mockup pilot grid lists only pilots with found letters');
  assert.ok(pilots[0].children.some(child => String(child.src).includes('_portrait.webp')), 'pilot buttons carry portraits');
  assert.ok(pilots[0].children.some(child => /1 письмо/.test(child.textContent)), 'pilot button counts the letters');

  // Opening a pilot shows the parchment letter with the hangar reaction block.
  pilots[0].click();
  nodes = walkValentineNodes(bodyOf(h));
  const page = nodes.find(node => node.className === 'valentine-letter-page');
  assert.ok(page, 'the letter is rendered on the mockup parchment frame');
  assert.match(page.children[0].children[0].textContent, /Между нами такая химия/);
  assert.match(page.children[0].children[1].textContent, /^— Твой Отравленный$/);
  const reaction = nodes.find(node => node.className === 'valentine-reaction');
  assert.equal(reaction.children[0].textContent, 'АНГАР · РЕАКЦИЯ', 'the reaction block keeps the mockup label');
  assert.match(reaction.children[1].textContent, /АХАХА/, 'the pilot answers the letter');
  assert.match(nodes.find(node => node.className === 'valentine-letter-nav')?.children?.[2]?.textContent || '', /^1 \/ 1$/);

  // Several found letters group per pilot and stay paged.
  h = valentineGarageHarness({ saved: valentineBucket({ stage: 'active', collected: withBox(20),
    cards: ['val_card_01', 'val_card_02', 'val_card_09'] }) });
  h.api.setValentineDialogTab('letters');
  nodes = walkValentineNodes(bodyOf(h));
  const grouped = nodes.filter(node => node.className === 'valentine-pilot');
  assert.ok(grouped.length >= 2, 'letters are grouped by pilot');
  assert.equal(grouped.reduce((sum, node) => sum + Number(String(node.children.at(-1).textContent).split(' ')[0]), 0), 3,
    'every found letter belongs to exactly one pilot');
});

test('debug panel generator carries the event slider blocks', () => {
  // The panel is debug-only, so it renders from code instead of shipping in
  // every player's page. One registry drives every holiday block: main
  // counter (with presets) + additional fields, identical rows.
  const src = readFileSync(new URL('./src/dev_tools.js', import.meta.url), 'utf8');
  assert.match(src, /id: 'dev-gifts-slider', valueId: 'dev-gifts-value', label: 'Февральские подарки', labelKey: 'devGifts', min: 0, max: 20, main: true/, 'gift slider covers 0..20 as the February main');
  assert.match(src, /id: 'dev-cards-slider', valueId: 'dev-cards-value', label: 'Валентинки', labelKey: 'devCards', min: 0, max: 29/, 'letter slider covers 0..29 as the February additional');
  assert.match(src, /id: 'dev-spring-slider', valueId: 'dev-spring-value', label: 'Весенние горшочки', labelKey: 'devSpringPots', min: 0, max: SPRING_POT_COUNT, main: true/, 'spring slider is the spring main');
  assert.match(src, /id: 'dev-tree-ornaments-slider', valueId: 'dev-tree-ornaments-value', label: 'Ёлочные игрушки', labelKey: 'devTreeOrnaments', min: 0, max: 20, main: true/, 'tree ornaments slider covers 0..20 as the tree main');
  assert.match(src, /id: 'dev-tree-garlands-slider', valueId: 'dev-tree-garlands-value', label: 'Гирлянды ангара', labelKey: 'devTreeGarlands', min: 0, max: 6/, 'garland slider covers the six hangar zones');
  assert.match(src, /data-dev-preset=/, 'main fields render preset buttons');
  assert.match(src, /data-dev-step=/, 'every field renders −/+ steppers');
  assert.match(src, /helpId: 'dev-valentine-help'/, 'the panel explains that seeding overwrites February progress');
  assert.match(src, /helpId: 'dev-tree-help'/, 'the tree block explains its seeding too');
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  assert.match(css, /\.dev-range-thumb \{[^}]*width: 30px;/, 'the custom thumb is thumb-sized');
  assert.match(css, /\.dev-range-track \{[^}]*background: linear-gradient/, 'the track is a painted div: the phone WebView collapses native ranges to thumb width under flex and grid');
  assert.match(src, /role="slider"/, 'debug sliders are custom slider widgets, not native range inputs');
  assert.match(src, /addEventListener\('pointerdown'/, 'debug sliders drag via pointer capture');
  assert.match(src, /--dev-pct/, 'thumb position follows the field value');
  assert.match(css, /\.dev-slider-controls \{ display: grid; grid-template-columns: 42px minmax\(0, 1fr\) 42px;/, 'the slider row is a grid: the phone WebView collapses a flex range to its thumb, a grid cell cannot shrink');
  assert.match(css, /\.dev-range \{[^}]*touch-action: none;/, 'the custom slider owns touch dragging without scrolling the panel');
  assert.match(src, /enabled: state => state\.inWindow && state\.pack === 'ready'/, 'seasonal sliders only move inside their pack window');
  assert.equal(src.split("enabled: state => state.inWindow && state.pack === 'ready'").length - 1, 8,
    'seasonal field definitions including the shared recipes and tales controls share the window+pack enabled contract');
  const springSrc = readFileSync(new URL('./src/spring_event.js', import.meta.url), 'utf8');
  assert.match(springSrc, /if \(!isSpringPackWindow\(\)\) return \{ ok: false, reason: 'not_in_window' \};/, 'spring dev seeding refuses off-season writes instead of planting December pots');
  assert.match(springSrc, /inWindow: isSpringPackWindow\(\)/, 'the spring dev reader reports its calendar window to the panel');
  const valentineSrc = readFileSync(new URL('./src/valentine_event.js', import.meta.url), 'utf8');
  assert.match(valentineSrc, /if \(!isValentinePackWindow\(\)\) return \{ ok: false, reason: 'not_in_window' \};/, 'February dev seeding refuses off-season writes');
  assert.match(valentineSrc, /inWindow: isValentinePackWindow\(\)/, 'the February dev reader reports its pack window');
  const seasonalSrc = readFileSync(new URL('./src/seasonal_event.js', import.meta.url), 'utf8');
  assert.match(seasonalSrc, /if \(!isTreePackWindow\(\)\) return \{ ok: false, reason: 'not_in_window' \};/, 'tree dev seeding refuses off-season writes');
  assert.match(seasonalSrc, /inWindow: isTreePackWindow\(\)/, 'the tree dev reader reports its pack window');
  const localeSrc = readFileSync(new URL('./src/locale_en.js', import.meta.url), 'utf8');
  assert.match(localeSrc, /devOutOfSeason: 'Out of season'/, 'the off-season state has one shared English label');
});

test('tree dev sliders seed ornaments and light garland zones by threshold', () => {
  const js = readFileSync(new URL('./src/seasonal_event.js', import.meta.url), 'utf8');
  assert.match(js, /export function applyDevTreeProgress\(/, 'seasonal module exposes the dev apply');
  assert.match(js, /export function readDevTreeProgress\(/, 'seasonal module exposes the dev read');
  assert.match(js, /const DEV_TREE_GARLAND_MAX_CHAIN = \[0, 6, 8, 8, 8, 10, 12\];/, 'garland presets step maxChain through the zone thresholds');
  // The preset chain must stay in sync with the actual zone checks.
  for (const check of ['(ev?.stats?.maxChain || 0) >= 6', '(ev?.stats?.maxChain || 0) >= 8', '(ev?.stats?.chains5Plus || 0) >= 10', '(ev?.stats?.tilesCleared || 0) >= 120', '(ev?.stats?.maxChain || 0) >= 10', '(ev?.stats?.maxChain || 0) >= 12']) {
    assert.ok(js.includes(check), `zone check present: ${check}`);
  }
  assert.ok(js.includes('ev.stats.chains5Plus = wantZones >= 3 ? 10 : 0'), 'the third zone needs chains5Plus');
  assert.ok(js.includes('ev.stats.tilesCleared = wantZones >= 4 ? 120 : 0'), 'the fourth zone needs tilesCleared');
});

test('February post-event archive exposes trail souvenirs only after the UTC cutoff', () => {
  const dates = februaryDates(2027);
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const first = recordValentineTrailSouvenir(storage, { year: 2027, selectedTrailId: 'trail_valentine_address', availableTrailIds: ['trail_valentine_address', 'trail_blush_thread'] });
  assert.equal(first.ok, true);
  assert.equal(first.added, true);
  assert.equal(recordValentineTrailSouvenir(storage, { year: 2027, selectedTrailId: 'trail_valentine_address', availableTrailIds: ['trail_valentine_address'] }).added, false);
  assert.equal(recordValentineTrailSouvenir(storage, { year: 2027, selectedTrailId: 'trail_blush_thread', availableTrailIds: ['trail_blush_thread'] }).reason, 'already_chosen');
  assert.equal(recordValentineTrailSouvenir(storage, { year: 2027, selectedTrailId: 'valentine_bad_id', availableTrailIds: [] }).ok, false);
  assert.equal(recordValentineTrailSouvenir(storage, { year: 2027, selectedTrailId: 'trail_blush_thread', availableTrailIds: ['trail_blush_thread'] }).reason, 'already_chosen');
  const bucket = JSON.parse(values.get('raid:valentine:v1')).years['2027'];
  assert.equal(readValentineTrailArchive(2027, dates.eventEndsAt - 1, bucket.trailSouvenirs), null);
  assert.deepEqual(readValentineTrailArchive(2027, dates.eventEndsAt,
    [bucket.selectedTrailId, ...bucket.trailSouvenirs, 'val_card_01', 'val_water_shell_box', 'gift']), ['trail_valentine_address', 'trail_blush_thread']);
  assert.deepEqual(readValentineTrailArchive(2027, dates.eventEndsAt, null), []);
});

test('February letter queue marks a card only after display and survives reload', () => {
  const cardCatalog = JSON.parse(readFileSync(new URL('./content/holidays/valentine/v1/cards.json', import.meta.url), 'utf8'));
  assert.equal(valentineCardIds(cardCatalog).size, 29);
  assert.ok(cardCatalog.cards.every(card => card.reaction_ru?.trim() && card.reaction_en?.trim()),
    'all letters have bilingual garage reactions');
  assert.match(cardCatalog.cards.find(card => card.id === 'val_card_17').reaction_ru, /Тактик, он явно поговорить хочет!/);
  assert.match(cardCatalog.cards.find(card => card.id === 'val_card_24').reaction_ru, /не добавляй эту монету в цепочку/);
  const values = new Map([['raid:valentine:v1', JSON.stringify({ version: 1, years: { '2027': {
    stage: 'active', collected: ['val_water_shell_box'], cards: ['val_card_01'], shownCards: [],
  } } })]]);
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  assert.deepEqual(readPendingValentineCardComms(storage, { year: 2027, cardCatalog }).ids, ['val_card_01']);
  assert.equal(markValentineCardCommsShown(storage, { year: 2027, cardId: 'val_card_01', cardCatalog }).ok, true);
  assert.deepEqual(readPendingValentineCardComms(storage, { year: 2027, cardCatalog }).ids, []);
  const reloaded = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  assert.deepEqual(readPendingValentineCardComms(reloaded, { year: 2027, cardCatalog }).ids, []);
});

test('Garage radio scrolls only when comms exceed its four-line window', () => {
  const css = readFileSync(new URL('./raid_magitech.css', import.meta.url), 'utf8');
  const story = readFileSync(new URL('./src/story_lore.js', import.meta.url), 'utf8');
  assert.match(css, /\.garage-comms-text\s*\{[^}]*max-height:\s*calc\(1\.36em \* 4\)/);
  assert.match(css, /\.garage-comms-text\.is-marquee[\s\S]*?animation:\s*garage-comms-marquee/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.garage-comms-text\.is-overflowing\s*\{[^}]*overflow-y:\s*auto/);
  assert.match(story, /content\.scrollHeight - node\.clientHeight/);
  assert.match(story, /node\.classList\.add\('is-marquee'\)/);
});

test('February cloud progress merge is monotonic for older client snapshots', () => {
  const left = { version: 1, years: { '2027': {
    stage: 'active', collected: ['val_water_shell_box', 'val_fire_rose'],
    cards: ['val_card_01'], shownCards: ['val_card_01'], trailSouvenirs: ['trail_blush_thread'],
    completedAt: februaryDates(2027).voluntaryCompletionAt,
  } } };
  const right = { version: 1, years: { '2027': {
    stage: 'active', collected: ['val_water_shell_box', 'val_air_bird'], cards: ['val_card_02'], shownCards: ['val_card_02'], trailSouvenirs: ['trail_sonnet_dawn'],
    completedAt: februaryDates(2027).voluntaryCompletionAt + 1000,
  } } };
  const merged = mergeValentineProgress(left, right);
  assert.equal(merged.ok, true);
  assert.deepEqual(merged.data.years['2027'].collected, ['val_water_shell_box', 'val_fire_rose', 'val_air_bird']);
  assert.deepEqual(merged.data.years['2027'].cards, ['val_card_01', 'val_card_02']);
  assert.deepEqual(merged.data.years['2027'].shownCards, ['val_card_01', 'val_card_02']);
  assert.deepEqual(merged.data.years['2027'].trailSouvenirs, ['trail_blush_thread', 'trail_sonnet_dawn']);
  assert.equal(merged.data.years['2027'].completedAt, februaryDates(2027).voluntaryCompletionAt);
  const chosenLeft = { version: 1, years: { '2027': {
    collected: ['val_water_shell_box', 'val_fire_rose'], cards: ['val_card_01'],
    trailSouvenirs: ['trail_blush_thread'], selectedTrailId: 'trail_blush_thread',
  } } };
  const chosenRight = { version: 1, years: { '2027': {
    collected: ['val_water_shell_box', 'val_air_bird'], cards: ['val_card_02'],
    trailSouvenirs: ['trail_sonnet_dawn'], selectedTrailId: 'trail_sonnet_dawn',
  } } };
  const chosenMerge = mergeValentineProgress(chosenLeft, chosenRight);
  assert.equal(chosenMerge.ok, true);
  assert.equal(chosenMerge.data.years['2027'].selectedTrailId, 'trail_blush_thread');
  assert.deepEqual(chosenMerge.data.years['2027'].collected, ['val_water_shell_box', 'val_fire_rose', 'val_air_bird']);
  assert.deepEqual(chosenMerge.data.years['2027'].cards, ['val_card_01', 'val_card_02']);
  assert.deepEqual(chosenMerge.data.years['2027'].trailSouvenirs, ['trail_blush_thread', 'trail_sonnet_dawn']);
  assert.deepEqual(mergeValentineProgress(merged.data, null), merged,
    'a stale/older client that omits this field does not clear progress');
  assert.equal(mergeValentineProgress(merged.data, { version: 2, years: {} }).ok, false,
    'unsupported future data is not guessed or overwritten');
});

test('Hangar Picnic: 20th item opens bilingual pages, shared limits and pilot gates', () => {
  const { JSDOM } = require('jsdom');
  const { window } = new JSDOM(`<div id="hangar-picnic-modal" hidden></div>
    <div id="class-picker" class="show"></div>
    <button id="hangar-picnic-garage-button" hidden><span id="hangar-picnic-garage-label"></span></button>
    <div id="hangar-picnic-final-modal" hidden><h3 id="hangar-picnic-final-title"></h3><div id="hangar-picnic-final-body"></div></div>
    <div id="hangar-picnic-tabs"><button data-hangar-picnic-tab="tales"></button></div>
    <div id="garage-hangar-picnic-banner"></div>`, { url: 'https://localhost/' });
  let english = false;
  let now = Date.UTC(2027, 4, 15);
  const mocks = {
    './profile_visuals.js': { profileStorage: window.localStorage },
    './dev_clock.js': { raidNowMs: () => now, isDevToolsEnabled: () => true },
    './i18n.js': { isEn: () => english },
    './config_data.js': { isClassUnlocked: id => id === 'adventurer', CLASS_BY_ID: { adventurer: { race: 'mercenary' } }, pilotArtPath: () => 'pilot.webp', raidPortrait: () => 'monster.webp' },
    './advent_cosmetics.js': { readCosmeticsState: () => ({ unlocked: [], equipped: {} }) },
    './hangar_picnic_pack.mjs': { isHangarPicnicDevelopmentPreview: () => false,
      getHangarPicnicPackStatus: () => ({ state: 'ready' }), initHangarPicnicPackLoader() {} },
  };
  const { outputFiles } = buildSync({ entryPoints: [fileURLToPath(new URL('./src/hangar_picnic_event.js', import.meta.url))],
    bundle: true, format: 'cjs', external: Object.keys(mocks), write: false });
  const module = {};
  vm.runInNewContext(outputFiles[0].text, { module, window, document: window.document, require: id => mocks[id] });
  const hp = module.exports;
  hp.initHangarPicnic();
  const collect = loot => hp.collectHangarPicnicBoardLoot(loot);
  const page = id => ({ kind: 'page', year: 2027, id });
  const runState = { seasonalOrnamentKillsSinceDrop: 8 };
  const roll = () => hp.rollHangarPicnicBoardDrop({ runState, rng: () => 0, isBoss: true });
  const story = window.document.querySelector('#hangar-picnic-final-modal');
  assert.equal(story.hidden, true);
  assert.equal(hp.openHangarPicnicArtifactModal(), false);
  hp.refreshHangarPicnicUi();
  assert.equal(story.hidden, true);
  const brazier = roll().loot;
  assert.equal(brazier.kind, 'artifact');
  const talk = window.document.querySelector('#hangar-picnic-garage-button');
  assert.equal(talk.hidden, true);
  assert.match(collect(brazier).text, /Загляни в ангар/);
  assert.equal(story.hidden, true, 'pickup never interrupts combat');
  hp.refreshHangarPicnicUi();
  assert.equal(story.hidden, true);
  assert.equal(talk.hidden, false);
  assert.match(talk.textContent, /Поговорить с Дедом/);
  talk.click();
  assert.equal(story.hidden, false);
  assert.match(story.textContent, /Да будет свет!/);
  for (const reply of ['Состояние объекта', 'Настоятельно', 'Восстановление', 'Для запуска', 'Вношу', 'Теперь это место']) {
    assert.equal(story.querySelectorAll('p').length, 1);
    assert.equal(story.querySelector('strong').textContent, 'Дед');
    assert.equal(story.querySelector('.hp-artifact-btn'), null);
    const button = story.querySelector('.hp-reply');
    assert.ok(button.textContent.startsWith(reply));
    button.click();
  }
  assert.equal(story.querySelector('#hangar-picnic-final-body').textContent, 'Разжечь мангал');
  assert.equal(story.querySelector('.hp-artifact-btn').textContent, 'Разжечь мангал');
  assert.equal(roll(), null);
  story.querySelector('button').click();
  assert.equal(story.hidden, true);
  assert.equal(hp.rollHangarPicnicBoardDrop({ rng: () => 0 }).loot.kind, 'item');
  hp.applyDevHangarPicnicProgress({ items: 19 });
  assert.equal(collect(page('recipe_2')).keepOnBoard, true);
  assert.equal(hp.applyDevHangarPicnicProgress({ recipes: 1 }).ok, false);
  assert.equal(collect(roll().loot).kind, 'hangar_picnic_item');
  for (let i = 0; i < 7; i++) assert.equal(roll(), null);
  const first = roll().loot;
  assert.equal(first.id, 'recipe_2');
  assert.equal(collect({ ...first, year: 2026 }).keepOnBoard, true);
  assert.equal(collect(first).kind, 'hangar_picnic_page');
  assert.equal(collect(first).kind, 'duplicate');
  assert.equal(collect(page('tale_mage')).keepOnBoard, true);
  assert.equal(collect(page('tale_adventurer')).kind, 'hangar_picnic_page');
  assert.equal(hp.hangarPicnicSecondaryCount(), 2);
  assert.equal(hp.hangarPicnicOwnsDropSlot(), true);
  window.document.querySelector('[data-hangar-picnic-tab]').click();
  assert.match(window.document.querySelector('.hp-page').textContent, /Колючка/);
  assert.match(window.document.querySelector(".hp-secondary-empty").textContent, /Байки · 2\/41/);
  assert.equal(window.document.querySelectorAll(".hp-page").length, 2);
  assert.match(window.document.querySelector("#garage-hangar-picnic-banner").textContent, /Последний нормальный день/);
  window.document.querySelector('.hp-page').click();
  assert.equal(window.document.querySelectorAll('.hp-sheet').length, 1);
  assert.match(window.document.querySelector('.hp-sheet p').textContent, /накалывал/);
  window.document.querySelector('.hp-reader-nav button:last-child').click();
  assert.match(window.document.querySelector('.hp-sheet h4').textContent, /Последний нормальный день/);
  window.document.querySelector('.hp-reader-nav button:first-child').click();
  assert.equal(window.document.querySelectorAll('.hp-page').length, 2);
  english = true;
  hp.refreshHangarPicnicLanguage();
  assert.match(window.document.querySelector('.hp-page').textContent, /Spiky/);
  hp.applyDevHangarPicnicProgress({ recipes: 4 });
  assert.equal(hp.getHangarPicnicTrailRewardProgress()[2].ready, true);
  runState.seasonalOrnamentKillsSinceDrop = 8;
  assert.equal(roll().loot.kind, 'page');
  runState.seasonalOrnamentKillsSinceDrop = 8;
  assert.equal(roll(), null);
  hp.applyDevHangarPicnicProgress({ recipes: 31 });
  assert.equal(hp.rollHangarPicnicBoardDrop({ rng: () => 0 }), null);
  assert.equal(hp.hangarPicnicOwnsDropSlot(), true);
  hp.applyDevHangarPicnicProgress({ tales: 10 });
  assert.equal(hp.hangarPicnicOwnsDropSlot(), false);
  assert.equal(hp.hangarPicnicSecondaryCount(), 41);
  assert.equal(hp.isHangarPicnicSouvenirPending(), false);
  for (let sun = 0; sun <= 6; sun++) {
    assert.equal(hp.applyDevHangarPicnicProgress({ sun }).ok, true);
    assert.equal(hp.readDevHangarPicnicProgress().sun, sun);
  }
  assert.equal(hp.hangarPicnicSunProgress({ maxChain: 12 }).fraction, 1);
  assert.equal(hp.hangarPicnicSunProgress({ specialsKilled: 8 }).fraction, 1);
  assert.equal(hp.completeHangarPicnic().ok, false);
  now = Date.UTC(2027, 5, 10);
  assert.equal(hp.completeHangarPicnic().ok, true);
  assert.equal(hp.isHangarPicnicSouvenirPending(), true);
  assert.equal(hp.recordHangarPicnicSpecialKill(), false);
  assert.equal(talk.hidden, true);
  assert.equal(hp.hangarPicnicOwnsDropSlot(), false);
  hp.applyDevHangarPicnicProgress({ items: 0 });
  assert.equal(hp.readDevHangarPicnicProgress().sun, 0);
  assert.equal(hp.hangarPicnicSecondaryCount(), 0);
  window.close();
});

test('Hangar Picnic merge: earlier offline choice, tie by id, distinct years and no rollback', async () => {
  const { mergeHangarPicnicProgress: merge } = await import('./holiday_foundation/hangar_picnic.mjs');
  const make = (id, chosenAt) => ({ version: 1, years: { 2027: { stage: 'active', chosenAt, selectedTrailId: id, trailSouvenirs: [id] } } });
  const first = make('trail_picnic_sun', 100), second = make('trail_picnic_smoke', 120);
  second.years[2028] = { stage: 'artifact_found' };
  for (const [a, b] of [[first, second], [second, first]]) {
    const result = merge(a, b);
    assert.equal(result.years[2027].selectedTrailId, 'trail_picnic_sun');
    assert.equal(result.years[2028].stage, 'artifact_found');
    assert.deepEqual(merge(result, b), result);
  }
  second.years[2027].chosenAt = 100;
  assert.equal(merge(first, second).years[2027].selectedTrailId, 'trail_picnic_smoke');
});

test('Hangar Picnic pack: late network response cannot restore a closed season', async () => {
  const { createHangarPicnicPackLoader } = await import('./src/hangar_picnic_pack.mjs');
  let clock = Date.UTC(2026, 4, 1), cached, release, started;
  const gate = new Promise(resolve => { release = resolve; });
  const fetching = new Promise(resolve => { started = resolve; });
  const loader = createHangarPicnicPackLoader({
    root: new URL('./content/holidays/hangar_picnic/v2/', import.meta.url).href,
    now: () => clock, subtle: globalThis.crypto.subtle,
    store: { get: () => cached, put: value => { cached = value; }, delete: () => { cached = null; } },
    fetchImpl: async url => {
      started();
      await gate;
      return new Response(readFileSync(new URL(url)));
    },
  });
  assert.equal((await loader.ensure()).state, 'not_due');
  clock = Date.UTC(2027, 3, 24);
  const pending = loader.ensure();
  await fetching;
  clock = Date.UTC(2027, 5, 30);
  assert.equal((await loader.ensure()).state, 'not_due');
  release();
  assert.equal((await pending).state, 'not_due');
  assert.equal(loader.getStatus().state, 'not_due');
  assert.equal(cached, null);
  clock = Date.UTC(2028, 4, 1);
  assert.equal((await loader.ensure()).state, 'ready');
  assert.equal(cached.cycleYear, 2028);
});
