// Hangar Picnic ("Picnic in the Hangar") — annual cycle calendar,
// per-year progress buckets and the retire record.
// The owner replaced the earlier dacha theme with a picnic on 2026-12-24;
// mechanics, dates and catalogs stay as approved in
// miniapp_preview/event_template/NEXT_EVENT_PLAN.md (items are picnic props
// improvised from portal loot around the brazier). The artificial sun is
// NOT a catalog item: it lights up from battle stats (see the plan, §5).
// This module is dormant until the event is registered in the builder
// (step-by-step generation: foundation first, bundle wiring later).
//
// Contract baked in (playbook §19/§23, brought up to date 2026-12-24):
//  - cycles recur ANNUALLY by date: the cycle year is resolved from the
//    current UTC time (download-based), never from a hardcoded year — the
//    legacy constants below are first-cycle values kept for parity;
//  - progress lives in per-year buckets (years[year]) inside one blob;
//  - post-season machinery (trail archive, souvenir pick) belongs to the
//    last FINISHED cycle and stays alive until the next event starts;
//  - the retire record is scoped to ITS season;
//  - DOWNLOAD = START - HANGAR_PICNIC_DOWNLOAD_LEAD_DAYS (7 days: Apr 24).
import { raidNowMs } from '../src/dev_clock.js';

export const HANGAR_PICNIC_ID = 'hangar_picnic';
// TODO: every trail id this event can grant. MUST match COSMETIC_TRAILS in
// src/advent_cosmetics.js (the wardrobe renders by these ids).
export const HANGAR_PICNIC_TRAIL_IDS = Object.freeze([
  'trail_picnic_smoke',
  'trail_picnic_hangar',
  'trail_picnic_sun',
]);
const TRAIL_SET = new Set(HANGAR_PICNIC_TRAIL_IDS);

// Finger trails (plan §6, thresholds approved by the owner 2026-12-23;
// the middle name follows the 2026-12-24 picnic rename).
export const HANGAR_PICNIC_TRAILS = Object.freeze([
  { id: 'trail_picnic_smoke', symbol: '💨', metric: 'items', threshold: 5, nameRu: 'Дымок', nameEn: 'Smoke Wisp' },
  { id: 'trail_picnic_hangar', symbol: '🧺', metric: 'items', threshold: 15, nameRu: 'Пикник в ангаре', nameEn: 'Picnic in the Hangar' },
  { id: 'trail_picnic_sun', symbol: '☀️', metric: 'secondary', threshold: 5, nameRu: 'У искусственного солнца', nameEn: 'By the Artificial Sun' },
]);

// The brazier is the guaranteed first drop (the trigger artifact, plan §3):
// it opens the event but is NOT part of the catalog below.
export const HANGAR_PICNIC_ARTIFACT_ID = 'picnic_mangal';
// The artificial sun hangs over the brazier once lit from battle stats
// (plan §5); it is a scene element, not a collected catalog item.
export const HANGAR_PICNIC_SUN_ID = 'picnic_artificial_sun';

export const HANGAR_PICNIC_REGIONS = Object.freeze(['fire', 'air', 'earth', 'water']);

