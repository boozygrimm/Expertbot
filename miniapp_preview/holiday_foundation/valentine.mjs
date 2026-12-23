import { raidNowMs } from '../src/dev_clock.js';
// February-event calendar and profile-scoped progress helpers. The unreleased
// gameplay uses this local state; it must not be enabled before synchronization,
// compatibility and the remaining release rules are completed and verified.
//
// The schedule describes calendar windows only: it does not decide when a
// found cell can be picked up or how long the installation stays afterwards.

export const VALENTINE_PROGRESS_KEY = 'raid:valentine:v1';
export const VALENTINE_FIRST_GIFT = 'val_water_shell_box';

const REGIONS = ['fire', 'air', 'earth', 'water'];
const PROGRESS_VERSION = 1;
const STORY_STAGES = ['none', 'artifact_found', 'surprise_pending', 'active'];
const COMBAT_COUNTER_FIELDS = ['maxChain', 'chains5Plus', 'tilesCleared', 'specialsKilled'];
const COMBAT_FIELDS = new Set([...COMBAT_COUNTER_FIELDS, 'regionsVisited']);
const MAX_COMBAT_REGIONS = 128;
const MAX_TRAIL_SOUVENIRS = 64;
const PILOT_CLASSES = new Set(['adventurer', 'ranger', 'warrior', 'rogue', 'priest', 'barbarian', 'raider', 'assassin', 'paladin', 'mage']);
export const VALENTINE_CARD_COUNT = 29;

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validYear(year) {
  return Number.isInteger(year) && year >= 1000 && year <= 9999;
}

// Dates are UTC and windows are half-open. The event stays open after the
// voluntary-completion date; only the global end closes drops and pickup.
// Annual cycles: the February window (download Feb 1 .. end Mar 2) lives
// inside one UTC year, so the current cycle is the current UTC year in ANY
// year — the event launches by season forever, no code change per year.
export function februaryCycleYearAt(nowMs = raidNowMs()) {
  return new Date(nowMs).getUTCFullYear();
}

export function februaryDates(year) {
  if (!validYear(year)) throw new RangeError('Invalid February event year');
  return {
    year,
    downloadAt: Date.UTC(year, 1, 1),
    eventAt: Date.UTC(year, 1, 7),
    activeWeekEndsAt: Date.UTC(year, 1, 14),
    voluntaryCompletionAt: Date.UTC(year, 1, 21),
    eventEndsAt: Date.UTC(year, 2, 2),
  };
}

export function februaryCalendar(year, nowMs) {
  if (!Number.isFinite(nowMs)) throw new RangeError('Invalid current time');
  const dates = februaryDates(year);
  let period = 'before_download';
  if (nowMs >= dates.eventEndsAt) period = 'after_event';
  else if (nowMs >= dates.voluntaryCompletionAt) period = 'extended_event';
  else if (nowMs >= dates.activeWeekEndsAt) period = 'standing_week';
  else if (nowMs >= dates.eventAt) period = 'active_week';
  else if (nowMs >= dates.downloadAt) period = 'download_only';

  return {
    ...dates,
    period,
    mayRequestPack: nowMs >= dates.downloadAt && nowMs < dates.eventEndsAt,
    canDropOrCollectLoot: nowMs >= dates.eventAt && nowMs < dates.eventEndsAt,
    canVoluntarilyComplete: nowMs >= dates.voluntaryCompletionAt && nowMs < dates.eventEndsAt,
    ignorePendingLoot: nowMs >= dates.eventEndsAt,
  };
}

