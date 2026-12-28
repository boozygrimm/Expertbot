// Instantiate the skeleton in its intended directory structure, without a game build.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

const source = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const image = Buffer.from('RIFF0000WEBP');
const manifest = JSON.stringify({ schema: 1, event: 'your_event', pack: 'v1',
  assets: ['bg', 'main_art'].map(id => ({ id, path: `${id}.webp`, mime: 'image/webp',
    size: image.length, sha256: hash(image) })) });

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'raid-template-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (file, text) => writeFileSync(join(dir, file), text);
  mkdirSync(join(dir, 'src'));
  mkdirSync(join(dir, 'holiday_foundation'));
  write('package.json', '{"type":"module"}');
  write('holiday_foundation/your_event.mjs', source('foundation.mjs'));
  write('src/dev_clock.js', `export const clock = { debug: false, now: 0 };
    export const raidNowMs = () => clock.now, isDevToolsEnabled = () => clock.debug;`);
  write('src/your_event_pack.mjs', source('pack_loader.mjs').replace('TODO_PIN_AFTER_BUILD', hash(manifest)));
  return { write, load: file => import(new URL(file, pathToFileURL(join(dir, 'index.js'))).href) };
}

test('template: late fetch cannot repopulate a closed season, even across a new preload', async t => {
  const { load } = fixture(t);
  const { createYourEventPackLoader } = await load('src/your_event_pack.mjs');
  const { yourEventDates: dates } = await load('holiday_foundation/your_event.mjs');
  let time = dates(2026).startAt, cache, requests = 0;
  const gate = Promise.withResolvers(), started = Promise.withResolvers();
  const loader = createYourEventPackLoader({ root: 'https://example.test/', now: () => time,
    subtle: globalThis.crypto.subtle, store: { get: () => cache, put: v => { cache = v; }, delete: () => { cache = null; } },
    fetchImpl: async url => {
      if (++requests === 1) { started.resolve(); await gate.promise; }
      return new Response(url.endsWith('manifest.json') ? manifest : image);
    } });
  assert.equal((await loader.ensure()).state, 'not_due');
  assert.equal(requests, 0);
  time = dates(2027).downloadAt;
  const old = loader.ensure();
  await started.promise;
  time = dates(2027).endAt;
  assert.equal((await loader.ensure()).state, 'not_due');
  time = dates(2028).downloadAt;
  assert.equal((await loader.ensure()).state, 'ready');
  gate.resolve();
  await old;
  assert.equal(cache.cycleYear, 2028);
  assert.equal(loader.getStatus().state, 'ready');
  time = dates(2028).endAt;
  await loader.ensure();
  assert.equal(cache, null);
});

test('template: Debug overlays never write real progress; closing hides the live modal', async t => {
  const { write, load } = fixture(t);
  write('src/profile_visuals.js', `export const PROFILE_PREFIX = 'pilot', profileStorage = {
    getItem: () => null, setItem: () => { throw Error('real write'); } };`);
  write('src/i18n.js', 'export const isEn = () => false;');
  write('src/advent_cosmetics.js', `export const COSMETIC_TRAILS = {}, readCosmeticsState = () => ({ unlocked: [], equipped: {} }),
    equipCosmetic = () => { throw Error("equip"); }, unlockCosmeticId = equipCosmetic;`);
  write('src/your_event_pack.mjs', `export const getYourEventPackStatus = () => ({state:'ready'}),
    initYourEventPackLoader = () => {}, getYourEventAssetUrl = () => '', isYourEventDevelopmentPreview = () => false;`);
  write('src/your_event.js', source('event_module.js').replace("// { id: 'item_01', ... },", "{ id: 'item_01' },"));
  const { clock } = await load('src/dev_clock.js');
  const { yourEventDates: dates } = await load('holiday_foundation/your_event.mjs');
  const event = await load('src/your_event.js');
  const modal = { hidden: true };
  globalThis.document = { getElementById: id => id === 'your-event-modal' ? modal : null };
  t.after(() => { delete globalThis.document; });
  clock.now = dates(2027).downloadAt;
  assert.equal(event.isYourEventPackWindow(), true);
  assert.equal(event.isYourEventEventWindow(), false);
  assert.equal(event.applyDevYourEventProgress({ items: 1 }).ok, false);
  clock.debug = true;
  assert.equal(event.applyDevYourEventProgress({ items: 1 }).ok, true);
  assert.equal(event.readDevYourEventProgress().items, 1);
  assert.equal(event.openYourEventModal(), false);
  clock.now = dates(2027).startAt;
  assert.equal(event.openYourEventModal(), true);
  assert.equal(event.isExpiredYourEventLoot({ year: 2027 }), false);
  clock.now = dates(2027).endAt;
  event.refreshYourEventUi();
  assert.equal(modal.hidden, true);
  assert.equal(event.openYourEventModal(), false);
  assert.equal(event.isExpiredYourEventLoot({ year: 2027 }), true);
  assert.equal((await load('src/your_event.js?restart')).readDevYourEventProgress().items, 0);
});