// Main catalog: 20 items, 4 elements x 5, prefix order by element
// (approved list, plan §3). Each item appears as a prop around the brazier.
export const HANGAR_PICNIC_ITEMS = Object.freeze([
  { id: 'pic_fire_coal_bucket', region: 'fire', nameRu: 'Ведро угля', nameEn: 'Coal Bucket' },
  { id: 'pic_fire_basalt_grate', region: 'fire', nameRu: 'Решётка из базальта', nameEn: 'Basalt Grill Grate' },
  { id: 'pic_fire_obsidian_skewers', region: 'fire', nameRu: 'Шампуры из обсидиана', nameEn: 'Obsidian Skewers' },
  { id: 'pic_fire_kindling_moss', region: 'fire', nameRu: 'Огненный мох для розжига', nameEn: 'Kindling Fire Moss' },
  { id: 'pic_fire_kipyatilo_kettle', region: 'fire', nameRu: 'Чайник «Кипятило»', nameEn: 'Kipyatilo Kettle' },
  { id: 'pic_air_hand_bellows', region: 'air', nameRu: 'Мехи ручные', nameEn: 'Hand Bellows' },
  { id: 'pic_air_windmill_fan', region: 'air', nameRu: 'Вентилятор-ветряк', nameEn: 'Windmill Fan' },
  { id: 'pic_air_sail_canopy', region: 'air', nameRu: 'Парус-навес', nameEn: 'Sail Canopy' },
  { id: 'pic_air_cloudfluff_hammock', region: 'air', nameRu: 'Гамак из облачного пуха', nameEn: 'Cloudfluff Hammock' },
  { id: 'pic_air_smoke_cap', region: 'air', nameRu: 'Дымник', nameEn: 'Smoke Cap' },
  { id: 'pic_earth_snack_crate', region: 'earth', nameRu: 'Ящик для снеди', nameEn: 'Snack Crate' },
  { id: 'pic_earth_slab_table', region: 'earth', nameRu: 'Стол из спила дерева', nameEn: 'Tree-Slab Table' },
  { id: 'pic_earth_root_chairs', region: 'earth', nameRu: 'Стулья из корней', nameEn: 'Root Chairs' },
  { id: 'pic_earth_boulder_seats', region: 'earth', nameRu: 'Сидушки из булыжника', nameEn: 'Boulder Seats' },
  { id: 'pic_earth_firewood_stack', region: 'earth', nameRu: 'Дрова (поленница у мангала)', nameEn: 'Firewood Stack' },
  { id: 'pic_water_springwater_can', region: 'water', nameRu: 'Бидон родниковой воды', nameEn: 'Springwater Can' },
  { id: 'pic_water_ice_box', region: 'water', nameRu: 'Ледяной ящик', nameEn: 'Ice Box' },
  { id: 'pic_water_magitech_washbasin', region: 'water', nameRu: 'Рукомойник магитех', nameEn: 'Magitech Washbasin' },
  { id: 'pic_water_kvass_supply', region: 'water', nameRu: 'Запас кваса', nameEn: 'Kvass Supply' },
  { id: 'pic_water_cornichon_jar', region: 'water', nameRu: 'Банка корнишонов', nameEn: 'Jar of Cornichons' },
]);
export const HANGAR_PICNIC_ITEM_IDS = Object.freeze(HANGAR_PICNIC_ITEMS.map(item => item.id));

// --- cycle spec (UTC month/day; TODO: fill from the questionnaire) --------
// END may fall in the next calendar year (end month < start month, or same
// month with a smaller day): the dates helper rolls it forward.
export const HANGAR_PICNIC_START_MD = { month: 5, day: 1 };
export const HANGAR_PICNIC_END_MD = { month: 6, day: 30 };
export const HANGAR_PICNIC_RETIRE_MD = { month: 6, day: 10 };
export const HANGAR_PICNIC_DOWNLOAD_LEAD_DAYS = 7;
export const HANGAR_PICNIC_FIRST_CYCLE_YEAR = 2027; // first season: May-Jun 2027 (plan §9: enabled before 2027-04-24)

const DAY_MS = 86_400_000;
const validYear = year => Number.isInteger(year) && year >= 2000 && year <= 9999;
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);

function endYearFor(startYear) {
  const start = HANGAR_PICNIC_START_MD;
  const end = HANGAR_PICNIC_END_MD;
  return end.month < start.month || (end.month === start.month && end.day < start.day)
    ? startYear + 1
    : startYear;
}

export function hangarPicnicDates(year) {
  if (!validYear(year)) throw new RangeError('Invalid hangar-picnic cycle year');
  const startAt = Date.UTC(year, HANGAR_PICNIC_START_MD.month - 1, HANGAR_PICNIC_START_MD.day);
  const endAt = Date.UTC(endYearFor(year), HANGAR_PICNIC_END_MD.month - 1, HANGAR_PICNIC_END_MD.day);
  return {
    year,
    downloadAt: startAt - HANGAR_PICNIC_DOWNLOAD_LEAD_DAYS * DAY_MS,
    startAt,
    retireAt: HANGAR_PICNIC_RETIRE_MD
      ? Date.UTC(year, HANGAR_PICNIC_RETIRE_MD.month - 1, HANGAR_PICNIC_RETIRE_MD.day)
      : null,
    endAt,
  };
}