// Only a date gate, not the production GitHub loader or binary cache. The
// caller owns the actual request and must not call it by another ungated path.
// A failed request never modifies progress; a later call can retry.
export function completeValentineEvent(storage, { year, nowMs = raidNowMs() } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  const dates = februaryDates(year);
  if (!Number.isFinite(nowMs) || nowMs < dates.voluntaryCompletionAt || nowMs >= dates.eventEndsAt) {
    return { ok: false, reason: 'outside_completion_window' };
  }
  const progress = readValentineProgress(storage);
  if (!progress.ok) return progress;
  if (typeof storage.setItem !== 'function') return { ok: false, reason: 'storage_unavailable' };
  const old = progress.data.years[String(year)] || {};
  if (old.completedAt !== undefined && (!Number.isSafeInteger(old.completedAt)
      || old.completedAt < dates.voluntaryCompletionAt || old.completedAt >= dates.eventEndsAt)) {
    return { ok: false, reason: 'invalid_progress' };
  }
  if (old.completedAt !== undefined) return { ok: true, completedAt: old.completedAt, changed: false };
  const completedAt = Math.floor(nowMs);
  progress.data.years[String(year)] = { ...old, completedAt };
  try { storage.setItem(VALENTINE_PROGRESS_KEY, JSON.stringify(progress.data)); }
  catch (ignored) { return { ok: false, reason: 'storage_unavailable' }; }
  return { ok: true, completedAt, changed: true };
}

export function recordValentineTrailSouvenir(storage, { year, selectedTrailId, availableTrailIds = [] } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  const validTrail = id => typeof id === 'string' && /^trail_[a-z0-9_]{1,32}$/.test(id);
  if (!validTrail(selectedTrailId) || !Array.isArray(availableTrailIds)
      || availableTrailIds.length > 3 || availableTrailIds.some(id => !validTrail(id))) {
    return { ok: false, reason: 'invalid_trail' };
  }
  const ids = [...new Set(availableTrailIds)];
  if (!ids.includes(selectedTrailId)) return { ok: false, reason: 'selection_not_available' };
  const progress = readValentineProgress(storage);
  if (!progress.ok) return progress;
  const key = String(year), bucket = progress.data.years[key] || {};
  if (!isRecord(bucket)) return { ok: false, reason: 'invalid_progress' };
  const oldChoice = bucket.selectedTrailId;
  if (oldChoice !== undefined && (!validTrail(oldChoice) || !Array.isArray(bucket.trailSouvenirs)
      || !bucket.trailSouvenirs.includes(oldChoice))) return { ok: false, reason: 'invalid_progress' };
  if (oldChoice) return oldChoice === selectedTrailId
    ? { ok: true, added: false, selectedTrailId: oldChoice, ids: bucket.trailSouvenirs }
    : { ok: false, reason: 'already_chosen', selectedTrailId: oldChoice };
  if (typeof storage.setItem !== 'function') return { ok: false, reason: 'storage_unavailable' };
  progress.data.years[key] = { ...bucket, trailSouvenirs: ids, selectedTrailId };
  try { storage.setItem(VALENTINE_PROGRESS_KEY, JSON.stringify(progress.data)); }
  catch (ignored) { return { ok: false, reason: 'storage_unavailable' }; }
  return { ok: true, added: true, selectedTrailId, ids };
}

export function recordValentineTrailGrants(storage, { year, trailIds = [] } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  const validTrail = id => typeof id === 'string' && /^trail_[a-z0-9_]{1,32}$/.test(id);
  if (!Array.isArray(trailIds) || !trailIds.length || trailIds.length > 3
      || trailIds.some(id => !validTrail(id))) {
    return { ok: false, reason: 'invalid_trail' };
  }
  const progress = readValentineProgress(storage);
  if (!progress.ok) return progress;
  const key = String(year), bucket = progress.data.years[key] || {};
  if (!isRecord(bucket)) return { ok: false, reason: 'invalid_progress' };
  if (bucket.trailSouvenirs !== undefined && !Array.isArray(bucket.trailSouvenirs)) {
    return { ok: false, reason: 'invalid_progress' };
  }
  const previous = Array.isArray(bucket.trailSouvenirs) ? bucket.trailSouvenirs.filter(validTrail) : [];
  const ids = [...new Set([...previous, ...trailIds])].slice(0, 3);
  if (ids.length === previous.length && ids.every((id, index) => id === previous[index])) {
    return { ok: true, added: false, ids };
  }
  if (typeof storage.setItem !== 'function') return { ok: false, reason: 'storage_unavailable' };
  progress.data.years[key] = { ...bucket, trailSouvenirs: ids };
  try { storage.setItem(VALENTINE_PROGRESS_KEY, JSON.stringify(progress.data)); }
  catch (ignored) { return { ok: false, reason: 'storage_unavailable' }; }
  return { ok: true, added: true, ids };
}

