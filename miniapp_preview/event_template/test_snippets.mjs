// Paste-ready test blocks for miniapp_preview/test.mjs (skeleton).
// Rename your_event -> your event, fix imports/names, then delete this header.
// Covers the recurring classes from playbook §19/§23 as of 2026-12-24:
// annual cycles resolved by date, finished-cycle post-season (archive +
// souvenir until the next event starts), season-scoped retire record,
// pack pin + per-cycle eviction, souvenir without pack, wardrobe wiring,
// dev registry contract (§19.11).
//
// NOTE on clocks: the debug clock clamps its offset to ±366 days, so
// cross-year scenarios MUST pass explicit nowMs into the resolvers
// (isYourEventTrailArchived / isYourEventSouvenirPending accept it);
// never rely on harness clock jumps beyond one year.

test('your event annual cycles resolve by date in any year', async () => {
  const f = await import('./holiday_foundation/your_event.mjs');
  const { YOUR_EVENT_FIRST_CYCLE_YEAR: first } = f;
  const dates = year => f.yourEventDates(year);
  // January belongs to the cycle that started last year (tree precedent).
  assert.equal(f.yourEventCycleYearAt(Date.UTC(2256, 0, 20)), 2255);
  assert.equal(f.yourEventCycleYearAt(dates(2256).downloadAt - 1), 2255);
  assert.equal(f.yourEventCycleYearAt(dates(2256).downloadAt), 2256);
  assert.equal(f.yourEventCycleYearAt(dates(2256).startAt - 1), 2256);

  assert.equal(f.isYourEventNotStarted(dates(2256).startAt - 1), true, '2256 season still sleeps before start');
  assert.equal(f.isYourEventNotStarted(dates(2256).startAt), false, '2256 season opens at start');
  assert.equal(f.isYourEventOver(dates(2256).endAt - 1), false);
  assert.equal(f.isYourEventOver(dates(2256).endAt), true, '2256 season ends at endAt');

  // Finished-cycle anchors: in January after the season, the finished
  // cycle is last year's, and its souvenir stays pickable until the next
  // event starts.
  const januaryAfter = dates(first).endAt + 30 * 86_400_000;
  assert.equal(f.yourEventFinishedCycleYearAt(januaryAfter), first);
  assert.equal(f.yourEventSouvenirCycleYearAt(januaryAfter), first, 'finished cycle owns the pick in January');
  assert.equal(f.yourEventSouvenirCycleYearAt(dates(first + 1).startAt - 1), first);
  assert.equal(f.yourEventSouvenirCycleYearAt(dates(first + 1).startAt), first + 1,
    'the next event start takes the pick over');

  // Source gates: the roll, banner, overlay and modal must all consult
  // the predicates — a save must never resurrect the event out of season.
  const js = readFileSync(new URL('./src/your_event.js', import.meta.url), 'utf8');
  assert.ok(js.includes('isYourEventNotStarted()'), 'start gate consulted');
  assert.ok(js.includes('isYourEventOver()'), 'end gate consulted');
});

test('your event finished-cycle souvenir records into its own bucket until the next event', async () => {
  const f = await import('./holiday_foundation/your_event.mjs');
  const store = new Map();
  const storage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  const trail = f.YOUR_EVENT_TRAIL_IDS[0];
  const year = f.YOUR_EVENT_FIRST_CYCLE_YEAR;
  // Earned during the season, recorded at claim time (shortlist in bucket).
  const earned = f.recordYourEventTrailSouvenir(storage, {
    year, selectedTrailId: trail, availableTrailIds: [trail],
  });
  assert.equal(earned.ok, true);
  // (In the deployed module the pick happens in January via
  // chooseYourEventSouvenir(id, januaryMs) — the finished cycle owns it
  // until the next start; the assertions above pin the resolver that
  // decides the bucket. A settled pick never changes:)
  const again = f.recordYourEventTrailSouvenir(storage, {
    year, selectedTrailId: trail, availableTrailIds: [trail],
  });
  assert.equal(again.ok, true);
  assert.equal(again.added, false, 'settled pick is a no-op, never a second choice');
  const progress = f.readYourEventProgress(storage);
  assert.equal(progress.ok, true);
  assert.equal(f.yourEventBucket(progress.data, year).selectedTrailId, trail);
  assert.equal(f.yourEventBucket(progress.data, year + 1).selectedTrailId, undefined,
    'the pick never leaks into the next cycle bucket');
  // Archive list opens only after that cycle's endAt.
  assert.equal(f.readYourEventTrailArchive(year, f.yourEventDates(year).endAt - 1, [trail]), null);
  assert.deepEqual(f.readYourEventTrailArchive(year, f.yourEventDates(year).endAt, [trail]), [trail]);
});