// Legacy first-cycle constants (parity with spring/tree/valentine modules;
// runtime code must resolve by date, not read these).
export const HANGAR_PICNIC_CYCLE_YEAR = HANGAR_PICNIC_FIRST_CYCLE_YEAR;
export const HANGAR_PICNIC_DOWNLOAD_AT = hangarPicnicDates(HANGAR_PICNIC_FIRST_CYCLE_YEAR).downloadAt;
export const HANGAR_PICNIC_START_AT = hangarPicnicDates(HANGAR_PICNIC_FIRST_CYCLE_YEAR).startAt;
export const HANGAR_PICNIC_END_AT = hangarPicnicDates(HANGAR_PICNIC_FIRST_CYCLE_YEAR).endAt;
export const HANGAR_PICNIC_RETIRE_AT = hangarPicnicDates(HANGAR_PICNIC_FIRST_CYCLE_YEAR).retireAt;

// --- cycle resolution -------------------------------------------------------
// The current cycle is the one whose download window most recently opened:
// before this year's download the PREVIOUS cycle is still current (tree
// precedent — January belongs to the season that started last December).
export function hangarPicnicCycleYearAt(nowMs = raidNowMs()) {
  const year = new Date(nowMs).getUTCFullYear();
  return nowMs >= hangarPicnicDates(year).downloadAt ? year : year - 1;
}

// The latest cycle whose event has ENDED. Post-season surfaces (archive,
// souvenir pick) are anchored here, never to the calendar year.
export function hangarPicnicFinishedCycleYearAt(nowMs = raidNowMs()) {
  const year = hangarPicnicCycleYearAt(nowMs);
  return nowMs >= hangarPicnicDates(year).endAt ? year : year - 1;
}

// Whose souvenir is pickable right now: the finished cycle's pick stays
// open until the next event STARTS (owner decision 2026-12-24); from the
// next event's start on, the current cycle owns the pick. In-between the
// download week the finished cycle still owns it.
export function hangarPicnicSouvenirCycleYearAt(nowMs = raidNowMs()) {
  const current = hangarPicnicCycleYearAt(nowMs);
  return nowMs < hangarPicnicDates(current).startAt
    ? hangarPicnicFinishedCycleYearAt(nowMs)
    : current;
}

export function hangarPicnicCalendar(year, nowMs) {
  if (!Number.isFinite(nowMs)) throw new RangeError('Invalid current time');
  const dates = hangarPicnicDates(year);
  let period = 'before_download';
  if (nowMs >= dates.endAt) period = 'after_event';
  else if (dates.retireAt !== null && nowMs >= dates.retireAt) period = 'extended_event';
  else if (nowMs >= dates.startAt) period = 'event';
  else if (nowMs >= dates.downloadAt) period = 'download_only';
  return {
    ...dates,
    period,
    mayRequestPack: nowMs >= dates.downloadAt && nowMs < dates.endAt,
    canDropOrCollectLoot: nowMs >= dates.startAt && nowMs < dates.endAt,
    canVoluntarilyComplete: dates.retireAt !== null && nowMs >= dates.retireAt && nowMs < dates.endAt,
    ignorePendingLoot: nowMs >= dates.endAt,
  };
}

export function isHangarPicnicNotStarted(nowMs = raidNowMs()) {
  return Number.isFinite(nowMs)
    && nowMs < hangarPicnicDates(hangarPicnicCycleYearAt(nowMs)).startAt;
}

export function isHangarPicnicOver(nowMs = raidNowMs()) {
  return Number.isFinite(nowMs)
    && nowMs >= hangarPicnicDates(hangarPicnicCycleYearAt(nowMs)).endAt;
}

// The pack window (dev-slider window): this cycle's download..end.
export function mayRequestHangarPicnicPack(nowMs = raidNowMs()) {
  return Number.isFinite(nowMs)
    && hangarPicnicCalendar(hangarPicnicCycleYearAt(nowMs), nowMs).mayRequestPack;
}

// --- progress blob: per-year buckets + one retire record -------------------
// Shape: { version: 1, years: { '<cycleYear>': { ...event fields } },
//          retire: null | { retiredAt, souvenirKind, souvenirId, archivedTrails } }
// The blob rides the profile storage (and its cloud merge like the other
// events'); unknown bucket fields are preserved verbatim by writers that
// spread the previous bucket.
export const HANGAR_PICNIC_PROGRESS_KEY = 'raid:hangar_picnic:v1';
export const HANGAR_PICNIC_PROGRESS_VERSION = 1;