export function readValentineTrailArchive(year, nowMs, trailIds) {
  if (!validYear(year) || !Number.isFinite(nowMs) || nowMs < februaryDates(year).eventEndsAt) return null;
  if (!Array.isArray(trailIds)) return [];
  return [...new Set(trailIds.filter(id => typeof id === 'string' && /^trail_[a-z0-9_]+$/.test(id)))];
}

export async function requestFebruaryWhenReady(year, nowMs, request) {
  const calendar = februaryCalendar(year, nowMs);
  if (!calendar.mayRequestPack) return { status: 'too_early' };
  if (typeof request !== 'function') throw new TypeError('A request function is required');
  try {
    const value = await request();
    return value == null ? { status: 'unavailable' } : { status: 'loaded', value };
  } catch (ignored) {
    return { status: 'unavailable' };
  }
}

// The catalog travels with the event; don't compile or assume future IDs in
// the base game. Refuse incomplete/duplicate catalogs instead of manufacturing
// 20/20 or filtering the player's saved IDs through missing pack data.
export function valentineGiftIds(catalog) {
  if (!isRecord(catalog) || !Array.isArray(catalog.regions) || catalog.regions.length !== REGIONS.length) return null;
  const seenRegions = new Set();
  const ids = new Set();
  for (const region of catalog.regions) {
    if (!isRecord(region) || !REGIONS.includes(region.id) || seenRegions.has(region.id)
        || !Array.isArray(region.gifts) || region.gifts.length !== 5) return null;
    seenRegions.add(region.id);
    const prefix = `val_${region.id}_`;
    for (const gift of region.gifts) {
      const id = gift?.id;
      if (typeof id !== 'string' || !id.startsWith(prefix)
          || !/^[a-z0-9_]+$/.test(id.slice(prefix.length)) || ids.has(id)) return null;
      ids.add(id);
    }
  }
  return ids.size === 20 && ids.has(VALENTINE_FIRST_GIFT) ? ids : null;
}

// A card belongs to a pilot and has its own stable ID, bilingual monster
// letter and bilingual garage reaction. Several cards may share pilot/author.
export function valentineCardIds(catalog) {
  if (!isRecord(catalog) || catalog.schema !== 1 || !Array.isArray(catalog.cards)
      || catalog.cards.length !== VALENTINE_CARD_COUNT) return null;
  const ids = new Set();
  for (const card of catalog.cards) {
    if (!isRecord(card) || typeof card.id !== 'string' || !/^val_card_(0[1-9]|1[0-9]|2[0-9])$/.test(card.id)
        || ids.has(card.id) || !PILOT_CLASSES.has(card.pilot)) return null;
    for (const field of ['author_ru', 'author_en', 'text_ru', 'text_en', 'reaction_ru', 'reaction_en', 'symbol']) {
      const limit = field.startsWith('text_') ? 600 : field.startsWith('reaction_') ? 600 : 80;
      if (typeof card[field] !== 'string' || !card[field].trim() || card[field].length > limit) return null;
    }
    ids.add(card.id);
  }
  return ids.size === VALENTINE_CARD_COUNT ? ids : null;
}

// Require a profile-scoped storage adapter such as the game's profileStorage;
// never default to shared localStorage. Missing, damaged or newer-version data
// must not be silently overwritten. Event content/cache is not progress.
export function readValentineProgress(storage) {
  if (!storage || typeof storage.getItem !== 'function') return { ok: false, reason: 'storage_unavailable' };
  let raw;
  try { raw = storage.getItem(VALENTINE_PROGRESS_KEY); }
  catch (ignored) { return { ok: false, reason: 'storage_unavailable' }; }
  if (raw === null || raw === undefined) return { ok: true, data: { version: PROGRESS_VERSION, years: {} } };
  let data;
  try { data = JSON.parse(raw); }
  catch (ignored) { return { ok: false, reason: 'invalid_progress' }; }
  if (!isRecord(data) || !Number.isInteger(data.version)) return { ok: false, reason: 'invalid_progress' };
  if (data.version !== PROGRESS_VERSION) return { ok: false, reason: 'unsupported_version' };
  if (!isRecord(data.years)) return { ok: false, reason: 'invalid_progress' };
  return { ok: true, data };
}

