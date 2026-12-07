// One shared release index is bundled into the client and read by the API.
// It distinguishes Advent cosmetics from independent event rewards even when
// a monthly pack is not cached (or a future pack is already cached).
import COSMETIC_MONTHS from '../content/advent/cosmetic_catalog.json';

export const ADVENT_COSMETIC_MONTHS = Object.freeze(COSMETIC_MONTHS);
// #136 filters unknown cosmetics when it writes its v1 backup. Keep the new
// backup separate, but continue reading v1 to migrate earlier manual choices.
export const ADVENT_SOUVENIR_BACKUP_KEY = 'raid:adventSouvenirsBackup:v2';
export const LEGACY_ADVENT_SOUVENIR_BACKUP_KEY = 'raid:adventSouvenirsBackup:v1';
const MONTH_SEASONS = [
  null, ['winter', 1], ['winter', 2], ['spring', 0], ['spring', 1], ['spring', 2],
  ['summer', 0], ['summer', 1], ['summer', 2], ['autumn', 0], ['autumn', 1],
  ['autumn', 2], ['winter', 0],
];
const MAX_SOUVENIRS = 1200; // 300 years; bounds malformed profile data, not normal play.

export function adventCosmeticSeason(id) {
  const first = ADVENT_COSMETIC_MONTHS[id];
  const month = first && Number(first.slice(5, 7));
  return MONTH_SEASONS[month]?.[0] || '';
}

export function adventCosmeticHasArrived(id, now = new Date()) {
  const first = ADVENT_COSMETIC_MONTHS[id];
  return !first || now.toISOString().slice(0, 7) >= first;
}

// UTC dates: the last three calendar days of a season and the first four of
// the next one. The cycle is named for the year in which that season ends.
export function getAdventTransition(now = new Date()) {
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

export function isAdventCosmeticAvailable(id, souvenirs = {}, now = new Date()) {
  const first = ADVENT_COSMETIC_MONTHS[id];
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