export function sanitizeHangarPicnicRetire(raw) {
  if (!isRecord(raw)) return null;
  const retiredAt = Number(raw.retiredAt);
  const minValid = hangarPicnicDates(HANGAR_PICNIC_FIRST_CYCLE_YEAR).downloadAt - DAY_MS;
  if (!Number.isSafeInteger(retiredAt) || retiredAt < minValid || retiredAt > Date.UTC(9999, 11, 31)) return null;
  let souvenirKind = raw.souvenirKind === 'trail' ? 'trail' : '';
  let souvenirId = typeof raw.souvenirId === 'string' ? raw.souvenirId : '';
  if (souvenirKind === 'trail' && !TRAIL_SET.has(souvenirId)) { souvenirKind = ''; souvenirId = ''; }
  if (!souvenirKind) souvenirId = '';
  const archivedTrails = Array.isArray(raw.archivedTrails)
    ? [...new Set(raw.archivedTrails.filter(id => typeof id === 'string' && TRAIL_SET.has(id)))]
    : [];
  // The souvenir trail is never archived.
  const keepId = souvenirKind === 'trail' ? souvenirId : '';
  return {
    retiredAt,
    souvenirKind,
    souvenirId,
    archivedTrails: archivedTrails.filter(id => id !== keepId),
  };
}

// Two devices retired independently: within one season the EARLIER record
// wins (archive union, souvenir of the winner); across seasons the later
// season's record supersedes wholesale — last year's retirement must not
// close this year's event after a cloud merge.
export function mergeHangarPicnicRetireRecords(leftRaw, rightRaw) {
  const l = sanitizeHangarPicnicRetire(leftRaw);
  const r = sanitizeHangarPicnicRetire(rightRaw);
  if (!l) return r;
  if (!r) return l;
  const lSeason = hangarPicnicCycleYearAt(l.retiredAt);
  const rSeason = hangarPicnicCycleYearAt(r.retiredAt);
  if (lSeason !== rSeason) return lSeason > rSeason ? l : r;
  const rWins = r.retiredAt < l.retiredAt
    || (r.retiredAt === l.retiredAt && String(r.souvenirId) < String(l.souvenirId));
  const keep = rWins ? r : l;
  const union = [...new Set([...l.archivedTrails, ...r.archivedTrails])];
  const souvenir = keep.souvenirKind === 'trail' ? keep.souvenirId : '';
  return sanitizeHangarPicnicRetire({
    retiredAt: keep.retiredAt,
    souvenirKind: keep.souvenirKind,
    souvenirId: keep.souvenirId,
    archivedTrails: union.filter(id => id !== souvenir),
  });
}

export function readHangarPicnicProgress(storage) {
  if (!storage || typeof storage.getItem !== 'function') return { ok: false, reason: 'storage_unavailable' };
  let raw;
  try { raw = storage.getItem(HANGAR_PICNIC_PROGRESS_KEY); }
  catch (ignored) { return { ok: false, reason: 'storage_unavailable' }; }
  if (!raw) {
    return { ok: true, data: { version: HANGAR_PICNIC_PROGRESS_VERSION, years: {}, retire: null } };
  }
  let data;
  try { data = JSON.parse(raw); }
  catch (ignored) { return { ok: false, reason: 'invalid_progress' }; }
  if (!isRecord(data) || data.version !== HANGAR_PICNIC_PROGRESS_VERSION || !isRecord(data.years)) {
    return { ok: false, reason: 'invalid_progress' };
  }
  for (const bucket of Object.values(data.years)) {
    if (!isRecord(bucket)) return { ok: false, reason: 'invalid_progress' };
  }
  return { ok: true, data: { ...data, retire: sanitizeHangarPicnicRetire(data.retire) } };
}

export function hangarPicnicBucket(data, year) {
  const bucket = data?.years?.[String(year)];
  return isRecord(bucket) ? bucket : {};
}

