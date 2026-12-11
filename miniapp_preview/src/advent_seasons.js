// One shared release index is bundled into the client and read by the API.
// It distinguishes Advent cosmetics from independent event rewards even when
// a monthly pack is not cached (or a future pack is already cached).
import COSMETIC_MONTHS from '../content/advent/cosmetic_catalog.json';
import { raidNow } from './dev_clock.js';

export const ADVENT_COSMETIC_MONTHS = Object.freeze(COSMETIC_MONTHS);
// #136 and #137 filter unknown cosmetics when writing their backups. Annual
// badges are new to both, so write a third, isolated backup while continuing
// to read both older versions (including choices made after a downgrade).
export const ADVENT_SOUVENIR_BACKUP_KEY = 'raid:adventSouvenirsBackup:v3';
export const PREVIOUS_ADVENT_SOUVENIR_BACKUP_KEY = 'raid:adventSouvenirsBackup:v2';
export const LEGACY_ADVENT_SOUVENIR_BACKUP_KEY = 'raid:adventSouvenirsBackup:v1';
// Older builds rewrite the cosmetics blob without stamps or annual badges.
// A profile-scoped copy also protects offline downgrade/upgrade and linking.
export const ADVENT_STAMP_BACKUP_KEY = 'raid:adventStampsBackup:v1';
const MONTH_SEASONS = [
  null, ['winter', 1], ['winter', 2], ['spring', 0], ['spring', 1], ['spring', 2],
  ['summer', 0], ['summer', 1], ['summer', 2], ['autumn', 0], ['autumn', 1],
  ['autumn', 2], ['winter', 0],
];
const MAX_SOUVENIRS = 1200; // 300 years; bounds malformed profile data, not normal play.

// One distinct badge per calendar year, available to earn only in that year's
// December finale. It is not a template item and never enters the rotation pool.
export function annualAdventBadgeYear(id) {
  const match = typeof id === 'string' ? /^badge_advent_(\d{4})$/.exec(id) : null;
  const year = match ? Number(match[1]) : 0;
  return year >= 2026 ? year : 0;
}

export function adventCosmeticFirstMonth(id) {
  if (typeof id !== 'string') return '';
  const year = annualAdventBadgeYear(id);
  return year ? `${year}-12` : (Object.hasOwn(ADVENT_COSMETIC_MONTHS, id) ? ADVENT_COSMETIC_MONTHS[id] : '');
}

export function adventCosmeticSeason(id) {
  const first = adventCosmeticFirstMonth(id);
  const month = first && Number(first.slice(5, 7));
  return MONTH_SEASONS[month]?.[0] || '';
}

export function adventCosmeticHasArrived(id, now = raidNow()) {
  const first = adventCosmeticFirstMonth(id);
  return !first || now.toISOString().slice(0, 7) >= first;
}

// Rotation uses only already-released, non-unique cosmetics from the current
// season and never brings a later month's items forward, even in transition.
export function adventRotationEligible(id, monthId) {
  const first = typeof id === 'string' && Object.hasOwn(ADVENT_COSMETIC_MONTHS, id) ? ADVENT_COSMETIC_MONTHS[id] : '';
  if (!first || !/^\d{4}-(0[1-9]|1[0-2])$/.test(monthId || '') || first > monthId) return false;
  const [season, order] = MONTH_SEASONS[Number(first.slice(5, 7))];
  const [currentSeason, currentOrder] = MONTH_SEASONS[Number(monthId.slice(5, 7))];
  return season === currentSeason && order <= currentOrder;
}

// The stamp is the first acquisition year, not the item's release year.
// A missing stamp remains unknown unless an actual claimed window proves it.
export function sanitizeAdventStamps(raw, unlocked = null) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const owned = unlocked === null ? null : new Set(unlocked || []);
  const out = {};
  for (const [id, year] of Object.entries(raw).slice(0, 20000)) {
    const first = adventCosmeticFirstMonth(id);
    // The ID names the exclusive December, not the date of acquisition. Keep
    // a later, recorded acquisition year (including historical late claims)
    // instead of silently deleting the owner's real stamp.
    if (!first || (owned && !owned.has(id)) || !Number.isInteger(year)
        || year < Number(first.slice(0, 4)) || year > 9999) continue;
    out[id] = year;
  }
  return out;
}

export function mergeAdventStamps(left, right) {
  const out = { ...(left || {}) };
  for (const [id, year] of Object.entries(right || {})) {
    if (!out[id] || year < out[id]) out[id] = year;
  }
  return out;
}

// Validate evidence against the actual UTC window: only the last month of a
// season has catch-up, through the fourth of the following month. In
// particular, December cannot be caught up in January.
export function adventClaimYear(at, month, day) {
  if (!Number.isSafeInteger(at) || at <= 0 || at > 9_999_999_999_999
      || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '')
      || !Number.isInteger(Number(day)) || Number(day) < 1 || Number(day) > 25) return 0;
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return 0;
  const dateStr = date.toISOString().slice(0, 10);
  const year = Number(month.slice(0, 4)), number = Number(month.slice(5, 7));
  const firstDay = `${month}-${String(day).padStart(2, '0')}`;
  let lastDay = `${month}-${String(new Date(Date.UTC(year, number, 0)).getUTCDate()).padStart(2, '0')}`;
  if ([2, 5, 8, 11].includes(number)) lastDay = `${year}-${String(number + 1).padStart(2, '0')}-04`;
  return dateStr >= firstDay && dateStr <= lastDay ? date.getUTCFullYear() : 0;
}

