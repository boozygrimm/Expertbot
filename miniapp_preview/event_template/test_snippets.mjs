// Paste-ready test blocks for miniapp_preview/test.mjs (skeleton).
// Rename your_event -> your event, fix imports/names, then delete this header.
// Covers the recurring classes from playbook §19: calendar gates both ends
// (§19.8), pack pin + eviction (§23), souvenir without pack (§19.7, §19.9),
// dev registry presence (§19.11).

test('your event calendar gates sleep before start and close after end', async () => {
  const foundation = await import('./holiday_foundation/your_event.mjs');
  const start = foundation.YOUR_EVENT_START_AT;
  const end = foundation.YOUR_EVENT_END_AT;
  assert.equal(foundation.isYourEventNotStarted(start - 1), true);
  assert.equal(foundation.isYourEventNotStarted(start), false);
  assert.equal(foundation.isYourEventOver(end - 1), false);
  assert.equal(foundation.isYourEventOver(end), true);
  // Source gates: the roll, banner, overlay and modal must all consult the
  // predicates — a save must never resurrect the event out of season.
  const js = readFileSync(new URL('./src/your_event.js', import.meta.url), 'utf8');
  assert.ok(js.includes('isYourEventNotStarted()'), 'start gate consulted');
  assert.ok(js.includes('isYourEventOver()'), 'end gate consulted');
});

test('your event pack is pinned and evicts after the season', async () => {
  const { createYourEventPackLoader, YOUR_EVENT_PACK_MANIFEST_SHA, YOUR_EVENT_PACK_IDS } = await import('./src/your_event_pack.mjs');
  const manifestBytes = readFileSync(new URL('./content/holidays/your_event/v1/manifest.json', import.meta.url));
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  assert.equal(createHash('sha256').update(manifestBytes).digest('hex'), YOUR_EVENT_PACK_MANIFEST_SHA, 'pack manifest is pinned');
  assert.equal(manifest.assets.length, YOUR_EVENT_PACK_IDS.length, 'pack ships exactly the declared ids');
  for (const id of YOUR_EVENT_PACK_IDS) {
    assert.ok(manifest.assets.some(asset => asset.id === id), `pack has ${id}`);
  }

  const noFetch = async () => { throw new Error('must not fetch outside the window'); };
  let deleted = 0;
  const postSeason = createYourEventPackLoader({
    root: 'https://example.test/your_event/', fetchImpl: noFetch,
    subtle: globalThis.crypto.subtle,
    store: { get: async () => null, put: async () => {}, delete: async () => { deleted += 1; } },
    now: () => YOUR_EVENT_END_AT + 1000,
    createUrl: () => 'blob:x', revokeUrl: () => {},
  });
  assert.deepEqual(await postSeason.ensure(), { state: 'not_due' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(deleted, 1, 'pack cache is deleted after the season');

  let earlyDeleted = 0;
  const early = createYourEventPackLoader({
    root: 'https://example.test/your_event/', fetchImpl: noFetch,
    subtle: globalThis.crypto.subtle,
    store: { get: async () => null, put: async () => {}, delete: async () => { earlyDeleted += 1; } },
    now: () => YOUR_EVENT_DOWNLOAD_AT - 1000,
    createUrl: () => 'blob:x', revokeUrl: () => {},
  });
  assert.deepEqual(await early.ensure(), { state: 'not_due' });
  assert.equal(earlyDeleted, 0, 'pre-season ensure does not touch the cache');
});

test('your event souvenir picks without the pack and never opens settled', async () => {
  const mod = await import('./src/your_event.js');
  const state = mod.sanitizeYourEventState({ stage: 'active', items: [...mod.YOUR_EVENT_ITEM_IDS].slice(0, 3) });
  // No pack loaded (loader untouched): the pick must still record.
  const pick = mod.chooseYourEventSouvenir(mod.YOUR_EVENT_TRAILS[0], state);
  assert.equal(pick.ok, true, 'souvenir pick does not require the pack');
  assert.equal(mod.isYourEventSouvenirPending(state), false, 'settled pick is no longer pending');
  assert.equal(mod.openYourEventSouvenirModal(), false, 'settled souvenir window refuses to open');
  const settled = mod.chooseYourEventSouvenir(mod.YOUR_EVENT_TRAILS[0], state);
  assert.equal(settled.ok, false, 'second pick is refused');
});

test('debug panel carries the your-event slider block', () => {
  const src = readFileSync(new URL('./src/dev_tools.js', import.meta.url), 'utf8');
  assert.match(src, /id: 'dev-your-event-main-slider'/, 'main slider registered');
  assert.match(src, /main: true/, 'main field carries presets');
  // Unified seasonal contract: enabled only in-window with a ready pack;
  // the shared off-season label; seeding refuses off-window writes.
  assert.match(src, /enabled: state => state\.inWindow && state\.pack === 'ready'/, 'slider follows the window+pack contract');
  assert.match(src, /devOutOfSeason/, 'off-season label is the shared key');
  const modSrc = readFileSync(new URL('./src/your_event.js', import.meta.url), 'utf8');
  assert.match(modSrc, /if \(!isYourEventPackWindow\(\)\) return \{ ok: false, reason: 'not_in_window' \};/, 'dev seeding refuses off-season writes');
  assert.match(modSrc, /inWindow: isYourEventPackWindow\(\)/, 'dev reader reports the pack window');
});