function collectionSnapshot(data, year, ids) {
  const key = String(year);
  const hasBucket = Object.hasOwn(data.years, key);
  const bucket = hasBucket ? data.years[key] : null;
  if (hasBucket && !isRecord(bucket)) return null;
  const collected = bucket && Object.hasOwn(bucket, 'collected') ? bucket.collected : [];
  if (!Array.isArray(collected) || collected.some(id => typeof id !== 'string')) return null;
  // Unknown IDs and extra fields are retained verbatim. Only IDs known to the
  // supplied complete catalog contribute to this version's 20-gift count.
  const owned = new Set(collected.filter(id => ids.has(id)));
  return { bucket, collected, count: owned.size, complete: owned.size === ids.size };
}

export function readValentineCollection(storage, { year, catalog } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  const ids = valentineGiftIds(catalog);
  if (!ids) return { ok: false, reason: 'catalog_unavailable' };
  const progress = readValentineProgress(storage);
  if (!progress.ok) return progress;
  const snapshot = collectionSnapshot(progress.data, year, ids);
  if (!snapshot) return { ok: false, reason: 'invalid_progress' };
  return { ok: true, count: snapshot.count, complete: snapshot.complete };
}

// Story stages are profile-scoped and distinct from the New Year tree. The
// early visual preview stored collected gifts without a story stage; treat its
// existing music box as an already-active display rather than hiding it.
function valentineStorySnapshot(data, year) {
  const bucket = data.years[String(year)];
  if (bucket !== undefined && !isRecord(bucket)) return { ok: false, reason: 'invalid_progress' };
  const collected = bucket && Object.hasOwn(bucket, 'collected') ? bucket.collected : [];
  if (!Array.isArray(collected) || collected.some(id => typeof id !== 'string')) {
    return { ok: false, reason: 'invalid_progress' };
  }
  const stage = bucket && Object.hasOwn(bucket, 'stage')
    ? bucket.stage : (collected.includes(VALENTINE_FIRST_GIFT) ? 'active' : 'none');
  if (!STORY_STAGES.includes(stage)) return { ok: false, reason: 'invalid_progress' };
  if ((stage === 'surprise_pending' || stage === 'active') && !collected.includes(VALENTINE_FIRST_GIFT)) {
    return { ok: false, reason: 'invalid_progress' };
  }
  return { ok: true, stage };
}

export function readValentineStory(storage, { year } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  const progress = readValentineProgress(storage);
  return progress.ok ? valentineStorySnapshot(progress.data, year) : progress;
}

function updateValentineStory(storage, year, expected, next, { includeBox = false, catalog = null } = {}) {
  const story = readValentineStory(storage, { year });
  if (!story.ok) return story;
  if (story.stage !== expected) return { ok: false, reason: 'wrong_stage', stage: story.stage };
  if (includeBox && !valentineGiftIds(catalog)) return { ok: false, reason: 'catalog_unavailable' };
  const progress = readValentineProgress(storage);
  if (!progress.ok) return progress;
  if (typeof storage.setItem !== 'function') return { ok: false, reason: 'storage_unavailable' };
  const oldBucket = progress.data.years[String(year)] || {};
  const collected = Array.isArray(oldBucket.collected) ? oldBucket.collected : [];
  const nextCollected = includeBox && !collected.includes(VALENTINE_FIRST_GIFT)
    ? [...collected, VALENTINE_FIRST_GIFT] : collected;
  progress.data.years[String(year)] = { ...oldBucket, collected: nextCollected, stage: next };
  try { storage.setItem(VALENTINE_PROGRESS_KEY, JSON.stringify(progress.data)); }
  catch (ignored) { return { ok: false, reason: 'storage_unavailable' }; }
  return { ok: true, stage: next };
}