export function mergeAdventClaimTimes(left, right, month, day) {
  const dates = [left, right].filter(at => Number.isSafeInteger(at) && at > 0);
  const valid = dates.filter(at => adventClaimYear(at, month, day));
  return dates.length ? Math.min(...(valid.length ? valid : dates)) : 0;
}

// A reward receipt's timestamp belongs to that item, not to the day as a
// whole. Two devices can claim the same rotation window independently; merging
// their earliest day timestamp and the union of IDs must not date one device's
// reward using the other device's claim. Missing evidence stays undated.
export function sanitizeAdventRewardClaims(raw, rewardIds, month, day) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const ids = new Set(rewardIds || []), out = {};
  for (const [id, at] of Object.entries(raw).slice(0, 16)) {
    if (!ids.has(id) || !adventCosmeticFirstMonth(id) || !adventClaimYear(at, month, day)) continue;
    out[id] = at;
  }
  return out;
}

export function mergeAdventRewardClaims(left, right) {
  const out = { ...(left || {}) };
  for (const [id, at] of Object.entries(right || {})) {
    if (!out[id] || at < out[id]) out[id] = at;
  }
  return out;
}

// UTC dates: the last three calendar days of a season and the first four of
// the next one. The cycle is named for the year in which that season ends.
export function getAdventTransition(now = raidNow()) {
  const year = now.getUTCFullYear(), month = now.getUTCMonth() + 1, day = now.getUTCDate();
  let endMonth = 0;
  if ([2, 5, 8, 11].includes(month)) {
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    if (day >= last - 2) endMonth = month;
  } else if ([3, 6, 9, 12].includes(month) && day <= 4) {
    endMonth = month - 1;
  }
  if (!endMonth) return null;
  const end = new Date(Date.UTC(year, endMonth, 0));
  const start = new Date(end.getTime() - 2 * 86_400_000);
  const until = new Date(end.getTime() + 4 * 86_400_000);
  const season = MONTH_SEASONS[endMonth][0];
  return {
    season,
    cycle: `${year}-${season}`,
    monthId: `${year}-${String(endMonth).padStart(2, '0')}`,
    from: start.toISOString().slice(0, 10),
    to: until.toISOString().slice(0, 10),
  };
}

export function sanitizeAdventSouvenirs(raw, unlocked) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const owned = new Set(unlocked || []);
  for (const [cycle, rec] of Object.entries(raw).slice(0, MAX_SOUVENIRS)) {
    if (!/^\d{4}-(winter|spring|summer|autumn)$/.test(cycle) || !rec || typeof rec !== 'object') continue;
    const id = typeof rec.id === 'string' ? rec.id : '';
    const chosenAt = rec.chosenAt;
    if (!owned.has(id) || !Number.isSafeInteger(chosenAt) || chosenAt <= 0) continue;
    const date = new Date(chosenAt);
    if (!Number.isFinite(date.getTime())) continue;
    const transition = getAdventTransition(date);
    if (!transition || transition.cycle !== cycle || transition.season !== adventCosmeticSeason(id)
        || !adventCosmeticHasArrived(id, date)) continue;
    out[cycle] = { id, chosenAt };
  }
  return out;
}

// A local downgrade-safe copy may outlive an old client dropping the item from
// its inventory. Validate the date, cycle and known Advent ID now; ownership is
// checked again when the choice is restored to an actual profile.
export function sanitizeAdventSouvenirBackup(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const ids = Object.values(raw).slice(0, MAX_SOUVENIRS).map(rec => rec?.id);
  return sanitizeAdventSouvenirs(raw, ids);
}

// Disconnected devices may each choose once. Earliest choice wins, then the ID
// breaks an exact timestamp tie, so all devices and the server converge.
export function mergeAdventSouvenirs(left, right) {
  const out = { ...(left || {}) };
  for (const [cycle, candidate] of Object.entries(right || {})) {
    const existing = out[cycle];
    if (!existing || candidate.chosenAt < existing.chosenAt
        || (candidate.chosenAt === existing.chosenAt && candidate.id < existing.id)) out[cycle] = candidate;
  }
  return out;
}

// Preserve a dormant backup while its item is being recovered, but never let
// an unowned candidate displace an actually owned choice for the same cycle.
export function mergeAdventSouvenirBackups(left, right, unlocked) {
  const a = sanitizeAdventSouvenirBackup(left), b = sanitizeAdventSouvenirBackup(right);
  const fallback = mergeAdventSouvenirs(a, b);
  const owned = mergeAdventSouvenirs(sanitizeAdventSouvenirs(a, unlocked), sanitizeAdventSouvenirs(b, unlocked));
  return { ...fallback, ...owned };
}

export function isAdventCosmeticAvailable(id, souvenirs = {}, now = raidNow()) {
  const first = adventCosmeticFirstMonth(id);
  if (!first) return true; // Event and legacy rewards have their own rules.
  if (!adventCosmeticHasArrived(id, now)) return false;
  if (Object.values(souvenirs || {}).some(rec => rec?.id === id)) return true;
  const releaseMonth = Number(first.slice(5, 7));
  const [season, releaseOrder] = MONTH_SEASONS[releaseMonth];
  const transition = getAdventTransition(now);
  if (transition?.season === season) return true;
  const [currentSeason, currentOrder] = MONTH_SEASONS[now.getUTCMonth() + 1];
  return currentSeason === season && currentOrder >= releaseOrder;
}