// One-time souvenir pick, written into ONE cycle's bucket. A settled pick
// never changes and never reopens (already_chosen); recording the same id
// again is a no-op success (sync retry safety).
export function recordHangarPicnicTrailSouvenir(storage, { year, selectedTrailId, availableTrailIds = [], chosenAt = raidNowMs() } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  if (!TRAIL_SET.has(selectedTrailId) || !Array.isArray(availableTrailIds)
      || availableTrailIds.some(id => !TRAIL_SET.has(id))) {
    return { ok: false, reason: 'invalid_trail' };
  }
  const ids = [...new Set(availableTrailIds)];
  if (!ids.includes(selectedTrailId)) return { ok: false, reason: 'selection_not_available' };
  const progress = readHangarPicnicProgress(storage);
  if (!progress.ok) return progress;
  if (typeof storage.setItem !== 'function') return { ok: false, reason: 'storage_unavailable' };
  const bucket = hangarPicnicBucket(progress.data, year);
  const oldChoice = bucket.selectedTrailId;
  if (oldChoice !== undefined && oldChoice !== ''
      && (!TRAIL_SET.has(oldChoice) || !Array.isArray(bucket.trailSouvenirs)
        || !bucket.trailSouvenirs.includes(oldChoice))) {
    return { ok: false, reason: 'invalid_progress' };
  }
  if (oldChoice) {
    return oldChoice === selectedTrailId
      ? { ok: true, added: false, selectedTrailId: oldChoice, ids: bucket.trailSouvenirs }
      : { ok: false, reason: 'already_chosen', selectedTrailId: oldChoice };
  }
  progress.data.years[String(year)] = { ...bucket, trailSouvenirs: ids, selectedTrailId, chosenAt };
  try { storage.setItem(HANGAR_PICNIC_PROGRESS_KEY, JSON.stringify(progress.data)); }
  catch (ignored) { return { ok: false, reason: 'storage_unavailable' }; }
  return { ok: true, added: true, selectedTrailId, ids };
}

// The archive list for a finished cycle (wardrobe "view only" set). Returns
// null while that cycle has not ended yet.
export function readHangarPicnicTrailArchive(year, nowMs, trailIds) {
  if (!validYear(year) || !Number.isFinite(nowMs) || nowMs < hangarPicnicDates(year).endAt) return null;
  if (!Array.isArray(trailIds)) return [];
  return [...new Set(trailIds.filter(id => TRAIL_SET.has(id)))];
}

// --- retire predicates -------------------------------------------------------

// Voluntary retire opens at RETIRE_AT of the current cycle (tree precedent:
// the gate stays readable after END, the stage checks do the closing).
export function isHangarPicnicRetireOpen(nowMs = raidNowMs()) {
  if (!Number.isFinite(nowMs)) return false;
  const { retireAt } = hangarPicnicDates(hangarPicnicCycleYearAt(nowMs));
  return retireAt !== null && nowMs >= retireAt;
}

// Season-scoped: a record retires only the cycle it was written in.
export function isHangarPicnicRetired(rawRecord, nowMs = raidNowMs()) {
  const rec = sanitizeHangarPicnicRetire(rawRecord);
  return rec !== null && Number.isFinite(nowMs)
    && hangarPicnicCycleYearAt(rec.retiredAt) === hangarPicnicCycleYearAt(nowMs);
}

// The retire archive lifts when the NEXT cycle starts.
export function hangarPicnicArchiveExpired(nowMs = raidNowMs(), retiredAt) {
  if (!Number.isFinite(nowMs) || !Number.isFinite(retiredAt)) return false;
  return nowMs >= hangarPicnicDates(hangarPicnicCycleYearAt(retiredAt) + 1).startAt;
}

export function isHangarPicnicTrailArchivedByRetire(id, rawRecord, nowMs = raidNowMs()) {
  if (typeof id !== 'string' || !TRAIL_SET.has(id)) return false;
  const rec = sanitizeHangarPicnicRetire(rawRecord);
  if (!rec || hangarPicnicArchiveExpired(nowMs, rec.retiredAt)) return false;
  return rec.archivedTrails.includes(id);
}

export function hangarPicnicRetireSouvenirId(rawRecord) {
  return sanitizeHangarPicnicRetire(rawRecord)?.souvenirId || '';
}

export function readHangarPicnicRetire(storage) {
  const progress = readHangarPicnicProgress(storage);
  return progress.ok ? progress.data.retire : null;
}

export function writeHangarPicnicRetire(storage, rawRecord) {
  const progress = readHangarPicnicProgress(storage);
  if (!progress.ok || typeof storage.setItem !== 'function') return { ok: false };
  const rec = sanitizeHangarPicnicRetire(rawRecord);
  if (rec) progress.data.retire = rec;
  else delete progress.data.retire;
  try { storage.setItem(HANGAR_PICNIC_PROGRESS_KEY, JSON.stringify(progress.data)); }
  catch (ignored) { return { ok: false }; }
  return { ok: true, retire: rec };
}