// Finding the cell does not award the box. Talking to Old Man puts it on the
// shelf and enters the pending stage atomically; the next Garage visit starts
// the display, just like the tree's artifact -> conversation -> surprise.
export function recordValentineArtifact(storage, { year } = {}) {
  return updateValentineStory(storage, year, 'none', 'artifact_found');
}
export function completeValentineIntroduction(storage, { year, catalog } = {}) {
  return updateValentineStory(storage, year, 'artifact_found', 'surprise_pending', { includeBox: true, catalog });
}
export function activateValentineDisplay(storage, { year } = {}) {
  return updateValentineStory(storage, year, 'surprise_pending', 'active');
}

// These are separate from the winter tree. Unknown nested fields are retained,
// and malformed/newer values are never replaced with an empty counter object.
function validValentineCombatStats(stats) {
  if (!isRecord(stats)) return false;
  if (COMBAT_COUNTER_FIELDS.some(field => Object.hasOwn(stats, field)
      && (!Number.isSafeInteger(stats[field]) || stats[field] < 0))) return false;
  if (Object.hasOwn(stats, 'regionsVisited')) {
    const regions = stats.regionsVisited;
    if (!Array.isArray(regions) || regions.length > MAX_COMBAT_REGIONS
        || regions.some(region => typeof region !== 'string' || !/^[a-z0-9_]{1,40}$/.test(region))) return false;
  }
  return true;
}

function updateValentineCombatStats(storage, year, update) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  const progress = readValentineProgress(storage);
  if (!progress.ok) return progress;
  const story = valentineStorySnapshot(progress.data, year);
  if (!story.ok) return story;
  if (story.stage !== 'active') return { ok: false, reason: 'inactive' };
  const bucket = progress.data.years[String(year)];
  const stats = Object.hasOwn(bucket, 'combatStats') ? bucket.combatStats : {};
  if (!validValentineCombatStats(stats)) return { ok: false, reason: 'invalid_combat_stats' };
  const next = update(stats);
  if (!validValentineCombatStats(next)) return { ok: false, reason: 'invalid_combat_stats' };
  if (JSON.stringify(stats) === JSON.stringify(next)) return { ok: true, changed: false };
  if (typeof storage.setItem !== 'function') return { ok: false, reason: 'storage_unavailable' };
  progress.data.years[String(year)] = { ...bucket, combatStats: next };
  try { storage.setItem(VALENTINE_PROGRESS_KEY, JSON.stringify(progress.data)); }
  catch (ignored) { return { ok: false, reason: 'storage_unavailable' }; }
  return { ok: true, changed: true };
}

// The existing combat hook reports the selected length of a confirmed chain,
// matching the winter counters; it does not report a separate cleared-cell list.
export function recordValentineChain(storage, { year, chainLength } = {}) {
  if (!Number.isSafeInteger(chainLength) || chainLength <= 0) return { ok: false, reason: 'invalid_chain' };
  return updateValentineCombatStats(storage, year, stats => ({
    ...stats,
    maxChain: Math.max(stats.maxChain || 0, chainLength),
    chains5Plus: Math.min(Number.MAX_SAFE_INTEGER, (stats.chains5Plus || 0) + (chainLength >= 5 ? 1 : 0)),
    tilesCleared: Math.min(Number.MAX_SAFE_INTEGER, (stats.tilesCleared || 0) + chainLength),
  }));
}

// Called once for each special enemy or boss, regardless of whether a drop can
// spawn. Regions describe where the kill happened, not a gift's shelf.
export function recordValentineSpecialKill(storage, { year, region } = {}) {
  const visitedRegion = REGIONS.includes(region) ? region : 'earth';
  return updateValentineCombatStats(storage, year, stats => {
    const visited = stats.regionsVisited || [];
    if (!visited.includes(visitedRegion) && visited.length >= MAX_COMBAT_REGIONS) return null;
    return {
      ...stats,
      specialsKilled: Math.min(Number.MAX_SAFE_INTEGER, (stats.specialsKilled || 0) + 1),
      regionsVisited: visited.includes(visitedRegion) ? visited : [...visited, visitedRegion],
    };
  });
}