test('your event retire record closes only its own season', async () => {
  const f = await import('./holiday_foundation/your_event.mjs');
  const trail = f.YOUR_EVENT_TRAIL_IDS[0];
  const first = f.YOUR_EVENT_FIRST_CYCLE_YEAR;
  const recFirst = { retiredAt: f.yourEventDates(first).retireAt ?? f.yourEventDates(first).startAt,
    souvenirKind: 'trail', souvenirId: trail, archivedTrails: [] };
  assert.equal(f.isYourEventRetired(recFirst, f.yourEventDates(first).endAt - 1), true,
    'retired inside its own season');
  assert.equal(f.isYourEventRetired(recFirst, f.yourEventDates(first + 1).startAt), false,
    'last season record does not close the new event');
  assert.equal(f.isYourEventRetired(recFirst, NaN), false);
  // Archive lifts when the next cycle starts.
  assert.equal(f.yourEventArchiveExpired(f.yourEventDates(first + 1).startAt - 1, recFirst.retiredAt), false);
  assert.equal(f.yourEventArchiveExpired(f.yourEventDates(first + 1).startAt, recFirst.retiredAt), true);
  // Cloud merge across seasons keeps the later season wholesale.
  const recNext = { retiredAt: f.yourEventDates(first + 1).startAt + 1000,
    souvenirKind: '', souvenirId: '', archivedTrails: [trail] };
  assert.equal(f.mergeYourEventRetireRecords(recFirst, recNext).retiredAt, recNext.retiredAt);
  assert.equal(f.mergeYourEventRetireRecords(recNext, recFirst).retiredAt, recNext.retiredAt);
});

test('your event pack is pinned and evicts after each season', async () => {
  const { createYourEventPackLoader, YOUR_EVENT_PACK_MANIFEST_SHA, YOUR_EVENT_PACK_IDS } = await import('./src/your_event_pack.mjs');
  const f = await import('./holiday_foundation/your_event.mjs');
  const manifestBytes = readFileSync(new URL('./content/holidays/your_event/v1/manifest.json', import.meta.url));
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  assert.equal(createHash('sha256').update(manifestBytes).digest('hex'), YOUR_EVENT_PACK_MANIFEST_SHA, 'pack manifest is pinned');
  assert.equal(manifest.assets.length, YOUR_EVENT_PACK_IDS.length, 'pack ships exactly the declared ids');
  for (const id of YOUR_EVENT_PACK_IDS) {
    assert.ok(manifest.assets.some(asset => asset.id === id), `pack has ${id}`);
  }

  const noFetch = async () => { throw new Error('must not fetch outside the window'); };
  const firstEnd = f.yourEventDates(f.YOUR_EVENT_FIRST_CYCLE_YEAR).endAt;
  let deleted = 0;
  const postSeason = createYourEventPackLoader({
    root: 'https://example.test/your_event/', fetchImpl: noFetch,
    subtle: globalThis.crypto.subtle,
    store: { get: async () => null, put: async () => {}, delete: async () => { deleted += 1; } },
    now: () => firstEnd + 1000,
    createUrl: () => 'blob:x', revokeUrl: () => {},
  });
  assert.deepEqual(await postSeason.ensure(), { state: 'not_due' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(deleted, 1, 'pack cache is deleted after the season');

  // In the download week of the NEXT cycle the pack preloads again (same
  // pinned v1): ensure must not delete, and must not fetch in this stub —
  // swap noFetch for the fake-server fetch in the deployed copy.
  let earlyDeleted = 0;
  const nextDownload = f.yourEventDates(f.YOUR_EVENT_FIRST_CYCLE_YEAR + 1).downloadAt;
  const nextSeason = createYourEventPackLoader({
    root: 'https://example.test/your_event/', fetchImpl: noFetch,
    subtle: globalThis.crypto.subtle,
    store: { get: async () => null, put: async () => {}, delete: async () => { earlyDeleted += 1; } },
    now: () => nextDownload + 1000,
    createUrl: () => 'blob:x', revokeUrl: () => {},
  });
  // With noFetch the load fails to 'unavailable' — the point here is only
  // that the in-window ensure does NOT evict.
  assert.equal((await nextSeason.ensure()).state, 'unavailable');
  assert.equal(earlyDeleted, 0, 'in-window ensure does not evict the cache');
});

test('your event souvenir picks without the pack and never opens settled', () => {
  const js = readFileSync(new URL('./src/your_event.js', import.meta.url), 'utf8');
  // No pack-state gate may guard the pick (§19.7). The module pulls in
  // browser-coupled imports, so — like the shipped spring/valentine
  // suites — assert the behavior through a vm runtime harness
  // (loadYourEventRuntime: seed the bucket, pack state 'missing', pick
  // records; settled window refuses to open). Pin the source contract
  // here so a future edit cannot smuggle the gate back in:
  assert.doesNotMatch(js, /chooseYourEventSouvenir[\s\S]*?getYourEventPackStatus\(\)\.state !== 'ready'/,
    'the pick never waits for the pack');
  assert.match(js, /if \(!isYourEventSouvenirPending\(\)\) return false;/,
    'settled souvenir window refuses to open');
});

test('your event archive is enforced in the wardrobe (all consumption points)', () => {
  // Owner decision 2026-12-24: archived trails leave the usable list,
  // cannot be equipped, and hide from active/combat views — the spring
  // hook must be wired everywhere the valentine one is. Rename the hook
  // to isYourEventTrailArchived in the deployed copy.
  const src = readFileSync(new URL('./src/advent_cosmetics.js', import.meta.url), 'utf8');
  assert.match(src, /isYourEventTrailArchived: null,/, 'wardrobe hook slot exists');
  assert.match(src, /function trailUsableNow[\s\S]*?HOOKS\.isYourEventTrailArchived/, 'usable list excludes archived');
  assert.match(src, /HOOKS\.isYourEventTrailArchived\?\.\(id\) === true/, 'equip refuses an archived trail');
  assert.match(src, /HOOKS\.isYourEventTrailArchived\?\.\(id\) !== true/, 'active/combat views hide archived');
  const init = readFileSync(new URL('./src/init_onboarding.js', import.meta.url), 'utf8');
  assert.match(init, /isYourEventTrailArchived,/, 'the archive hook is registered');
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