// Guest linking and cloud sync use the same per-year merge. IDs are stable
// across locales; an expired season can still be restored from a backup.
export const HANGAR_PICNIC_RECIPES_TOTAL = 31;
export const HANGAR_PICNIC_TALES_TOTAL = 10;
export const HANGAR_PICNIC_PAGE_IDS = Object.freeze([
  ...Array.from({ length: HANGAR_PICNIC_RECIPES_TOTAL }, (_, i) => `recipe_${i + 2}`),
  ...['adventurer', 'barbarian', 'mage', 'ranger', 'rogue', 'paladin', 'priest', 'raider', 'warrior', 'assassin'].map(id => `tale_${id}`),
]);
const picnicCatalogs = { items: HANGAR_PICNIC_ITEM_IDS, secondary: HANGAR_PICNIC_PAGE_IDS,
  claimedTrails: HANGAR_PICNIC_TRAIL_IDS, trailSouvenirs: HANGAR_PICNIC_TRAIL_IDS };
const picnicStages = ['none', 'artifact_found', 'active'];
const picnicStats = ['maxChain', 'chains5Plus', 'tilesCleared', 'specialsKilled'];

function validPicnicBucket(bucket, year) {
  if (!isRecord(bucket) || !picnicStages.includes(bucket.stage)) return false;
  for (const [key, ids] of Object.entries(picnicCatalogs)) {
    const values = bucket[key];
    if (values !== undefined && (!Array.isArray(values) || values.length > ids.length || values.some(id => !ids.includes(id)))) return false;
  }
  if (bucket.items?.length && bucket.stage !== 'active') return false;
  if (bucket.secondary?.length && new Set(bucket.items).size !== HANGAR_PICNIC_ITEM_IDS.length) return false;
  if (bucket.selectedTrailId !== undefined && bucket.selectedTrailId !== '' && !bucket.trailSouvenirs?.includes(bucket.selectedTrailId)) return false;
  if (bucket.stats !== undefined && !isRecord(bucket.stats)) return false;
  for (const key of picnicStats) {
    const n = bucket.stats?.[key];
    if (n !== undefined && (!Number.isSafeInteger(n) || n < 0 || n > 1e12)) return false;
  }
  for (const key of ['startedAt', 'completedAt', 'chosenAt']) {
    const n = bucket[key];
    if (n != null && (!Number.isSafeInteger(n) || n < 0 || n > 253402300799999)) return false;
  }
  const dates = hangarPicnicDates(year);
  return !bucket.completedAt || (bucket.stage === 'active' && bucket.completedAt >= dates.retireAt && bucket.completedAt < dates.endAt);
}

export function mergeHangarPicnicProgress(local, incoming) {
  if (local?.version !== 1 || incoming?.version !== 1 || !isRecord(local.years) || !isRecord(incoming.years)) return null;
  const years = { ...local.years };
  for (const [year, other] of Object.entries(incoming.years)) {
    if (!/^\d{4}$/.test(year) || Number(year) < HANGAR_PICNIC_FIRST_CYCLE_YEAR || !validPicnicBucket(other, Number(year))) continue;
    const current = years[year] ?? { stage: 'none' };
    if (!validPicnicBucket(current, Number(year))) continue;
    const next = { ...current };
    next.stage = picnicStages[Math.max(picnicStages.indexOf(current.stage), picnicStages.indexOf(other.stage))];
    for (const key of Object.keys(picnicCatalogs)) next[key] = [...new Set([...(current[key] || []), ...(other[key] || [])])].sort();
    next.stats = { ...current.stats };
    for (const key of picnicStats) next.stats[key] = Math.max(current.stats?.[key] || 0, other.stats?.[key] || 0);
    for (const key of ['startedAt', 'completedAt']) {
      if (other[key]) next[key] = Math.min(current[key] || other[key], other[key]);
    }
    // Legacy choices without a timestamp predate timestamped ones.
    const choice = [current, other].filter(b => b.selectedTrailId).sort((a, b) =>
      (a.chosenAt || 0) - (b.chosenAt || 0) || (a.selectedTrailId === b.selectedTrailId ? 0 : a.selectedTrailId < b.selectedTrailId ? -1 : 1))[0];
    if (choice) {
      next.selectedTrailId = choice.selectedTrailId;
      next.chosenAt = choice.chosenAt || 0;
    }
    years[year] = next;
  }
  return { ...local, years };
}
