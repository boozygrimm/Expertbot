// Skeleton: holiday_foundation/your_event.mjs — annual cycle calendar,
// per-year progress buckets and the retire record for a holiday event.
// Copy to miniapp_preview/holiday_foundation/your_event.mjs (and register
// the file in the app builder SOURCES), rename your_event, fill the cycle
// spec below. Pure module: the only import is the dev clock, so node tests
// can exercise every function here directly.
//
// Contract baked in (playbook §19/§23, brought up to date 2026-12-24):
//  - cycles recur ANNUALLY by date: the cycle year is resolved from the
//    current UTC time (download-based, like the tree season), never from
//    a hardcoded year — the legacy constants below are first-cycle values
//    kept only for parity with the shipped modules;
//  - progress lives in per-year buckets (years[year]) inside one blob;
//  - post-season machinery (trail archive, souvenir pick) belongs to the
//    last FINISHED cycle and stays alive until the next event starts;
//  - the retire ("put the event away") record is scoped to ITS season:
//    last year's record never closes this year's event, and a cloud merge
//    between seasons keeps the later season's record;
//  - DOWNLOAD = START − YOUR_EVENT_DOWNLOAD_LEAD_DAYS (default 7).
import { raidNowMs } from '../src/dev_clock.js';

export const YOUR_EVENT_ID = 'your_event'; // TODO: stable slug, e.g. 'hangar_dacha'
// TODO: every trail id this event can grant. MUST match COSMETIC_TRAILS in
// src/advent_cosmetics.js (the wardrobe renders by these ids).
export const YOUR_EVENT_TRAIL_IDS = Object.freeze(['trail_your_event_a']);
const TRAIL_SET = new Set(YOUR_EVENT_TRAIL_IDS);

// --- cycle spec (UTC month/day; TODO: fill from the questionnaire) --------
// END may fall in the next calendar year (end month < start month, or same
// month with a smaller day): the dates helper rolls it forward.
export const YOUR_EVENT_START_MD = { month: 7, day: 1 };
export const YOUR_EVENT_END_MD = { month: 8, day: 1 };
export const YOUR_EVENT_RETIRE_MD = { month: 7, day: 20 }; // or null: no voluntary-retire window
export const YOUR_EVENT_DOWNLOAD_LEAD_DAYS = 7;
export const YOUR_EVENT_FIRST_CYCLE_YEAR = 2027; // TODO: first season launches

const DAY_MS = 86_400_000;
const validYear = year => Number.isInteger(year) && year >= 2000 && year <= 9999;
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);

function endYearFor(startYear) {
  const start = YOUR_EVENT_START_MD;
  const end = YOUR_EVENT_END_MD;
  return end.month < start.month || (end.month === start.month && end.day < start.day)
    ? startYear + 1
    : startYear;
}

export function yourEventDates(year) {
  if (!validYear(year)) throw new RangeError('Invalid your-event cycle year');
  const startAt = Date.UTC(year, YOUR_EVENT_START_MD.month - 1, YOUR_EVENT_START_MD.day);
  const endAt = Date.UTC(endYearFor(year), YOUR_EVENT_END_MD.month - 1, YOUR_EVENT_END_MD.day);
  return {
    year,
    downloadAt: startAt - YOUR_EVENT_DOWNLOAD_LEAD_DAYS * DAY_MS,
    startAt,
    retireAt: YOUR_EVENT_RETIRE_MD
      ? Date.UTC(year, YOUR_EVENT_RETIRE_MD.month - 1, YOUR_EVENT_RETIRE_MD.day)
      : null,
    endAt,
  };
}

// Legacy first-cycle constants (parity with spring/tree/valentine modules;
// runtime code must resolve by date, not read these).
export const YOUR_EVENT_CYCLE_YEAR = YOUR_EVENT_FIRST_CYCLE_YEAR;
export const YOUR_EVENT_DOWNLOAD_AT = yourEventDates(YOUR_EVENT_FIRST_CYCLE_YEAR).downloadAt;
export const YOUR_EVENT_START_AT = yourEventDates(YOUR_EVENT_FIRST_CYCLE_YEAR).startAt;
export const YOUR_EVENT_END_AT = yourEventDates(YOUR_EVENT_FIRST_CYCLE_YEAR).endAt;
export const YOUR_EVENT_RETIRE_AT = yourEventDates(YOUR_EVENT_FIRST_CYCLE_YEAR).retireAt;

// --- cycle resolution -------------------------------------------------------
// The current cycle is the one whose download window most recently opened:
// before this year's download the PREVIOUS cycle is still current (tree
// precedent — January belongs to the season that started last December).
export function yourEventCycleYearAt(nowMs = raidNowMs()) {
  const year = new Date(nowMs).getUTCFullYear();
  return nowMs >= yourEventDates(year).downloadAt ? year : year - 1;
}