// For the display only. Unknown IDs remain in storage, but cannot create a
// picture or increment this catalog's count. This never writes a save.
export function readValentineCollectedIds(storage, { year, catalog } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  const ids = valentineGiftIds(catalog);
  if (!ids) return { ok: false, reason: 'catalog_unavailable' };
  const progress = readValentineProgress(storage);
  if (!progress.ok) return progress;
  const snapshot = collectionSnapshot(progress.data, year, ids);
  if (!snapshot) return { ok: false, reason: 'invalid_progress' };
  return { ok: true, ids: [...new Set(snapshot.collected.filter(id => ids.has(id)))] };
}

// Records a gift only AFTER the game confirms that its board cell was picked up.
export function recordValentineGift(storage, { year, giftId, catalog } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  const ids = valentineGiftIds(catalog);
  if (!ids) return { ok: false, reason: 'catalog_unavailable' };
  if (typeof giftId !== 'string' || !ids.has(giftId)) return { ok: false, reason: 'unknown_gift' };
  const progress = readValentineProgress(storage);
  if (!progress.ok) return progress;
  const snapshot = collectionSnapshot(progress.data, year, ids);
  if (!snapshot) return { ok: false, reason: 'invalid_progress' };
  if (snapshot.collected.includes(giftId)) {
    return { ok: true, added: false, count: snapshot.count, complete: snapshot.complete };
  }
  if (!snapshot.collected.includes(VALENTINE_FIRST_GIFT) && giftId !== VALENTINE_FIRST_GIFT) {
    return { ok: false, reason: 'music_box_first' };
  }
  if (typeof storage.setItem !== 'function') return { ok: false, reason: 'storage_unavailable' };
  const collected = [...snapshot.collected, giftId];
  progress.data.years[String(year)] = { ...snapshot.bucket, collected };
  try { storage.setItem(VALENTINE_PROGRESS_KEY, JSON.stringify(progress.data)); }
  catch (ignored) { return { ok: false, reason: 'storage_unavailable' }; }
  const owned = new Set(collected.filter(id => ids.has(id)));
  return { ok: true, added: true, count: owned.size, complete: owned.size === ids.size };
}

// Card IDs are per message, not per recipient: one pilot can receive several
// letters from the same monster. Unknown IDs are retained for forward safety.
export function readValentineCardIds(storage, { year, cardCatalog } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  const ids = valentineCardIds(cardCatalog);
  if (!ids) return { ok: false, reason: 'catalog_unavailable' };
  const progress = readValentineProgress(storage);
  if (!progress.ok) return progress;
  const bucket = progress.data.years[String(year)];
  if (bucket !== undefined && !isRecord(bucket)) return { ok: false, reason: 'invalid_progress' };
  const cards = bucket && Object.hasOwn(bucket, 'cards') ? bucket.cards : [];
  if (!Array.isArray(cards) || cards.some(id => typeof id !== 'string')) return { ok: false, reason: 'invalid_progress' };
  return { ok: true, ids: [...new Set(cards.filter(id => ids.has(id)))] };
}

// Award only a real picked-up card after the complete 20-gift collection. A
// missing/damaged catalog or storage never consumes a board cell or rewrites
// unknown future data. The caller enforces the recipient's unlock state.
export function recordValentineCard(storage, { year, cardId, giftCatalog, cardCatalog } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  const ids = valentineCardIds(cardCatalog);
  if (!ids || !valentineGiftIds(giftCatalog)) return { ok: false, reason: 'catalog_unavailable' };
  if (typeof cardId !== 'string' || !ids.has(cardId)) return { ok: false, reason: 'unknown_card' };
  const collection = readValentineCollection(storage, { year, catalog: giftCatalog });
  if (!collection.ok) return collection;
  if (!collection.complete) return { ok: false, reason: 'collection_incomplete' };
  const owned = readValentineCardIds(storage, { year, cardCatalog });
  if (!owned.ok) return owned;
  if (owned.ids.includes(cardId)) return { ok: true, added: false, count: owned.ids.length };
  const progress = readValentineProgress(storage);
  if (!progress.ok) return progress;
  if (typeof storage.setItem !== 'function') return { ok: false, reason: 'storage_unavailable' };
  const bucket = progress.data.years[String(year)] || {};
  progress.data.years[String(year)] = { ...bucket, cards: [...(bucket.cards || []), cardId] };
  try { storage.setItem(VALENTINE_PROGRESS_KEY, JSON.stringify(progress.data)); }
  catch (ignored) { return { ok: false, reason: 'storage_unavailable' }; }
  return { ok: true, added: true, count: owned.ids.length + 1 };
}

// A received message is queued for Garage radio until it is actually shown.
// Both the collection and the shown set are grow-only, so a restart, old
// client or a merge of two devices cannot silently discard an unseen letter.
export function readPendingValentineCardComms(storage, { year, cardCatalog } = {}) {
  const cards = readValentineCardIds(storage, { year, cardCatalog });
  if (!cards.ok) return cards;
  const progress = readValentineProgress(storage);
  if (!progress.ok) return progress;
  const bucket = progress.data.years[String(year)] || {};
  const shown = Object.hasOwn(bucket, 'shownCards') ? bucket.shownCards : [];
  if (!Array.isArray(shown) || shown.some(id => typeof id !== 'string')) return { ok: false, reason: 'invalid_progress' };
  const seen = new Set(shown);
  return { ok: true, ids: cards.ids.filter(id => !seen.has(id)) };
}

export function markValentineCardCommsShown(storage, { year, cardId, cardCatalog } = {}) {
  const pending = readPendingValentineCardComms(storage, { year, cardCatalog });
  if (!pending.ok) return pending;
  if (!pending.ids.includes(cardId)) return { ok: false, reason: 'not_pending' };
  const progress = readValentineProgress(storage);
  if (!progress.ok) return progress;
  if (typeof storage.setItem !== 'function') return { ok: false, reason: 'storage_unavailable' };
  const bucket = progress.data.years[String(year)];
  progress.data.years[String(year)] = { ...bucket, shownCards: [...(bucket.shownCards || []), cardId] };
  try { storage.setItem(VALENTINE_PROGRESS_KEY, JSON.stringify(progress.data)); }
  catch (ignored) { return { ok: false, reason: 'storage_unavailable' }; }
  return { ok: true };
}