// The latest cycle whose event has ENDED. Post-season surfaces (archive,
// souvenir pick) are anchored here, never to the calendar year.
export function yourEventFinishedCycleYearAt(nowMs = raidNowMs()) {
  const year = yourEventCycleYearAt(nowMs);
  return nowMs >= yourEventDates(year).endAt ? year : year - 1;
}

// Whose souvenir is pickable right now: the finished cycle's pick stays
// open until the next event STARTS (owner decision 2026-12-24); from the
// next event's start on, the current cycle owns the pick. In-between the
// download week the finished cycle still owns it.
export function yourEventSouvenirCycleYearAt(nowMs = raidNowMs()) {
  const current = yourEventCycleYearAt(nowMs);
  return nowMs < yourEventDates(current).startAt
    ? yourEventFinishedCycleYearAt(nowMs)
    : current;
}

export function yourEventCalendar(year, nowMs) {
  if (!Number.isFinite(nowMs)) throw new RangeError('Invalid current time');
  const dates = yourEventDates(year);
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

export function isYourEventNotStarted(nowMs = raidNowMs()) {
  return Number.isFinite(nowMs)
    && nowMs < yourEventDates(yourEventCycleYearAt(nowMs)).startAt;
}

export function isYourEventOver(nowMs = raidNowMs()) {
  return Number.isFinite(nowMs)
    && nowMs >= yourEventDates(yourEventCycleYearAt(nowMs)).endAt;
}

// The pack window (dev-slider window): this cycle's download..end.
export function mayRequestYourEventPack(nowMs = raidNowMs()) {
  return Number.isFinite(nowMs)
    && yourEventCalendar(yourEventCycleYearAt(nowMs), nowMs).mayRequestPack;
}

// --- progress blob: per-year buckets + one retire record -------------------
// Shape: { version: 1, years: { '<cycleYear>': { ...event fields } },
//          retire: null | { retiredAt, souvenirKind, souvenirId, archivedTrails } }
// The blob rides the profile storage (and its cloud merge like the other
// events'); unknown bucket fields are preserved verbatim by writers that
// spread the previous bucket.
export const YOUR_EVENT_PROGRESS_KEY = 'raid:your_event:v1';
export const YOUR_EVENT_PROGRESS_VERSION = 1;

export function sanitizeYourEventRetire(raw) {
  if (!isRecord(raw)) return null;
  const retiredAt = Number(raw.retiredAt);
  const minValid = yourEventDates(YOUR_EVENT_FIRST_CYCLE_YEAR).downloadAt - DAY_MS;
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
export function mergeYourEventRetireRecords(leftRaw, rightRaw) {
  const l = sanitizeYourEventRetire(leftRaw);
  const r = sanitizeYourEventRetire(rightRaw);
  if (!l) return r;
  if (!r) return l;
  const lSeason = yourEventCycleYearAt(l.retiredAt);
  const rSeason = yourEventCycleYearAt(r.retiredAt);
  if (lSeason !== rSeason) return lSeason > rSeason ? l : r;
  const rWins = r.retiredAt < l.retiredAt
    || (r.retiredAt === l.retiredAt && String(r.souvenirId) < String(l.souvenirId));
  const keep = rWins ? r : l;
  const union = [...new Set([...l.archivedTrails, ...r.archivedTrails])];
  const souvenir = keep.souvenirKind === 'trail' ? keep.souvenirId : '';
  return sanitizeYourEventRetire({
    retiredAt: keep.retiredAt,
    souvenirKind: keep.souvenirKind,
    souvenirId: keep.souvenirId,
    archivedTrails: union.filter(id => id !== souvenir),
  });
}

export function readYourEventProgress(storage) {
  if (!storage || typeof storage.getItem !== 'function') return { ok: false, reason: 'storage_unavailable' };
  let raw;
  try { raw = storage.getItem(YOUR_EVENT_PROGRESS_KEY); }
  catch (ignored) { return { ok: false, reason: 'storage_unavailable' }; }
  if (!raw) {
    return { ok: true, data: { version: YOUR_EVENT_PROGRESS_VERSION, years: {}, retire: null } };
  }
  let data;
  try { data = JSON.parse(raw); }
  catch (ignored) { return { ok: false, reason: 'invalid_progress' }; }
  if (!isRecord(data) || data.version !== YOUR_EVENT_PROGRESS_VERSION || !isRecord(data.years)) {
    return { ok: false, reason: 'invalid_progress' };
  }
  for (const bucket of Object.values(data.years)) {
    if (!isRecord(bucket)) return { ok: false, reason: 'invalid_progress' };
  }
  return { ok: true, data: { ...data, retire: sanitizeYourEventRetire(data.retire) } };
}

export function yourEventBucket(data, year) {
  const bucket = data?.years?.[String(year)];
  return isRecord(bucket) ? bucket : {};
}

// One-time souvenir pick, written into ONE cycle's bucket. A settled pick
// never changes and never reopens (already_chosen); recording the same id
// again is a no-op success (sync retry safety).
export function recordYourEventTrailSouvenir(storage, { year, selectedTrailId, availableTrailIds = [] } = {}) {
  if (!validYear(year)) return { ok: false, reason: 'invalid_year' };
  if (!TRAIL_SET.has(selectedTrailId) || !Array.isArray(availableTrailIds)
      || availableTrailIds.some(id => !TRAIL_SET.has(id))) {
    return { ok: false, reason: 'invalid_trail' };
  }
  const ids = [...new Set(availableTrailIds)];
  if (!ids.includes(selectedTrailId)) return { ok: false, reason: 'selection_not_available' };
  const progress = readYourEventProgress(storage);
  if (!progress.ok) return progress;
  if (typeof storage.setItem !== 'function') return { ok: false, reason: 'storage_unavailable' };
  const bucket = yourEventBucket(progress.data, year);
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
  progress.data.years[String(year)] = { ...bucket, trailSouvenirs: ids, selectedTrailId };
  try { storage.setItem(YOUR_EVENT_PROGRESS_KEY, JSON.stringify(progress.data)); }
  catch (ignored) { return { ok: false, reason: 'storage_unavailable' }; }
  return { ok: true, added: true, selectedTrailId, ids };
}

// The archive list for a finished cycle (wardrobe "view only" set). Returns
// null while that cycle has not ended yet.
export function readYourEventTrailArchive(year, nowMs, trailIds) {
  if (!validYear(year) || !Number.isFinite(nowMs) || nowMs < yourEventDates(year).endAt) return null;
  if (!Array.isArray(trailIds)) return [];
  return [...new Set(trailIds.filter(id => TRAIL_SET.has(id)))];
}

// --- retire predicates -------------------------------------------------------

// Voluntary retire opens at RETIRE_AT of the current cycle (tree precedent:
// the gate stays readable after END, the stage checks do the closing).
export function isYourEventRetireOpen(nowMs = raidNowMs()) {
  if (!Number.isFinite(nowMs)) return false;
  const { retireAt } = yourEventDates(yourEventCycleYearAt(nowMs));
  return retireAt !== null && nowMs >= retireAt;
}

// Season-scoped: a record retires only the cycle it was written in.
export function isYourEventRetired(rawRecord, nowMs = raidNowMs()) {
  const rec = sanitizeYourEventRetire(rawRecord);
  return rec !== null && Number.isFinite(nowMs)
    && yourEventCycleYearAt(rec.retiredAt) === yourEventCycleYearAt(nowMs);
}

// The retire archive lifts when the NEXT cycle starts.
export function yourEventArchiveExpired(nowMs = raidNowMs(), retiredAt) {
  if (!Number.isFinite(nowMs) || !Number.isFinite(retiredAt)) return false;
  return nowMs >= yourEventDates(yourEventCycleYearAt(retiredAt) + 1).startAt;
}

export function isYourEventTrailArchivedByRetire(id, rawRecord, nowMs = raidNowMs()) {
  if (typeof id !== 'string' || !TRAIL_SET.has(id)) return false;
  const rec = sanitizeYourEventRetire(rawRecord);
  if (!rec || yourEventArchiveExpired(nowMs, rec.retiredAt)) return false;
  return rec.archivedTrails.includes(id);
}

export function yourEventRetireSouvenirId(rawRecord) {
  return sanitizeYourEventRetire(rawRecord)?.souvenirId || '';
}

export function readYourEventRetire(storage) {
  const progress = readYourEventProgress(storage);
  return progress.ok ? progress.data.retire : null;
}

export function writeYourEventRetire(storage, rawRecord) {
  const progress = readYourEventProgress(storage);
  if (!progress.ok || typeof storage.setItem !== 'function') return { ok: false };
  const rec = sanitizeYourEventRetire(rawRecord);
  if (rec) progress.data.retire = rec;
  else delete progress.data.retire;
  try { storage.setItem(YOUR_EVENT_PROGRESS_KEY, JSON.stringify(progress.data)); }
  catch (ignored) { return { ok: false }; }
  return { ok: true, retire: rec };
}