// Monotonic union for independently played devices and guest-account linking.
// A future version, malformed year or inconsistent story is not guessed or
// overwritten. Extra fields and unknown IDs survive the local merge.
export function mergeValentineProgress(leftRaw, rightRaw) {
  const empty = () => ({ version: PROGRESS_VERSION, years: {} });
  const validate = raw => {
    if (raw === null || raw === undefined) return empty();
    if (!isRecord(raw) || raw.version !== PROGRESS_VERSION || !isRecord(raw.years)) return null;
    for (const [year, bucket] of Object.entries(raw.years)) {
      if (!/^\d{4}$/.test(year) || !validYear(Number(year)) || !isRecord(bucket)) return null;
      for (const field of ['collected', 'cards', 'shownCards']) {
        if (Object.hasOwn(bucket, field)
            && (!Array.isArray(bucket[field]) || bucket[field].some(id => typeof id !== 'string'))) return null;
      }
      if (Object.hasOwn(bucket, 'trailSouvenirs') && (!Array.isArray(bucket.trailSouvenirs)
          || bucket.trailSouvenirs.length > MAX_TRAIL_SOUVENIRS
          || bucket.trailSouvenirs.some(id => typeof id !== 'string' || !/^trail_[a-z0-9_]{1,32}$/.test(id)))) return null;
      if (Object.hasOwn(bucket, 'selectedTrailId') && (typeof bucket.selectedTrailId !== 'string'
          || !/^trail_[a-z0-9_]{1,32}$/.test(bucket.selectedTrailId)
          || !bucket.trailSouvenirs?.includes(bucket.selectedTrailId))) return null;
      if (Object.hasOwn(bucket, 'completedAt')) {
        const dates = februaryDates(Number(year));
        if (!Number.isSafeInteger(bucket.completedAt) || bucket.completedAt < dates.voluntaryCompletionAt
            || bucket.completedAt >= dates.eventEndsAt) return null;
      }
      if (Object.hasOwn(bucket, 'combatStats') && !validValentineCombatStats(bucket.combatStats)) return null;
      const stage = Object.hasOwn(bucket, 'stage') ? bucket.stage
        : (bucket.collected?.includes(VALENTINE_FIRST_GIFT) ? 'active' : 'none');
      if (!STORY_STAGES.includes(stage)) return null;
      if ((stage === 'active' || stage === 'surprise_pending') && !bucket.collected?.includes(VALENTINE_FIRST_GIFT)) return null;
    }
    return raw;
  };
  const left = validate(leftRaw), right = validate(rightRaw);
  if (!left || !right) return { ok: false, reason: 'invalid_or_unsupported_progress' };
  // Extra fields may belong to a newer client. A collision must not silently
  // discard either side when this version does not know how to merge it.
  const equal = (a, b) => {
    if (a === b) return true;
    if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b)
      && a.length === b.length && a.every((value, index) => equal(value, b[index]));
    if (!isRecord(a) || !isRecord(b)) return false;
    const ak = Object.keys(a).sort(), bk = Object.keys(b).sort();
    return ak.length === bk.length && ak.every((key, index) => key === bk[index] && equal(a[key], b[key]));
  };
  const conflicts = (a, b, known) => Object.keys(a).some(key => !known.has(key)
    && Object.hasOwn(b, key) && !equal(a[key], b[key]));
  if (conflicts(left, right, new Set(['version', 'years']))) return { ok: false, reason: 'unknown_field_conflict' };
  const years = {};
  for (const year of new Set([...Object.keys(left.years), ...Object.keys(right.years)])) {
    const a = left.years[year] || {}, b = right.years[year] || {};
    if (conflicts(a, b, new Set(['collected', 'cards', 'shownCards', 'trailSouvenirs', 'selectedTrailId', 'completedAt', 'stage', 'combatStats']))) {
      return { ok: false, reason: 'unknown_field_conflict' };
    }
    const stage = bucket => Object.hasOwn(bucket, 'stage') ? bucket.stage
      : (bucket.collected?.includes(VALENTINE_FIRST_GIFT) ? 'active' : 'none');
    const selectedStage = STORY_STAGES[Math.max(STORY_STAGES.indexOf(stage(a)), STORY_STAGES.indexOf(stage(b)))];
    years[year] = {
      ...b, ...a,
      collected: [...new Set([...(a.collected || []), ...(b.collected || [])])],
      cards: [...new Set([...(a.cards || []), ...(b.cards || [])])],
      shownCards: [...new Set([...(a.shownCards || []), ...(b.shownCards || [])])],
      trailSouvenirs: [...new Set([...(a.trailSouvenirs || []), ...(b.trailSouvenirs || [])])],
      stage: selectedStage,
    };
    const selectedTrailId = a.selectedTrailId || b.selectedTrailId;
    if (selectedTrailId) years[year].selectedTrailId = selectedTrailId;
    const completedAt = [a.completedAt, b.completedAt].filter(Number.isSafeInteger);
    if (completedAt.length) years[year].completedAt = Math.min(...completedAt);
    if (Object.hasOwn(a, 'combatStats') || Object.hasOwn(b, 'combatStats')) {
      const leftStats = a.combatStats || {}, rightStats = b.combatStats || {};
      if (conflicts(leftStats, rightStats, COMBAT_FIELDS)) return { ok: false, reason: 'unknown_field_conflict' };
      const stats = { ...rightStats, ...leftStats };
      // Like the tree, snapshots merge by maximum, not by adding overlapping
      // totals. Independent offline play on two devices is not summed.
      for (const field of COMBAT_COUNTER_FIELDS) {
        if (Object.hasOwn(leftStats, field) || Object.hasOwn(rightStats, field)) {
          stats[field] = Math.max(leftStats[field] || 0, rightStats[field] || 0);
        }
      }
      if (Object.hasOwn(leftStats, 'regionsVisited') || Object.hasOwn(rightStats, 'regionsVisited')) {
        stats.regionsVisited = [...new Set([...(leftStats.regionsVisited || []), ...(rightStats.regionsVisited || [])])];
        if (stats.regionsVisited.length > MAX_COMBAT_REGIONS) return { ok: false, reason: 'progress_capacity_exceeded' };
      }
      years[year].combatStats = stats;
    }
  }
  return { ok: true, data: { ...right, ...left, version: PROGRESS_VERSION, years } };
}
